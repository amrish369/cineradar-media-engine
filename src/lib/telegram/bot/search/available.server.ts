import { pickAvailable, type WantedTitle } from "@/lib/telegram/available-match";
import { type MovieRow, fetchCandidatesFor } from "@/lib/telegram/db.server";

/** Files already in the catalog for this title (empty when it really is missing). */
export async function findAvailableFor(wanted: WantedTitle): Promise<MovieRow[]> {
  const title = (wanted.title || "").trim();
  if (title.length < 2) return [];
  return pickAvailable(await fetchCandidatesFor([title]), wanted);
}
