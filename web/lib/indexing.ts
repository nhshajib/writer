/** Hosting previews must never become search results, even with an inherited production override. */
export function allowIndexing(env: {
  VERCEL_ENV?: string; VERCEL?: string; NETLIFY?: string; CONTEXT?: string; NODE_ENV?: string;
  NEXT_PUBLIC_NOINDEX?: string; NEXT_PUBLIC_ALLOW_INDEXING?: string;
}): boolean {
  if (env.NEXT_PUBLIC_NOINDEX === "true" || env.NEXT_PUBLIC_ALLOW_INDEXING === "false") return false;
  // Vercel builds are test copies unless the production project opts in when typewit.com moves there
  // (NEXT_PUBLIC_ALLOW_INDEXING=true on Production only). Previews never index.
  if (env.VERCEL || env.VERCEL_ENV) return env.VERCEL_ENV === "production" && env.NEXT_PUBLIC_ALLOW_INDEXING === "true";
  if (env.CONTEXT) return env.CONTEXT === "production";
  return env.NODE_ENV !== "development";
}
