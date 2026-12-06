/* eslint-disable @typescript-eslint/no-explicit-any -- new audit tables and Telegram API payloads are untyped JSON */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { normalizeSeriesName, parseSeriesCatalogFile } from "./smart-parse.server";
import { applyPatchFields, FIX_COLUMNS, planFor, type FixRow } from "./series-fix.server";
import { SERIES_OR_FILTER } from "./series-catalog.server";
import { activeBotToken, checkFileId, probeStorageMessage } from "./telegram-file.server";
import {
  decideVerdict,
  findDuplicates,
  fillsReuploadSlot,
  type AuditStatus,
  type DuplicateCandidate,
  type SlotRef,
} from "./series-audit";

// New tables are not in the generated Supabase types until the migration is applied.
const db = supabaseAdmin as any;

/** Cloudflare Workers allow ~50 subrequests per call: each row costs up to 3 Telegram calls. */
export const AUDIT_BATCH = 10;
/** Stop a batch early (and resume from the last finished row) once this many calls are spent. */
const SUBREQUEST_BUDGET = 38;
const AUDIT_COLUMNS = `${FIX_COLUMNS},search_text,file_id,file_kind,file_size,storage_chat_id,storage_message_id,audit_status,created_at`;

type AuditRow = FixRow & {
  file_id: string | null;
  file_kind: string | null;
  file_size: number | null;
  storage_chat_id: number | null;
  storage_message_id: number | null;
  audit_status?: string | null;
};

export interface AuditCounts {
  checked: number;
  verified: number;
  duplicate: number;
  unverified: number;
  invalid: number;
  repaired: number;
  metadata_fixed: number;
  skipped_movies: number;
  reupload_added: number;
}

const EMPTY_COUNTS: AuditCounts = {
  checked: 0,
  verified: 0,
  duplicate: 0,
  unverified: 0,
  invalid: 0,
  repaired: 0,
  metadata_fixed: 0,
  skipped_movies: 0,
  reupload_added: 0,
};

export const MIGRATION_HINT =
  "Database migration abhi nahi chali. Supabase SQL editor mein supabase/migrations/20261205180000_series_audit_reupload.sql chalao, phir dobara try karo.";

export async function auditTablesReady(): Promise<boolean> {
  const { error } = await db.from("series_audit_runs").select("id").limit(1);
  if (error) return false;
  const { error: colError } = await db.from("movies").select("audit_status").limit(1);
  return !colError;
}

async function requireTables() {
  if (!(await auditTablesReady())) throw new Error(MIGRATION_HINT);
}

function fileRef(row: AuditRow) {
  return {
    file_id: row.file_id,
    file_kind: row.file_kind,
    file_size: row.file_size,
    storage_chat_id: row.storage_chat_id,
    storage_message_id: row.storage_message_id,
  };
}

export function slotOf(row: {
  title: string;
  year?: number | null;
  media_type?: string | null;
  type?: string | null;
  id: number;
  quality?: string | null;
  language?: string | null;
}): (SlotRef & { title: string }) | null {
  const entry = parseSeriesCatalogFile(row as any);
  if (!entry) return null;
  return {
    title: entry.title,
    series_key: normalizeSeriesName(entry.title),
    season: entry.season,
    episode_start: entry.episode_start,
    episode_end: entry.episode_end,
    combined: entry.combined,
    quality: row.quality ?? null,
    language: row.language ?? null,
  };
}

// ─── Runs ───────────────────────────────────────────────────

export async function startAuditRun(dryRun: boolean, email: string | null) {
  await requireTables();
  const { data: running } = await db
    .from("series_audit_runs")
    .select("*")
    .eq("status", "running")
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (running) return running;
  const { data, error } = await db
    .from("series_audit_runs")
    .insert({ dry_run: dryRun, started_by: email, counts: EMPTY_COUNTS })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function stopAuditRun(runId: number) {
  await db
    .from("series_audit_runs")
    .update({ status: "stopped", finished_at: new Date().toISOString() })
    .eq("id", runId)
    .eq("status", "running");
}

export async function latestRuns(limit = 10) {
  if (!(await auditTablesReady())) return { ready: false, runs: [] };
  const { data } = await db
    .from("series_audit_runs")
    .select("*")
    .order("id", { ascending: false })
    .limit(limit);
  return { ready: true, runs: data ?? [] };
}

async function previousFailCounts(runId: number, ids: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (!ids.length) return out;
  const { data } = await db
    .from("series_audit")
    .select("movie_id,fail_count,run_id,checked_at")
    .in("movie_id", ids)
    .neq("run_id", runId)
    .order("checked_at", { ascending: false })
    .limit(ids.length * 3);
  for (const r of (data ?? []) as Array<{ movie_id: number; fail_count: number }>) {
    if (!out.has(r.movie_id)) out.set(r.movie_id, r.fail_count ?? 0);
  }
  return out;
}

/** Audit the next slice of web-series records. Movies are skipped and never written. */
export async function runAuditBatch(runId: number, email: string | null, batchSize = AUDIT_BATCH) {
  await requireTables();
  const { data: run, error: runError } = await db
    .from("series_audit_runs")
    .select("*")
    .eq("id", runId)
    .maybeSingle();
  if (runError || !run) throw new Error("Audit run nahi mila");
  if (run.status !== "running") return { run, done: true };

  const { data: rowsData, error } = await supabaseAdmin
    .from("movies")
    .select(AUDIT_COLUMNS)
    .or(SERIES_OR_FILTER)
    .gt("id", run.cursor_id)
    .order("id", { ascending: true })
    .limit(batchSize);
  if (error) throw new Error(error.message);
  const rows = (rowsData ?? []) as unknown as AuditRow[];

  if (!rows.length) {
    const finished = await finishRun(run, email);
    return { run: finished, done: true };
  }

  const token = await activeBotToken();
  const fails = await previousFailCounts(
    runId,
    rows.map((r) => r.id),
  );
  const counts: AuditCounts = { ...EMPTY_COUNTS, ...(run.counts || {}) };
  const auditRows: Record<string, unknown>[] = [];
  const statusUpdates = new Map<string, number[]>();
  const siblingCache = new Map<string, number[] | null>();
  const budget = { left: 5 };
  const backupBatch = `audit-${runId}`;

  // Rough count of network calls made so far in this invocation (run, rows, fails, token).
  let spent = 4;
  let lastDone = run.cursor_id as number;
  for (const row of rows) {
    // Worst case for one row: sibling lookup, 2 metadata writes, 3 Telegram calls, 2 repair writes, 2 re-upload calls.
    if (lastDone !== run.cursor_id && spent + 10 > SUBREQUEST_BUDGET) break;
    const before = budget.left;
    const plan = await planFor(row, siblingCache, budget);
    spent += before - budget.left;
    if (plan.action === "skip") {
      counts.skipped_movies++;
      lastDone = row.id;
      continue;
    }
    const issues: string[] = [];
    if (plan.action === "fix" && plan.patch) {
      const fields = Object.keys(plan.patch);
      if (run.dry_run) {
        counts.metadata_fixed++;
        issues.push(`metadata will be normalized on Apply (${fields.join(", ")})`);
      } else {
        // Apply mode repairs title/season/episode/quality/language tags in place, after a backup.
        const update = applyPatchFields(row, plan.patch);
        spent += 2;
        await backupRows(
          backupBatch,
          [row as unknown as Record<string, unknown>],
          "update",
          email,
          Object.keys(update),
        );
        const { error: fixErr } = await supabaseAdmin
          .from("movies")
          .update(update as any)
          .eq("id", row.id);
        if (fixErr) {
          issues.push(`metadata fix failed: ${fixErr.message}`.slice(0, 200));
        } else {
          Object.assign(row, plan.patch);
          counts.metadata_fixed++;
          issues.push(`metadata normalized (${fields.join(", ")})`);
        }
      }
    }
    const slot = slotOf(row);
    if (plan.action === "manual" && plan.reason) issues.push(plan.reason);
    if (!row.tmdb_id) issues.push("TMDB id missing");
    const placeable = plan.action !== "manual" && !!slot;

    const file = await checkFileId(token, row.file_id);
    spent++;
    let storage: Awaited<ReturnType<typeof probeStorageMessage>> | null = null;
    const hasStorageRef = !!(row.storage_chat_id && row.storage_message_id);
    if (file.check !== "ok" && hasStorageRef) {
      storage = await probeStorageMessage(token, row.storage_chat_id!, row.storage_message_id!);
      spent += 2;
    }
    if (file.check !== "ok" && file.error) issues.push(`getFile: ${file.error}`.slice(0, 200));
    if (storage && storage.check !== "ok" && storage.error)
      issues.push(`storage: ${storage.error}`.slice(0, 200));

    const verdict = decideVerdict({
      fileCheck: file.check,
      storageCheck: storage ? storage.check : null,
      hasStorageRef,
      placeable,
      metadataIssues: issues,
      previousFailCount: fails.get(row.id) ?? 0,
    });

    if (!run.dry_run && verdict.repairFromStorage && storage?.fileId) {
      spent += 2;
      await backupRows(backupBatch, [row as unknown as Record<string, unknown>], "update", email, [
        "file_id",
        "file_kind",
        "file_size",
        "audit_status",
      ]);
      const { error: upErr } = await supabaseAdmin
        .from("movies")
        .update({
          file_id: storage.fileId,
          file_kind: storage.fileKind ?? row.file_kind,
          ...(row.file_size ? {} : { file_size: storage.fileSize }),
        } as any)
        .eq("id", row.id);
      if (!upErr) counts.repaired++;
    } else if (run.dry_run && verdict.repairFromStorage) {
      counts.repaired++;
    }

    counts.checked++;
    counts[verdict.status]++;
    auditRows.push({
      run_id: runId,
      movie_id: row.id,
      status: verdict.status,
      reasons: verdict.reasons,
      series_title: slot?.title ?? null,
      series_key: slot?.series_key ?? null,
      season: slot?.season ?? null,
      episode_start: slot?.episode_start ?? null,
      episode_end: slot?.episode_end ?? null,
      combined: slot?.combined ?? false,
      quality: row.quality,
      language: row.language,
      tmdb_id: row.tmdb_id,
      file_check: verdict.fileCheck,
      fail_count: verdict.failCount,
      file_ref: fileRef(row),
    });
    if (!run.dry_run) {
      const list = statusUpdates.get(verdict.status) || [];
      list.push(row.id);
      statusUpdates.set(verdict.status, list);
      if (verdict.status === "invalid" && slot) {
        spent += 2;
        if (await addReuploadItem(row, slot, verdict.reasons.join("; "))) counts.reupload_added++;
      }
    }
    lastDone = row.id;
  }

  if (auditRows.length) {
    const { error: insErr } = await db
      .from("series_audit")
      .upsert(auditRows, { onConflict: "run_id,movie_id" });
    if (insErr) throw new Error(insErr.message);
  }
  for (const [status, ids] of statusUpdates) {
    await supabaseAdmin
      .from("movies")
      .update({ audit_status: status } as any)
      .in("id", ids);
  }

  const cursor = lastDone;
  const { data: updated } = await db
    .from("series_audit_runs")
    .update({ cursor_id: cursor, counts })
    .eq("id", runId)
    .select()
    .single();
  return { run: updated ?? run, done: false };
}

/** Last phase of a run: flag duplicates across the whole series catalog, then close the run. */
async function finishRun(run: any, email: string | null) {
  const audits: Array<{
    movie_id: number;
    status: AuditStatus;
    series_key: string | null;
    season: number | null;
    episode_start: number | null;
    episode_end: number | null;
    combined: boolean;
    quality: string | null;
    language: string | null;
    file_ref: any;
  }> = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("series_audit")
      .select(
        "movie_id,status,series_key,season,episode_start,episode_end,combined,quality,language,file_ref",
      )
      .eq("run_id", run.id)
      .order("movie_id", { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    audits.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const candidates: DuplicateCandidate[] = audits
    .filter((a) => a.series_key)
    .map((a) => ({
      movie_id: a.movie_id,
      series_key: a.series_key!,
      season: a.season,
      episode_start: a.episode_start,
      episode_end: a.episode_end,
      combined: a.combined,
      quality: a.quality,
      language: a.language,
      file_size: a.file_ref?.file_size ?? null,
      file_id: a.file_ref?.file_id ?? null,
      status: a.status,
      archived: !!a.file_ref?.storage_message_id,
    }));
  const dups = findDuplicates(candidates);
  const counts: AuditCounts = { ...EMPTY_COUNTS, ...(run.counts || {}) };
  const byKeep = new Map<number, number[]>();
  const statusById = new Map(audits.map((a) => [a.movie_id, a.status]));
  for (const [dup, keep] of dups) {
    const list = byKeep.get(keep) || [];
    list.push(dup);
    byKeep.set(keep, list);
    const prev = statusById.get(dup);
    if (prev && prev !== "duplicate" && prev in counts) (counts as any)[prev]--;
    counts.duplicate++;
  }
  for (const [keep, ids] of byKeep) {
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      await db
        .from("series_audit")
        .update({ status: "duplicate", duplicate_of: keep })
        .eq("run_id", run.id)
        .in("movie_id", chunk);
      if (!run.dry_run)
        await supabaseAdmin
          .from("movies")
          .update({ audit_status: "duplicate" } as any)
          .in("id", chunk);
    }
  }
  const { data } = await db
    .from("series_audit_runs")
    .update({ status: "finished", finished_at: new Date().toISOString(), counts })
    .eq("id", run.id)
    .select()
    .single();
  if (email) {
    const { logActivity } = await import("@/lib/admin/admin.server");
    await logActivity(email, run.dry_run ? "series.audit.dryrun" : "series.audit.apply", {
      run_id: run.id,
      counts,
    });
  }
  return data ?? run;
}

export async function listAuditRecords(
  runId: number,
  status: string | null,
  offset: number,
  limit = 50,
) {
  await requireTables();
  let q = db
    .from("series_audit")
    .select("*", { count: "exact" })
    .eq("run_id", runId)
    .order("series_title", { ascending: true })
    .order("season")
    .order("episode_start")
    .range(offset, offset + limit - 1);
  if (status) q = q.eq("status", status);
  const { data, count, error } = await q;
  if (error) throw new Error(error.message);
  return { rows: data ?? [], total: count ?? 0 };
}

/** Full audit report for one run, for download. */
export async function exportAuditRun(runId: number, afterId = 0) {
  await requireTables();
  const { data, error } = await db
    .from("series_audit")
    .select("*")
    .eq("run_id", runId)
    .gt("id", afterId)
    .order("id")
    .limit(1000);
  if (error) throw new Error(error.message);
  return {
    rows: data ?? [],
    nextAfterId: data && data.length === 1000 ? data[data.length - 1].id : null,
  };
}

/** Raw web-series rows (every column) for an offline backup before cleanup. */
export async function exportSeriesRows(afterId = 0) {
  const { data, error } = await supabaseAdmin
    .from("movies")
    .select("*")
    .or(SERIES_OR_FILTER)
    .gt("id", afterId)
    .order("id")
    .limit(1000);
  if (error) throw new Error(error.message);
  return {
    rows: data ?? [],
    nextAfterId: data && data.length === 1000 ? (data[data.length - 1] as any).id : null,
  };
}

// ─── Backups, removal, rollback ─────────────────────────────

async function backupRows(
  batchId: string,
  rows: Record<string, unknown>[],
  action: "update" | "remove",
  email: string | null,
  fields?: string[],
) {
  if (!rows.length) return;
  const payload = rows.map((row) => ({
    batch_id: batchId,
    movie_id: row.id as number,
    action,
    row_data: fields
      ? Object.fromEntries([["id", row.id], ...fields.map((f) => [f, row[f] ?? null])])
      : row,
    created_by: email,
  }));
  const { error } = await db.from("movie_backups").insert(payload);
  if (error) throw new Error(`Backup failed, nothing changed: ${error.message}`);
}

/**
 * Delete confirmed-invalid web-series records after a full-row backup.
 * Only rows whose current audit_status is 'invalid' are touched; Telegram files are not deleted.
 */
export async function removeInvalidRecords(ids: number[], email: string | null) {
  await requireTables();
  const unique = [...new Set(ids)].slice(0, 200);
  const { data, error } = await supabaseAdmin
    .from("movies")
    .select("*")
    .in("id", unique)
    .eq("audit_status" as any, "invalid");
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as Record<string, unknown>[];
  if (!rows.length) return { removed: 0, skipped: unique.length, batchId: null };
  const batchId = `remove-${Date.now()}`;
  await backupRows(batchId, rows, "remove", email);
  const removeIds = rows.map((r) => r.id as number);
  const { error: delErr } = await supabaseAdmin
    .from("movies")
    .delete()
    .in("id", removeIds)
    .eq("audit_status" as any, "invalid");
  if (delErr) throw new Error(delErr.message);
  await db
    .from("series_reupload")
    .update({
      note: `original record removed (backup ${batchId})`,
      updated_at: new Date().toISOString(),
    })
    .in("movie_id", removeIds);
  const { logActivity } = await import("@/lib/admin/admin.server");
  await logActivity(email, "series.remove_invalid", { batch_id: batchId, ids: removeIds });
  return { removed: removeIds.length, skipped: unique.length - removeIds.length, batchId };
}

export async function listBackupBatches() {
  if (!(await auditTablesReady())) return [];
  const { data } = await db
    .from("movie_backups")
    .select("batch_id,action,created_at,created_by,restored_at")
    .order("id", { ascending: false })
    .limit(2000);
  const map = new Map<
    string,
    {
      batch_id: string;
      action: string;
      created_at: string;
      created_by: string | null;
      rows: number;
      restored: number;
    }
  >();
  for (const r of (data ?? []) as any[]) {
    const b = map.get(r.batch_id) || {
      batch_id: r.batch_id,
      action: r.action,
      created_at: r.created_at,
      created_by: r.created_by,
      rows: 0,
      restored: 0,
    };
    b.rows++;
    if (r.restored_at) b.restored++;
    map.set(r.batch_id, b);
  }
  return [...map.values()].slice(0, 30);
}

/** Restore every not-yet-restored snapshot in a backup batch. */
export async function rollbackBatch(batchId: string, email: string | null) {
  await requireTables();
  const { data, error } = await db
    .from("movie_backups")
    .select("*")
    .eq("batch_id", batchId)
    .is("restored_at", null)
    .order("id", { ascending: false });
  if (error) throw new Error(error.message);
  let restored = 0;
  const failed: number[] = [];
  for (const b of (data ?? []) as any[]) {
    const row = b.row_data as Record<string, unknown>;
    let ok: boolean;
    if (b.action === "remove") {
      const res = await supabaseAdmin.from("movies").upsert(row as any, { onConflict: "id" });
      ok = !res.error;
    } else {
      // A field snapshot can only be restored onto a row that still exists.
      const res = await supabaseAdmin
        .from("movies")
        .update(Object.fromEntries(Object.entries(row).filter(([k]) => k !== "id")) as any)
        .eq("id", b.movie_id)
        .select("id");
      ok = !res.error && (res.data?.length ?? 0) > 0;
    }
    if (!ok) {
      failed.push(b.movie_id);
      continue;
    }
    await db.from("movie_backups").update({ restored_at: new Date().toISOString() }).eq("id", b.id);
    restored++;
  }
  // Keep the re-upload list in step with what the rollback put back.
  const reuploadItem = /^reupload-(\d+)-/.exec(batchId);
  if (reuploadItem && restored > 0) {
    await db
      .from("series_reupload")
      .update({
        status: "uploaded",
        resolved_movie_id: null,
        note: `rolled back (backup ${batchId})`,
        updated_at: new Date().toISOString(),
      })
      .eq("id", Number(reuploadItem[1]))
      .eq("status", "resolved");
  } else if (batchId.startsWith("remove-") && restored > 0) {
    await db
      .from("series_reupload")
      .update({
        note: `original record restored (backup ${batchId})`,
        updated_at: new Date().toISOString(),
      })
      .in(
        "movie_id",
        ((data ?? []) as any[]).map((b) => b.movie_id).filter((id) => !failed.includes(id)),
      );
  }
  const { logActivity } = await import("@/lib/admin/admin.server");
  await logActivity(email, "series.rollback", { batch_id: batchId, restored, failed });
  return { restored, failed };
}

// ─── Re-upload list ─────────────────────────────────────────

async function addReuploadItem(
  row: AuditRow,
  slot: SlotRef & { title: string },
  reason: string,
): Promise<boolean> {
  const { data: open } = await db
    .from("series_reupload")
    .select("id")
    .eq("movie_id", row.id)
    .in("status", ["pending", "uploaded"])
    .limit(1);
  if (open && open.length) return false;
  const { error } = await db.from("series_reupload").insert({
    movie_id: row.id,
    series_title: slot.title,
    series_key: slot.series_key,
    season: slot.season,
    episode_start: slot.episode_start,
    episode_end: slot.episode_end,
    combined: slot.combined,
    quality: row.quality,
    language: row.language,
    reason: reason.slice(0, 500),
    file_ref: fileRef(row),
  });
  return !error;
}

export async function listReuploads(status: string | null, offset: number, limit = 50) {
  if (!(await auditTablesReady())) return { ready: false, rows: [], total: 0 };
  let q = db
    .from("series_reupload")
    .select("*", { count: "exact" })
    .order("series_title")
    .order("season")
    .order("episode_start")
    .range(offset, offset + limit - 1);
  if (status) q = q.eq("status", status);
  const { data, count, error } = await q;
  if (error) throw new Error(error.message);
  return { ready: true, rows: data ?? [], total: count ?? 0 };
}

/** Called after a series file is indexed: link it to any open re-upload slot it fills. */
export async function linkUploadToReupload(movie: {
  id: number;
  title: string;
  year?: number | null;
  media_type?: string | null;
  type?: string | null;
  quality?: string | null;
  language?: string | null;
}) {
  const slot = slotOf(movie);
  if (!slot || slot.season === null) return 0;
  const { data, error } = await db
    .from("series_reupload")
    .select("id,movie_id,series_key,season,episode_start,episode_end,combined")
    .eq("series_key", slot.series_key)
    .eq("season", slot.season)
    .eq("status", "pending")
    .limit(50);
  if (error || !data) return 0;
  let linked = 0;
  for (const item of data as any[]) {
    if (item.movie_id === movie.id || !fillsReuploadSlot(item, slot)) continue;
    const { error: upErr } = await db
      .from("series_reupload")
      .update({
        status: "uploaded",
        candidate_movie_id: movie.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id)
      .eq("status", "pending");
    if (!upErr) linked++;
  }
  return linked;
}

/** Look for already-indexed files that fill pending re-upload slots (uploads made before this feature). */
export async function scanReuploadCandidates() {
  await requireTables();
  const { data: items } = await db
    .from("series_reupload")
    .select("*")
    .eq("status", "pending")
    .limit(100);
  let linked = 0;
  const byTitle = new Map<string, any[]>();
  for (const item of (items ?? []) as any[]) {
    const list = byTitle.get(item.series_title) || [];
    list.push(item);
    byTitle.set(item.series_title, list);
  }
  for (const [title, list] of [...byTitle.entries()].slice(0, 30)) {
    const pattern = `${title.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const { data: rows } = await supabaseAdmin
      .from("movies")
      .select("id,title,year,media_type,type,quality,language,audit_status")
      .ilike("title", pattern)
      .limit(300);
    for (const item of list) {
      const match = ((rows ?? []) as any[]).find((r) => {
        if (r.id === item.movie_id || r.audit_status === "invalid") return false;
        const slot = slotOf(r);
        return !!slot && fillsReuploadSlot(item, slot);
      });
      if (!match) continue;
      await db
        .from("series_reupload")
        .update({
          status: "uploaded",
          candidate_movie_id: match.id,
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.id);
      linked++;
    }
  }
  return { linked };
}

/**
 * Verify the re-uploaded file, then move its file reference into the original record
 * (keeping the original id, links and metadata) and remove the now-duplicate new row.
 * Both rows are backed up first so the step can be rolled back.
 */
export async function finalizeReupload(itemId: number, email: string | null) {
  await requireTables();
  const { data: item } = await db
    .from("series_reupload")
    .select("*")
    .eq("id", itemId)
    .maybeSingle();
  if (!item) throw new Error("Re-upload item nahi mila");
  if (item.status !== "uploaded" || !item.candidate_movie_id)
    throw new Error("Is item ke liye abhi nayi file link nahi hui");

  const { data: candidate } = await supabaseAdmin
    .from("movies")
    .select("*")
    .eq("id", item.candidate_movie_id)
    .maybeSingle();
  if (!candidate) throw new Error("Nayi file database mein nahi mili");
  const token = await activeBotToken();
  const cand = candidate as any;
  let check = await checkFileId(token, cand.file_id);
  if (check.check !== "ok" && cand.storage_chat_id && cand.storage_message_id) {
    const s = await probeStorageMessage(token, cand.storage_chat_id, cand.storage_message_id);
    if (s.check === "ok") check = { check: "ok", error: null };
  }
  if (check.check !== "ok") throw new Error(`Nayi file verify nahi hui: ${check.error}`);

  const { data: original } = await supabaseAdmin
    .from("movies")
    .select("*")
    .eq("id", item.movie_id)
    .maybeSingle();
  const batchId = `reupload-${itemId}-${Date.now()}`;
  let resolvedId = cand.id as number;
  let candidateKept = false;
  if (original) {
    const orig = original as any;
    await backupRows(batchId, [orig], "update", email, [
      "file_id",
      "file_kind",
      "file_size",
      "storage_chat_id",
      "storage_message_id",
      "quality",
      "language",
      "audit_status",
    ]);
    await backupRows(batchId, [cand], "remove", email);
    const { error: upErr } = await supabaseAdmin
      .from("movies")
      .update({
        file_id: cand.file_id,
        file_kind: cand.file_kind,
        file_size: cand.file_size,
        storage_chat_id: cand.storage_chat_id,
        storage_message_id: cand.storage_message_id,
        // The new upload's own quality/language describe the file now behind this record.
        quality: cand.quality || orig.quality,
        language: cand.language || orig.language,
        audit_status: "verified",
      } as any)
      .eq("id", orig.id);
    if (upErr) throw new Error(upErr.message);
    const { error: delErr } = await supabaseAdmin.from("movies").delete().eq("id", cand.id);
    if (delErr) {
      console.error("[reupload] duplicate row not removed", cand.id, delErr.message);
      candidateKept = true;
      // The bot must not show the same file twice: hide the leftover row until an admin removes it.
      await supabaseAdmin
        .from("movies")
        .update({ audit_status: "duplicate" } as any)
        .eq("id", cand.id);
    }
    resolvedId = orig.id;
  } else {
    await supabaseAdmin
      .from("movies")
      .update({ audit_status: "verified" } as any)
      .eq("id", cand.id);
  }
  await db
    .from("series_reupload")
    .update({
      status: "resolved",
      resolved_movie_id: resolvedId,
      updated_at: new Date().toISOString(),
      note: original
        ? candidateKept
          ? `file moved into #${resolvedId}; #${cand.id} could not be removed and is hidden as duplicate (backup ${batchId})`
          : `file moved into #${resolvedId}, duplicate #${cand.id} removed (backup ${batchId})`
        : `new record #${resolvedId} kept`,
    })
    .eq("id", itemId);
  const { logActivity } = await import("@/lib/admin/admin.server");
  await logActivity(email, "series.reupload.resolve", {
    item: itemId,
    resolved_movie_id: resolvedId,
    candidate: cand.id,
    batch_id: batchId,
  });
  return { resolvedId, batchId };
}

export async function cancelReupload(itemId: number, email: string | null) {
  await requireTables();
  await db
    .from("series_reupload")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", itemId);
  const { logActivity } = await import("@/lib/admin/admin.server");
  await logActivity(email, "series.reupload.cancel", { item: itemId });
  return { ok: true };
}
