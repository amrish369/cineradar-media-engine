import type { MovieRow } from "@/lib/telegram/db.server";

export function movieBtnLabel(m: MovieRow): string {
  const parts: (string | number)[] = [m.title];
  if (m.year) parts.push(m.year);
  parts.push("|");
  parts.push(m.language || "N/A");
  parts.push("|");
  parts.push(m.quality || "N/A");
  return `⬇️ ${parts.join(" ")}`.slice(0, 60);
}

export function formatSize(bytes: number | null | undefined): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}

export function movieRowLabel(m: MovieRow): string {
  const size = formatSize(m.file_size);
  const bits = [m.title];
  if (m.year) bits.push(String(m.year));
  if (m.language) bits.push(m.language);
  if (m.quality) bits.push(m.quality);
  const label = bits.join(" ");
  const prefix = size ? `[${size}] ` : "";
  // Telegram button label max ~64 chars
  return (prefix + label).slice(0, 64);
}
