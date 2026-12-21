/** 附件预处理：图片缩到 ≤1568px 并转 JPEG，PDF 原样 base64 */
import type { ChatContent } from "./api.ts";

export const MAX_IMAGE_EDGE = 1568;
export const MAX_PDF_BYTES = 8 * 1024 * 1024;
export const MAX_ATTACHMENTS = 6;

export interface PendingAttachment { id: string; name: string; content: ChatContent; previewUrl?: string }

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function compressImage(file: File): Promise<{ data: string; previewUrl: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
  return { data: dataUrl.slice(dataUrl.indexOf(",") + 1), previewUrl: dataUrl };
}

export async function prepareAttachment(file: File): Promise<PendingAttachment> {
  const id = crypto.randomUUID();
  if (file.type.startsWith("image/")) {
    const { data, previewUrl } = await compressImage(file);
    return { id, name: file.name, previewUrl, content: { type: "image", mediaType: "image/jpeg", data, name: file.name } };
  }
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    if (file.size > MAX_PDF_BYTES) throw new Error(`PDF 太大（${(file.size / 1048576).toFixed(1)} MB，上限 8 MB）`);
    return { id, name: file.name, content: { type: "document", mediaType: "application/pdf", data: toBase64(await file.arrayBuffer()), name: file.name } };
  }
  if (file.type.startsWith("text/") || /\.(txt|md|csv|json)$/i.test(file.name)) {
    const text = (await file.text()).slice(0, 20000);
    return { id, name: file.name, content: { type: "text", text: `【附件 ${file.name}】\n${text}` } };
  }
  throw new Error(`不支持的文件类型：${file.name}（支持图片、PDF、文本）`);
}
