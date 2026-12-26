/**
 * User-facing bot texts (simple Hinglish). Pure helpers — no Telegram/DB calls —
 * so wording stays consistent everywhere and is covered by tests.
 */

export type GateMissing = "start" | "main" | "backup";

/** 300 → "5 minute", 45 → "45 second", 7200 → "2 ghante". */
export function formatDeleteAfter(seconds: number): string {
  const s = Math.max(1, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s} second`;
  if (s % 3600 === 0) return `${s / 3600} ghante`;
  const m = Math.round(s / 60);
  return `${m} minute`;
}

type DeleteSettings = { autodelete_status: boolean; autodelete_timer: number };

/** Line for a file caption. Empty when auto-delete is off. */
export function fileDeleteNotice(s: DeleteSettings): string {
  if (!s.autodelete_status) return "";
  return `⏱️ Ye file ${formatDeleteAfter(s.autodelete_timer)} baad apne aap delete ho jayegi — abhi forward karke save kar lo.`;
}

/** General line for welcome/help. Empty when auto-delete is off. */
export function chatDeleteNotice(s: DeleteSettings): string {
  if (!s.autodelete_status) return "";
  return `⏱️ Search results aur files ${formatDeleteAfter(s.autodelete_timer)} baad delete ho jaate hain — file milte hi forward karke save kar lo.`;
}

/** Caption block appended under the title of a delivered file. */
export function withDeleteNotice(head: string, s: DeleteSettings): string {
  const n = fileDeleteNotice(s);
  return n ? `${head}\n\n${n}` : head;
}

/**
 * Text placed INSIDE a legacy-Markdown entity (e.g. *bold title*). Backslash escapes
 * don't work there, so the few marker characters become spaces instead.
 */
export function mdSafe(t: string | null | undefined): string {
  return String(t ?? "")
    .replace(/[_*`[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const GROUP_ROWS: Array<{ key: GateMissing; label: string }> = [
  { key: "main", label: "Main group" },
  { key: "backup", label: "Backup group" },
];

/** ❌/✅ checklist of the required groups. Unknown state = both shown as required. */
export function joinChecklist(missing?: GateMissing[] | null): string {
  const known = Array.isArray(missing);
  const rows = GROUP_ROWS.map(({ key, label }) => {
    if (!known) return `▫️ ${label} — join karna zaroori`;
    return missing!.includes(key) ? `❌ ${label} — join nahi kiya` : `✅ ${label} — joined`;
  });
  if (known && missing!.includes("start")) rows.unshift("❌ Bot DM mein Start nahi kiya");
  return rows.join("\n");
}

/** Join prompt (legacy Markdown). */
export function joinPromptText(missing?: GateMissing[] | null): string {
  return (
    `🔒 *File lene se pehle ye poora karo:*\n\n` +
    `${joinChecklist(missing)}\n\n` +
    `👇 Neeche button se join karo, phir *✅ Verify* dabao.\n` +
    `_Dhyan rahe: group chhodne par file aana band ho jayegi._`
  );
}

export function welcomeText(firstName: string, s: DeleteSettings, hasApp: boolean): string {
  const notice = chatDeleteNotice(s);
  return (
    `🎬 *CineRadar mein swagat hai, ${mdSafe(firstName)}!*\n\n` +
    `*File kaise milegi — 3 step:*\n` +
    `1️⃣ Movie ya series ka naam bhejo (kam se kam 3 letter)\n` +
    `     Jaise: \`Pushpa 2\` ya \`Mirzapur season 2\`\n` +
    `2️⃣ Result mein apni file ka button dabao\n` +
    `     (button par size · quality · language likha hota hai)\n` +
    `3️⃣ File yahin DM mein aa jayegi\n\n` +
    `📩 *Nahi mili?* Result mein *Request* dabao — upload hote hi file khud aa jayegi.\n\n` +
    `🎭 Mood bhi bhej sakte ho: happy, sad, romantic, action… ya 😄 😢 💥\n\n` +
    `🆕 /new — nayi releases\n` +
    `🔮 /upcoming — aane wali movies\n` +
    `🎲 /random — koi random movie\n` +
    `📋 /myrequests — apni requests ka status\n` +
    `❓ /help — poori guide` +
    (hasApp ? `\n\n📱 Neeche *Movie App* button se poster ke saath poora catalog dekho.` : "") +
    (notice ? `\n\n${notice}` : "")
  );
}

export function startedFromGroupText(firstName: string): string {
  return (
    `✅ *Bot start ho gaya, ${mdSafe(firstName)}!*\n\n` +
    `Ab group mein ya yahin movie/series ka naam bhejo — file isi DM mein aayegi.\n` +
    `Poori guide: /help`
  );
}

export function verifiedText(): string {
  return (
    `✅ *Verify ho gaya!*\n\n` +
    `Ab movie ya series ka naam bhejo — group mein ya yahin DM mein. File isi DM mein aayegi.\n` +
    `Madad chahiye to /help`
  );
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** /help for users (HTML). */
export function userHelpText(s: DeleteSettings): string {
  const notice = chatDeleteNotice(s);
  return (
    `🎬 <b>CineRadar — Guide</b>\n\n` +
    `<b>🔍 File kaise lein</b>\n` +
    `1. Movie/series ka naam bhejo (kam se kam 3 letter). Year ya language bhi likh sakte ho: <code>Kalki 2024 hindi</code>\n` +
    `2. <b>Movie:</b> har file ke button par size · quality · language dikhega — jo chahiye wo dabao.\n` +
    `3. <b>Web series:</b> Series → Season → Episode ya Combined file chuno.\n` +
    `4. File hamesha bot ke DM mein aati hai — group mein search karoge tab bhi.\n\n` +
    `<b>📩 Nahi mili?</b>\n` +
    `Result mein <b>Request</b> dabao. Season, episode ya quality ki request bhi kar sakte ho. ` +
    `Upload hote hi file khud aa jayegi. Status: /myrequests\n\n` +
    `<b>🔒 Zaroori</b>\n` +
    `Main aur Backup dono group mein bane rehna zaroori hai. Group chhod diya to file nahi aayegi — ` +
    `dobara join karke <b>Verify</b> dabao.\n\n` +
    `<b>⚡ Commands</b>\n` +
    `🆕 /new — nayi releases\n` +
    `🔮 /upcoming — aane wali movies\n` +
    `🎲 /random — random movie (ya sirf "random" likho)\n` +
    `📋 /myrequests — apni requests\n` +
    `🎭 Mood: happy • sad • romantic • scary • funny • action • chill • mystery` +
    (notice ? `\n\n${esc(notice)}` : "")
  );
}

/** Extra /help section shown only to admins (HTML). */
export function adminHelpText(): string {
  return (
    `👑 <b>Admin commands</b>\n` +
    `• Uploads: /upload, /fastupload on|off, /edit &lt;id&gt;\n` +
    `• Library: /search, /seriesstatus &lt;name&gt;, /delete &lt;id&gt;, /random\n` +
    `• Requests: /pending, /reply &lt;reqId&gt; &lt;msg&gt;\n` +
    `• Users: /stats, /ban &lt;id&gt;, /unban &lt;id&gt;, /dm &lt;id&gt; &lt;msg&gt;, /convo &lt;id&gt;, /endconvo, /export_users\n` +
    `• Broadcast: /broadcast &lt;msg&gt;, /cancelbroadcast, /promote &lt;msg&gt;, /promotion (wizard)\n` +
    `• Settings: /settings, /autodelete on|off [sec], /setdiscussiongroup\n` +
    `• Force-join &amp; promotion groups: Dashboard → Settings / Promotion\n` +
    `• Storage: /storage, /setstoragechannel &lt;-100…&gt;, /migrate_old_files, /migrate_status, /migrate_stop`
  );
}

export const FILE_SEND_FAILED =
  "❌ File abhi nahi bhej paaye. Thodi der baad dobara try karo — phir bhi na aaye to movie ka naam bhejkar Request karo.";
export const TITLE_GONE =
  "❌ Ye file ab hamare paas nahi hai. Naam bhejkar dobara search karo ya Request karo.";
export const SHORT_QUERY = "⚠️ Kam se kam 3 letter likho — jaise: Pushpa";
export const BANNED =
  "🚫 Aap is bot ko use nahi kar sakte (banned). Galti lage to admin se baat karein.";
