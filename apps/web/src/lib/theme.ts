import { useSyncExternalStore } from "react";

/**
 * Light or dark (Stage 17): follow the phone's setting, or choose one. The choice is kept per
 * device in localStorage (it's a display preference, like the phone's own). shadcn's dark
 * styles key off a .dark class on <html>.
 */
export type ThemeChoice = "system" | "light" | "dark";

const KEY = "pa.theme";
const system = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

export function themeChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export const isDark = (choice = themeChoice()) =>
  choice === "dark" || (choice === "system" && system.matches);

/** Puts the current choice on the page: the class, native controls, and the browser bar. */
export function applyTheme() {
  const choice = themeChoice();
  const dark = isDark(choice);
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.style.colorScheme = dark ? "dark" : "light";
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const forLight = meta.media.includes("light");
    // With a choice made, both tags carry its colour; otherwise each matches its own scheme.
    const darkColour = choice === "system" ? !forLight : dark;
    meta.content = darkColour ? "#0a0a0a" : "#ffffff";
  }
  for (const l of listeners) l();
}

export function setThemeChoice(choice: ThemeChoice) {
  try {
    if (choice === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {}
  applyTheme();
}

/** Call once at start-up: apply, and follow the phone when it switches. */
export function startTheme() {
  applyTheme();
  system.addEventListener("change", applyTheme);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useThemeChoice(): ThemeChoice {
  return useSyncExternalStore(subscribe, themeChoice);
}

export function useIsDark(): boolean {
  return useSyncExternalStore(subscribe, () => isDark());
}
