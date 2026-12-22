/** Pure helpers for the dashboard "Clean up now" action and cleanup schedules. */

export interface CleanupJob {
  name: string;
  schedule: string;
  active: boolean;
  last_run: string | null;
  last_status: string | null;
}

/** Total rows removed and the non-zero tables, largest first. */
export function cleanupSummary(removed: Record<string, unknown> | null | undefined): {
  total: number;
  tables: { name: string; rows: number }[];
} {
  const tables = Object.entries(removed ?? {})
    .map(([name, v]) => ({ name, rows: Number(v) || 0 }))
    .filter((t) => t.rows > 0)
    .sort((a, b) => b.rows - a.rows || a.name.localeCompare(b.name));
  return { total: tables.reduce((s, t) => s + t.rows, 0), tables };
}

/** Normalise the cleanup_status() RPC result. */
export function parseCleanupJobs(raw: unknown): CleanupJob[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((j): j is Record<string, unknown> => !!j && typeof j === "object")
    .map((j) => ({
      name: String(j.name ?? ""),
      schedule: String(j.schedule ?? ""),
      active: j.active !== false,
      last_run: j.last_run ? String(j.last_run) : null,
      last_status: j.last_status ? String(j.last_status) : null,
    }))
    .filter((j) => j.name);
}

/** A cleanup job is unhealthy if paused, its last run failed, or it hasn't run for 2+ days. */
export function cleanupJobOk(job: CleanupJob, now = Date.now()): boolean {
  if (!job.active) return false;
  if (job.last_status && job.last_status !== "succeeded" && job.last_status !== "running")
    return false;
  if (!job.last_run) return false;
  return now - new Date(job.last_run).getTime() < 2 * 24 * 3600 * 1000;
}
