import { useState } from "react";
import { api, type User } from "../api.ts";
import { IX } from "./icons.tsx";

export function LoginDialog({ onClose, onLogin }: { onClose: () => void; onLogin: (u: User) => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [stage, setStage] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; kind: "info" | "error" } | null>(null);

  const request = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await api.requestCode(email);
      setStage("code");
      setMsg({ kind: "info", text: r.devCode ? `开发模式：验证码 ${r.devCode}` : `验证码已发到 ${email.trim()}，10 分钟内有效。没收到看看垃圾箱。` });
    } catch (e) { setMsg({ kind: "error", text: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const verify = async () => {
    setBusy(true); setMsg(null);
    try { onLogin((await api.verifyCode(email, code)).user); }
    catch (e) { setMsg({ kind: "error", text: (e as Error).message }); }
    finally { setBusy(false); }
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal onClick={(e) => e.stopPropagation()}>
        <button type="button" className="icon-btn modal-close" aria-label="关闭" onClick={onClose}><IX /></button>
        <div className="modal-icon"><img src="/logo.svg" width={30} height={30} alt="" /></div>
        <h2>邮箱登录</h2>
        <p className="hint">不用密码。输入邮箱，收一个 6 位验证码即可。登录后方案会存到云端，并可使用 AI 自动搭。</p>
        {stage === "email" ? (
          <form onSubmit={(e) => { e.preventDefault(); void request(); }}>
            <input type="email" autoFocus required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button type="submit" className="btn primary block" disabled={busy || !email}>{busy ? <span className="spinner" /> : null} 发送验证码</button>
          </form>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void verify(); }}>
            <input className="code" inputMode="numeric" pattern="\d{6}" maxLength={6} autoFocus required placeholder="······" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
            <button type="submit" className="btn primary block" disabled={busy || code.length !== 6}>{busy ? <span className="spinner" /> : null} 登录</button>
            <div className="btn-row center">
              <button type="button" className="link" disabled={busy} onClick={() => { setStage("email"); setCode(""); setMsg(null); }}>换个邮箱</button>
              <button type="button" className="link" disabled={busy} onClick={() => void request()}>重新发送</button>
            </div>
          </form>
        )}
        {msg && <p className={`callout ${msg.kind === "error" ? "error" : "info"}`}>{msg.text}</p>}
      </div>
    </div>
  );
}
