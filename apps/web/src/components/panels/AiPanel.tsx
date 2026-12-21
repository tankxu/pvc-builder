import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import type { Assembly } from "@pvc/core";
import { chatStream, type ChatContent, type ChatEvent, type ChatMessage, type User } from "../../api.ts";
import { MAX_ATTACHMENTS, prepareAttachment, type PendingAttachment } from "../../attachments.ts";
import type { Selection } from "../../App.tsx";
import { Panel, toast } from "../ui.tsx";
import { IPlus, IStop, ISparkles, IUpload } from "../icons.tsx";

/** 本地展示用的消息：在服务端格式上加预览图和方案卡片 */
interface UiMessage extends ChatMessage {
  id: string;
  previews?: string[];
  plan?: { name: string; nodes: number; segments: number; totalCutLength: number; sticks: number; problems: string[] };
  usage?: number;
}

const EXAMPLES = [
  "一个 1.2 m 长、60 cm 宽、75 cm 高的工作台，下面加一层离地 20 cm 的置物架",
  "80×40 cm、高 90 cm 的晾衣架，顶部两根横杆",
  "1.5 m 长、70 cm 宽、80 cm 高的吸水台框架，台面能铺板，中间加横撑",
];
const MAX_HISTORY = 30;

const storageKey = (projectId: string | null) => `pvc-builder:chat:${projectId ?? "draft"}`;
/** 发给服务端时去掉图片 base64 以外的本地字段，并限制历史长度；老消息里的图片只保留文字占位，省 token */
function toWire(msgs: UiMessage[]): ChatMessage[] {
  const recent = msgs.slice(-MAX_HISTORY);
  return recent.map((m, i) => ({
    role: m.role,
    content: m.content.map((c) => (c.type !== "text" && i < recent.length - 6 ? ({ type: "text", text: `【之前上传的${c.type === "image" ? "图片" : "文件"} ${c.name ?? ""}】` } as ChatContent) : c)),
  }));
}
function stripForStorage(msgs: UiMessage[]): UiMessage[] {
  // localStorage 放不下大图：存储时丢掉附件数据，只留预览缩略图（预览本身也是 JPEG，截断到 20 条）
  return msgs.slice(-20).map((m) => ({ ...m, content: m.content.map((c) => (c.type === "text" ? c : { ...c, data: "" })) }));
}

export function AiPanel({ assembly, onChange, onSelect, user, aiEnabled, projectId, onRequireLogin, onClose }: {
  assembly: Assembly; onChange: (a: Assembly) => void; onSelect: (s: Selection) => void;
  user: User | null; aiEnabled: boolean; projectId: string | null; onRequireLogin: () => void; onClose: () => void;
}) {
  const [messages, setMessages] = useState<UiMessage[]>(() => {
    try { return JSON.parse(localStorage.getItem(storageKey(projectId)) ?? "[]") as UiMessage[]; } catch { return []; }
  });
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<PendingAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [liveText, setLiveText] = useState("");
  const [thinking, setThinking] = useState("");
  const [showThinking, setShowThinking] = useState(false);
  const [progress, setProgress] = useState<{ nodes: number; segments: number } | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [drag, setDrag] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const livePlanRef = useRef<UiMessage["plan"] | null>(null);

  useEffect(() => { try { localStorage.setItem(storageKey(projectId), JSON.stringify(stripForStorage(messages))); } catch { /* ignore */ } }, [messages, projectId]);
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" }); }, [messages, liveText, status, issues]);

  const addFiles = useCallback(async (files: FileList | File[]) => {
    const list = [...files].slice(0, MAX_ATTACHMENTS - pending.length);
    if (list.length < files.length) toast(`最多 ${MAX_ATTACHMENTS} 个附件`, "error");
    for (const f of list) {
      try { setPending((p) => [...p, ...[]]); const a = await prepareAttachment(f); setPending((p) => [...p, a]); }
      catch (e) { toast((e as Error).message, "error"); }
    }
  }, [pending.length]);

  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    if (files.length) { e.preventDefault(); void addFiles(files); }
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files); };

  const onEvent = (e: ChatEvent) => {
    if (e.type === "status") setStatus(e.message);
    else if (e.type === "thinking") { setThinking((t) => (t + e.delta).slice(-6000)); setStatus((s) => s ?? "正在思考…"); }
    else if (e.type === "text") { setLiveText((t) => t + e.delta); setStatus(null); }
    else if (e.type === "progress") { setProgress({ nodes: e.nodes, segments: e.segments }); setStatus("正在生成方案…"); }
    else if (e.type === "issues") setIssues(e.issues);
    else if (e.type === "plan") {
      onChange(e.assembly);
      onSelect(null);
      livePlanRef.current = { name: e.assembly.name, ...e.summary, problems: e.problems };
      setIssues([]);
      setProgress(null);
      toast(`已应用「${e.assembly.name}」：${e.summary.nodes} 个接头、${e.summary.segments} 根管`, "success");
    }
  };

  const send = async () => {
    if (!user) return onRequireLogin();
    const text = draft.trim();
    if (!text && pending.length === 0) return;
    const content: ChatContent[] = [...pending.map((p) => p.content), ...(text ? [{ type: "text", text } as ChatContent] : [])];
    const userMsg: UiMessage = { id: crypto.randomUUID(), role: "user", content, previews: pending.filter((p) => p.previewUrl).map((p) => p.previewUrl!) };
    const next = [...messages, userMsg];
    setMessages(next);
    setDraft(""); setPending([]); setBusy(true); setLiveText(""); setThinking(""); setProgress(null); setIssues([]); setStatus("连接中…");
    livePlanRef.current = null;
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const done = await chatStream({ messages: toWire(next), pipe: assembly.pipe, style: assembly.fitting.style, assembly }, onEvent, ac.signal);
      const reply: UiMessage = {
        id: crypto.randomUUID(), role: "assistant",
        content: [{ type: "text", text: done.text.trim() || (livePlanRef.current ? "方案已应用到画布。" : "（没有文字回复）") }],
        plan: livePlanRef.current ?? undefined,
        usage: done.usage.input + done.usage.output,
      };
      setMessages((m) => [...m, reply]);
    } catch (e) {
      if (ac.signal.aborted) {
        if (liveText) setMessages((m) => [...m, { id: crypto.randomUUID(), role: "assistant", content: [{ type: "text", text: liveText + "\n（已中断）" }] }]);
      } else {
        toast((e as Error).message, "error");
        setMessages((m) => [...m, { id: crypto.randomUUID(), role: "assistant", content: [{ type: "text", text: `出错了：${(e as Error).message}` }] }]);
      }
    } finally {
      setBusy(false); setStatus(null); setLiveText(""); setThinking(""); setProgress(null); abortRef.current = null;
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
  };
  const reset = () => { setMessages([]); toast("已开始新对话"); };

  return (
    <Panel
      title={<>AI 自动搭 {!aiEnabled && <span className="badge">未启用</span>}</>}
      onClose={onClose}
      className="chat-panel"
    >
      <div className="chat">
        <div className="chat-log" ref={logRef}>
          {messages.length === 0 && !busy && (
            <div className="empty tall">
              <ISparkles />
              <p><b>描述你要搭的东西</b>，或拍张草图、丢个 PDF。</p>
              <p className="hint">Claude 会给出节点和管的布局，程序自动选接头、算切割长度并校验；之后可以继续说「高度改 90」「再加一层」。</p>
              <div className="chips" style={{ justifyContent: "center" }}>
                {EXAMPLES.map((x) => <button key={x} type="button" className="chip" onClick={() => setDraft(x)}>{x.slice(0, 16)}…</button>)}
              </div>
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={`msg ${m.role}`}>
              {m.previews && m.previews.length > 0 && <div className="attach-row">{m.previews.map((u, i) => <img key={i} src={u} alt="" />)}</div>}
              {m.content.filter((c) => c.type === "document").map((c, i) => <span key={i} className="attach-doc">📄 {c.name ?? "PDF"}</span>)}
              {m.content.filter((c) => c.type === "text").map((c, i) => <div key={i} className="bubble">{(c as { text: string }).text}</div>)}
              {m.plan && (
                <div className="plan-card">
                  <b>已应用「{m.plan.name}」</b> · {m.plan.nodes} 接头 · {m.plan.segments} 管 · {(m.plan.totalCutLength / 1000).toFixed(2)} m · {m.plan.sticks} 根整管
                  {m.plan.problems.length > 0 && <div className="dim">提醒：{m.plan.problems.join("；")}</div>}
                </div>
              )}
              {m.usage && <span className="meta">{m.usage} tokens</span>}
            </div>
          ))}
          {busy && (
            <div className="msg assistant">
              {(status || progress) && (
                <div className="live-head"><span className="pulse" /> {status ?? "正在生成方案…"}{progress && <span className="dim"> · {progress.nodes} 节点 / {progress.segments} 管</span>}</div>
              )}
              {thinking && (
                <>
                  <button type="button" className="link" onClick={() => setShowThinking((v) => !v)}>{showThinking ? "收起思考过程" : "查看思考过程"}</button>
                  {showThinking && <pre className="thinking">{thinking}</pre>}
                </>
              )}
              {issues.length > 0 && <div className="callout warn"><b>校验发现问题，Claude 正在修正：</b>{issues.slice(0, 5).map((w, i) => <p key={i}>{w}</p>)}</div>}
              {liveText && <div className="bubble">{liveText}<span className="caret" /></div>}
            </div>
          )}
        </div>
        <div className={`composer ${drag ? "drag" : ""}`} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={onDrop}>
          {pending.length > 0 && (
            <div className="pending">
              {pending.map((p) => (
                <div key={p.id} className="thumb">
                  {p.previewUrl ? <img src={p.previewUrl} alt={p.name} /> : <span className="attach-doc">📄 {p.name}</span>}
                  <button type="button" className="rm" aria-label="移除" onClick={() => setPending((xs) => xs.filter((x) => x.id !== p.id))}>×</button>
                </div>
              ))}
            </div>
          )}
          <textarea
            rows={2}
            placeholder={aiEnabled ? "描述需求，或粘贴/拖入图片… Enter 发送，Shift+Enter 换行" : "AI 未启用（未配置 API Key）"}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            onPaste={onPaste}
            disabled={busy || !aiEnabled}
          />
          <div className="composer-bar">
            <button type="button" className="icon-btn" title="添加图片 / PDF" onClick={() => fileRef.current?.click()} disabled={busy || !aiEnabled}><IUpload /></button>
            <input ref={fileRef} type="file" multiple accept="image/*,application/pdf,.txt,.md,.csv,.json" hidden onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ""; }} />
            {messages.length > 0 && <button type="button" className="link" disabled={busy} onClick={reset}>新对话</button>}
            <span className="grow" />
            {busy ? (
              <button type="button" className="btn ghost sm" onClick={() => abortRef.current?.abort()}><IStop /> 停止</button>
            ) : (
              <button type="button" className="btn primary sm" disabled={!aiEnabled || (!draft.trim() && pending.length === 0)} onClick={() => void send()}>{user ? "发送" : "登录后发送"} <IPlus style={{ display: "none" }} /></button>
            )}
          </div>
        </div>
      </div>
    </Panel>
  );
}
