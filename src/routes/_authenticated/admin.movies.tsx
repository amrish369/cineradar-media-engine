import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  listMovieCatalogAdmin,
  updateMovieAdmin,
  deleteMovieAdmin,
  reArchiveMovie,
  autoMatchTmdbBatch,
  redetectQualityAdmin,
} from "@/lib/admin/admin.functions";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Trash2, Pencil, Search, RefreshCw, ChevronDown, ChevronRight } from "lucide-react";

export const Route = createFileRoute("/_authenticated/admin/movies")({
  head: () => ({
    meta: [
      { title: "CineRadar Movie Catalog" },
      {
        name: "description",
        content: "Search, review and manage movies indexed by the CineRadar Telegram bot.",
      },
      { property: "og:title", content: "CineRadar Movie Catalog" },
      {
        property: "og:description",
        content: "Search, review and manage movies indexed by the CineRadar Telegram bot.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: MoviesPage,
});

type MovieFile = {
  id: number;
  title: string;
  bucket: string;
  quality: string | null;
  language: string | null;
  languages: string[];
  year: number | null;
  type: string | null;
  file_size: number | null;
  archived: boolean;
};
type MovieCard = {
  key: string;
  franchise: { key: string; title: string; size: number } | null;
  missingQualities: string[];
  qualityRequests: { quality: string; count: number }[];
  title: string;
  year: number | null;
  tmdb_id: number | null;
  fileCount: number;
  qualities: { quality: string; count: number }[];
  languages: string[];
  files: MovieFile[];
};

function letterOf(title: string): string {
  const c = title.trim().charAt(0).toUpperCase();
  return /[A-Z]/.test(c) ? c : "#";
}

function fmtSize(bytes: number | null): string {
  if (!bytes) return "—";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
}

const qLabel = (q: string) => (q === "Other" ? "Other" : q);

// Full scroll A→Z: ek movie = ek card, andar quality → language wise files. Pagination nahi.
function MoviesPage() {
  const qc = useQueryClient();
  const list = useServerFn(listMovieCatalogAdmin);
  const upd = useServerFn(updateMovieAdmin);
  const del = useServerFn(deleteMovieAdmin);
  const rearchive = useServerFn(reArchiveMovie);
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<
    (Omit<MovieFile, "year"> & { year: number | string | null }) | null
  >(null);

  const { data, isFetching, error } = useQuery({
    queryKey: ["admin", "movies", "catalog", search],
    queryFn: () => list({ data: { search } }),
    staleTime: 30_000,
  });
  const movies = (data?.movies ?? []) as MovieCard[];
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin", "movies"] });

  const toggle = <T,>(set: Set<T>, v: T, apply: (s: Set<T>) => void) => {
    const n = new Set(set);
    if (n.has(v)) n.delete(v);
    else n.add(v);
    apply(n);
  };

  const bulkDelete = async () => {
    if (!selected.size || !confirm(`Delete ${selected.size} files?`)) return;
    try {
      await del({ data: { ids: Array.from(selected) } });
      toast.success(`Deleted ${selected.size}`);
      setSelected(new Set());
      refresh();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const save = async () => {
    if (!editing) return;
    try {
      await upd({
        data: {
          id: editing.id,
          patch: {
            title: editing.title,
            language: editing.language,
            quality: editing.quality,
            year: editing.year ? Number(editing.year) : null,
            type: editing.type,
          },
        },
      });
      toast.success("Saved");
      setEditing(null);
      refresh();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h1 className="text-2xl md:text-3xl font-bold">
          Movies{" "}
          <span className="text-sm font-normal text-muted-foreground">
            ({data?.totalMovies ?? 0} movies · {data?.totalFiles ?? 0} files)
          </span>
        </h1>
        <AutoMatchButton onDone={refresh} />
        <QualityRedetectButton onDone={refresh} />
        {selected.size > 0 && (
          <Button variant="destructive" size="sm" onClick={bulkDelete}>
            <Trash2 className="h-4 w-4 mr-2" />
            Delete {selected.size}
          </Button>
        )}
      </div>

      <form
        className="flex gap-2 w-full max-w-md"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(input.trim());
        }}
      >
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Search movie…"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
        </div>
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>

      {data?.truncated && (
        <p className="text-xs text-amber-700">
          Library bahut badi hai, sirf pehli 25,000 files dikh rahi hain. Search se narrow karo.
        </p>
      )}
      {movies.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {[...new Set(movies.map((m) => letterOf(m.title)))].map((l) => (
            <a
              key={l}
              href={`#movie-letter-${l}`}
              className="rounded border px-2 py-0.5 text-xs font-medium hover:bg-muted"
            >
              {l}
            </a>
          ))}
        </div>
      )}
      {error && <p className="text-sm text-destructive">{(error as Error).message}</p>}
      {isFetching && !movies.length && <p className="text-sm text-muted-foreground">Loading…</p>}
      {!isFetching && !error && movies.length === 0 && (
        <p className="text-sm text-muted-foreground">No movies.</p>
      )}

      <div className="space-y-2">
        {movies.map((movie, i) => {
          const isOpen = open.has(movie.key);
          const letter = letterOf(movie.title);
          const newLetter = i === 0 || letterOf(movies[i - 1].title) !== letter;
          const newFranchise =
            !!movie.franchise && movies[i - 1]?.franchise?.key !== movie.franchise.key;
          const inFranchise = !!movie.franchise;
          return (
            <div
              key={movie.key}
              id={newLetter ? `movie-letter-${letter}` : undefined}
              className={newLetter ? "scroll-mt-16 md:scroll-mt-2" : undefined}
            >
              {newLetter && (
                <div className="sticky top-14 md:top-0 z-10 bg-background/95 backdrop-blur px-1 pt-3 pb-1 text-sm font-bold text-primary">
                  {letter}
                </div>
              )}
              {newFranchise && movie.franchise && (
                <div className="px-1 pt-2 pb-1 text-sm font-semibold">
                  🎞️ {movie.franchise.title} Collection{" "}
                  <span className="text-xs font-normal text-muted-foreground">
                    · {movie.franchise.size} movies (bot mein ek button)
                  </span>
                </div>
              )}
              <Card
                className={`overflow-hidden ${inFranchise ? "ml-4 border-l-4 border-l-primary/40" : ""}`}
              >
                <button
                  type="button"
                  className="w-full flex items-center gap-3 p-3 text-left hover:bg-muted/40"
                  onClick={() => toggle(open, movie.key, setOpen)}
                >
                  {isOpen ? (
                    <ChevronDown className="h-4 w-4 shrink-0" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0" />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold truncate">
                      {movie.title}
                      {movie.year ? ` (${movie.year})` : ""}
                    </div>
                    <div className="text-xs text-muted-foreground truncate">
                      {movie.fileCount} file{movie.fileCount === 1 ? "" : "s"} ·{" "}
                      {movie.languages.join(", ")}
                    </div>
                    {(movie.missingQualities.length > 0 || movie.qualityRequests.length > 0) && (
                      <div className="text-xs mt-0.5 flex flex-wrap gap-x-2">
                        {movie.missingQualities.length > 0 && (
                          <span className="text-muted-foreground">
                            Missing: {movie.missingQualities.join(", ")}
                          </span>
                        )}
                        {movie.qualityRequests.map((r) => (
                          <span key={r.quality} className="text-amber-700">
                            📩 {r.quality} × {r.count} request{r.count === 1 ? "" : "s"}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex gap-1 flex-wrap justify-end max-w-[45%]">
                    {movie.qualities.map((q) => (
                      <span
                        key={q.quality}
                        className={`rounded px-2 py-0.5 text-xs ${q.quality === "Other" ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary"}`}
                      >
                        {qLabel(q.quality)}
                        {q.count > 1 ? ` ×${q.count}` : ""}
                      </span>
                    ))}
                  </div>
                </button>
                {isOpen && (
                  <div className="border-t">
                    {movie.qualities.map((q) => (
                      <div key={q.quality} className="border-b last:border-0">
                        <div className="px-3 py-2 bg-muted/40 text-sm font-medium flex justify-between gap-2">
                          <span>
                            {q.quality === "4K"
                              ? "4K (2160p)"
                              : q.quality === "Other"
                                ? "Other quality"
                                : q.quality}
                          </span>
                          <span className="text-xs text-muted-foreground font-normal">
                            {q.count} file{q.count === 1 ? "" : "s"}
                          </span>
                        </div>
                        <table className="w-full text-sm">
                          <tbody>
                            {movie.files
                              .filter((f) => f.bucket === q.quality)
                              .map((f) => (
                                <tr key={f.id} className="border-t">
                                  <td className="p-2 w-8">
                                    <Checkbox
                                      checked={selected.has(f.id)}
                                      onCheckedChange={() => toggle(selected, f.id, setSelected)}
                                    />
                                  </td>
                                  <td className="p-2 w-28">
                                    <span className="rounded px-2 py-0.5 text-xs bg-muted">
                                      {f.languages.join(" + ")}
                                    </span>
                                  </td>
                                  <td className="p-2 max-w-[220px] truncate" title={f.title}>
                                    {f.title}
                                  </td>
                                  <td className="p-2 hidden md:table-cell text-xs text-muted-foreground">
                                    {f.quality ?? "—"}
                                  </td>
                                  <td className="p-2 hidden md:table-cell text-xs">
                                    {fmtSize(f.file_size)}
                                  </td>
                                  <td className="p-2 hidden md:table-cell font-mono text-xs text-muted-foreground">
                                    #{f.id}
                                  </td>
                                  <td className="p-2">
                                    <span
                                      className={`inline-flex rounded px-2 py-0.5 text-xs ${f.archived ? "bg-green-500/10 text-green-600" : "bg-amber-500/10 text-amber-600"}`}
                                    >
                                      {f.archived ? "archived" : "legacy"}
                                    </span>
                                  </td>
                                  <td className="p-2 text-right whitespace-nowrap">
                                    {!f.archived && (
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        title="Re-archive into storage"
                                        onClick={async () => {
                                          try {
                                            await rearchive({ data: { id: f.id } });
                                            toast.success(`#${f.id} archived`);
                                            refresh();
                                          } catch (e) {
                                            toast.error((e as Error).message);
                                          }
                                        }}
                                      >
                                        <RefreshCw className="h-4 w-4" />
                                      </Button>
                                    )}
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      onClick={() => setEditing({ ...f })}
                                    >
                                      <Pencil className="h-4 w-4" />
                                    </Button>
                                  </td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          );
        })}
      </div>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit movie file</DialogTitle>
          </DialogHeader>
          {editing && (
            <div className="space-y-3">
              <div>
                <Label>Title</Label>
                <Input
                  value={editing.title ?? ""}
                  onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Quality</Label>
                  <Input
                    placeholder="480p / 720p / 1080p / 2160p"
                    value={editing.quality ?? ""}
                    onChange={(e) => setEditing({ ...editing, quality: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Language</Label>
                  <Input
                    placeholder="Hindi + English"
                    value={editing.language ?? ""}
                    onChange={(e) => setEditing({ ...editing, language: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Year</Label>
                  <Input
                    type="number"
                    value={editing.year ?? ""}
                    onChange={(e) => setEditing({ ...editing, year: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Type</Label>
                  <Input
                    value={editing.type ?? ""}
                    onChange={(e) => setEditing({ ...editing, type: e.target.value })}
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Same movie ki files ek card mein tabhi aayengi jab title aur year same ho (ya TMDB
                match same ho).
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button onClick={save}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AutoMatchButton({ onDone }: { onDone: () => void }) {
  const run = useServerFn(autoMatchTmdbBatch);
  const [state, setState] = useState<{
    running: boolean;
    done: number;
    matched: number;
    skipped: number;
    remaining: number;
  } | null>(null);
  const stopRef = useRef(false);
  const start = async () => {
    stopRef.current = false;
    let afterId = 0,
      done = 0,
      matched = 0,
      skipped = 0,
      remaining = 1;
    setState({ running: true, done, matched, skipped, remaining: 0 });
    try {
      while (!stopRef.current && remaining > 0) {
        const r = await run({ data: { afterId, batch: 10 } });
        afterId = r.lastId;
        done += r.processed;
        matched += r.matched;
        skipped += r.skipped;
        remaining = r.remaining;
        setState({ running: true, done, matched, skipped, remaining });
        if (!r.processed) break;
      }
      toast.success(`Auto-match done: ${matched} matched, ${skipped} need manual check`);
    } catch (e: any) {
      toast.error(e?.message ?? "Auto-match failed");
    } finally {
      setState((s) => (s ? { ...s, running: false } : s));
      onDone();
    }
  };
  const total = state ? state.done + state.remaining : 0;
  const pct = total ? Math.round((state!.done / total) * 100) : 0;
  return (
    <div className="flex items-center gap-2 flex-wrap">
      {state?.running ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            stopRef.current = true;
          }}
        >
          Stop
        </Button>
      ) : (
        <Button size="sm" onClick={start}>
          ⚡ Auto-Match All with TMDB
        </Button>
      )}
      {state && (
        <div className="text-xs text-muted-foreground min-w-[220px]">
          <div className="h-1.5 w-full rounded bg-muted overflow-hidden">
            <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
          </div>
          {state.done} / {total} checked · ✅ {state.matched} matched · ⚠️ {state.skipped} manual
        </div>
      )}
    </div>
  );
}

type QualityChange = { id: number; title: string; from: string | null; to: string; how: string };

// Purani files jinki quality khali hai ya size ke hisaab se galat kam (360p/480p) hai: naam ka tag ya size ÷ TMDB runtime se quality bharo.
function QualityRedetectButton({ onDone }: { onDone: () => void }) {
  const run = useServerFn(redetectQualityAdmin);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ changes: QualityChange[]; manual: number } | null>(null);

  const scan = async (apply: boolean) => {
    setBusy(true);
    let afterId = 0;
    const changes: QualityChange[] = [];
    let manual = 0;
    try {
      for (let i = 0; i < 100; i++) {
        const r = await run({ data: { afterId, batch: 500, apply } });
        changes.push(...r.changes);
        manual += r.manual;
        afterId = r.lastId;
        if (r.done) break;
      }
      if (apply) {
        toast.success(`${changes.length} files ki quality update hui`);
        setPreview(null);
        onDone();
      } else {
        setPreview({ changes, manual });
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => scan(false)}>
        {busy && !preview ? "Checking…" : "🔍 Missing / galat quality detect"}
      </Button>
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Missing / galat quality — preview</DialogTitle>
          </DialogHeader>
          {preview && (
            <div className="space-y-2 text-sm">
              <p>
                {preview.changes.length} files ki quality mil gayi. {preview.manual} files ke liye
                runtime/naam nahi mila — unhe manually edit karein.
              </p>
              <div className="max-h-80 overflow-auto rounded border">
                <table className="w-full text-xs">
                  <tbody>
                    {preview.changes.slice(0, 300).map((c) => (
                      <tr key={c.id} className="border-t">
                        <td className="p-1.5 font-mono text-muted-foreground">#{c.id}</td>
                        <td className="p-1.5 max-w-[260px] truncate" title={c.title}>
                          {c.title}
                        </td>
                        <td className="p-1.5 font-medium">
                          {c.from ? `${c.from} → ` : ""}
                          {c.to}
                        </td>
                        <td className="p-1.5 text-muted-foreground">{c.how}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPreview(null)}>
              Cancel
            </Button>
            <Button disabled={busy || !preview?.changes.length} onClick={() => scan(true)}>
              {busy ? "Saving…" : `Apply ${preview?.changes.length ?? 0}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
