/** "Use my usual settings" as the first button on phones. On unless turned off in Settings; kept in this browser. */
export const QUICK_START_KEY = "typewit.quickStart";

export function readQuickStart(): boolean {
  try { return localStorage.getItem(QUICK_START_KEY) !== "off"; } catch { return true; }
}

export function writeQuickStart(on: boolean) {
  try { localStorage.setItem(QUICK_START_KEY, on ? "on" : "off"); } catch { /* private mode: the default applies */ }
}
