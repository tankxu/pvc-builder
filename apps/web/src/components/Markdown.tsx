import { Fragment, type ReactNode } from "react";

/** 够用的 Markdown 渲染：标题、列表、代码块、段落；行内粗体/斜体/代码/链接。无依赖、无 HTML 注入。 */
export function Markdown({ text, className = "" }: { text: string; className?: string }) {
  return <div className={`md ${className}`}>{renderBlocks(text)}</div>;
}

function renderBlocks(src: string): ReactNode[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let i = 0, key = 0;
  const para: string[] = [];
  const flushPara = () => {
    if (!para.length) return;
    out.push(<p key={key++}>{renderInline(para.join("\n"))}</p>);
    para.length = 0;
  };
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*$/.test(line)) { flushPara(); i++; continue; }
    const fence = line.match(/^```(\w*)\s*$/);
    if (fence) {
      flushPara();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(<pre key={key++} className="md-code"><code>{buf.join("\n")}</code></pre>);
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      flushPara();
      const Tag = (`h${Math.min(6, h[1].length + 2)}`) as "h3" | "h4" | "h5" | "h6";
      out.push(<Tag key={key++}>{renderInline(h[2])}</Tag>);
      i++;
      continue;
    }
    if (/^\s*([-*•]|\d+[.、)])\s+/.test(line)) {
      flushPara();
      const ordered = /^\s*\d+[.、)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.、)])\s+/.test(lines[i])) {
        let item = lines[i].replace(/^\s*([-*•]|\d+[.、)])\s+/, "");
        i++;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*•]|\d+[.、)])\s+/.test(lines[i])) item += "\n" + lines[i++].trim();
        items.push(item);
      }
      const L = ordered ? "ol" : "ul";
      out.push(<L key={key++}>{items.map((it, k) => <li key={k}>{renderInline(it)}</li>)}</L>);
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      flushPara();
      const buf: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push(<blockquote key={key++}>{renderInline(buf.join("\n"))}</blockquote>);
      continue;
    }
    para.push(line);
    i++;
  }
  flushPara();
  return out;
}

const INLINE = /(\*\*[^*\n]+?\*\*|__[^_\n]+?__|`[^`\n]+?`|\*[^*\n]+?\*|_[^_\n]+?_|\[[^\]\n]+?\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>()]+)/g;

function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const lines = text.split("\n");
  lines.forEach((ln, li) => {
    let last = 0, k = 0;
    for (const m of ln.matchAll(INLINE)) {
      const idx = m.index ?? 0;
      if (idx > last) parts.push(<Fragment key={`${li}-t${k++}`}>{ln.slice(last, idx)}</Fragment>);
      const tok = m[0];
      if (tok.startsWith("**") || tok.startsWith("__")) parts.push(<strong key={`${li}-${k++}`}>{tok.slice(2, -2)}</strong>);
      else if (tok.startsWith("`")) parts.push(<code key={`${li}-${k++}`}>{tok.slice(1, -1)}</code>);
      else if (tok.startsWith("[")) {
        const t = tok.match(/^\[([^\]]+)\]\((.+)\)$/)!;
        parts.push(<a key={`${li}-${k++}`} href={t[2]} target="_blank" rel="noreferrer">{t[1]}</a>);
      } else if (tok.startsWith("http")) parts.push(<a key={`${li}-${k++}`} href={tok} target="_blank" rel="noreferrer">{tok}</a>);
      else parts.push(<em key={`${li}-${k++}`}>{tok.slice(1, -1)}</em>);
      last = idx + tok.length;
    }
    if (last < ln.length) parts.push(<Fragment key={`${li}-tail`}>{ln.slice(last)}</Fragment>);
    if (li < lines.length - 1) parts.push(<br key={`${li}-br`} />);
  });
  return parts;
}
