import type { Context } from "grammy";

export async function tempReply(
  ctx: Context,
  text: string,
  opts: Parameters<Context["reply"]>[1] = {},
) {
  const msg = await ctx.reply(text, opts).catch((e) => {
    console.error("[tempReply]", (e as Error).message);
    return null;
  });
  // Outgoing messages are auto-queued by the global API transformer in createBot().
  return msg;
}

export async function tempPhoto(
  ctx: Context,
  photo: string,
  opts: Parameters<Context["replyWithPhoto"]>[1] = {},
) {
  const msg = await ctx.replyWithPhoto(photo, opts).catch((e) => {
    console.error("[tempPhoto]", (e as Error).message);
    return null;
  });
  return msg;
}
