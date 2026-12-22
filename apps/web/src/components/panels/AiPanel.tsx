import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import type { Assembly } from "@pvc/core";
import { chatStream, type Billing, type ChatContent, type ChatEvent, type ChatMessage, type User } from "../../api.ts";
import { MAX_ATTACHMENTS, prepareAttachment, type PendingAttachment } from "../../attachments.ts";
import type { Selection } from "../../App.tsx";
import { Panel, toast } from "../ui.tsx";
import { Markdown } from "../Markdown.tsx";
import { IBrain, ICheck, IMessage, IPaperclip, IPlus, ISend, IShield, ISparkles, IStop, IAlert } from "../icons.tsx";

/* ---------- 活动时间线 ---------- */
type StepKind = "thinking" | "plan" | "validate" | "reply";
interface Step { id: string; kind: StepKind; title: string; detail?: string; status: "running" | "done" | "warn"; body?: string; startedAt: number; endedAt?: number }
const STEP_ICON: Record<StepKind, (p: React.SVGProps<SVGSVGElement>) => React.JSX.Element> = { thinking: IBrain, plan: ISparkles, validate: IShield, reply: IMessage };
const fmtDur = (s: Step) => { const ms = (s.endedAt ?? Date.now()) - s.startedAt; return ms < 1000 ? "" : `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`; };

/** 本地展示用的消息：在服务端格式上加预览图、方案卡片、过程 */
interface UiMessage extends ChatMessage {
  id: string;
  previews?: string[];
  plan?: { name: string; nodes: number; segments: number; totalCutLength: number; sticks: number; problems: string[] };
  steps?: Step[];
  usage?: number;
  elapsedMs?: number;
  costUsd?: number;
}

const EXAMPLES = [
  "一个 1.2 m 长、60 cm 宽、75 cm 高的工作台，下面加一层离地 20 cm 的置物架",
  "80×40 cm、高 90 cm 的晾衣架，顶部两根横杆",
  "1.5 m 长、70 cm 宽、80 cm 高的吸水台框架，台面能铺板，中间加横撑",
];
const MAX_HISTORY = 30;
const storageKey = (projectId: string | null) => `pvc-builder:chat:${projectId ?? "draft"}`;

function toWire(msgs: UiMessage[]): ChatMessage[] {
  const recent = msgs.slice(-MAX_HISTORY);
  return recent.map((m, i) => ({
    role: m.role,
    content: m.content.map((c) => (c.type !== "text" && i < recent.length - 6 ? ({ type: "text", text: `【之前上传的${c.type === "image" ? "图片" : "文件"} ${c.name ?? ""}】` } as ChatContent) : c)),
  }));
}
function stripForStorage(msgs: UiMessage[]): UiMessage[] {
  return msgs.slice(-20).map((m) => ({ ...m, content: m.content.map((c) => (c.type === "text" ? c : { ...c, data: "" })), steps: m.steps?.map((s) => ({ ...s, body: s.body?.slice(-1500) })) }));
}

function demoMessages(): UiMessage[] {
  const t = Date.now() - 60000;
  return [
    { id: "d1", role: "user", content: [{ type: "text", text: "做一个 1.2 m 长、60 cm 宽、75 cm 高的工作台，下面加一层离地 20 cm 的置物架" }] },
    {
      id: "d2", role: "assistant",
      content: [{ type: "text", text: "做好了，**双层工作台**：四条腿落在 1200×600 的四角，台面框架在 750 高，置物架在 200 高并兼作腿间横撑。\n\n- **横梁**：两层长边中点各加一根，减小 1.2 m 的跨度\n- **用料**：16 个接头、22 根管，切割总长 10.7 m，买 3 根 4 m 管\n- **提醒**：1/2\" 管偏细，建议承重 30 kg 以内；要更结实可换 3/4\"\n\n想调高度或加一层，直接说数字。" }],
      plan: { name: "双层工作台", nodes: 16, segments: 22, totalCutLength: 10674, sticks: 3, problems: [] },
      steps: [
        { id: "s1", kind: "thinking", title: "思考布局", detail: "四腿 + 双层框架，长边加中梁", status: "done", startedAt: t, endedAt: t + 6200, body: "I'm settling on a 1200 x 600 footprint at 750 high, with the top frame at 750, a shelf frame at 200, and legs at the corners. Since the height exceeds the 600 depth, I'm adding a middle cross member at x=600 on both frames to brace the long span…" },
        { id: "s2", kind: "plan", title: "生成方案", detail: "16 节点 · 22 管", status: "done", startedAt: t + 6200, endedAt: t + 11800 },
        { id: "s3", kind: "validate", title: "选接头并校验", detail: "通过 · 已应用到画布", status: "done", startedAt: t + 11800, endedAt: t + 12100 },
        { id: "s4", kind: "reply", title: "撰写回复", status: "done", startedAt: t + 12100, endedAt: t + 18900 },
      ],
      usage: 3726, elapsedMs: 18900,
    },
  ];
}

export function AiPanel({ assembly, onChange, onSelect, user, aiEnabled, billing, onBilling, projectId, onApplied, onRequireLogin, onClose }: {
  assembly: Assembly; onChange: (a: Assembly) => void; onSelect: (s: Selection) => void;
  user: User | null; aiEnabled: boolean; billing: Billing | null; onBilling: (b: Billing | null) => void; projectId: string | null;
  onApplied?: (a: Assembly) => void; onRequireLogin: () => void; onClose: () => void;
}) {
  const exhausted = Boolean(billing && billing.remainingUsd !== null && billing.remainingUsd <= 0.0005);
  const [messages, setMessages] = useState<UiMessage[]>(() => {
    if (new URLSearchParams(location.search).get("demo") === "chat") return demoMessages();
    try { return JSON.parse(localStorage.getItem(storageKey(projectId)) ?? "[]") as UiMessage[]; } catch { return []; }
  });
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<PendingAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [liveText, setLiveText] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [drag, setDrag] = useState(false);
  const [, tick] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const livePlanRef = useRef<UiMessage["plan"] | null>(null);
  const stepsRef = useRef<Step[]>([]);
  const startRef = useRef(0);

  // 草稿会话在自动保存成云端方案后跟着迁移到新 key，别让对话"消失"
  const prevProjectRef = useRef(projectId);
  useEffect(() => {
    if (prevProjectRef.current === null && projectId) { try { localStorage.removeItem(storageKey(null)); } catch { /* ignore */ } }
    prevProjectRef.current = projectId;
  }, [projectId]);
  useEffect(() => {
    const key = storageKey(projectId);
    const stripped = stripForStorage(messages);
    try { localStorage.setItem(key, JSON.stringify(stripped)); return; } catch { /* 超限 */ }
    try { localStorage.setItem(key, JSON.stringify(stripped.map((m) => ({ ...m, previews: undefined })))); return; } catch { /* 还超 */ }
    try { localStorage.setItem(key, JSON.stringify(stripped.slice(-6).map((m) => ({ ...m, previews: undefined, steps: undefined })))); } catch { /* 放弃 */ }
  }, [messages, projectId]);
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" }); }, [messages, liveText, steps]);
  useEffect(() => { if (!busy) return; const id = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(id); }, [busy]);
  useEffect(() => { const el = taRef.current; if (!el) return; el.style.height = "auto"; el.style.height = `${Math.min(160, el.scrollHeight)}px`; }, [draft]);

  /* --- 步骤状态机 --- */
  const commitSteps = () => { stepsRef.current = [...stepsRef.current]; setSteps(stepsRef.current); };
  const finishRunning = (except?: StepKind) => {
    for (const s of stepsRef.current) if (s.status === "running" && s.kind !== except) { s.status = "done"; s.endedAt = Date.now(); }
  };
  const ensureStep = (kind: StepKind, title: string): Step => {
    const last = stepsRef.current[stepsRef.current.length - 1];
    if (last && last.kind === kind && last.status === "running") return last;
    finishRunning();
    const s: Step = { id: crypto.randomUUID(), kind, title, status: "running", startedAt: Date.now() };
    stepsRef.current.push(s);
    return s;
  };
  const onEvent = (e: ChatEvent) => {
    if (e.type === "thinking") { const s = ensureStep("thinking", "思考"); s.body = ((s.body ?? "") + e.delta).slice(-8000); }
    else if (e.type === "progress") { const s = ensureStep("plan", "生成方案"); s.detail = `${e.nodes} 节点 · ${e.segments} 管`; }
    else if (e.type === "status") { if (e.message.includes("校验")) ensureStep("validate", "选接头并校验"); else if (e.message.includes("确认")) { finishRunning(); } }
    else if (e.type === "issues") { const s = ensureStep("validate", "选接头并校验"); s.status = "warn"; s.detail = `发现 ${e.issues.length} 个问题，交回修正`; s.body = e.issues.join("\n"); s.endedAt = Date.now(); }
    else if (e.type === "plan") {
      const s = ensureStep("validate", "选接头并校验"); s.status = "done"; s.endedAt = Date.now();
      s.detail = e.problems.length ? `已应用 · ${e.problems.length} 条提醒` : "通过 · 已应用到画布";
      onChange(e.assembly); onSelect(null); onApplied?.(e.assembly);
      livePlanRef.current = { name: e.assembly.name, ...e.summary, problems: e.problems };
      toast(`已应用「${e.assembly.name}」：${e.summary.nodes} 个接头、${e.summary.segments} 根管`, "success");
    } else if (e.type === "text") { ensureStep("reply", "撰写回复"); setLiveText((t) => t + e.delta); }
    commitSteps();
  };

  const addFiles = useCallback(async (files: FileList | File[]) => {
    const list = [...files].slice(0, MAX_ATTACHMENTS - pending.length);
    if (list.length < files.length) toast(`最多 ${MAX_ATTACHMENTS} 个附件`, "error");
    for (const f of list) { try { const a = await prepareAttachment(f); setPending((p) => [...p, a]); } catch (e) { toast((e as Error).message, "error"); } }
  }, [pending.length]);
  const onPaste = (e: ClipboardEvent) => { const files = [...e.clipboardData.files]; if (files.length) { e.preventDefault(); void addFiles(files); } };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files); };

  const send = async () => {
    if (!user) return onRequireLogin();
    const text = draft.trim();
    if (!text && pending.length === 0) return;
    const content: ChatContent[] = [...pending.map((p) => p.content), ...(text ? [{ type: "text", text } as ChatContent] : [])];
    const userMsg: UiMessage = { id: crypto.randomUUID(), role: "user", content, previews: pending.filter((p) => p.previewUrl).map((p) => p.previewUrl!) };
    const next = [...messages, userMsg];
    setMessages(next);
    setDraft(""); setPending([]); setBusy(true); setLiveText("");
    stepsRef.current = []; setSteps([]); livePlanRef.current = null; startRef.current = Date.now();
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const done = await chatStream({ messages: toWire(next), pipe: assembly.pipe, style: assembly.fitting.style, assembly }, onEvent, ac.signal);
      finishRunning(); commitSteps();
      setMessages((m) => [...m, {
        id: crypto.randomUUID(), role: "assistant",
        content: [{ type: "text", text: done.text.trim() || (livePlanRef.current ? "方案已应用到画布。" : "（没有文字回复）") }],
        plan: livePlanRef.current ?? undefined, steps: stepsRef.current, usage: done.usage.input + done.usage.output, elapsedMs: Date.now() - startRef.current, costUsd: done.costUsd,
      }]);
      if (billing) onBilling({ ...billing, spentUsd: billing.spentUsd + done.costUsd, remainingUsd: done.remainingUsd });
    } catch (e) {
      finishRunning(); commitSteps();
      const text = ac.signal.aborted ? (liveText ? `${liveText}\n\n_（已中断）_` : "_（已中断）_") : `出错了：${(e as Error).message}`;
      if (!ac.signal.aborted) toast((e as Error).message, "error");
      setMessages((m) => [...m, { id: crypto.randomUUID(), role: "assistant", content: [{ type: "text", text }], plan: livePlanRef.current ?? undefined, steps: stepsRef.current, elapsedMs: Date.now() - startRef.current }]);
    } finally {
      setBusy(false); setLiveText(""); setSteps([]); abortRef.current = null;
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } };
  const canSend = aiEnabled && !exhausted && (draft.trim().length > 0 || pending.length > 0);

  return (
    <Panel
      title={<>AI 自动搭 {!aiEnabled && <span className="badge">未启用</span>}{billing && billing.remainingUsd !== null && <span className={`badge ${exhausted ? "bad" : ""}`} title={`免费额度 $${billing.budgetUsd?.toFixed(2)}，已用 $${billing.spentUsd.toFixed(2)}`}>余额 ${billing.remainingUsd.toFixed(2)}</span>}{billing && billing.remainingUsd === null && <span className="badge" title={`已用 $${billing.spentUsd.toFixed(2)}`}>{billing.plan === "admin" ? "站长" : "Pro"}</span>}</>}
      onClose={onClose}
      className="chat-panel"
      actions={messages.length > 0 && !busy ? <button type="button" className="btn ghost sm" onClick={() => { setMessages([]); toast("已开始新对话"); }}><IPlus /> 新对话</button> : null}
    >
      <div className="chat">
        <div className="chat-log" ref={logRef}>
          {exhausted && (
            <div className="callout warn">免费额度 ${billing?.budgetUsd?.toFixed(2)} 已用完（已用 ${billing?.spentUsd.toFixed(2)}）。需要更多额度请联系站长。</div>
          )}
          {messages.length === 0 && !busy && (
            <div className="empty tall">
              <ISparkles />
              <p><b>描述你要搭的东西</b>，或拍张草图、丢个 PDF。</p>
              <p className="hint">Claude 给出节点和管的布局，程序自动选接头、算切割长度并校验；之后可以继续说「高度改 90」「再加一层」。</p>
              <div className="chips" style={{ justifyContent: "center" }}>
                {EXAMPLES.map((x) => <button key={x} type="button" className="chip" onClick={() => setDraft(x)}>{x.slice(0, 16)}…</button>)}
              </div>
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={`msg ${m.role}`}>
              {m.previews && m.previews.length > 0 && <div className="attach-row">{m.previews.map((u, i) => <img key={i} src={u} alt="" />)}</div>}
              {m.content.filter((c) => c.type === "document").map((c, i) => <span key={i} className="attach-doc"><IPaperclip /> {c.name ?? "PDF"}</span>)}
              {m.role === "assistant" && m.steps && m.steps.length > 0 && <Timeline steps={m.steps} collapsed elapsedMs={m.elapsedMs} />}
              {m.content.filter((c) => c.type === "text").map((c, i) => (
                m.role === "user" ? <div key={i} className="bubble">{(c as { text: string }).text || "（空消息）"}</div> : <Markdown key={i} className="bubble" text={(c as { text: string }).text} />
              ))}
              {m.role === "user" && !m.content.some((c) => c.type === "text") && !(m.previews && m.previews.length) && !m.content.some((c) => c.type === "document") && (
                <div className="bubble">{m.content.map((c) => (c.type === "image" ? `🖼 ${c.name ?? "图片"}` : "附件")).join("、")}</div>
              )}
              {m.plan && <PlanCard plan={m.plan} />}
              {m.usage && <span className="meta">{m.usage.toLocaleString()} tokens{m.elapsedMs ? ` · ${(m.elapsedMs / 1000).toFixed(0)} s` : ""}{m.costUsd ? ` · $${m.costUsd.toFixed(3)}` : ""}</span>}
            </div>
          ))}
          {busy && (
            <div className="msg assistant">
              <Timeline steps={steps} />
              {liveText && <Markdown className="bubble live" text={liveText} />}
            </div>
          )}
        </div>
        <div className={`composer ${drag ? "drag" : ""}`} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={onDrop}>
          {pending.length > 0 && (
            <div className="pending">
              {pending.map((p) => (
                <div key={p.id} className="thumb">
                  {p.previewUrl ? <img src={p.previewUrl} alt={p.name} /> : <span className="attach-doc"><IPaperclip /> {p.name}</span>}
                  <button type="button" className="rm" aria-label="移除" onClick={() => setPending((xs) => xs.filter((x) => x.id !== p.id))}>×</button>
                </div>
              ))}
            </div>
          )}
          <div className="composer-box">
            <textarea
              ref={taRef}
              rows={1}
              placeholder={aiEnabled ? "描述需求，或粘贴 / 拖入草图…" : "AI 未启用（未配置 API Key）"}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKey}
              onPaste={onPaste}
              disabled={busy || !aiEnabled}
            />
            <div className="composer-bar">
              <button type="button" className="btn ghost sm" title="添加图片 / PDF / 文本" onClick={() => fileRef.current?.click()} disabled={busy || !aiEnabled}><IPaperclip /> 附件</button>
              <input ref={fileRef} type="file" multiple accept="image/*,application/pdf,.txt,.md,.csv,.json" hidden onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ""; }} />
              <span className="grow" />
              {busy ? (
                <button type="button" className="btn sm" onClick={() => abortRef.current?.abort()}><IStop /> 停止</button>
              ) : (
                <button type="button" className="btn primary sm" title="Enter 发送 · Shift+Enter 换行" disabled={!canSend} onClick={() => void send()}><ISend /> {user ? "发送" : "登录后发送"}</button>
              )}
            </div>
          </div>
        </div>
      </div>
    </Panel>
  );
}

function PlanCard({ plan }: { plan: NonNullable<UiMessage["plan"]> }) {
  return (
    <div className="plan-card">
      <div className="plan-head"><span className="plan-check"><ICheck /></span> <b>已应用「{plan.name}」</b></div>
      <div className="plan-stats">
        <span><b>{plan.nodes}</b> 接头</span><span><b>{plan.segments}</b> 管</span><span><b>{(plan.totalCutLength / 1000).toFixed(2)}</b> m</span><span><b>{plan.sticks}</b> 根整管</span>
      </div>
      {plan.problems.length > 0 && <div className="plan-note">{plan.problems.join("；")}</div>}
    </div>
  );
}

function Timeline({ steps, collapsed = false, elapsedMs }: { steps: Step[]; collapsed?: boolean; elapsedMs?: number }) {
  const [open, setOpen] = useState(!collapsed);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  if (steps.length === 0) return <div className="tl"><div className="tl-step running"><span className="tl-dot" /><div className="tl-main"><div className="tl-title">连接中…</div></div></div></div>;
  const running = steps.find((s) => s.status === "running");
  if (!open) {
    const warn = steps.some((s) => s.status === "warn");
    return (
      <button type="button" className="tl-summary" onClick={() => setOpen(true)}>
        {warn ? <IAlert /> : <ICheck />} {steps.length} 步{elapsedMs ? ` · ${(elapsedMs / 1000).toFixed(0)} s` : ""}{warn ? " · 有修正" : ""} <span className="dim">查看过程</span>
      </button>
    );
  }
  return (
    <div className="tl">
      {collapsed && <button type="button" className="tl-collapse" onClick={() => setOpen(false)}>收起过程</button>}
      {steps.map((s) => {
        const Icon = STEP_ICON[s.kind];
        const canExpand = Boolean(s.body);
        const isOpen = expanded[s.id] ?? (s.status === "running" && s.kind === "thinking" && false);
        return (
          <div key={s.id} className={`tl-step ${s.status}`}>
            <span className="tl-dot">{s.status === "running" ? <span className="spinner" /> : s.status === "warn" ? <IAlert /> : <ICheck />}</span>
            <div className="tl-main">
              <button type="button" className={`tl-title ${canExpand ? "clickable" : ""}`} onClick={() => canExpand && setExpanded((x) => ({ ...x, [s.id]: !isOpen }))} disabled={!canExpand}>
                <Icon /> {s.title}
                {s.detail && <span className="tl-detail">{s.detail}</span>}
                <span className="tl-time">{fmtDur(s)}</span>
                {canExpand && <span className="tl-chev">{isOpen ? "▾" : "▸"}</span>}
              </button>
              {canExpand && isOpen && <pre className={`tl-body ${s.kind}`}>{s.body}</pre>}
              {s.status === "running" && s.kind === "thinking" && s.body && !isOpen && <div className="tl-peek">{s.body.slice(-160)}</div>}
            </div>
          </div>
        );
      })}
      {running === undefined && !collapsed && <div className="tl-step running"><span className="tl-dot"><span className="spinner" /></span><div className="tl-main"><div className="tl-title">等待 Claude…</div></div></div>}
    </div>
  );
}
