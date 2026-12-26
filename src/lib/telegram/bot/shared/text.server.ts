export function sanitize(s: string | undefined): string {
  if (typeof s !== "string") return "";
  return s.replace(/[<>]/g, "").trim().slice(0, 200);
}

/**
 * Escape for parse_mode "Markdown" (legacy) — the mode the bot uses almost everywhere.
 * Legacy Markdown only treats _ * ` [ as special; escaping anything else (like "-", ".",
 * "(") made Telegram show stray backslashes, e.g. "Spider\-Man".
 */
export function escapeMarkdown(t: string | undefined): string {
  if (typeof t !== "string") return "";
  return t.replace(/([_*`[])/g, "\\$1");
}

/** Escape for parse_mode "MarkdownV2" only. */
export function escapeMarkdownV2(t: string | undefined): string {
  if (typeof t !== "string") return "";
  return t.replace(/([_*[\]()~`>#+\-=|{}.!])/g, "\\$1");
}

export function fmtSize(bytes: number | null | undefined): string {
  if (!bytes) return "";
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${Math.round(mb)} MB`;
}
