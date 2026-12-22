const required = (name: string, fallback?: string) => {
  const v = process.env[name] ?? fallback;
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
};

export const BOT_TOKEN = () => required("BOT_TOKEN");
export const TMDB_API_KEY = () => required("TMDB_API_KEY");
export const CHANNEL = () => process.env.CHANNEL || "@cinebotbackupgroup";
export const CHANNEL_USERNAME = () =>
  (process.env.CHANNEL || "@cinebotbackupgroup").replace("@", "");
// Backup / secondary group users can also join to pass force-join
export const BACKUP_CHANNEL = () => process.env.BACKUP_CHANNEL || "@cinebotbook";
export const BACKUP_CHANNEL_USERNAME = () =>
  (process.env.BACKUP_CHANNEL || "@cinebotbook").replace("@", "");
export const BOT_USERNAME = () => process.env.BOT_USERNAME || "cineradarai_bot";

export const ENV_ADMIN_IDS = (): number[] =>
  (process.env.ADMIN_ID || process.env.ADMIN_IDS || "5951923988")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);

// Extra admins managed from dashboard Settings (synced by settings.server).
let dashboardAdmins: number[] = [];
let removedAdmins: number[] = [];
export function setDashboardAdmins(ids: number[], removed: number[] = []) {
  dashboardAdmins = ids.filter((n) => Number.isFinite(n) && n > 0);
  removedAdmins = removed.filter((n) => Number.isFinite(n) && n > 0);
}

export const ADMIN_IDS = (): Set<number> => {
  const set = new Set<number>([...ENV_ADMIN_IDS(), ...dashboardAdmins]);
  for (const r of removedAdmins) if (set.size > 1) set.delete(r);
  return set;
};

export const PRIMARY_ADMIN = (): number => [...ADMIN_IDS()][0];
export const isAdmin = (id: number | undefined | null): boolean =>
  !!id && ADMIN_IDS().has(Number(id));

export const AUTO_DELETE_MS = 3 * 60 * 1000;
export const TMDB_BASE = "https://api.themoviedb.org/3";
export const TMDB_IMG = "https://image.tmdb.org/t/p/w500";
export const WEBSITE_URL = "https://www.compressdocument.in/";
export const INSTAGRAM_URL = "https://www.instagram.com/amrish.369?obrf=MzNtdGVoeHp3YWhq";

// Derived webhook secret (stable, matches Telegram setWebhook value)
export async function webhookSecret(token?: string): Promise<string> {
  const t = token ?? BOT_TOKEN();
  const enc = new TextEncoder().encode(`telegram-webhook:${t}`);
  const digest = await crypto.subtle.digest("SHA-256", enc);
  return base64url(new Uint8Array(digest));
}

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/=+$/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
