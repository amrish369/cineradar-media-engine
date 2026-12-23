/**
 * Chats currently sending "permanent" messages (skip auto-delete).
 * Permanent (never auto-deleted):
 *   - request auto-delivery files + request status updates sent to the user
 *   - admin → user messages (/dm, /reply, /convo, custom reply)
 *   - request details sent to admins (new request, notes, /pending, convo relay)
 *   - promotions posted to groups (/promote, /promotion)
 *   - broadcasts (sent outside grammY, so the transformer never queues them)
 * Everything else, including normal search downloads, is auto-deleted.
 */
export const keepChats = new Map<number, number>();

export async function keepMsg<T>(chatId: number | string, fn: () => Promise<T>): Promise<T> {
  const id = Number(chatId);
  keepChats.set(id, (keepChats.get(id) || 0) + 1);
  try {
    return await fn();
  } finally {
    const n = (keepChats.get(id) || 1) - 1;
    if (n <= 0) keepChats.delete(id);
    else keepChats.set(id, n);
  }
}
