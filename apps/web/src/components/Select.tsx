import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface SelectOption<T extends string> { value: T; label: ReactNode; hint?: ReactNode; icon?: ReactNode; disabled?: boolean; searchText?: string }
export interface SelectGroup<T extends string> { label: string; options: SelectOption<T>[] }

/** 自绘下拉：按钮 + Portal 弹层，支持分组、键盘、随主题 */
export function Select<T extends string>({ value, onChange, options, groups, placeholder = "请选择…", disabled, size, className = "", renderValue }: {
  value: T | ""; onChange: (v: T) => void;
  options?: SelectOption<T>[]; groups?: SelectGroup<T>[];
  placeholder?: string; disabled?: boolean; size?: "sm"; className?: string;
  renderValue?: (o: SelectOption<T>) => ReactNode;
}) {
  const flat = useMemo(() => (groups ? groups.flatMap((g) => g.options) : options ?? []), [groups, options]);
  const current = flat.find((o) => o.value === value) ?? null;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<number>(-1);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; up: boolean } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const id = useId();

  const place = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const maxH = 320;
    const spaceBelow = window.innerHeight - r.bottom;
    const up = spaceBelow < Math.min(maxH, flat.length * 36 + 16) && r.top > spaceBelow;
    setPos({ top: up ? r.top - 6 : r.bottom + 6, left: r.left, width: Math.max(r.width, 200), up });
  };
  useLayoutEffect(() => { if (open) place(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open]);
  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, flat.findIndex((o) => o.value === value)));
    const onDoc = (e: MouseEvent) => {
      if (btnRef.current?.contains(e.target as Node) || listRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onScroll = (e: Event) => { if (listRef.current?.contains(e.target as Node)) return; setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => { document.removeEventListener("mousedown", onDoc); window.removeEventListener("scroll", onScroll, true); window.removeEventListener("resize", onScroll); };
  }, [open, flat, value]);
  useEffect(() => {
    if (!open || active < 0) return;
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const commit = (o: SelectOption<T>) => { if (o.disabled) return; onChange(o.value); setOpen(false); btnRef.current?.focus(); };
  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); setOpen(true); }
      return;
    }
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(flat.length - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(flat.length - 1); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (flat[active]) commit(flat[active]); }
    else if (e.key.length === 1) {
      const q = e.key.toLowerCase();
      const start = active + 1;
      for (let k = 0; k < flat.length; k++) {
        const o = flat[(start + k) % flat.length];
        const text = (o.searchText ?? (typeof o.label === "string" ? o.label : "")).toLowerCase();
        if (text.startsWith(q)) { setActive((start + k) % flat.length); break; }
      }
    }
  };

  let idx = -1;
  const renderOption = (o: SelectOption<T>) => {
    idx++;
    const i = idx;
    return (
      <div
        key={o.value}
        role="option"
        aria-selected={o.value === value}
        data-idx={i}
        className={`sel-opt ${o.value === value ? "selected" : ""} ${i === active ? "active" : ""} ${o.disabled ? "disabled" : ""}`}
        onMouseEnter={() => setActive(i)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => commit(o)}
      >
        {o.icon && <span className="sel-icon">{o.icon}</span>}
        <span className="sel-label">{o.label}</span>
        {o.hint && <span className="sel-hint">{o.hint}</span>}
        {o.value === value && <span className="sel-check">✓</span>}
      </div>
    );
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`sel ${size ?? ""} ${open ? "open" : ""} ${className}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={onKey}
      >
        {current ? (
          <span className="sel-value">{current.icon && <span className="sel-icon">{current.icon}</span>}{renderValue ? renderValue(current) : current.label}</span>
        ) : (
          <span className="sel-value placeholder">{placeholder}</span>
        )}
        <svg className="sel-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && pos && createPortal(
        <div
          ref={listRef}
          id={id}
          role="listbox"
          className={`sel-pop ${pos.up ? "up" : ""}`}
          style={{ top: pos.up ? undefined : pos.top, bottom: pos.up ? window.innerHeight - pos.top : undefined, left: pos.left, width: pos.width }}
          onKeyDown={onKey}
        >
          {groups
            ? groups.map((g) => (
                <div key={g.label} className="sel-group">
                  <div className="sel-group-label">{g.label}</div>
                  {g.options.map(renderOption)}
                </div>
              ))
            : (options ?? []).map(renderOption)}
        </div>,
        document.body,
      )}
    </>
  );
}
