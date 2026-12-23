import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  getSeriesAuditOverview,
  startSeriesAudit,
  runSeriesAuditBatch,
  stopSeriesAudit,
  listSeriesAuditRecords,
  exportSeriesAuditPage,
  exportSeriesBackupPage,
  removeInvalidSeriesRecords,
  listMovieBackupBatches,
  rollbackMovieBackup,
} from "@/lib/admin/series-audit.functions";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { ShieldCheck, Download, Trash2, Undo2, AlertTriangle } from "lucide-react";
import { downloadText, slotLabel } from "./download";

type Run = {
  id: number;
  dry_run: boolean;
  status: string;
  counts: Record<string, number>;
  started_at: string;
  finished_at: string | null;
  cursor_id: number;
};
type Status = "verified" | "duplicate" | "unverified" | "invalid";
type AuditRecord = {
  id: number;
  movie_id: number;
  status: string;
  reasons: string[] | null;
  series_title: string | null;
  season: number | null;
  episode_start: number | null;
  episode_end: number | null;
  combined: boolean;
  quality: string | null;
  language: string | null;
  duplicate_of: number | null;
};

const STATUS_STYLE: Record<Status, string> = {
  verified: "bg-green-500/10 text-green-700",
  duplicate: "bg-blue-500/10 text-blue-700",
  unverified: "bg-amber-500/10 text-amber-700",
  invalid: "bg-red-500/10 text-red-700",
};

export function SeriesAuditPanel() {
  const qc = useQueryClient();
  const overview = useServerFn(getSeriesAuditOverview);
  const start = useServerFn(startSeriesAudit);
  const batch = useServerFn(runSeriesAuditBatch);
  const stop = useServerFn(stopSeriesAudit);
  const stopRef = useRef(false);
  const [running, setRunning] = useState<Run | null>(null);
  const [confirmApply, setConfirmApply] = useState(false);
  const [selectedRun, setSelectedRun] = useState<number | null>(null);

  const { data, error } = useQuery({
    queryKey: ["admin", "series-audit"],
    queryFn: () => overview(),
  });
  const runs = (data?.runs ?? []) as Run[];
  const current = runs.find((r) => r.id === selectedRun) ?? runs[0] ?? null;

  const loop = async (run: Run) => {
    stopRef.current = false;
    setRunning(run);
    let r = run;
    try {
      for (;;) {
        if (stopRef.current) {
          await stop({ data: { runId: r.id } });
          toast.message("Audit roka gaya. Dobara start karne par naya run banega.");
          break;
        }
        const res = await batch({ data: { runId: r.id } });
        r = res.run as Run;
        setRunning(r);
        if (res.done) {
          toast.success(`${r.dry_run ? "Dry run" : "Audit"} poora hua`);
          break;
        }
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setRunning(null);
      setSelectedRun(r.id);
      qc.invalidateQueries({ queryKey: ["admin", "series-audit"] });
      qc.invalidateQueries({ queryKey: ["admin", "series-audit-records"] });
      qc.invalidateQueries({ queryKey: ["admin", "series-reupload"] });
    }
  };

  const begin = async (dryRun: boolean) => {
    try {
      const run = (await start({ data: { dryRun } })) as Run;
      await loop(run);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  if (error) return <p className="text-sm text-destructive">{(error as Error).message}</p>;
  if (data && !data.ready) {
    return (
      <Card className="p-4 space-y-2 border-amber-500/50">
        <div className="font-semibold flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          Database migration chahiye
        </div>
        <p className="text-sm text-muted-foreground">{data.migrationHint}</p>
      </Card>
    );
  }

  const counts = (running ?? current)?.counts ?? {};
  const resumable = !running && current?.status === "running" ? current : null;

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="max-w-xl">
            <div className="font-semibold flex items-center gap-2">
              <ShieldCheck className="h-4 w-4" />
              Web series audit
            </div>
            <p className="text-sm text-muted-foreground">
              Har webseries record ka title, season/episode, TMDB id aur Telegram file check hota
              hai. Dry run sirf report banata hai, database mein kuch nahi badalta. Apply run status
              save karta hai, kharab file_id ko storage copy se theek karta hai aur invalid files ko
              re-upload list mein daalta hai. Kuch bhi delete nahi hota.
            </p>
          </div>
          <div className="flex gap-2 flex-wrap">
            {running ? (
              <Button
                variant="outline"
                onClick={() => {
                  stopRef.current = true;
                }}
              >
                Stop
              </Button>
            ) : (
              <>
                {resumable && (
                  <Button variant="outline" onClick={() => loop(resumable)}>
                    Resume run #{resumable.id}
                  </Button>
                )}
                <Button variant="outline" onClick={() => begin(true)} disabled={!!resumable}>
                  Dry run
                </Button>
                <Button onClick={() => setConfirmApply(true)} disabled={!!resumable}>
                  Apply audit
                </Button>
              </>
            )}
          </div>
        </div>
        {running && (
          <p className="text-xs text-muted-foreground">
            Run #{running.id} ({running.dry_run ? "dry run" : "apply"}) chal raha hai ·{" "}
            {running.counts?.checked ?? 0} records check hue · page band mat karna
          </p>
        )}
      </Card>

      {(running || current) && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Stat label="Verified" value={counts.verified} cls={STATUS_STYLE.verified} />
          <Stat label="Duplicates" value={counts.duplicate} cls={STATUS_STYLE.duplicate} />
          <Stat
            label="Unverified (review)"
            value={counts.unverified}
            cls={STATUS_STYLE.unverified}
          />
          <Stat label="Invalid" value={counts.invalid} cls={STATUS_STYLE.invalid} />
          <Stat label="file_id repaired" value={counts.repaired} />
          <Stat label="Metadata fixed" value={counts.metadata_fixed ?? 0} />
          <Stat label="Added to re-upload" value={counts.reupload_added} />
          <Stat label="Checked" value={counts.checked} />
          <Stat label="Movies skipped" value={counts.skipped_movies} />
        </div>
      )}

      {runs.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap text-sm">
          <span className="text-muted-foreground">Run:</span>
          {runs.map((r) => (
            <Button
              key={r.id}
              size="sm"
              variant={current?.id === r.id ? "default" : "outline"}
              onClick={() => setSelectedRun(r.id)}
            >
              #{r.id} {r.dry_run ? "dry" : "apply"} · {r.status}
            </Button>
          ))}
        </div>
      )}

      {current && <ExportButtons runId={current.id} />}
      {current && <AuditRecords run={current} />}
      <BackupBatches />

      <Dialog open={confirmApply} onOpenChange={setConfirmApply}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Apply audit chalayein?</DialogTitle>
            <DialogDescription>
              Ye har webseries record ka audit status save karega, jin files ka file_id kharab hai
              par storage copy theek hai unka file_id naya karega (pehle backup), aur invalid files
              ko re-upload list mein daalega. Koi record ya Telegram file delete nahi hogi. Pehle
              dry run aur "Series backup" download karna behtar hai.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmApply(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setConfirmApply(false);
                begin(false);
              }}
            >
              Apply
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Stat({ label, value, cls }: { label: string; value?: number; cls?: string }) {
  return (
    <Card className="p-3">
      <div className={`inline-flex rounded px-2 py-0.5 text-xs ${cls ?? "bg-muted"}`}>{label}</div>
      <div className="text-2xl font-bold mt-1">{value ?? 0}</div>
    </Card>
  );
}

function ExportButtons({ runId }: { runId: number }) {
  const exportAudit = useServerFn(exportSeriesAuditPage);
  const exportBackup = useServerFn(exportSeriesBackupPage);
  const [busy, setBusy] = useState<string | null>(null);

  const collect = async (
    name: string,
    fetchPage: (afterId: number) => Promise<{ rows: unknown[]; nextAfterId: number | null }>,
  ) => {
    setBusy(name);
    try {
      const all: unknown[] = [];
      let after = 0;
      for (;;) {
        const page = await fetchPage(after);
        all.push(...page.rows);
        if (page.nextAfterId === null) break;
        after = page.nextAfterId;
      }
      downloadText(
        `${name}-${new Date().toISOString().slice(0, 19)}.json`,
        JSON.stringify(all, null, 1),
      );
      toast.success(`${all.length} records download hue`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex gap-2 flex-wrap">
      <Button
        size="sm"
        variant="outline"
        disabled={!!busy}
        onClick={() =>
          collect(`series-audit-run-${runId}`, (a) => exportAudit({ data: { runId, afterId: a } }))
        }
      >
        <Download className="h-4 w-4 mr-2" />
        {busy?.startsWith("series-audit") ? "Downloading…" : "Audit report (JSON)"}
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={!!busy}
        onClick={() => collect("series-backup", (a) => exportBackup({ data: { afterId: a } }))}
      >
        <Download className="h-4 w-4 mr-2" />
        {busy === "series-backup" ? "Downloading…" : "Series backup (JSON)"}
      </Button>
    </div>
  );
}

function AuditRecords({ run }: { run: Run }) {
  const qc = useQueryClient();
  const list = useServerFn(listSeriesAuditRecords);
  const remove = useServerFn(removeInvalidSeriesRecords);
  const [status, setStatus] = useState<Status | null>("invalid");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirmText, setConfirmText] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const { data, isFetching } = useQuery({
    queryKey: ["admin", "series-audit-records", run.id, status, offset],
    queryFn: () => list({ data: { runId: run.id, status, offset } }),
  });
  const rows = (data?.rows ?? []) as AuditRecord[];
  const total = data?.total ?? 0;
  const canRemove = status === "invalid" && !run.dry_run;

  const doRemove = async () => {
    try {
      const r = await remove({ data: { ids: [...selected], confirm: confirmText } });
      toast.success(
        `${r.removed} record(s) hataye, backup: ${r.batchId}${r.skipped ? ` · ${r.skipped} skip (ab invalid nahi)` : ""}`,
      );
      setSelected(new Set());
      setConfirmOpen(false);
      setConfirmText("");
      qc.invalidateQueries({ queryKey: ["admin", "series-audit-records"] });
      qc.invalidateQueries({ queryKey: ["admin", "movie-backups"] });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex gap-1 flex-wrap">
          {(["invalid", "unverified", "duplicate", "verified"] as Status[]).map((s) => (
            <Button
              key={s}
              size="sm"
              variant={status === s ? "default" : "outline"}
              onClick={() => {
                setStatus(s);
                setOffset(0);
                setSelected(new Set());
              }}
            >
              {s}
            </Button>
          ))}
          <Button
            size="sm"
            variant={status === null ? "default" : "outline"}
            onClick={() => {
              setStatus(null);
              setOffset(0);
              setSelected(new Set());
            }}
          >
            all
          </Button>
        </div>
        {canRemove && selected.size > 0 && (
          <Button size="sm" variant="destructive" onClick={() => setConfirmOpen(true)}>
            <Trash2 className="h-4 w-4 mr-2" />
            Remove {selected.size}
          </Button>
        )}
      </div>
      {status === "invalid" && run.dry_run && (
        <p className="text-xs text-muted-foreground">
          Ye dry run hai. Records hatane ke liye pehle Apply audit chalao (invalid hone ke liye file
          2 alag runs mein fail honi chahiye).
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              {canRemove && <th className="p-2 w-8"></th>}
              <th className="p-2">ID</th>
              <th className="p-2">Series</th>
              <th className="p-2">Slot</th>
              <th className="p-2 hidden md:table-cell">Quality / Lang</th>
              <th className="p-2">Status</th>
              <th className="p-2">Reason</th>
            </tr>
          </thead>
          <tbody>
            {isFetching && !rows.length && (
              <tr>
                <td colSpan={7} className="p-4 text-center text-muted-foreground">
                  Loading…
                </td>
              </tr>
            )}
            {!isFetching && !rows.length && (
              <tr>
                <td colSpan={7} className="p-4 text-center text-muted-foreground">
                  Koi record nahi.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className="border-t align-top">
                {canRemove && (
                  <td className="p-2">
                    <Checkbox
                      checked={selected.has(r.movie_id)}
                      onCheckedChange={() => {
                        const n = new Set(selected);
                        if (n.has(r.movie_id)) n.delete(r.movie_id);
                        else n.add(r.movie_id);
                        setSelected(n);
                      }}
                    />
                  </td>
                )}
                <td className="p-2 font-mono text-xs">
                  {r.movie_id}
                  {r.duplicate_of ? (
                    <div className="text-muted-foreground">dup of {r.duplicate_of}</div>
                  ) : null}
                </td>
                <td className="p-2 max-w-[180px] truncate">{r.series_title ?? "—"}</td>
                <td className="p-2 font-mono text-xs whitespace-nowrap">{slotLabel(r)}</td>
                <td className="p-2 hidden md:table-cell text-xs">
                  {[r.quality, r.language].filter(Boolean).join(" · ") || "—"}
                </td>
                <td className="p-2">
                  <span
                    className={`rounded px-2 py-0.5 text-xs ${STATUS_STYLE[r.status as Status] ?? "bg-muted"}`}
                  >
                    {r.status}
                  </span>
                </td>
                <td className="p-2 text-xs text-muted-foreground max-w-[320px]">
                  {(r.reasons ?? []).join(" · ") || "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex justify-between items-center text-sm">
        <Button
          variant="outline"
          size="sm"
          disabled={offset === 0}
          onClick={() => setOffset(Math.max(0, offset - 50))}
        >
          Prev
        </Button>
        <span className="text-muted-foreground">
          {total ? `${offset + 1}–${Math.min(offset + 50, total)} of ${total}` : "0"}
        </span>
        <Button
          variant="outline"
          size="sm"
          disabled={offset + 50 >= total}
          onClick={() => setOffset(offset + 50)}
        >
          Next
        </Button>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{selected.size} invalid record(s) hatayein?</DialogTitle>
            <DialogDescription>
              Har record ka poora backup pehle save hoga aur Backups list se wapas laaya ja sakta
              hai. Telegram storage ki files delete nahi hongi. Re-upload list mein ye entries bani
              rahengi. Confirm karne ke liye{" "}
              <span className="font-mono">DELETE {selected.size}</span> likhein.
            </DialogDescription>
          </DialogHeader>
          <Input
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder={`DELETE ${selected.size}`}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={confirmText.trim() !== `DELETE ${selected.size}`}
              onClick={doRemove}
            >
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function BackupBatches() {
  const qc = useQueryClient();
  const list = useServerFn(listMovieBackupBatches);
  const rollback = useServerFn(rollbackMovieBackup);
  const { data } = useQuery({ queryKey: ["admin", "movie-backups"], queryFn: () => list() });
  const [busy, setBusy] = useState<string | null>(null);
  const batches = (data ?? []) as Array<{
    batch_id: string;
    action: string;
    created_at: string;
    created_by: string | null;
    rows: number;
    restored: number;
  }>;
  if (!batches.length) return null;

  const doRollback = async (batchId: string) => {
    if (!confirm(`Backup ${batchId} se records wapas laayein?`)) return;
    setBusy(batchId);
    try {
      const r = await rollback({ data: { batchId } });
      toast.success(
        `${r.restored} record(s) restore hue${r.failed.length ? `, ${r.failed.length} fail` : ""}`,
      );
      qc.invalidateQueries({ queryKey: ["admin", "movie-backups"] });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="p-4 space-y-2">
      <div className="font-semibold flex items-center gap-2">
        <Undo2 className="h-4 w-4" />
        Backups & rollback
      </div>
      <div className="divide-y text-sm">
        {batches.map((b) => (
          <div key={b.batch_id} className="py-2 flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className="font-mono text-xs">{b.batch_id}</div>
              <div className="text-xs text-muted-foreground">
                {b.rows} row(s) · {new Date(b.created_at).toLocaleString()}
                {b.created_by ? ` · ${b.created_by}` : ""}
                {b.restored ? ` · ${b.restored} restored` : ""}
              </div>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={busy === b.batch_id || b.restored === b.rows}
              onClick={() => doRollback(b.batch_id)}
            >
              {b.restored === b.rows ? "Restored" : "Rollback"}
            </Button>
          </div>
        ))}
      </div>
    </Card>
  );
}
