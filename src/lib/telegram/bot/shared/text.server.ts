export function sanitize(s: string | undefined): string {
  if (typeof s !== "string") return "";
  return s.replace(/[<>]/g, "").trim().slice(0, 200);
}

export function escapeMarkdown(t: string | undefined): string {
  if (typeof t !== "string") return "";
  return t.replace(/([_*[\]()~`>#+\-=|{}.!])/g, "\\$1");
}

export function fmtSize(bytes: number | null | undefined): string {
  if (!bytes) return "";
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${Math.round(mb)} MB`;
}
