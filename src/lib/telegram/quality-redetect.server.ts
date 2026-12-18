import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { qualityBucket } from "./movie-catalog";
import { qualityFromSizeOnly } from "./quality-detect";

type Row = {
  id: number;
  title: string;
  quality: string | null;
  file_size: number | null;
  runtime: number | null;
};

/**
 * Bring saved files in line with the size table (≤450 MB 360p, ≤850 MB 480p, ≤1800 MB 720p,
 * ≤2800 MB 1080p, above 4K), movies and series alike. Files without a saved size cannot be
 * judged; those still without a quality are counted as "manual". dryRun=true only reports; apply writes one batch and
 * returns the cursor for the next.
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
    const to = qualityFromSizeOnly(row.file_size);
    if (!to) {
      if (qualityBucket(row) === "Other") manual++;
      continue;
    }
    if (qualityBucket({ quality: row.quality, title: "" }) === to) continue;
    changes.push({ id: row.id, title: row.title, from: row.quality, to, how: "file size se" });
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
