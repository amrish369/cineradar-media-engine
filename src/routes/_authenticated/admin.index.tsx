import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  getDashboardStats,
  getDashboardInsights,
  listActivity,
} from "@/lib/admin/dashboard.functions";
import { getHealthStatus, getDbUsage, runDbCleanup } from "@/lib/admin/health.functions";
import { formatBytes } from "@/lib/telegram/broadcast";
import { cleanupJobOk } from "@/lib/admin/cleanup";
import { toast } from "sonner";
import { Progress } from "@/components/ui/progress";
import { useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Film,
  Tv,
  Users,
  UserCheck,
  UserX,
  Inbox,
  Bot,
  Archive,
  Settings,
  UserPlus,
  Download,
  RefreshCw,
} from "lucide-react";

export const Route = createFileRoute("/_authenticated/admin/")({
  head: () => ({
    meta: [
      { title: "CineRadar Admin Dashboard" },
      {
        name: "description",
        content:
          "CineRadar bot overview, recent activity, movie catalog and administrator controls.",
      },
      { property: "og:title", content: "CineRadar Admin Dashboard" },
      {
        property: "og:description",
        content:
          "CineRadar bot overview, recent activity, movie catalog and administrator controls.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Dashboard,
});

function Stat({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: React.ReactNode;
  value: React.ReactNode;
}) {
  return (
    <Card className="p-4 flex items-center gap-4">
      <div className="rounded-lg bg-primary/10 p-3">
        <Icon className="h-5 w-5 text-primary" />
      </div>
      <div>
        <div className="text-2xl font-bold">{value}</div>
        <div className="text-xs text-muted-foreground">{label}</div>
      </div>
    </Card>
  );
}

function Dashboard() {
  const stats = useServerFn(getDashboardStats);
  const activity = useServerFn(listActivity);
  const { data: s } = useQuery({
    queryKey: ["admin", "stats"],
    queryFn: () => stats(),
    refetchInterval: 30000,
  });
  const { data: a } = useQuery({ queryKey: ["admin", "activity"], queryFn: () => activity() });
  const insights = useServerFn(getDashboardInsights);
  const { data: ins } = useQuery({
    queryKey: ["admin", "insights"],
    queryFn: () => insights(),
    refetchInterval: 60000,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold">Dashboard</h1>
          <p className="text-sm text-muted-foreground">Overview of your bot.</p>
        </div>
        <Button asChild variant="outline" size="sm" className="self-start">
          <Link to="/admin/settings">
            <Settings /> Bot admins
          </Link>
        </Button>
      </div>
      {ins && !ins.ready && (
        <Card className="p-4 text-sm border-amber-500/40 bg-amber-500/5">
          Graph, downloads aur search report ke liye migration{" "}
          <code>20261218010000_dashboard_insights.sql</code> Supabase SQL editor mein run karein.
          Data us din se jama hona shuru hoga.
        </Card>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat icon={UserPlus} label="Aaj ke naye users" value={ins?.today.newUsers ?? "—"} />
        <Stat icon={Download} label="Aaj ke downloads" value={ins?.today.downloads ?? "—"} />
        <Stat icon={UserCheck} label="Aaj active users" value={ins?.today.activeUsers ?? "—"} />
        <Link to="/admin/requests">
          <Stat icon={Inbox} label="Aaj ki requests" value={ins?.today.requests ?? "—"} />
        </Link>
      </div>

      <HealthCards />
      <DbUsageCard />

      <DailyChart rows={ins?.daily ?? []} />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Link to="/admin/movies">
          <Stat icon={Film} label="Movies" value={s?.totalMovies ?? "—"} />
        </Link>
        <Link to="/admin/series">
          <Stat icon={Tv} label="Web series files" value={s?.seriesFiles ?? "—"} />
        </Link>
        <Stat icon={Archive} label="Archived" value={s?.archivedMovies ?? "—"} />
        <Stat icon={Users} label="Total users" value={s?.totalUsers ?? "—"} />
        <Stat icon={UserCheck} label="Active (7d)" value={s?.activeUsers ?? "—"} />
        <Stat icon={UserX} label="Banned" value={s?.bannedUsers ?? "—"} />
        <Stat icon={Inbox} label="Pending requests" value={s?.pendingRequests ?? "—"} />
        <Stat icon={Bot} label="Bots configured" value={s?.totalBots ?? "—"} />
      </div>

      <TopDownloads rows={ins?.topDownloads ?? []} />

      <Card className="p-4">
        <h2 className="font-semibold mb-3">Recent broadcasts</h2>
        <div className="space-y-2 text-sm">
          {(s?.recentBroadcasts ?? []).length === 0 && (
            <div className="text-muted-foreground">No broadcasts yet.</div>
          )}
          {(s?.recentBroadcasts ?? []).map((b) => (
            <div key={b.id} className="flex justify-between border-b pb-2 last:border-0">
              <div className="truncate max-w-[60%]">{b.message}</div>
              <div className="text-muted-foreground text-xs">
                {b.success}/{b.total} · {new Date(b.created_at).toLocaleString()}
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card className="p-4">
        <h2 className="font-semibold mb-3">Activity log</h2>
        <div className="space-y-1 text-sm max-h-80 overflow-auto">
          {(a?.rows ?? []).map((r) => (
            <div key={r.id} className="flex justify-between gap-2 border-b py-1 last:border-0">
              <div>
                <span className="font-mono text-xs">{r.action}</span>{" "}
                <span className="text-muted-foreground">· {r.admin_email}</span>
              </div>
              <div className="text-xs text-muted-foreground shrink-0">
                {new Date(r.created_at).toLocaleString()}
              </div>
            </div>
          ))}
          {(a?.rows ?? []).length === 0 && (
            <div className="text-muted-foreground">No activity yet.</div>
          )}
        </div>
      </Card>
    </div>
  );
}

const SERIES = [
  { key: "newUsers", label: "Naye users", color: "hsl(217 91% 60%)" },
  { key: "activeUsers", label: "Active users", color: "hsl(142 71% 45%)" },
  { key: "downloads", label: "Downloads", color: "hsl(25 95% 53%)" },
  { key: "requests", label: "Requests", color: "hsl(280 65% 60%)" },
] as const;
type SeriesKey = (typeof SERIES)[number]["key"];
type DailyRow = { day: string } & Record<SeriesKey, number>;

function DailyChart({ rows }: { rows: DailyRow[] }) {
  const [on, setOn] = useState<Record<SeriesKey, boolean>>({
    newUsers: true,
    activeUsers: true,
    downloads: true,
    requests: true,
  });
  const data = rows.map((r) => ({
    ...r,
    label: new Date(`${r.day}T00:00:00`).toLocaleDateString(undefined, {
      day: "numeric",
      month: "short",
    }),
  }));
  const totals = SERIES.map((s) => ({
    ...s,
    total: rows.reduce((n, r) => n + (r[s.key] || 0), 0),
  }));
  return (
    <Card className="p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between mb-3">
        <h2 className="font-semibold">Pichhle 30 din</h2>
        <div className="flex flex-wrap gap-2">
          {totals.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => setOn({ ...on, [s.key]: !on[s.key] })}
              className={`text-xs rounded-full border px-2.5 py-1 flex items-center gap-1.5 ${on[s.key] ? "" : "opacity-40"}`}
            >
              <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
              {s.label} <span className="font-semibold">{s.total.toLocaleString()}</span>
            </button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <div className="h-64 flex items-center justify-center text-sm text-muted-foreground">
          Abhi graph ke liye data nahi hai.
        </div>
      ) : (
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11 }}
                interval="preserveStartEnd"
                minTickGap={20}
              />
              <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
              <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8 }} />
              {SERIES.filter((s) => on[s.key]).map((s) => (
                <Line
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={s.color}
                  strokeWidth={2}
                  dot={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

function TopDownloads({
  rows,
}: {
  rows: { title: string; mediaType: string; downloads: number; users: number }[];
}) {
  const max = Math.max(1, ...rows.map((r) => r.downloads));
  return (
    <Card className="p-4">
      <h2 className="font-semibold mb-3">
        Top 10 downloads <span className="text-xs font-normal text-muted-foreground">· 30 din</span>
      </h2>
      {rows.length === 0 && (
        <div className="text-sm text-muted-foreground">Abhi koi download record nahi hua.</div>
      )}
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={`${r.title}-${i}`} className="text-sm">
            <div className="flex justify-between gap-2">
              <div className="truncate">
                <span className="text-muted-foreground mr-2">{i + 1}.</span>
                {r.mediaType === "series" ? (
                  <Tv className="inline h-3.5 w-3.5 mr-1" />
                ) : (
                  <Film className="inline h-3.5 w-3.5 mr-1" />
                )}
                {r.title}
              </div>
              <div className="shrink-0 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">{r.downloads}</span> · {r.users}{" "}
                users
              </div>
            </div>
            <div className="h-1.5 mt-1 rounded bg-muted overflow-hidden">
              <div
                className="h-full bg-primary/70"
                style={{ width: `${(r.downloads / max) * 100}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

type Level = "ok" | "warn" | "error" | "off";
const DOT: Record<Level, string> = {
  ok: "bg-green-500",
  warn: "bg-amber-500",
  error: "bg-red-500",
  off: "bg-muted-foreground/40",
};

function HealthItem({ title, level, detail }: { title: string; level: Level; detail: string }) {
  return (
    <div className="flex items-start gap-2 rounded-md border p-3">
      <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${DOT[level]}`} />
      <div className="min-w-0">
        <div className="text-sm font-medium">{title}</div>
        <div className="text-xs text-muted-foreground break-words">{detail}</div>
      </div>
    </div>
  );
}

function DbUsageCard() {
  const get = useServerFn(getDbUsage);
  const {
    data: d,
    isFetching,
    refetch,
    error,
  } = useQuery({
    queryKey: ["admin", "db-usage"],
    queryFn: () => get(),
    refetchInterval: 300000,
  });
  const [showTables, setShowTables] = useState(false);
  const clean = useServerFn(runDbCleanup);
  const cleanup = useMutation({
    mutationFn: () => clean(),
    onSuccess: (r) => {
      toast.success(
        r.total
          ? `${r.total.toLocaleString()} purani rows hatayi`
          : "Saaf hai, hatane layak kuch nahi mila",
      );
      refetch();
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const bar = d?.available
    ? d.level === "error"
      ? "[&>div]:bg-red-500"
      : d.level === "warn"
        ? "[&>div]:bg-amber-500"
        : "[&>div]:bg-emerald-500"
    : "";
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-semibold">🗄️ Database storage</h2>
        <Button variant="ghost" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={isFetching ? "animate-spin" : ""} /> Refresh
        </Button>
      </div>
      {error && <div className="text-sm text-destructive">{(error as Error).message}</div>}
      {!d && !error && <div className="text-sm text-muted-foreground">Check kar raha hai…</div>}
      {d && !d.available && <div className="text-sm text-muted-foreground">{d.detail}</div>}
      {d?.available && (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div>
              <div className="text-xs text-muted-foreground">Used</div>
              <div className="text-lg font-semibold">{formatBytes(d.used_bytes)}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Baki</div>
              <div className="text-lg font-semibold">{formatBytes(d.free_bytes)}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Limit</div>
              <div className="text-lg font-semibold">{formatBytes(d.limit_bytes)}</div>
            </div>
          </div>
          <Progress value={d.percent} className={bar} />
          <div className="text-xs text-muted-foreground">
            {d.percent}% use ho chuka
            {d.level !== "ok" ? " — jaldi cleanup ya plan upgrade karo" : ""}. Limit badalne ke liye
            env <code>DB_STORAGE_LIMIT_MB</code>.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => cleanup.mutate()}
              disabled={cleanup.isPending}
            >
              {cleanup.isPending ? "Saaf ho raha hai…" : "🧹 Clean up now"}
            </Button>
            {cleanup.data && cleanup.data.tables.length > 0 && (
              <span className="text-xs text-muted-foreground">
                {cleanup.data.tables
                  .map((t) => `${t.name}: ${t.rows.toLocaleString()}`)
                  .join(" · ")}
              </span>
            )}
          </div>
          {d.cleanup_jobs.length > 0 && (
            <div className="space-y-1 text-xs">
              <div className="text-muted-foreground">Auto cleanup (roz):</div>
              {d.cleanup_jobs.map((j) => (
                <div key={j.name} className="flex justify-between gap-2">
                  <span className="truncate font-mono">
                    {cleanupJobOk(j) ? "✅" : "⚠️"} {j.name}
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    {!j.active
                      ? "paused"
                      : j.last_run
                        ? `${new Date(j.last_run).toLocaleString("en-IN")} · ${j.last_status ?? "?"}`
                        : "abhi tak nahi chala"}
                  </span>
                </div>
              ))}
            </div>
          )}
          {d.tables.length > 0 && (
            <div>
              <Button
                variant="link"
                size="sm"
                className="px-0"
                onClick={() => setShowTables((v) => !v)}
              >
                {showTables ? "Tables chhupao" : "Sabse badi tables dikhao"}
              </Button>
              {showTables && (
                <div className="mt-1 space-y-1 text-sm">
                  {d.tables.map((t) => (
                    <div
                      key={t.name}
                      className="flex justify-between gap-2 border-b py-1 last:border-0"
                    >
                      <span className="truncate font-mono text-xs">{t.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {formatBytes(t.bytes)} · ~{t.rows.toLocaleString()} rows
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function HealthCards() {
  const health = useServerFn(getHealthStatus);
  const {
    data: h,
    isFetching,
    refetch,
    error,
  } = useQuery({
    queryKey: ["admin", "health"],
    queryFn: () => health(),
    refetchInterval: 120000,
  });
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-semibold">Health</h2>
        <Button variant="ghost" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={isFetching ? "animate-spin" : ""} /> Check
        </Button>
      </div>
      {error && <div className="text-sm text-destructive">{(error as Error).message}</div>}
      {!h && !error && <div className="text-sm text-muted-foreground">Check kar raha hai…</div>}
      {h && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {h.bots.length === 0 && (
            <HealthItem title="Bots" level="error" detail="Koi bot configured nahi" />
          )}
          {h.bots.map((b) => (
            <HealthItem
              key={b.id}
              title={`🤖 ${b.username ? `@${b.username}` : b.name}${b.active ? " · active" : ""}`}
              level={b.level}
              detail={b.detail}
            />
          ))}
          <HealthItem title="📢 Main group" level={h.main.level} detail={h.main.detail} />
          <HealthItem title="🗂️ Backup group" level={h.backup.level} detail={h.backup.detail} />
          <HealthItem
            title="💾 Storage channel"
            level={h.storage.level}
            detail={h.storage.detail}
          />
          <HealthItem
            title="📣 Broadcast"
            level={h.broadcast.level}
            detail={
              h.broadcast.detail +
              (h.broadcast.progress
                ? ` · ${h.broadcast.progress.processed}/${h.broadcast.progress.total}`
                : "")
            }
          />
        </div>
      )}
    </Card>
  );
}
