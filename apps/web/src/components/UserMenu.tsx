import { useEffect, useRef, useState } from "react";
import { api, type Billing, type User } from "../api.ts";
import { ILogout, IUser, IX } from "./icons.tsx";

export function UserMenu({ user, billing, onBilling, onLogout }: { user: User; billing: Billing | null; onBilling: (b: Billing) => void; onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const [topup, setTopup] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    api.billing().then((r) => onBilling(r.billing)).catch(() => undefined);
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const initial = user.email.trim().charAt(0).toUpperCase();
  const limited = billing && billing.remainingUsd !== null && billing.budgetUsd !== null;
  const pct = limited ? Math.min(100, (billing.spentUsd / (billing.budgetUsd || 1)) * 100) : 0;
  const planLabel = billing?.plan === "admin" ? "站长" : billing?.plan === "pro" ? "Pro" : "免费版";
  return (
    <div className="user-menu" ref={ref}>
      <button type="button" className={`avatar-btn ${open ? "open" : ""}`} onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} title={user.email}>
        <span className="avatar">{initial}</span>
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-head">
            <span className="avatar lg">{initial}</span>
            <div className="menu-id">
              <div className="menu-email" title={user.email}>{user.email}</div>
              <span className="badge">{planLabel}</span>
            </div>
          </div>
          <div className="menu-sec">
            <div className="menu-sec-title">AI 额度</div>
            {billing ? (
              limited ? (
                <>
                  <div className="usage-row"><b>${billing.remainingUsd!.toFixed(2)}</b><span className="dim">剩余 / 共 ${billing.budgetUsd!.toFixed(2)}</span></div>
                  <div className="usage-bar"><span style={{ width: `${pct}%` }} className={pct >= 100 ? "full" : pct >= 80 ? "warn" : ""} /></div>
                  <div className="dim small">已用 ${billing.spentUsd.toFixed(3)}</div>
                </>
              ) : (
                <>
                  <div className="usage-row"><b>不限额</b><span className="dim">{planLabel}</span></div>
                  <div className="dim small">累计已用 ${billing.spentUsd.toFixed(3)}</div>
                </>
              )
            ) : (
              <div className="dim small">加载中…</div>
            )}
            <button type="button" className="btn primary block" onClick={() => { setOpen(false); setTopup(true); }}>充值</button>
          </div>
          <div className="menu-sec">
            <button type="button" className="menu-item" role="menuitem" onClick={() => { setOpen(false); onLogout(); }}><ILogout /> 退出登录</button>
          </div>
        </div>
      )}
      {topup && (
        <div className="modal-backdrop" onClick={() => setTopup(false)}>
          <div className="modal" role="dialog" aria-modal onClick={(e) => e.stopPropagation()}>
            <button type="button" className="icon-btn modal-close" aria-label="关闭" onClick={() => setTopup(false)}><IX /></button>
            <div className="modal-icon"><img src="/logo.svg" width={30} height={30} alt="" /></div>
            <h2>充值 · Coming soon</h2>
            <p className="hint">在线充值还在开发中。目前免费额度 $5，需要更多额度请联系站长，我们会手动为你加上。</p>
            {billing && billing.remainingUsd !== null && (
              <p className="hint">你当前剩余 <b>${billing.remainingUsd.toFixed(2)}</b>，已用 ${billing.spentUsd.toFixed(3)}。</p>
            )}
            <button type="button" className="btn primary block" onClick={() => setTopup(false)}>知道了</button>
          </div>
        </div>
      )}
    </div>
  );
}
export { IUser };
