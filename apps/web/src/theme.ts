import { useCallback, useEffect, useState } from "react";

export type Theme = "light" | "dark";
const KEY = "pvc-builder:theme";

function systemTheme(): Theme {
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function useTheme(): [Theme, () => void, boolean] {
  const [stored, setStored] = useState<Theme | null>(() => {
    const q = new URLSearchParams(location.search).get("theme");
    if (q === "light" || q === "dark") return q; // ?theme= 用于分享/截图时强制主题
    try { return (localStorage.getItem(KEY) as Theme | null) ?? null; } catch { return null; }
  });
  const [sys, setSys] = useState<Theme>(systemTheme);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const h = () => setSys(mq.matches ? "dark" : "light");
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, []);
  const theme = stored ?? sys;
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const toggle = useCallback(() => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setStored(next);
    try { localStorage.setItem(KEY, next); } catch { /* ignore */ }
  }, [theme]);
  return [theme, toggle, stored === null];
}
