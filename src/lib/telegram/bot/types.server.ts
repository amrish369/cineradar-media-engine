import type { Context, Filter } from "grammy";
import { updateMovie, getActiveConvo } from "@/lib/telegram/db.server";

export type BotApi = Context["api"];

export type FileSendOpts = Parameters<BotApi["sendVideo"]>[2];

export type MoviePatch = Parameters<typeof updateMovie>[1];

export type MessageCtx = Filter<Context, "message">;

export type ActiveConvoPromise = ReturnType<typeof getActiveConvo>;

export type NoteWaitRow = { data: unknown; expires_at: string };

export type CallbackCtx = Filter<Context, "callback_query:data">;
