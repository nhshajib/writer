// Request parsing for the admin dashboard API (functions/admin).

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLAN_FILTERS = new Set(["all", "paying", "free", "trial", "pro", "day_pass", "past_due", "canceled"]);
const ACTIVE_FILTERS = new Set(["any", "today", "7d", "30d", "inactive30", "never_session"]);
const SORTS = new Set(["joined", "last_seen", "words", "sessions"]);
export const SESSION_FILTERS = new Set(["active", "attention", "failed", "completed", "all"]);

export function adminRouteParts(url: string): string[] {
  const segments = new URL(url).pathname.split("/").filter(Boolean);
  const index = segments.indexOf("admin");
  return index === -1 ? [] : segments.slice(index + 1);
}

/** Reads list filters, falling back to safe defaults for anything unexpected. */
export function userListParams(search: URLSearchParams) {
  const pick = (name: string, allowed: Set<string>, fallback: string) => {
    const value = search.get(name) ?? fallback;
    return allowed.has(value) ? value : fallback;
  };
  const size = Math.min(200, Math.max(1, Number(search.get("size")) || 50));
  const page = Math.max(0, Math.floor(Number(search.get("page")) || 0));
  return {
    q: (search.get("q") ?? "").trim().slice(0, 200) || null,
    plan_filter: pick("plan", PLAN_FILTERS, "all"),
    active_filter: pick("active", ACTIVE_FILTERS, "any"),
    sort_by: pick("sort", SORTS, "joined"),
    lim: size,
    off: page * size,
  };
}
