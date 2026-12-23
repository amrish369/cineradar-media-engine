import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readBotSource } from "./bot/read-source.testing";

// Auto-delete rules:
//  - normal downloads (search / season "send all") ARE auto-deleted
//  - request auto-deliveries, admin→user messages, admin request details and
//    promotions are wrapped in keepMsg() so they are NEVER auto-deleted
//  - broadcasts are sent via raw fetch, outside the grammY transformer
const src = readBotSource();
const block = (start: string, len = 2500) => {
  const i = src.indexOf(start);
  expect(i, start).toBeGreaterThan(-1);
  return src.slice(i, i + len);
};

describe("auto-delete: files that must be deleted", () => {
  it("normal search download (send_) is not kept", () => {
    const b = block("async function deliverMovieById", 3000);
    expect(b).not.toMatch(/keepMsg\([^)]*\)\s*=>\s*sendMovieFile/);
  });
  it("season send-all is not kept", () => {
    const b = block("async function deliverSeriesSeason", 4500);
    expect(b).not.toContain("keepMsg(");
  });
  it("transformer still queues file methods", () => {
    for (const m of ["copyMessage", "sendVideo", "sendDocument"]) expect(src).toContain(`"${m}"`);
    expect(src).toContain("!keepChats.has(chatId)");
  });
});

describe("auto-delete: messages that must stay", () => {
  it("request auto-deliveries are kept", () => {
    expect(block("async function onSeriesFileIndexed")).toMatch(
      /keepMsg\(userId, \(\) =>\s*sendMovieFile/,
    );
    expect(block("async function autoDeliverPending")).toMatch(
      /keepMsg\(req\.user_id, \(\) =>\s*sendMovieFile/,
    );
    expect(block("async function deliverUserPendingRequests")).toMatch(
      /keepMsg\(userId, \(\) =>\s*sendMovieFile/,
    );
    const rdi = block("async function handleRequestFulfill", 3500);
    expect(rdi).toMatch(/keepMsg\(req\.user_id, \(\) =>\s*sendMovieFile/);
    expect(rdi).toMatch(/keepMsg\(req\.user_id, \(\) =>\s*ctx\.api\.sendMessage/);
  });
  it("admin → user messages are kept", () => {
    expect(block('bot.command("dm"')).toContain("keepMsg(targetId");
    expect(block('bot.command("convo"')).toContain("keepMsg(targetId");
    expect(block('bot.command("reply"')).toContain("keepMsg(req.user_id");
    expect(block("async function handleRequestReply")).toContain("keepMsg(targetId");
    expect(src).toContain("keepMsg(active.target_user_id");
  });
  it("request details for admins are kept", () => {
    expect(block('bot.command("pending"')).toContain("keepMsg(ctx.chat!.id");
    expect(src).toContain("keepMsg(active.admin_id");
    expect((src.match(/keepMsg\(adminId/g) || []).length).toBeGreaterThanOrEqual(3);
  });
  it("promotions are kept", () => {
    expect(block('bot.command("promote"')).toContain("keepMsg(ch");
    expect(src).toContain("keepMsg(t, ");
  });
  it("broadcast never goes through the delete queue", () => {
    const b = readFileSync(new URL("./broadcast.server.ts", import.meta.url), "utf8");
    expect(b).not.toContain("enqueueDelete");
  });
});
