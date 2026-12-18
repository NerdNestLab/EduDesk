import { useEffect, useState } from "react";
import { useUI } from "@/core/state/ui";

const mq = () => window.matchMedia("(prefers-color-scheme: light)");

/** The theme actually applied, resolving "system" against the OS preference. */
export function useResolvedTheme(): "dark" | "light" {
  const pref = useUI((s) => s.theme);
  const [systemLight, setSystemLight] = useState(() => mq().matches);
  useEffect(() => {
    const m = mq();
    const on = () => setSystemLight(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  if (pref === "system") return systemLight ? "light" : "dark";
  return pref;
}

/** Applies the resolved theme and density to <html>. Mount once. */
export function useApplyTheme() {
  const theme = useResolvedTheme();
  const density = useUI((s) => s.density);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.density = density;
  }, [theme, density]);
}
