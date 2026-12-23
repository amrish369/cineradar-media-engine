import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  cancelBroadcast,
  getActiveBroadcast,
  getBroadcastBotStats,
  runBroadcastBatch,
  startBroadcast,
} from "@/lib/admin/broadcast.functions";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Send } from "lucide-react";

export const Route = createFileRoute("/_authenticated/admin/broadcast")({
  head: () => ({
    meta: [
      { title: "CineRadar Broadcast" },
      {
        name: "description",
        content: "Send and review broadcast messages for CineRadar Telegram bot users.",
      },
      { property: "og:title", content: "CineRadar Broadcast" },
      {
        property: "og:description",
        content: "Send and review broadcast messages for CineRadar Telegram bot users.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: BroadcastPage,
});

type BotProgress = {
  bot_id: number;
  bot_username: string | null;
  status: "running" | "done" | "cancelled" | "error";
  total: number;
  processed: number;
  success: number;
  failed: number;
  blocked: number;
  deleted: number;
  rate_limited: number;
  last_error: string | null;
  lock_until: string;
};

type BotStats = {
  bot_id: number;
  bot_username: string;
  active: number;
  blocked: number;
  deleted: number;
};

type Job = {
  id: number;
  status: "running" | "done" | "cancelled";
  total: number;
  processed: number;
  success: number;
  failed: number;
  blocked: number;
  deleted: number;
  last_error: string | null;
  started_at: string;
  finished_at: string | null;
  bots: BotProgress[];
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function BroadcastPage() {
  const start = useServerFn(startBroadcast);
  const runBatch = useServerFn(runBroadcastBatch);
  const cancel = useServerFn(cancelBroadcast);
  const getActive = useServerFn(getActiveBroadcast);
  const getStats = useServerFn(getBroadcastBotStats);
  const [stats, setStats] = useState<BotStats[] | null>(null);
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false);
  const stopRef = useRef(false);

  // Keep sending batches while this page is open and the job is running.
  const drive = useCallback(
    async (id: number) => {
      stopRef.current = false;
      setBusy(true);
      let errors = 0;
      try {
        while (!stopRef.current) {
          try {
            const j = (await runBatch({ data: { id } })) as Job | null;
            errors = 0;
            if (!j) break;
            setJob(j);
            if (j.status !== "running") {
              if (j.status === "done")
                toast.success(`Broadcast done: ${j.success}/${j.processed} delivered`);
              getStats()
                .then((s) => setStats(s as BotStats[]))
                .catch(() => {});
              break;
            }
            // If every bot is waiting out a Telegram rate limit, wait instead of polling hard.
            const waits = j.bots
              .filter((b) => b.status === "running")
              .map((b) => new Date(b.lock_until).getTime() - Date.now());
            const minWait = waits.length ? Math.min(...waits) : 0;
            await sleep(Math.min(Math.max(300, minWait), 15000));
          } catch (e) {
            if (++errors >= 5) {
              toast.error(`Paused: ${(e as Error)?.message ?? "network error"}. Press Resume.`);
              break;
            }
            await sleep(2000 * errors);
          }
        }
      } finally {
        setBusy(false);
      }
    },
    [runBatch, getStats],
  );

  useEffect(() => {
    getStats()
      .then((s) => setStats(s as BotStats[]))
      .catch(() => {});
    getActive()
      .then((j) => {
        if (j) {
          setJob(j as Job);
          drive((j as Job).id);
        }
      })
      .catch(() => {});
    return () => {
      stopRef.current = true;
    };
  }, [getActive, getStats, drive]);

  const submit = async () => {
    if (!text.trim()) return toast.error("Message required");
    const who = stats?.length
      ? stats.map((b) => `@${b.bot_username}: ${b.active} users`).join("\n")
      : "all bots";
    if (!confirm(`Every bot will send to all of its own users:\n${who}\n\nSend now?`)) return;
    try {
      const j = (await start({ data: { text, photo_url: photo.trim() || undefined } })) as Job;
      setJob(j);
      toast.success(`Broadcast #${j.id} started: ${j.bots.length} bot(s), ${j.total} messages`);
      drive(j.id);
    } catch (e) {
      toast.error((e as Error).message ?? "Failed");
    }
  };

  const onCancel = async () => {
    if (!job || !confirm("Stop this broadcast? Users already messaged stay messaged.")) return;
    stopRef.current = true;
    const j = (await cancel({ data: { id: job.id } })) as Job | null;
    if (j) setJob(j);
    toast.message("Broadcast cancelled");
  };

  const running = job?.status === "running";
  const pct = job && job.total ? Math.min(100, Math.round((job.processed / job.total) * 100)) : 0;

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl md:text-3xl font-bold">Broadcast</h1>
        <p className="text-sm text-muted-foreground">
          Each enabled bot sends the message to all of its own users. Someone who uses both bots
          gets it from both. Keep this page open while it runs.
        </p>
      </div>

      {stats && stats.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {stats.map((b) => (
            <Card key={b.bot_id} className="p-3">
              <div className="font-semibold truncate">@{b.bot_username}</div>
              <div className="text-xs text-muted-foreground">
                {b.active} active · {b.blocked} blocked · {b.deleted} deleted
              </div>
            </Card>
          ))}
        </div>
      )}

      <Card className="p-4 space-y-4">
        <div>
          <Label>Message (HTML allowed)</Label>
          <Textarea
            rows={8}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Hello everyone!"
            disabled={running}
          />
        </div>
        <div>
          <Label>Optional photo URL</Label>
          <Input
            value={photo}
            onChange={(e) => setPhoto(e.target.value)}
            placeholder="https://…"
            disabled={running}
          />
        </div>
        <Button onClick={submit} disabled={running || busy} className="w-full sm:w-auto">
          <Send className="h-4 w-4 mr-2" />
          {running ? "Broadcast running…" : "Send broadcast"}
        </Button>
      </Card>

      {job && (
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">
              Broadcast #{job.id} · <span className="capitalize">{job.status}</span>
            </h2>
            {running && (
              <div className="flex gap-2">
                {!busy && (
                  <Button size="sm" variant="outline" onClick={() => drive(job.id)}>
                    Resume
                  </Button>
                )}
                <Button size="sm" variant="destructive" onClick={onCancel}>
                  Cancel
                </Button>
              </div>
            )}
          </div>
          <div className="h-2 w-full rounded bg-muted overflow-hidden">
            <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
          </div>
          <div className="text-xs text-muted-foreground">
            {job.processed} / {job.total} messages processed across all bots ({pct}%)
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            <div>
              <div className="text-muted-foreground text-xs">Success</div>
              <div className="font-bold text-lg text-green-600">{job.success}</div>
            </div>
            <div>
              <div className="text-muted-foreground text-xs">Failed</div>
              <div className="font-bold text-lg text-red-600">{job.failed}</div>
            </div>
            <div>
              <div className="text-muted-foreground text-xs">Blocked</div>
              <div className="font-bold text-lg text-amber-600">{job.blocked}</div>
            </div>
            <div>
              <div className="text-muted-foreground text-xs">Deleted</div>
              <div className="font-bold text-lg">{job.deleted}</div>
            </div>
          </div>
          {job.bots.length > 0 && (
            <div className="space-y-3 pt-2 border-t">
              {job.bots.map((b) => (
                <BotProgressRow key={b.bot_id} b={b} />
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function BotProgressRow({ b }: { b: BotProgress }) {
  const pct = b.total ? Math.min(100, Math.round((b.processed / b.total) * 100)) : 100;
  const waitingSecs = Math.ceil((new Date(b.lock_until).getTime() - Date.now()) / 1000);
  const label =
    b.status === "running" && waitingSecs > 25
      ? `rate limited, resuming in ${waitingSecs}s`
      : b.status === "error"
        ? "stopped"
        : b.status;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-medium truncate">@{b.bot_username}</span>
        <span className="text-xs text-muted-foreground capitalize">{label}</span>
      </div>
      <div className="h-1.5 w-full rounded bg-muted overflow-hidden">
        <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
      </div>
      <div className="text-xs text-muted-foreground">
        {b.processed}/{b.total} · ✅ {b.success} · ❌ {b.failed} · 🚫 {b.blocked} · 🗑 {b.deleted}
        {b.rate_limited > 0 && ` · ⏳ ${b.rate_limited} rate-limit pauses`}
      </div>
      {b.last_error && <div className="text-xs text-red-500 break-words">{b.last_error}</div>}
    </div>
  );
}
