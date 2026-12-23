import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  listSeriesReuploads,
  scanSeriesReuploads,
  finalizeSeriesReupload,
  cancelSeriesReupload,
} from "@/lib/admin/series-reupload.functions";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Upload, Download, RefreshCw } from "lucide-react";
import { downloadText, slotLabel, toCsv } from "./download";

type Status = "pending" | "uploaded" | "resolved" | "cancelled";
type ReuploadItem = {
  id: number;
  movie_id: number;
  series_title: string;
  season: number | null;
  episode_start: number | null;
  episode_end: number | null;
  combined: boolean;
  quality: string | null;
  language: string | null;
  reason: string | null;
  status: string;
  candidate_movie_id: number | null;
  resolved_movie_id: number | null;
  note: string | null;
  file_ref: { file_id?: string | null; storage_message_id?: number | null } | null;
};
const STYLE: Record<Status, string> = {
  pending: "bg-amber-500/10 text-amber-700",
  uploaded: "bg-blue-500/10 text-blue-700",
  resolved: "bg-green-500/10 text-green-700",
  cancelled: "bg-muted text-muted-foreground",
};

export function SeriesReuploadPanel() {
  const qc = useQueryClient();
  const list = useServerFn(listSeriesReuploads);
  const scan = useServerFn(scanSeriesReuploads);
  const finalize = useServerFn(finalizeSeriesReupload);
  const cancel = useServerFn(cancelSeriesReupload);
  const [status, setStatus] = useState<Status | null>("pending");
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState<number | "scan" | null>(null);

  const { data, isFetching, error } = useQuery({
    queryKey: ["admin", "series-reupload", status, offset],
    queryFn: () => list({ data: { status, offset } }),
  });
  const rows = (data?.rows ?? []) as ReuploadItem[];
  const total = data?.total ?? 0;
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin", "series-reupload"] });

  const act = async <T,>(id: number | "scan", fn: () => Promise<T>, ok: (r: T) => string) => {
    setBusy(id);
    try {
      const r = await fn();
      toast.success(ok(r));
      refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const exportCsv = () => {
    const csv = toCsv(
      rows.map((r) => ({
        ...r,
        slot: slotLabel(r),
        original_file_id: r.file_ref?.file_id,
        storage_message_id: r.file_ref?.storage_message_id,
      })),
      [
        "movie_id",
        "series_title",
        "slot",
        "quality",
        "language",
        "reason",
        "status",
        "candidate_movie_id",
        "resolved_movie_id",
        "original_file_id",
        "storage_message_id",
        "note",
      ],
    );
    downloadText(`series-reupload-${status ?? "all"}.csv`, csv, "text/csv");
  };

  if (error) return <p className="text-sm text-destructive">{(error as Error).message}</p>;
  if (data && !data.ready)
    return (
      <p className="text-sm text-muted-foreground">
        Re-upload list ke liye pehle database migration chalao (Audit tab dekho).
      </p>
    );

  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="max-w-xl">
          <div className="font-semibold flex items-center gap-2">
            <Upload className="h-4 w-4" />
            Re-upload list
          </div>
          <p className="text-sm text-muted-foreground">
            Audit mein jo files kharab mili woh yahan hain. Storage channel mein sahi naam (jaise
            "Mirzapur S02E05 720p") se nayi file daalo, woh apne aap yahan "uploaded" ho jayegi.
            Phir "Verify & replace" dabao: nayi file check hogi aur purane record mein lag jayegi,
            duplicate nahi banega.
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button
            size="sm"
            variant="outline"
            disabled={busy === "scan"}
            onClick={() =>
              act(
                "scan",
                () => scan(),
                (r) => `${r.linked} nayi file(s) mili`,
              )
            }
          >
            <RefreshCw className="h-4 w-4 mr-2" />
            Check uploads
          </Button>
          <Button size="sm" variant="outline" disabled={!rows.length} onClick={exportCsv}>
            <Download className="h-4 w-4 mr-2" />
            CSV
          </Button>
        </div>
      </div>
      <div className="flex gap-1 flex-wrap">
        {(["pending", "uploaded", "resolved", "cancelled"] as Status[]).map((s) => (
          <Button
            key={s}
            size="sm"
            variant={status === s ? "default" : "outline"}
            onClick={() => {
              setStatus(s);
              setOffset(0);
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
          }}
        >
          all
        </Button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th className="p-2">Record</th>
              <th className="p-2">Series</th>
              <th className="p-2">Slot</th>
              <th className="p-2 hidden md:table-cell">Quality / Lang</th>
              <th className="p-2">Reason</th>
              <th className="p-2">Status</th>
              <th className="p-2"></th>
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
                  Koi item nahi.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className="border-t align-top">
                <td className="p-2 font-mono text-xs">
                  #{r.movie_id}
                  {r.candidate_movie_id ? (
                    <div className="text-muted-foreground">new #{r.candidate_movie_id}</div>
                  ) : null}
                </td>
                <td className="p-2 max-w-[160px] truncate">{r.series_title}</td>
                <td className="p-2 font-mono text-xs whitespace-nowrap">{slotLabel(r)}</td>
                <td className="p-2 hidden md:table-cell text-xs">
                  {[r.quality, r.language].filter(Boolean).join(" · ") || "—"}
                </td>
                <td className="p-2 text-xs text-muted-foreground max-w-[260px]">
                  {r.reason}
                  {r.note ? <div className="mt-1">{r.note}</div> : null}
                </td>
                <td className="p-2">
                  <span
                    className={`rounded px-2 py-0.5 text-xs ${STYLE[r.status as Status] ?? "bg-muted"}`}
                  >
                    {r.status}
                  </span>
                </td>
                <td className="p-2 text-right whitespace-nowrap">
                  {r.status === "uploaded" && (
                    <Button
                      size="sm"
                      disabled={busy === r.id}
                      onClick={() =>
                        act(
                          r.id,
                          () => finalize({ data: { id: r.id } }),
                          (x) => `Theek ho gaya, record #${x.resolvedId}`,
                        )
                      }
                    >
                      Verify & replace
                    </Button>
                  )}
                  {(r.status === "pending" || r.status === "uploaded") && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy === r.id}
                      onClick={() => {
                        if (confirm("Is item ko list se hatayein?"))
                          act(
                            r.id,
                            () => cancel({ data: { id: r.id } }),
                            () => "Cancelled",
                          );
                      }}
                    >
                      Cancel
                    </Button>
                  )}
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
    </Card>
  );
}
