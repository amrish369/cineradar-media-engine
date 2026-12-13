import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { qualityBucket } from "./movie-catalog";
import { detectUploadQuality, detectionLabel } from "./quality-detect";

type Row = {
  id: number;
  title: string;
  quality: string | null;
  file_size: number | null;
  runtime: number | null;
};

/**
 * Fill quality for saved files that have none (they show as "Other quality").
 * Uses the name tag, then size ÷ TMDB runtime. Size-only guesses are skipped here —
 * they stay in the "needs manual" count so a weak guess never overwrites nothing silently.
 * dryRun=true only reports; apply writes one batch and returns the cursor for the next.
 */
export async function redetectMissingQuality(opts: {
  afterId: number;
  batch: number;
  apply: boolean;
}) {
  const { data, error } = await supabaseAdmin
    .from("movies")
    .select("id,title,quality,file_size,runtime")
    .gt("id", opts.afterId)
    .order("id", { ascending: true })
    .limit(opts.batch);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as Row[];
  const changes: { id: number; title: string; from: string | null; to: string; how: string }[] = [];
  let manual = 0;
  for (const row of rows) {
    if (qualityBucket(row) !== "Other") continue;
    const det = detectUploadQuality({
      fileSize: row.file_size,
      name: row.title,
      runtimeMinutes: row.runtime,
    });
    if (!det.quality || det.source === "size") {
      manual++;
      continue;
    }
    changes.push({
      id: row.id,
      title: row.title,
      from: row.quality,
      to: det.quality,
      how: detectionLabel(det),
    });
  }
  if (opts.apply) {
    for (const c of changes) {
      const { error: upErr } = await supabaseAdmin
        .from("movies")
        .update({ quality: c.to })
        .eq("id", c.id);
      if (upErr) throw new Error(upErr.message);
    }
  }
  return {
    scanned: rows.length,
    lastId: rows.length ? rows[rows.length - 1].id : opts.afterId,
    done: rows.length < opts.batch,
    changes,
    manual,
  };
}
