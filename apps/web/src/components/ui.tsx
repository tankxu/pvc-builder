import { useEffect, useState, type ReactNode } from "react";
import { IX } from "./icons.tsx";

/* ---------- 浮动面板 ---------- */
export function Panel({ title, onClose, children, className = "", footer, width, actions }: {
  title?: ReactNode; onClose?: () => void; children: ReactNode; className?: string; footer?: ReactNode; width?: number; actions?: ReactNode;
}) {
  return (
    <section className={`panel ${className}`} style={width ? { width } : undefined}>
      {(title || onClose) && (
        <header className="panel-head">
          <div className="panel-title">{title}</div>
          <div className="panel-actions">
            {actions}
            {onClose && <IconButton label="关闭" onClick={onClose}><IX /></IconButton>}
          </div>
        </header>
      )}
      <div className="panel-scroll">{children}</div>
      {footer && <footer className="panel-foot">{footer}</footer>}
    </section>
  );
}

export function IconButton({ label, active, onClick, children, disabled, className = "", tone }: {
  label: string; active?: boolean; onClick?: () => void; children: ReactNode; disabled?: boolean; className?: string; tone?: "danger";
}) {
  return (
    <button type="button" className={`icon-btn ${active ? "active" : ""} ${tone ?? ""} ${className}`} title={label} aria-label={label} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  );
}

export function Segmented<T extends string>({ value, onChange, options, size }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; size?: "sm";
}) {
  return (
    <div className={`segmented ${size ?? ""}`} role="tablist">
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={o.value === value} className={o.value === value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** 字段容器。用 div 而不是 label：label 会把点击转发给第一个可标记元素，里面放分段控件/多个按钮会出错 */
export function Field({ label, hint, children, inline }: { label: ReactNode; hint?: ReactNode; children: ReactNode; inline?: boolean }) {
  return (
    <div className={`field ${inline ? "inline" : ""}`}>
      <div className="field-label">{label}{hint && <em className="field-hint">{hint}</em>}</div>
      {children}
    </div>
  );
}

/** 自绘滑杆：轨道 + 已选区段 + 拇指 */
export function Slider({ value, min, max, step, onChange, ariaLabel }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; ariaLabel?: string }) {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return (
    <input
      type="range"
      className="slider"
      min={min}
      max={max}
      step={step}
      value={value}
      aria-label={ariaLabel}
      style={{ "--pct": `${pct}%` } as React.CSSProperties}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  );
}

export function Vec3Input({ value, onChange, step = 10, labels = ["X", "Y", "Z"] }: {
  value: [number, number, number]; onChange: (v: [number, number, number]) => void; step?: number; labels?: [string, string, string];
}) {
  return (
    <div className="vec3">
      {labels.map((l, i) => (
        <label key={l} className="vec3-cell">
          <span>{l}</span>
          <input type="number" step={step} value={value[i]} onChange={(e) => { const v = [...value] as [number, number, number]; v[i] = Number(e.target.value); onChange(v); }} />
        </label>
      ))}
    </div>
  );
}

/* ---------- Toast ---------- */
export type ToastKind = "info" | "success" | "error";
export interface Toast { id: number; kind: ToastKind; text: string }
type Listener = (t: Toast) => void;
const listeners = new Set<Listener>();
let seq = 1;
export function toast(text: string, kind: ToastKind = "info") {
  const t = { id: seq++, kind, text };
  listeners.forEach((l) => l(t));
}
export function Toasts() {
  const [items, setItems] = useState<Toast[]>([]);
  useEffect(() => {
    const l: Listener = (t) => {
      setItems((xs) => [...xs, t]);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== t.id)), t.kind === "error" ? 6000 : 3200);
    };
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  return (
    <div className="toasts" aria-live="polite">
      {items.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}
    </div>
  );
}

/** 两步确认按钮：第一次点变成「确认？」，3 秒内再点才执行 */
export function ConfirmButton({ onConfirm, children, confirmText = "确认删除？", className = "" }: { onConfirm: () => void; children: ReactNode; confirmText?: string; className?: string }) {
  const [arm, setArm] = useState(false);
  useEffect(() => {
    if (!arm) return;
    const id = setTimeout(() => setArm(false), 3000);
    return () => clearTimeout(id);
  }, [arm]);
  return (
    <button type="button" className={`btn ${arm ? "danger" : "ghost"} ${className}`} onClick={() => { if (arm) { setArm(false); onConfirm(); } else setArm(true); }}>
      {arm ? confirmText : children}
    </button>
  );
}
