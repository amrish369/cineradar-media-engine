import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  getJoinExitDashboard,
  releaseHeldUsers,
  saveJoinExitSettings,
} from "@/lib/admin/join-exit.functions";
import { exitReasonLabel } from "@/lib/telegram/join-exit";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/admin/join-exit")({
  head: () => ({
    meta: [
      { title: "CineRadar Join & Exit" },
      {
        name: "description",
        content:
          "Make new group members start the bot, and see why users leave the CineRadar groups.",
      },
      { property: "og:title", content: "CineRadar Join & Exit" },
      {
        property: "og:description",
        content:
          "Make new group members start the bot, and see why users leave the CineRadar groups.",
      },
    ],
  }),
  component: JoinExitPage,
});

const DM_STATUS: Record<string, { label: string; cls: string }> = {
  sent: { label: "DM gaya", cls: "bg-blue-500/10 text-blue-600" },
  not_started: { label: "Bot start nahi", cls: "bg-amber-500/10 text-amber-600" },
  blocked: { label: "Bot blocked", cls: "bg-red-500/10 text-red-600" },
  failed: { label: "DM fail", cls: "bg-red-500/10 text-red-600" },
  recent: { label: "30 din mein pooch chuke", cls: "bg-muted text-muted-foreground" },
  off: { label: "Feedback off", cls: "bg-muted text-muted-foreground" },
};

const GROUP_LABEL: Record<string, string> = { main: "Main", backup: "Backup", promo: "Promotion" };

function JoinExitPage() {
  const qc = useQueryClient();
  const load = useServerFn(getJoinExitDashboard);
  const save = useServerFn(saveJoinExitSettings);
  const release = useServerFn(releaseHeldUsers);
  const [days, setDays] = useState(30);
  const [group, setGroup] = useState<"all" | "main" | "backup" | "promo">("all");
  const [releasing, setReleasing] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin", "join-exit", days, group],
    queryFn: () => load({ data: { days, group } }),
  });

  const toggle = async (
    key: "join_start_gate" | "join_start_mute" | "exit_feedback",
    v: boolean,
  ) => {
    try {
      await save({ data: { [key]: v } });
      toast.success(v ? "On ho gaya" : "Off ho gaya");
      qc.invalidateQueries({ queryKey: ["admin", "join-exit"] });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const releaseAll = async (ids?: number[]) => {
    setReleasing(true);
    try {
      const r = await release({ data: { ids } });
      if (r.done) toast.success(`${r.done}/${r.total} users ko group mein le liya`);
      else toast.error(r.errors[0] || "Koi pending user nahi");
      qc.invalidateQueries({ queryKey: ["admin", "join-exit"] });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setReleasing(false);
    }
  };

  const s = data?.settings;
  const sum = data?.summary;
  const maxReason = Math.max(1, ...(sum?.byReason.map((r) => r.count) ?? [1]));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl md:text-3xl font-bold">Join & Exit</h1>
        <p className="text-sm text-muted-foreground">
          Group join karne wale pehle bot Start karein, aur jo group chhodein unse poochho kyun.
          Sirf Main, Backup aur Promotion groups par chalta hai.
        </p>
      </div>

      {error && <Card className="p-4 text-sm text-destructive">{(error as Error).message}</Card>}
      {data && !data.ready && (
        <Card className="p-4 text-sm border-amber-500/40 bg-amber-500/5">
          Pehle Supabase SQL editor mein migration{" "}
          <code>20261227010000_join_start_exit_feedback.sql</code> run karein. Uske bina bot purane
          tareeke se chalta rahega (join request turant approve, koi exit survey nahi).
        </Card>
      )}

      <Card className="p-4 space-y-4">
        <h2 className="font-semibold">Settings</h2>
        <SettingRow
          title="Join request par pehle bot Start"
          desc="Group mein “Approve new members” on ho to request tab tak rukegi jab tak user bot Start na kare. Start karte hi approve, phir Main/Backup/Promotion force-join aage chalta hai."
          checked={!!s?.join_start_gate}
          disabled={!s}
          onChange={(v) => toggle("join_start_gate", v)}
        />
        <SettingRow
          title="Direct join par mute jab tak Start na kare"
          desc="Jo group mein seedha join karte hain (bina approval) unhe bot Start karne tak message nahi karne dega. Bot ko group mein “Ban users” permission chahiye. Sirf supergroups."
          checked={!!s?.join_start_mute}
          disabled={!s}
          onChange={(v) => toggle("join_start_mute", v)}
        />
        <SettingRow
          title="Group chhodne par “kyun chhoda?” poochho"
          desc="User khud group chhode to bot DM mein ek-tap reasons bhejta hai. Ek user se 30 din mein ek hi baar. Admin ke nikaale hue users ko nahi poochta."
          checked={!!s?.exit_feedback}
          disabled={!s}
          onChange={(v) => toggle("exit_feedback", v)}
        />
      </Card>

      {data?.ready && data.gate && (
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Bot Start ka wait</h2>
            {data.pending.length > 0 && (
              <Button size="sm" variant="outline" disabled={releasing} onClick={() => releaseAll()}>
                Sabko bina Start ke andar lo
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Mini label="Request pending" value={data.gate.pendingRequests} />
            <Mini label="Muted (Start ka wait)" value={data.gate.pendingMuted} />
            <Mini label={`Start karke aaye · ${days} din`} value={data.gate.doneInPeriod} />
            <Mini label="Fail" value={data.gate.failedInPeriod} />
          </div>
          {data.pending.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left">
                  <tr>
                    <th className="p-2">User</th>
                    <th className="p-2">Group</th>
                    <th className="p-2">Type</th>
                    <th className="p-2">Status</th>
                    <th className="p-2">Kab</th>
                    <th className="p-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {data.pending.map((p) => (
                    <tr key={p.id} className="border-t">
                      <td className="p-2">
                        {p.username ? `@${p.username}` : p.first_name || p.user_id}
                      </td>
                      <td className="p-2">{p.chat_title}</td>
                      <td className="p-2">{p.kind === "request" ? "Join request" : "Muted"}</td>
                      <td className="p-2 text-xs">
                        {p.status === "failed" ? (
                          <span className="text-red-600">{p.last_error || "fail"}</span>
                        ) : p.dm_sent || p.kind === "muted" ? (
                          "Start ka wait"
                        ) : (
                          <span className="text-amber-600">DM nahi gaya</span>
                        )}
                      </td>
                      <td className="p-2 text-xs text-muted-foreground">
                        {new Date(p.created_at).toLocaleString()}
                      </td>
                      <td className="p-2 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={releasing}
                          onClick={() => releaseAll([p.id])}
                        >
                          Andar lo
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Group kyun chhoda?</h2>
        <div className="flex gap-2">
          <select
            className="h-9 rounded-md border bg-background px-2 text-sm"
            value={group}
            onChange={(e) => setGroup(e.target.value as typeof group)}
            aria-label="Group"
          >
            <option value="all">Sab groups</option>
            <option value="main">Main</option>
            <option value="backup">Backup</option>
            <option value="promo">Promotion</option>
          </select>
          <select
            className="h-9 rounded-md border bg-background px-2 text-sm"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            aria-label="Period"
          >
            {[7, 30, 90].map((d) => (
              <option key={d} value={d}>
                Last {d} days
              </option>
            ))}
          </select>
        </div>
      </div>

      {isLoading && <Card className="p-6 text-center text-sm text-muted-foreground">Loading…</Card>}

      {sum && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <Mini label="Group chhoda" value={sum.left} />
            <Mini label="Survey bheja" value={sum.asked} />
            <Mini
              label="Jawab diya"
              value={sum.answered}
              sub={sum.asked ? `${Math.round((sum.answered / sum.asked) * 100)}%` : undefined}
            />
            <Mini label="Wapas aaye" value={sum.rejoined} />
            <Mini label="DM nahi pahuncha" value={sum.unreachable} />
          </div>

          <Card className="p-4">
            <h3 className="font-semibold mb-3">Reasons</h3>
            {sum.answered === 0 ? (
              <div className="text-sm text-muted-foreground">Abhi kisi ne jawab nahi diya.</div>
            ) : (
              <div className="space-y-2">
                {sum.byReason.map((r) => (
                  <div key={r.code} className="text-sm">
                    <div className="flex justify-between">
                      <span>{r.label}</span>
                      <span className="font-semibold">{r.count}</span>
                    </div>
                    <div className="h-1.5 mt-1 rounded bg-muted overflow-hidden">
                      <div
                        className="h-full bg-primary/70"
                        style={{ width: `${(r.count / maxReason) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th className="p-2">User</th>
                  <th className="p-2">Group</th>
                  <th className="p-2">Reason</th>
                  <th className="p-2">DM</th>
                  <th className="p-2">Chhoda</th>
                </tr>
              </thead>
              <tbody>
                {data.exits.length === 0 && (
                  <tr>
                    <td colSpan={5} className="p-6 text-center text-muted-foreground">
                      Is period mein kisi ne group nahi chhoda.
                    </td>
                  </tr>
                )}
                {data.exits.map((r) => {
                  const st = DM_STATUS[r.dm_status] ?? { label: r.dm_status, cls: "bg-muted" };
                  return (
                    <tr key={r.id} className="border-t align-top">
                      <td className="p-2">
                        {r.username ? `@${r.username}` : r.first_name || r.user_id}
                      </td>
                      <td className="p-2">
                        {r.chat_title}{" "}
                        <Badge variant="outline" className="ml-1">
                          {GROUP_LABEL[r.group_kind] ?? r.group_kind}
                        </Badge>
                      </td>
                      <td className="p-2">
                        {r.reason ? (
                          exitReasonLabel(r.reason)
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                        {r.comment && (
                          <div className="text-xs text-muted-foreground mt-1">“{r.comment}”</div>
                        )}
                        {r.rejoined_at && (
                          <div className="text-xs text-green-600 mt-1">🔙 Wapas aa gaya</div>
                        )}
                      </td>
                      <td className="p-2">
                        <span className={`text-xs rounded px-2 py-0.5 ${st.cls}`}>{st.label}</span>
                      </td>
                      <td className="p-2 text-xs text-muted-foreground">
                        {new Date(r.left_at).toLocaleString()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  );
}

function SettingRow(props: {
  title: string;
  desc: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <div className="text-sm font-medium">{props.title}</div>
        <div className="text-xs text-muted-foreground max-w-2xl">{props.desc}</div>
      </div>
      <Switch checked={props.checked} disabled={props.disabled} onCheckedChange={props.onChange} />
    </div>
  );
}

function Mini({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <Card className="p-3">
      <div className="text-xl font-bold">
        {value.toLocaleString()}{" "}
        {sub && <span className="text-sm font-normal text-muted-foreground">{sub}</span>}
      </div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </Card>
  );
}
