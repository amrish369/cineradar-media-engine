import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  getPromoDashboard,
  savePromoGroup,
  togglePromoGroup,
  removePromoGroup,
  resetPromoStats,
  checkPromoGroup,
  listPromoUsers,
} from "@/lib/admin/promotion.functions";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/admin/promotion")({
  head: () => ({
    meta: [
      { title: "CineRadar Promotion Force-Join" },
      {
        name: "description",
        content:
          "Add promotion groups that users must join before using the CineRadar bot, and see how many joined.",
      },
      { property: "og:title", content: "CineRadar Promotion Force-Join" },
      {
        property: "og:description",
        content:
          "Add promotion groups that users must join before using the CineRadar bot, and see how many joined.",
      },
    ],
  }),
  component: PromotionPage,
});

type Form = { id: string | null; title: string; link: string; chat_id: string };
const EMPTY: Form = { id: null, title: "", link: "", chat_id: "" };

interface PromoUser {
  user_id: number;
  username: string | null;
  first_name: string | null;
  joined_at: string | null;
  last_shown_at: string;
  shown_count: number;
}

function PromotionPage() {
  const get = useServerFn(getPromoDashboard);
  const save = useServerFn(savePromoGroup);
  const toggle = useServerFn(togglePromoGroup);
  const remove = useServerFn(removePromoGroup);
  const reset = useServerFn(resetPromoStats);
  const check = useServerFn(checkPromoGroup);
  const users = useServerFn(listPromoUsers);
  const { data, refetch, isLoading, isError } = useQuery({
    queryKey: ["admin", "promotion"],
    queryFn: () => get(),
    refetchInterval: 30_000,
  });
  const [form, setForm] = useState<Form>(EMPTY);
  const [busy, setBusy] = useState<string | null>(null);
  const [health, setHealth] = useState<Record<string, string>>({});
  const [userList, setUserList] = useState<{
    id: string;
    status: "joined" | "not_joined";
    rows: PromoUser[];
  } | null>(null);

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      if (ok) toast.success(ok);
      await refetch();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const onSave = () =>
    run(
      "save",
      async () => {
        await save({
          data: {
            id: form.id,
            title: form.title,
            link: form.link || null,
            chat_id: form.chat_id || null,
          },
        });
        setForm(EMPTY);
      },
      form.id
        ? "Group update ho gaya"
        : "Promotion group add ho gaya — ab users ko join prompt dikhega",
    );

  const onCheckForm = async () => {
    setBusy("check-form");
    try {
      const r = await check({ data: { link: form.link || null, chat_id: form.chat_id || null } });
      if (r.chat_id && !form.chat_id) setForm((f) => ({ ...f, chat_id: String(r.chat_id) }));
      if (r.title && !form.title) setForm((f) => ({ ...f, title: r.title ?? f.title }));
      (r.ok ? toast.success : toast.warning)(r.message);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const onCheckGroup = async (g: { id: string; link: string; chat_id: number | null }) => {
    setBusy(`check-${g.id}`);
    try {
      const r = await check({ data: { link: g.link, chat_id: g.chat_id } });
      setHealth((h) => ({ ...h, [g.id]: r.message }));
    } catch (e) {
      setHealth((h) => ({ ...h, [g.id]: (e as Error).message }));
    } finally {
      setBusy(null);
    }
  };

  const onShowUsers = async (id: string, status: "joined" | "not_joined") => {
    setBusy(`users-${id}-${status}`);
    try {
      const rows = (await users({ data: { id, status } })) as PromoUser[];
      setUserList({ id, status, rows });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (isLoading) return <div className="text-muted-foreground">Loading…</div>;
  if (isError || !data) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-destructive">Promotion data load nahi hua. Dobara try karein.</p>
        <Button variant="outline" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const known = data.knownChats.filter((c) => !data.groups.some((g) => g.chat_id === c.id));

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl md:text-3xl font-bold">Promotion force-join</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Main aur Backup group ke alawa koi naya group ya channel promote karna ho to yahan add
          karo. User bot ko DM ya kisi group mein message karega to pehle in groups ka join prompt
          dikhega, join + Verify ke baad hi bot reply karega. Koi command nahi chahiye — sab yahin
          se.
        </p>
      </div>

      <Card className="p-5 space-y-4">
        <h2 className="font-semibold">
          {form.id ? "Group edit karo" : "Naya promotion group add karo"}
        </h2>
        {known.length > 0 && !form.id && (
          <div className="space-y-2">
            <Label>Bot jin groups/channels mein hai (tap karke chuno)</Label>
            <div className="flex flex-wrap gap-2">
              {known.map((c) => (
                <Button
                  key={c.id}
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setForm({
                      id: null,
                      title: c.title,
                      link: c.username ? `https://t.me/${c.username}` : "",
                      chat_id: String(c.id),
                    })
                  }
                >
                  {c.title}
                  {c.bot_status !== "administrator" && (
                    <span className="ml-1 text-destructive">(admin nahi)</span>
                  )}
                </Button>
              ))}
            </div>
          </div>
        )}
        <div>
          <Label>Button par naam</Label>
          <Input
            value={form.title}
            placeholder="e.g. CineRadar Updates"
            maxLength={60}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
        </div>
        <div>
          <Label>Join link</Label>
          <Input
            value={form.link}
            placeholder="https://t.me/… ya https://t.me/+invite ya @username"
            onChange={(e) => setForm({ ...form, link: e.target.value })}
          />
        </div>
        <div>
          <Label>Chat ID (-100…) — private invite link ho to zaroori</Label>
          <Input
            value={form.chat_id}
            placeholder="-100…"
            inputMode="numeric"
            onChange={(e) => setForm({ ...form, chat_id: e.target.value.trim() })}
          />
          <p className="text-xs text-muted-foreground mt-1">
            Public @username link ho to "Check" dabao, ID khud bhar jayegi. Private group ke liye
            bot ko group mein admin banao — upar list mein apne aap aa jayega.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={onSave} disabled={busy === "save" || !form.title.trim()}>
            {form.id ? "Save changes" : "Add group"}
          </Button>
          <Button
            variant="outline"
            onClick={onCheckForm}
            disabled={busy === "check-form" || (!form.link && !form.chat_id)}
          >
            Check
          </Button>
          {form.id && (
            <Button variant="ghost" onClick={() => setForm(EMPTY)}>
              Cancel
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Bot us group/channel mein admin hona chahiye, tabhi join check hoga. Agar check nahi ho
          paaya to users block nahi honge (sirf prompt nahi dikhega).
        </p>
      </Card>

      {data.groups.length === 0 ? (
        <Card className="p-5 text-sm text-muted-foreground">
          Abhi koi promotion group nahi hai. Upar se pehla group add karo — users ko join prompt
          turant dikhne lagega.
        </Card>
      ) : (
        <div className="space-y-4">
          {data.groups.map((g) => (
            <Card key={g.id} className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold truncate">{g.title}</h3>
                    <Badge variant={g.enabled ? "default" : "secondary"}>
                      {g.enabled ? "Active" : "Paused"}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground break-all mt-1">
                    {g.link || "—"}
                    {g.chat_id ? ` · ${g.chat_id}` : ""}
                  </p>
                  {health[g.id] && <p className="text-xs mt-1">{health[g.id]}</p>}
                </div>
                <Switch
                  checked={g.enabled}
                  disabled={busy === `toggle-${g.id}`}
                  onCheckedChange={(v) =>
                    run(
                      `toggle-${g.id}`,
                      () => toggle({ data: { id: g.id, enabled: v } }),
                      v ? "Force-join chalu" : "Force-join band",
                    )
                  }
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Stat label="Prompt dikha" value={g.stats.shown} />
                <Stat label="Join kar liya" value={g.stats.joined} />
                <Stat label="Abhi join nahi" value={g.stats.notJoined} />
                <Stat label="Join rate" value={`${g.stats.percent}%`} />
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy === `users-${g.id}-joined`}
                  onClick={() => onShowUsers(g.id, "joined")}
                >
                  Joined users
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy === `users-${g.id}-not_joined`}
                  onClick={() => onShowUsers(g.id, "not_joined")}
                >
                  Not joined users
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy === `check-${g.id}`}
                  onClick={() => onCheckGroup(g)}
                >
                  Check bot admin
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setForm({
                      id: g.id,
                      title: g.title,
                      link: g.link,
                      chat_id: g.chat_id ? String(g.chat_id) : "",
                    })
                  }
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy === `reset-${g.id}`}
                  onClick={() =>
                    confirm(`"${g.title}" ke stats 0 karne hain?`) &&
                    run(`reset-${g.id}`, () => reset({ data: { id: g.id } }), "Stats reset ho gaye")
                  }
                >
                  Reset stats
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busy === `remove-${g.id}`}
                  onClick={() =>
                    confirm(
                      `"${g.title}" ko promotion se hatana hai? Iske stats bhi delete honge.`,
                    ) &&
                    run(
                      `remove-${g.id}`,
                      () => remove({ data: { id: g.id, clearStats: true } }),
                      "Group hata diya",
                    )
                  }
                >
                  Remove
                </Button>
              </div>

              {userList?.id === g.id && (
                <div className="rounded-md border p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium">
                      {userList.status === "joined" ? "Recently joined" : "Abhi tak join nahi kiya"}{" "}
                      ({userList.rows.length})
                    </p>
                    <Button size="sm" variant="ghost" onClick={() => setUserList(null)}>
                      Close
                    </Button>
                  </div>
                  {userList.rows.length === 0 ? (
                    <p className="text-xs text-muted-foreground">Koi user nahi.</p>
                  ) : (
                    <ul className="text-xs space-y-1">
                      {userList.rows.map((u) => (
                        <li key={u.user_id} className="flex justify-between gap-2">
                          <span className="truncate">
                            {u.first_name || "User"} {u.username ? `@${u.username}` : ""}{" "}
                            <span className="text-muted-foreground font-mono">{u.user_id}</span>
                          </span>
                          <span className="text-muted-foreground shrink-0">
                            {new Date(u.joined_at || u.last_shown_at).toLocaleString()}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-md border p-3">
      <div className="text-xl font-bold">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}
