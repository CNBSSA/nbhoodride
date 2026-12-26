/**
 * Where a page may send someone back to, when the address came from the URL.
 *
 * `/card-setup?return=…` and its like must only ever lead inside PG Ride.
 * A check for a leading "/" alone is not enough: a browser reads "/\host" and
 * "//host" as another site, and a tab, a line break or any control character
 * can hide the same thing. So: one leading slash, no backslash anywhere, no
 * control characters, and — parsed the way a browser parses it against a base
 * that is not ours — it must still be on that base. Anything else is "/".
 */
const BASE = "https://in-app.invalid";

export function safeInAppPath(raw: string | null | undefined, fallback = "/"): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 500) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return fallback;
  try {
    const u = new URL(raw, BASE);
    if (u.origin !== BASE) return fallback;
    return u.pathname + u.search + u.hash;
  } catch {
    return fallback;
  }
}
