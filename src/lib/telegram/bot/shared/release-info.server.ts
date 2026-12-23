export function releaseReason(
  date: string | null | undefined,
  mediaType: "Movie" | "TV" = "Movie",
): string {
  const noun = mediaType === "TV" ? "series" : "movie";
  if (!date) return `\n❓ Is ${noun} ki release date pata nahi — shayad abhi announce hi hui hai.`;
  const d = new Date(date);
  const nice = d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  if (d.getTime() > Date.now())
    return `\n📅 *Yeh ${noun} abhi release nahi hui hai!*\nExpected release: *${nice}*\nRelease ke baad hi file aayegi — abhi pre-request kar lo.`;
  return `\n❌ *${mediaType === "TV" ? "Series" : "Movie"} ${nice} ko release ho chuki hai, par abhi hamare paas available nahi hai.*\nRequest karo — admin jaldi upload karega.`;
}

export function isSeriesRequest(title: string): boolean {
  return /^\s*\[TV Series\]\s*/i.test(title);
}

export function cleanRequestTitle(title: string): string {
  return title.replace(/^\s*\[TV Series\]\s*/i, "").trim();
}
