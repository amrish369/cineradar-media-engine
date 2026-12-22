/**
 * Background work for the Telegram webhook.
 *
 * Stats / bookkeeping writes (auto-delete queue, user tracking, membership
 * stats) don't change what the user sees, so they shouldn't hold up the reply.
 * `defer()` starts them right away without waiting, and the webhook route calls
 * `flushDeferred()` after the update is handled so the request stays alive
 * until they finish (Cloudflare would otherwise drop them).
 *
 * Never defer a check that decides access (ban, force-join): those stay awaited.
 */

const pending = new Set<Promise<unknown>>();

export function defer(
  label: string,
  work: PromiseLike<unknown> | (() => PromiseLike<unknown>),
): void {
  let p: PromiseLike<unknown>;
  try {
    p = typeof work === "function" ? work() : work;
  } catch (e) {
    console.error(`[deferred] ${label}`, (e as Error).message);
    return;
  }
  const tracked: Promise<unknown> = Promise.resolve(p)
    .catch((e) => console.error(`[deferred] ${label}`, (e as Error)?.message ?? e))
    .finally(() => pending.delete(tracked));
  pending.add(tracked);
}

/** Wait for every deferred task started so far (including ones they start). */
export async function flushDeferred(maxRounds = 5): Promise<void> {
  for (let i = 0; i < maxRounds && pending.size > 0; i++) {
    await Promise.allSettled([...pending]);
  }
}

export function pendingDeferredCount(): number {
  return pending.size;
}
