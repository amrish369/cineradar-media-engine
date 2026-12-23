import { parseCaption as parseCaptionClean } from "@/lib/telegram/caption.server";

export function parseCaption(raw: string) {
  return parseCaptionClean(raw);
}
