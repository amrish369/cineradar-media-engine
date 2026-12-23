import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  getBotSettings,
  updateBotSettings,
  drainDeleteQueue,
  manageBotAdmin,
} from "@/lib/admin/settings.functions";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/admin/settings")({
  head: () => ({
    meta: [
      { title: "CineRadar Bot Settings" },
      {
        name: "description",
        content:
          "Manage CineRadar Telegram bot administrators, auto-delete, group links and storage settings.",
      },
      { property: "og:title", content: "CineRadar Bot Settings" },
      {
        property: "og:description",
        content:
          "Manage CineRadar Telegram bot administrators, auto-delete, group links and storage settings.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SettingsPage,
});

function SettingsPage() {
  const get = useServerFn(getBotSettings);
  const upd = useServerFn(updateBotSettings);
  const drain = useServerFn(drainDeleteQueue);
  const manage = useServerFn(manageBotAdmin);
  const [newAdmin, setNewAdmin] = useState("");
  const onAdmin = async (action: "add" | "remove", telegramId: number) => {
    if (action === "remove" && !confirm(`Admin ${telegramId} ko hatana hai?`)) return;
    try {
      await manage({ data: { action, telegramId } });
      toast.success(
        action === "add" ? `Admin added: ${telegramId}` : `Admin removed: ${telegramId}`,
      );
      if (action === "add") setNewAdmin("");
      refetch();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const { data, refetch, isLoading, isError } = useQuery({
    queryKey: ["admin", "settings"],
    queryFn: () => get(),
  });
  // Form inputs hold raw text until save converts ids and numbers.
  type Loaded = Awaited<ReturnType<typeof getBotSettings>>;
  type TextFields =
    | "autodelete_timer"
    | "main_group_id"
    | "backup_group_id"
    | "discussion_group_id"
    | "storage_channel_id";
  type SettingsForm = Omit<Loaded, TextFields> & { [K in TextFields]: Loaded[K] | string };
  const [s, setS] = useState<SettingsForm | null>(null);

  useEffect(() => {
    if (data) setS(data);
  }, [data]);

  const save = async () => {
    if (!s) return;
    try {
      await upd({
        data: {
          autodelete_status: !!s.autodelete_status,
          autodelete_timer: Number(s.autodelete_timer) || 180,
          force_join_link: s.force_join_link || null,
          main_group_link: s.main_group_link || null,
          backup_group_link: s.backup_group_link || null,
          main_group_id: s.main_group_id ? Number(s.main_group_id) : null,
          backup_group_id: s.backup_group_id ? Number(s.backup_group_id) : null,
          discussion_group_id: s.discussion_group_id ? Number(s.discussion_group_id) : null,
          discussion_group_link: s.discussion_group_link || null,
          storage_channel_id: Number(s.storage_channel_id),
        },
      });
      toast.success("Saved");
      refetch();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  if (isLoading || (!s && !isError)) return <div className="text-muted-foreground">Loading…</div>;
  if (isError) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-destructive">
          Settings load nahi hui. Admin login check karke dobara try karein.
        </p>
        <Button variant="outline" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (!s) return <div className="text-muted-foreground">Settings abhi available nahi hain.</div>;

  return (
    <div className="space-y-6 max-w-2xl">
      <h1 className="text-2xl md:text-3xl font-bold">Settings</h1>

      <Card className="p-5 space-y-4">
        <h2 className="font-semibold">Bot admins (Telegram user ID)</h2>
        <div className="space-y-2">
          {(s.effective_admin_ids ?? []).map((id: number) => (
            <div key={id} className="flex items-center justify-between gap-2 rounded-md border p-2">
              <span className="font-mono text-sm">{id}</span>
              <Button
                variant="destructive"
                size="sm"
                disabled={(s.effective_admin_ids ?? []).length <= 1}
                onClick={() => onAdmin("remove", id)}
              >
                Remove
              </Button>
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          <Input
            inputMode="numeric"
            placeholder="e.g. 5951923988"
            value={newAdmin}
            onChange={(e) => setNewAdmin(e.target.value.replace(/\D/g, ""))}
          />
          <Button onClick={() => onAdmin("add", Number(newAdmin))} disabled={!newAdmin}>
            Add
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          User apni ID @userinfobot se le sakta hai. Change turant bot par lagu hota hai.
        </p>
      </Card>

      <Card className="p-5 space-y-4">
        <h2 className="font-semibold">Auto-delete</h2>
        <div className="flex items-center justify-between">
          <Label>Enabled</Label>
          <Switch
            checked={!!s.autodelete_status}
            onCheckedChange={(v) => setS({ ...s, autodelete_status: v })}
          />
        </div>
        <div>
          <Label>Delete after (seconds)</Label>
          <Input
            type="number"
            value={s.autodelete_timer ?? 180}
            onChange={(e) => setS({ ...s, autodelete_timer: e.target.value })}
          />
          <p className="text-xs text-muted-foreground mt-1">
            For 3 minutes, set 180. Cron drains the queue every minute.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            try {
              const r = await drain();
              toast.success(`Drained: ${JSON.stringify(r)}`);
            } catch (e) {
              toast.error((e as Error).message);
            }
          }}
        >
          Run delete queue now
        </Button>
      </Card>

      <Card className="p-5 space-y-4">
        <h2 className="font-semibold">Force-join (required: Main group + Backup group only)</h2>
        <p className="text-xs text-muted-foreground">
          Users must join only these two groups. In every other group the bot is added to, users get
          file delivery without joining that group.
        </p>
        <div>
          <Label>Main group</Label>
          <Input
            value={s.main_group_link ?? ""}
            onChange={(e) => setS({ ...s, main_group_link: e.target.value })}
          />
        </div>
        <div>
          <Label>Backup group</Label>
          <Input
            value={s.backup_group_link ?? ""}
            onChange={(e) => setS({ ...s, backup_group_link: e.target.value })}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label>Main group chat ID (-100…)</Label>
            <Input
              value={s.main_group_id ?? ""}
              placeholder="Private link ho to zaroori"
              onChange={(e) => setS({ ...s, main_group_id: e.target.value.trim() })}
            />
          </div>
          <div>
            <Label>Backup group chat ID (-100…)</Label>
            <Input
              value={s.backup_group_id ?? ""}
              placeholder="Private link ho to zaroori"
              onChange={(e) => setS({ ...s, backup_group_id: e.target.value.trim() })}
            />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Tip: ID na pata ho to bot ko group mein admin banao — Dashboard → Promotion ki "Bot jin
          groups mein hai" list mein group ki ID dikh jayegi. Extra promotion groups bhi wahin se
          add karo.
        </p>
        <div>
          <Label>Channel (optional — not required to join)</Label>
          <Input
            value={s.force_join_link ?? ""}
            onChange={(e) => setS({ ...s, force_join_link: e.target.value })}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Bot must be admin in Main and Backup groups. Membership is checked live on every message
          and file; if the bot cannot verify a group, users are blocked (no file) until it is fixed.
        </p>
      </Card>

      <Card className="p-5 space-y-4">
        <h2 className="font-semibold">Discussion group</h2>
        <p className="text-xs text-muted-foreground">
          Dashboard → Discussion se approve kiye gaye TMDB posts (poster, cast, description,
          hashtags) isi group mein jayenge. Is group mein bot kisi bhi message, command ya join par
          jawab nahi dega — sirf baat-cheet hogi.
        </p>
        <div>
          <Label>Discussion group link (button ke liye)</Label>
          <Input
            value={s.discussion_group_link ?? ""}
            placeholder="https://t.me/… ya @username"
            onChange={(e) => setS({ ...s, discussion_group_link: e.target.value })}
          />
        </div>
        <div>
          <Label>Discussion group chat ID (-100…)</Label>
          <Input
            value={s.discussion_group_id ?? ""}
            placeholder="-100…"
            onChange={(e) => setS({ ...s, discussion_group_id: e.target.value.trim() })}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Tip: ID na pata ho to bot ko group mein add karke wahan <code>/setdiscussiongroup</code>{" "}
          bhejo — bot khud save kar lega. Bot ko group mein message aur photo bhejne ki permission
          chahiye.
        </p>
      </Card>

      <Card className="p-5 space-y-4">
        <h2 className="font-semibold">Storage channel</h2>
        <div>
          <Label>Storage channel ID (-100…)</Label>
          <Input
            type="number"
            value={s.storage_channel_id ?? ""}
            onChange={(e) => setS({ ...s, storage_channel_id: e.target.value })}
          />
          <p className="text-xs text-muted-foreground mt-1">
            All bots must be admin here so they can copyMessage files.
          </p>
        </div>
      </Card>

      <Button onClick={save}>Save all</Button>
    </div>
  );
}
