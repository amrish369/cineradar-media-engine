import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getSeriesStatus } from "@/lib/admin/admin.functions";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Search, CheckCircle2, AlertTriangle, HelpCircle, Tag } from "lucide-react";

export const Route = createFileRoute("/_authenticated/admin/series")({
  head: () => ({
    meta: [
      { title: "CineRadar Web Series Availability" },
      { name: "description", content: "Check which seasons and episodes of a web series are indexed and which are missing." },
      { property: "og:title", content: "CineRadar Web Series Availability" },
      { property: "og:description", content: "Check which seasons and episodes of a web series are indexed and which are missing." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SeriesPage,
});

type SeasonStatus = {
  season: number | null;
  label: string;
  fileCount: number;
  taggedEpisodes: number;
  combinedSeason: boolean;
  releasedEpisodes: number | null;
  missingEpisodes: number[];
  upcomingEpisodes: number;
  nextAirDate: string | null;
  status: "complete" | "partial" | "untagged" | "unknown";
};

const ep = (n: number) => `E${String(n).padStart(2, "0")}`;

function StatusBadge({ status }: { status: SeasonStatus["status"] }) {
  const map = {
    complete: { cls: "bg-green-500/10 text-green-600", icon: CheckCircle2, text: "Complete" },
    partial: { cls: "bg-amber-500/10 text-amber-600", icon: AlertTriangle, text: "Gaps" },
    untagged: { cls: "bg-red-500/10 text-red-600", icon: Tag, text: "Tags needed" },
    unknown: { cls: "bg-muted text-muted-foreground", icon: HelpCircle, text: "No TMDB data" },
  } as const;
  const m = map[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs ${m.cls}`}>
      <m.icon className="h-3 w-3" />
      {m.text}
    </span>
  );
}

function SeasonRow({ s }: { s: SeasonStatus }) {
  const coverage =
    s.combinedSeason
      ? "Combined season file"
      : s.releasedEpisodes !== null
        ? `${s.releasedEpisodes - s.missingEpisodes.length}/${s.releasedEpisodes} released episodes`
        : s.taggedEpisodes
          ? `${s.taggedEpisodes} tagged episodes`
          : "No episode tags";
  return (
    <div className="border-t py-3 first:border-t-0 space-y-1">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="font-medium">{s.label}</div>
        <StatusBadge status={s.status} />
      </div>
      <div className="text-sm text-muted-foreground">
        {coverage} · {s.fileCount} file{s.fileCount === 1 ? "" : "s"}
        {s.upcomingEpisodes > 0 && ` · ${s.upcomingEpisodes} upcoming${s.nextAirDate ? ` (next ${s.nextAirDate})` : ""}`}
      </div>
      {s.missingEpisodes.length > 0 && (
        <div className="flex flex-wrap gap-1 pt-1">
          {s.missingEpisodes.map((n) => (
            <span key={n} className="rounded bg-amber-500/10 px-1.5 py-0.5 font-mono text-xs text-amber-700">{ep(n)}</span>
          ))}
        </div>
      )}
    </div>
  );
}

function SeriesPage() {
  const fetchStatus = useServerFn(getSeriesStatus);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");

  const { data, isFetching, error } = useQuery({
    queryKey: ["admin", "series-status", query],
    queryFn: () => fetchStatus({ data: { query } }),
    enabled: query.length >= 2,
    staleTime: 60_000,
  });

  const series = data?.series ?? [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl md:text-3xl font-bold">Web Series</h1>
        <p className="text-sm text-muted-foreground">Search a series to see which seasons and episodes are indexed and which are missing.</p>
      </div>

      <form
        className="flex gap-2 max-w-md"
        onSubmit={(e) => { e.preventDefault(); setQuery(input.trim()); }}
      >
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="e.g. Mirzapur" value={input} onChange={(e) => setInput(e.target.value)} />
        </div>
        <Button type="submit" disabled={input.trim().length < 2 || isFetching}>{isFetching ? "Checking…" : "Check"}</Button>
      </form>

      {error && <p className="text-sm text-destructive">{(error as Error).message}</p>}
      {query && !isFetching && !error && series.length === 0 && (
        <p className="text-sm text-muted-foreground">No indexed web series found for "{query}".</p>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {series.map((sr) => (
          <Card key={sr.key} className="p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-semibold">{sr.title}{sr.year ? ` (${sr.year})` : ""}</div>
                <div className="text-xs text-muted-foreground">
                  {sr.fileCount} file{sr.fileCount === 1 ? "" : "s"} · {sr.tmdbId ? `TMDB #${sr.tmdbId}` : "not matched to TMDB"}
                </div>
              </div>
            </div>
            <div className="mt-2">
              {sr.seasons.map((s) => <SeasonRow key={String(s.season)} s={s as SeasonStatus} />)}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
