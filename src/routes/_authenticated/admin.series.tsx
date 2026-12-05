import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getSeriesStatus, fixSeriesCatalogBatch, listSeriesFixQueue, saveSeriesTitleFix, markSeriesFileAsMovie, deleteMovieAdmin } from "@/lib/admin/admin.functions";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Search, CheckCircle2, AlertTriangle, HelpCircle, Tag, Wrench, Trash2, Film } from "lucide-react";
import { toast } from "sonner";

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

      <AutoFixCard />
      <ManualFixList />

      <h2 className="text-lg font-semibold pt-2">Season / episode availability</h2>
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

function AutoFixCard() {
  const qc = useQueryClient();
  const run = useServerFn(fixSeriesCatalogBatch);
  const stopRef = useRef(false);
  const [state, setState] = useState<{ running: boolean; checked: number; fixed: number; manual: number; failed: number; remaining: number } | null>(null);

  const start = async () => {
    stopRef.current = false;
    let afterId = 0, checked = 0, fixed = 0, manual = 0, failed = 0, remaining = 1;
    setState({ running: true, checked, fixed, manual, failed, remaining: 0 });
    try {
      while (!stopRef.current && remaining > 0) {
        const r = await run({ data: { afterId } });
        if (!r.processed) break;
        afterId = r.lastId; checked += r.processed; fixed += r.fixed; manual += r.manual; failed += r.failed; remaining = r.remaining;
        setState({ running: true, checked, fixed, manual, failed, remaining });
      }
      toast.success(`Web series fix done: ${fixed} fixed, ${manual} need manual fix`);
    } catch (e) {
      toast.error((e as Error).message || "Fix failed");
    } finally {
      setState((s) => (s ? { ...s, running: false } : s));
      qc.invalidateQueries({ queryKey: ["admin", "series-fix-queue"] });
      qc.invalidateQueries({ queryKey: ["admin", "series-status"] });
    }
  };

  const total = state ? state.checked + state.remaining : 0;
  const pct = total ? Math.round((state!.checked / total) * 100) : 0;
  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="font-semibold flex items-center gap-2"><Wrench className="h-4 w-4" />Fix all web series</div>
          <p className="text-sm text-muted-foreground">
            Poori library scan karke har webseries file ka title "Name S01E05" / "Name S01 Combined" format mein laata hai,
            TV mark karta hai aur missing quality/language bharta hai. Jo apne aap fix nahi hota woh neeche list mein aata hai.
          </p>
        </div>
        {state?.running
          ? <Button variant="outline" onClick={() => { stopRef.current = true; }}>Stop</Button>
          : <Button onClick={start}>Fix all</Button>}
      </div>
      {state && (
        <div className="text-xs text-muted-foreground space-y-1">
          <div className="h-1.5 w-full rounded bg-muted overflow-hidden"><div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} /></div>
          {state.checked} / {total} files checked · ✅ {state.fixed} fixed · ⚠️ {state.manual} manual{state.failed ? ` · ❌ ${state.failed} failed` : ""}
        </div>
      )}
    </Card>
  );
}

function ManualFixList() {
  const qc = useQueryClient();
  const list = useServerFn(listSeriesFixQueue);
  const save = useServerFn(saveSeriesTitleFix);
  const markMovie = useServerFn(markSeriesFileAsMovie);
  const del = useServerFn(deleteMovieAdmin);
  const [cursor, setCursor] = useState(0);
  const [history, setHistory] = useState<number[]>([]);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | null>(null);

  const { data, isFetching, error } = useQuery({
    queryKey: ["admin", "series-fix-queue", cursor],
    queryFn: () => list({ data: { afterId: cursor } }),
  });
  const items = data?.items ?? [];
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin", "series-fix-queue"] });

  const act = async (id: number, fn: () => Promise<unknown>, ok: string) => {
    setBusy(id);
    try { await fn(); toast.success(ok); refresh(); }
    catch (e) { toast.error((e as Error).message); }
    finally { setBusy(null); }
  };

  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <div className="font-semibold flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-amber-600" />Manual fix needed</div>
          <p className="text-sm text-muted-foreground">
            Title mein season/episode likh kar Save karo, jaise <span className="font-mono">Mirzapur S02E05</span> ya <span className="font-mono">Mirzapur S02 Combined</span>.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={refresh} disabled={isFetching}>{isFetching ? "Loading…" : "Refresh"}</Button>
      </div>
      {!!data?.pendingAuto && (
        <p className="text-sm text-amber-700">{data.pendingAuto} file(s) apne aap fix ho sakti hain. Upar "Fix all" chalao.</p>
      )}
      {error && <p className="text-sm text-destructive">{(error as Error).message}</p>}
      {!isFetching && !error && items.length === 0 && (
        <p className="text-sm text-muted-foreground">Is page par koi file manual fix ke liye nahi bachi. 🎉</p>
      )}
      <div className="divide-y">
        {items.map((item) => {
          const value = drafts[item.id] ?? item.title;
          return (
            <div key={item.id} className="py-3 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap text-xs text-muted-foreground">
                <span className="font-mono">#{item.id}</span>
                <span className="rounded bg-amber-500/10 px-2 py-0.5 text-amber-700">{item.reason}</span>
                <span>{[item.quality, item.language, item.year].filter(Boolean).join(" · ")}</span>
              </div>
              <div className="flex gap-2 flex-wrap">
                <Input className="flex-1 min-w-[220px]" value={value} onChange={(e) => setDrafts({ ...drafts, [item.id]: e.target.value })} />
                <Button size="sm" disabled={busy === item.id || value.trim().length < 2}
                  onClick={() => act(item.id, () => save({ data: { id: item.id, title: value } }), "Saved")}>Save</Button>
                <Button size="sm" variant="outline" title="Ye webseries nahi, movie hai" disabled={busy === item.id}
                  onClick={() => act(item.id, () => markMovie({ data: { id: item.id } }), "Movie mark kar diya")}><Film className="h-4 w-4" /></Button>
                <Button size="sm" variant="ghost" title="Delete file" disabled={busy === item.id}
                  onClick={() => { if (confirm(`Delete #${item.id}?`)) act(item.id, () => del({ data: { ids: [item.id] } }), "Deleted"); }}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex justify-between">
        <Button variant="outline" size="sm" disabled={!history.length}
          onClick={() => { const prev = history[history.length - 1] ?? 0; setHistory(history.slice(0, -1)); setCursor(prev); }}>Prev</Button>
        <Button variant="outline" size="sm" disabled={data?.nextAfterId == null}
          onClick={() => { if (data?.nextAfterId != null) { setHistory([...history, cursor]); setCursor(data.nextAfterId); } }}>Next</Button>
      </div>
    </Card>
  );
}
