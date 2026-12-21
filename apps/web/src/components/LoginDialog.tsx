import { useState } from "react";
import { api, type User } from "../api.ts";

export function LoginDialog({ onClose, onLogin }: { onClose: () => void; onLogin: (u: User) => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [stage, setStage] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const request = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.requestCode(email);
      setStage("code");
      setMsg(r.devCode ? `开发模式：验证码 ${r.devCode}` : `验证码已发到 ${email.trim()}，10 分钟内有效（没收到看看垃圾箱）`);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const verify = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.verifyCode(email, code);
      onLogin(r.user);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>邮箱登录</h2>
        <p className="muted">输入邮箱，我们发一个 6 位验证码给你。登录后可以把方案存到云端、使用 AI 自动搭。</p>
        {stage === "email" ? (
          <form onSubmit={(e) => { e.preventDefault(); void request(); }}>
            <input type="email" autoFocus required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button type="submit" disabled={busy || !email}>{busy ? "发送中…" : "发送验证码"}</button>
          </form>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void verify(); }}>
            <input inputMode="numeric" pattern="\d{6}" maxLength={6} autoFocus required placeholder="6 位验证码" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
            <div className="row">
              <button type="submit" disabled={busy || code.length !== 6}>{busy ? "验证中…" : "登录"}</button>
              <button type="button" className="ghost" disabled={busy} onClick={() => { setStage("email"); setCode(""); }}>换个邮箱</button>
              <button type="button" className="ghost" disabled={busy} onClick={() => void request()}>重发</button>
            </div>
          </form>
        )}
        {msg && <p className="notice">{msg}</p>}
        <button className="ghost close" onClick={onClose}>关闭</button>
      </div>
    </div>
  );
}
