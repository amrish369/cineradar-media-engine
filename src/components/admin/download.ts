/** Save JSON or CSV text as a file in the browser. */
export function downloadText(filename: string, text: string, type = "application/json") {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function toCsv(rows: Record<string, unknown>[], columns: string[]): string {
  const esc = (v: unknown) => {
    const s =
      v === null || v === undefined
        ? ""
        : Array.isArray(v)
          ? v.join("; ")
          : typeof v === "object"
            ? JSON.stringify(v)
            : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.join(","), ...rows.map((r) => columns.map((c) => esc(r[c])).join(","))].join(
    "\n",
  );
}

export function slotLabel(r: {
  season?: number | null;
  episode_start?: number | null;
  episode_end?: number | null;
  combined?: boolean;
}) {
  if (r.season === null || r.season === undefined) return "S?";
  const s = `S${String(r.season).padStart(2, "0")}`;
  if (r.episode_start === null || r.episode_start === undefined) return `${s} Combined`;
  const e = `E${String(r.episode_start).padStart(2, "0")}`;
  return r.episode_end && r.episode_end !== r.episode_start
    ? `${s}${e}-E${String(r.episode_end).padStart(2, "0")}`
    : `${s}${e}`;
}
