import type { Message } from "grammy/types";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getSettings } from "./settings.server";
import { parseCaption, humanSize } from "./caption.server";
import { detectUploadQuality } from "./quality-detect";
import { tmdbVerify } from "./tmdb.server";
import { withSeriesTag } from "./smart-parse.server";
import { buildSearchText, generateAliases } from "./search.server";

export interface IndexResult {
  status: "skipped" | "inserted" | "updated" | "error";
  reason?: string;
  id?: number;
  title?: string;
  quality?: string | null;
  size?: string | null;
}

/** The parts of a storage-channel post that indexing reads (real posts and forwarded copies). */
export type ChannelPost = Pick<Message, "message_id" | "caption" | "video" | "document"> & {
  chat?: { id: number };
};

function extractFile(msg: ChannelPost | null | undefined): {
  file_id: string;
  file_size: number | null;
  file_kind: "video" | "document";
  file_name: string | null;
  width?: number | null;
  height?: number | null;
  duration?: number | null;
} | null {
  if (msg?.video) {
    return {
      file_id: msg.video.file_id,
      file_size: msg.video.file_size ?? null,
      file_kind: "video",
      file_name: msg.video.file_name ?? null,
      width: msg.video.width ?? null,
      height: msg.video.height ?? null,
      duration: msg.video.duration ?? null,
    };
  }
  if (msg?.document) {
    return {
      file_id: msg.document.file_id,
      file_size: msg.document.file_size ?? null,
      file_kind: "document",
      file_name: msg.document.file_name ?? null,
    };
  }
  return null;
}

/**
 * Index (or refresh) one storage-channel post as a movie row.
 * Only runs for the configured storage channel and when auto-index is ON.
 */
export async function indexChannelPost(
  msg: ChannelPost,
  isEdit = false,
  force = false,
): Promise<IndexResult> {
  const s = await getSettings();
  if (!s.auto_index && !force) return { status: "skipped", reason: "auto-index off" };

  const chatId = Number(msg?.chat?.id);
  if (!Number.isFinite(chatId) || chatId !== Number(s.storage_channel_id)) {
    return { status: "skipped", reason: "not storage channel" };
  }

  const file = extractFile(msg);
  if (!file) return { status: "skipped", reason: "no video/document" };

  // Caption sirf promo ho to file ka asli naam use karo
  let parsed = parseCaption((msg.caption || "").toString());
  if ((!parsed.name || parsed.name.split(/\s+/).length > 7) && file.file_name) {
    const fromFile = parseCaption(file.file_name);
    if (fromFile.name)
      parsed = {
        ...fromFile,
        year: fromFile.year ?? parsed.year,
        language: parsed.language ?? fromFile.language,
        quality: parsed.quality ?? fromFile.quality,
      };
  }
  if (!parsed.name || parsed.name.length < 2) {
    return { status: "skipped", reason: "no usable title in caption/filename" };
  }

  // Duplicate guards -------------------------------------------------
  const { data: byMessage } = await supabaseAdmin
    .from("movies")
    .select("id")
    .eq("storage_chat_id", chatId)
    .eq("storage_message_id", msg.message_id)
    .maybeSingle();

  if (!isEdit && !byMessage) {
    const { data: byFile } = await supabaseAdmin
      .from("movies")
      .select("id")
      .eq("file_id", file.file_id)
      .maybeSingle();
    if (byFile) return { status: "skipped", reason: "file already indexed", id: byFile.id };
  }

  // TMDB verification (best effort)
  let verified: Awaited<ReturnType<typeof tmdbVerify>> = null;
  try {
    verified = await tmdbVerify(parsed.name, parsed.year);
  } catch (e) {
    console.error("[autoindex] tmdbVerify", (e as Error).message);
  }

  // Quality: real video resolution → name tag → size ÷ runtime (Telegram duration or TMDB runtime).
  const quality = detectUploadQuality({
    width: file.width,
    height: file.height,
    duration: file.duration,
    fileSize: file.file_size,
    name: [msg.caption || "", file.file_name || ""].join(" ").trim(),
    runtimeMinutes: verified?.runtime ?? null,
  }).quality;

  const title = verified?.title ? withSeriesTag(verified.title, parsed.name) : parsed.name;
  const year = verified?.year ?? parsed.year ?? null;
  const language = parsed.language ?? verified?.language ?? null;
  const aliases = generateAliases(title, verified?.original_title || null);
  const search_text = buildSearchText({
    title,
    original_title: verified?.original_title || null,
    overview: verified?.overview || null,
    genres: verified?.genres || null,
    aliases,
  });

  const row = {
    title,
    file_id: file.file_id,
    file_kind: file.file_kind,
    file_size: file.file_size,
    year,
    language,
    quality,
    storage_chat_id: chatId,
    storage_message_id: msg.message_id,
    tmdb_id: verified?.tmdb_id ?? null,
    imdb_id: verified?.imdb_id ?? null,
    original_title: verified?.original_title ?? null,
    poster_url: verified?.poster_url ?? null,
    backdrop_url: verified?.backdrop_url ?? null,
    overview: verified?.overview ?? null,
    genres: verified?.genres ?? null,
    runtime: verified?.runtime ?? null,
    media_type: verified?.media_type ?? null,
    aliases,
    search_text,
    tmdb_verified: !!verified,
    auto_indexed: true,
  };

  // Existing row for this exact post → update it.
  let targetId: number | null = byMessage?.id ?? null;

  if (targetId === null) {
    // Same title+year+quality already present → refresh instead of duplicating.
    let q = supabaseAdmin.from("movies").select("id").eq("title", title);
    q = year === null ? q.is("year", null) : q.eq("year", year);
    q = quality === null ? q.is("quality", null) : q.eq("quality", quality);
    const { data: sameTitle } = await q.limit(1).maybeSingle();
    if (sameTitle) targetId = sameTitle.id;
  }

  if (targetId !== null) {
    const { error } = await supabaseAdmin.from("movies").update(row).eq("id", targetId);
    if (error) return { status: "error", reason: error.message };
    return {
      status: "updated",
      id: targetId,
      title,
      quality: quality ?? null,
      size: humanSize(file.file_size),
    };
  }

  const { data: inserted, error } = await supabaseAdmin
    .from("movies")
    .insert(row)
    .select("id")
    .single();
  if (error) return { status: "error", reason: error.message };

  return {
    status: "inserted",
    id: inserted.id,
    title,
    quality: quality ?? null,
    size: humanSize(file.file_size),
  };
}

export async function recentAutoIndexed(limit = 20) {
  const { data } = await supabaseAdmin
    .from("movies")
    .select("id,title,year,language,quality,file_size,tmdb_verified,created_at")
    .eq("auto_indexed", true)
    .order("id", { ascending: false })
    .limit(limit);
  return (data ?? []).map((m) => ({ ...m, size: humanSize(m.file_size) }));
}
