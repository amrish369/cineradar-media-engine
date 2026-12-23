import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** All bot code as one string, for tests that check how handlers are wired. */
export function readBotSource(): string {
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const files = (readdirSync(dir, { recursive: true }) as string[])
    .filter((name) => name.endsWith(".server.ts"))
    .sort();
  return files.map((name) => readFileSync(`${dir}/${name}`, "utf8")).join("\n");
}

/** Handler registration calls in the order the bot runs them. */
export function readBotOrder(): string[] {
  const src = readFileSync(new URL("../bot.server.ts", import.meta.url), "utf8");
  return [...src.matchAll(/^ {2}(register\w+)\(bot/gm)].map((m) => m[1]);
}
