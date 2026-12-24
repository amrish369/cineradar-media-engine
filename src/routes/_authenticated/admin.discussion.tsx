import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  buildDiscussionDraft,
  postDiscussionDraft,
  searchDiscussionTitles,
} from "@/lib/admin/discussion.functions";
import { getBotSettings } from "@/lib/admin/settings.functions";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { Search, Send } from "lucide-react";

export const Route = createFileRoute("/_authenticated/admin/discussion")({
  head: () => ({
    meta: [
      { title: "CineRadar Discussion Posts" },
      {
        name: "description",
        content:
          "Create admin-approved TMDB movie discussion posts for the CineRadar discussion group.",
      },
      { property: "og:title", content: "CineRadar Discussion Posts" },
      {
        property: "og:description",
        content:
          "Create admin-approved TMDB movie discussion posts for the CineRadar discussion group.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: DiscussionPage,
});

type Option = { tmdbId: number; kind: "Movie" | "TV"; title: string; year: string | null };
type Draft = {
  kind: "Movie" | "TV";
  tmdbId: number;
  title: string;
  posterUrl: string | null;
  caption: string;
  availability?: {
    status: "available" | "upcoming" | "unavailable";
    catalogTitle: string | null;
    releaseDate: string | null;
  };
};

function availabilityLine(a: NonNullable<Draft["availability"]>): string {
  if (a.status === "available")
    return `✅ CineRadar par available hai${a.catalogTitle ? `: ${a.catalogTitle}` : ""} — post ke neeche Download Now button lagega.`;
  if (a.status === "upcoming")
    return `🎬 Abhi release nahi hui${a.releaseDate ? ` (Release: ${a.releaseDate})` : ""} — release date aur 24 hours upload target dikhega.`;
  return "😕 CineRadar par abhi nahi hai — related movies suggest hongi aur 👍 Interested users ko upload par file milegi.";
}

function DiscussionPage() {
  const getSettings = useServerFn(getBotSettings);
  const search = useServerFn(searchDiscussionTitles);
  const build = useServerFn(buildDiscussionDraft);
  const post = useServerFn(postDiscussionDraft);
  const { data: settings } = useQuery({
    queryKey: ["admin", "settings"],
    queryFn: () => getSettings(),
  });

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Option[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [showButton, setShowButton] = useState(true);

  const configured = !!(settings as { discussion_group_id?: number | null } | undefined)
    ?.discussion_group_id;
  const hasLink = !!(settings as { discussion_group_link?: string | null } | undefined)
    ?.discussion_group_link;

  const onSearch = async () => {
    if (query.trim().length < 2) return;
    setBusy("search");
    try {
      const r = await search({ data: { query: query.trim() } });
      setResults(r.results as Option[]);
      if (!r.results.length) toast.message("TMDB par kuch nahi mila");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const onPick = async (o: Option) => {
    setBusy(`pick-${o.kind}-${o.tmdbId}`);
    try {
      const r = await build({ data: { kind: o.kind, tmdbId: o.tmdbId } });
      setDraft({
        kind: o.kind,
        tmdbId: o.tmdbId,
        title: r.meta.title,
        posterUrl: r.meta.posterUrl,
        caption: r.caption,
        availability: r.availability,
      });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const onApprove = async () => {
    if (!draft) return;
    if (!confirm(`"${draft.title}" ka post discussion group mein bhejna hai?`)) return;
    setBusy("post");
    try {
      await post({
        data: { kind: draft.kind, tmdbId: draft.tmdbId, caption: draft.caption, showButton },
      });
      toast.success("Post discussion group mein chala gaya");
      setDraft(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl md:text-3xl font-bold">Discussion posts</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Movie ya web series chuno, TMDB se poster, cast, Hinglish description aur hashtags ka
          draft banega. Post ke saath trailer, 🔥/👍/👎 reactions aur availability status apne aap
          lagega. Yahan ke post aap approve karoge tabhi group mein jayenge. Nayi verified movie /
          series upload hone par uska ek update apne aap jata hai.
        </p>
      </div>

      {!configured && (
        <Card className="p-4 border-destructive/50">
          <p className="text-sm">
            Discussion group abhi set nahi hai.{" "}
            <Link to="/admin/settings" className="underline">
              Settings
            </Link>{" "}
            mein chat ID save karein, ya group ke andar <code>/setdiscussiongroup</code> bhejein.
          </p>
        </Card>
      )}

      <Card className="p-5 space-y-3">
        <Label>Movie / web series ka naam</Label>
        <div className="flex gap-2">
          <Input
            value={query}
            placeholder="e.g. Jailer 2, Panchayat, Ramayana"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onSearch();
            }}
          />
          <Button onClick={onSearch} disabled={busy === "search" || query.trim().length < 2}>
            <Search className="h-4 w-4 mr-1" /> Search
          </Button>
        </div>
        {results.length > 0 && (
          <div className="grid gap-2">
            {results.map((o) => (
              <button
                key={`${o.kind}-${o.tmdbId}`}
                type="button"
                className="flex items-center justify-between rounded-md border p-2 text-left text-sm hover:bg-accent disabled:opacity-50"
                disabled={!!busy}
                onClick={() => onPick(o)}
              >
                <span>
                  {o.title}
                  {o.year ? ` (${o.year})` : ""}
                </span>
                <span className="text-xs text-muted-foreground">
                  {busy === `pick-${o.kind}-${o.tmdbId}`
                    ? "Loading…"
                    : o.kind === "TV"
                      ? "Web series"
                      : "Movie"}
                </span>
              </button>
            ))}
          </div>
        )}
      </Card>

      {draft && (
        <Card className="p-5 space-y-4">
          <h2 className="font-semibold">Draft: {draft.title}</h2>
          {draft.availability && (
            <p className="rounded-md border p-3 text-sm">{availabilityLine(draft.availability)}</p>
          )}
          <div className="flex flex-col sm:flex-row gap-4">
            {draft.posterUrl && (
              <img
                src={draft.posterUrl}
                alt={`${draft.title} poster`}
                className="w-40 rounded-md border self-start"
              />
            )}
            <div className="flex-1 space-y-2">
              <Label>Caption (edit kar sakte ho)</Label>
              <Textarea
                rows={14}
                value={draft.caption}
                onChange={(e) => setDraft({ ...draft, caption: e.target.value })}
              />
              <p
                className={`text-xs ${draft.caption.length > 1024 ? "text-destructive" : "text-muted-foreground"}`}
              >
                {draft.caption.length}/1024
              </p>
            </div>
          </div>
          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <Label>"💬 Discussion mein judo" button</Label>
              <p className="text-xs text-muted-foreground">
                {hasLink
                  ? "Tap karne par discussion group khulega."
                  : "Settings mein discussion group link nahi hai, button nahi lagega."}
              </p>
            </div>
            <Switch
              checked={showButton && hasLink}
              disabled={!hasLink}
              onCheckedChange={setShowButton}
            />
          </div>
          <div className="flex gap-2">
            <Button
              onClick={onApprove}
              disabled={!configured || busy === "post" || draft.caption.length > 1024}
            >
              <Send className="h-4 w-4 mr-1" /> Approve & post
            </Button>
            <Button variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
