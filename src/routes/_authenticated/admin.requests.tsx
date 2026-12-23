import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  listRequestGroups,
  searchFilesForRequest,
  sendFileToRequesters,
} from "@/lib/admin/requests.functions";
import {
  filterGroups,
  groupLabel,
  kindCounts,
  type RequestGroup,
  type RequestKind,
} from "@/lib/admin/request-groups";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, Loader2, Search, Send } from "lucide-react";

export const Route = createFileRoute("/_authenticated/admin/requests")({
  head: () => ({
    meta: [
      { title: "CineRadar Movie Requests" },
      {
        name: "description",
        content: "Review and fulfill movie requests submitted through the CineRadar Telegram bot.",
      },
      { property: "og:title", content: "CineRadar Movie Requests" },
      {
        property: "og:description",
        content: "Review and fulfill movie requests submitted through the CineRadar Telegram bot.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: RequestsPage,
});

const KINDS: { value: RequestKind | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "movie", label: "Movies" },
  { value: "series", label: "Web series" },
  { value: "season", label: "Seasons" },
  { value: "episode", label: "Episodes" },
  { value: "quality", label: "Quality" },
];

const KIND_LABEL: Record<RequestKind, string> = {
  movie: "Movie",
  series: "Series",
  season: "Season",
  episode: "Episode",
  quality: "Quality",
};

const PAGE = 50;

function fmtSize(bytes: number | null) {
  if (!bytes) return "";
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(2)} GB` : `${(bytes / 1024 ** 2).toFixed(0)} MB`;
}

function RequestsPage() {
  const list = useServerFn(listRequestGroups);
  const [status, setStatus] = useState<"pending" | "fulfilled" | "all">("pending");
  const [kind, setKind] = useState<RequestKind | "all">("all");
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const [sendFor, setSendFor] = useState<RequestGroup | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["admin", "request-groups", status],
    queryFn: () => list({ data: { status } }),
  });
  const groups = useMemo(() => data?.groups ?? [], [data]);
  const counts = useMemo(() => kindCounts(groups), [groups]);
  const filtered = useMemo(
    () => filterGroups(groups, { kind, search, status }),
    [groups, kind, search, status],
  );
  const visible = filtered.slice(0, shown);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl md:text-3xl font-bold">Requests</h1>
        <p className="text-sm text-muted-foreground">
          Same title ki requests ek line mein — sabse zyada users wali sabse upar.
          {data && ` ${data.totalRequests} requests · ${groups.length} titles.`}
          {data?.truncated && " (Sirf latest 20,000 requests dikh rahi hain.)"}
        </p>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Tabs
          value={kind}
          onValueChange={(v) => {
            setKind(v as RequestKind | "all");
            setShown(PAGE);
          }}
        >
          <TabsList className="flex-wrap h-auto">
            {KINDS.map((k) => (
              <TabsTrigger key={k.value} value={k.value}>
                {k.label}{" "}
                <span className="ml-1 text-xs text-muted-foreground">{counts[k.value]}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex gap-2">
          <div className="relative flex-1 lg:w-64">
            <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-8"
              placeholder="Title search karein…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setShown(PAGE);
              }}
            />
          </div>
          <select
            className="h-9 rounded-md border bg-background px-2 text-sm"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as typeof status);
              setShown(PAGE);
            }}
            aria-label="Status"
          >
            <option value="pending">Pending</option>
            <option value="fulfilled">Fulfilled</option>
            <option value="all">All</option>
          </select>
        </div>
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th className="p-2 w-8"></th>
              <th className="p-2">Title</th>
              <th className="p-2">Type</th>
              <th className="p-2 text-right">Users</th>
              <th className="p-2">Last request</th>
              <th className="p-2"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={6} className="p-6 text-center text-muted-foreground">
                  Loading…
                </td>
              </tr>
            )}
            {error && (
              <tr>
                <td colSpan={6} className="p-6 text-center text-destructive">
                  {(error as Error).message}
                </td>
              </tr>
            )}
            {!isLoading && !error && filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="p-6 text-center text-muted-foreground">
                  {search ? `"${search}" se koi request nahi mili.` : "Koi request nahi."}
                </td>
              </tr>
            )}
            {visible.map((g) => (
              <GroupRow
                key={g.key}
                g={g}
                open={open === g.key}
                onToggle={() => setOpen(open === g.key ? null : g.key)}
                onSend={() => setSendFor(g)}
              />
            ))}
          </tbody>
        </table>
      </Card>
      {filtered.length > shown && (
        <div className="text-center">
          <Button variant="outline" onClick={() => setShown(shown + PAGE)}>
            Aur dikhao ({filtered.length - shown} baaki)
          </Button>
        </div>
      )}

      <SendFileDialog group={sendFor} onClose={() => setSendFor(null)} />
    </div>
  );
}

function GroupRow({
  g,
  open,
  onToggle,
  onSend,
}: {
  g: RequestGroup;
  open: boolean;
  onToggle: () => void;
  onSend: () => void;
}) {
  return (
    <>
      <tr className="border-t hover:bg-muted/30 cursor-pointer" onClick={onToggle}>
        <td className="p-2 text-muted-foreground">
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </td>
        <td className="p-2 font-medium">{groupLabel(g)}</td>
        <td className="p-2">
          <Badge variant="outline">{KIND_LABEL[g.kind]}</Badge>
        </td>
        <td className="p-2 text-right">
          <span className="font-bold">{g.users}</span>
          <span className="text-muted-foreground"> users</span>
          {g.fulfilled > 0 && g.pending > 0 && (
            <div className="text-xs text-muted-foreground">{g.fulfilled} done</div>
          )}
        </td>
        <td className="p-2 text-xs text-muted-foreground">{new Date(g.lastAt).toLocaleString()}</td>
        <td className="p-2 text-right" onClick={(e) => e.stopPropagation()}>
          {g.pending > 0 ? (
            <Button size="sm" onClick={onSend}>
              <Send className="h-4 w-4 mr-1" />
              File bhejo
            </Button>
          ) : (
            <span className="text-xs rounded px-2 py-0.5 bg-green-500/10 text-green-600">
              fulfilled
            </span>
          )}
        </td>
      </tr>
      {open && (
        <tr className="bg-muted/20">
          <td></td>
          <td colSpan={5} className="p-2">
            <div className="flex flex-wrap gap-2 text-xs">
              {g.requesters.map((r) => (
                <span
                  key={r.user_id}
                  className={`rounded border px-2 py-0.5 ${r.status === "fulfilled" ? "text-green-600" : ""}`}
                >
                  {r.username ? `@${r.username}` : r.user_id} ·{" "}
                  {new Date(r.created_at).toLocaleDateString()}
                </span>
              ))}
              {g.users > g.requesters.length && (
                <span className="text-muted-foreground">+{g.users - g.requesters.length} aur</span>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function SendFileDialog({ group, onClose }: { group: RequestGroup | null; onClose: () => void }) {
  const qc = useQueryClient();
  const searchFiles = useServerFn(searchFilesForRequest);
  const send = useServerFn(sendFileToRequesters);
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [sending, setSending] = useState<{ done: number; total: number } | null>(null);

  const q = submitted || group?.searchTitle || "";
  const files = useQuery({
    queryKey: ["admin", "request-files", q],
    queryFn: () => searchFiles({ data: { query: q } }),
    enabled: !!group && q.length >= 2,
  });

  const close = () => {
    if (sending) return;
    setQuery("");
    setSubmitted("");
    onClose();
  };

  async function sendTo(movieId: number) {
    if (!group) return;
    const ids = group.pendingIds;
    const total = ids.length;
    let sent = 0,
      joinPending = 0;
    const failed: { user_id: number; reason: string }[] = [];
    setSending({ done: 0, total });
    try {
      for (let i = 0; i < ids.length; i += 25) {
        const batch = ids.slice(i, i + 25);
        const res = await send({ data: { movieId, requestIds: batch } });
        sent += res.sent;
        joinPending += res.joinPending;
        failed.push(...res.failed);
        setSending({ done: Math.min(i + batch.length, total), total });
      }
      const parts = [`${sent} users ko file bhej di`];
      if (joinPending)
        parts.push(`${joinPending} ko join prompt gaya (join karte hi file mil jayegi)`);
      if (failed.length) parts.push(`${failed.length} fail (${failed[0].reason})`);
      (failed.length && !sent ? toast.error : toast.success)(parts.join(" · "));
      qc.invalidateQueries({ queryKey: ["admin", "request-groups"] });
      qc.invalidateQueries({ queryKey: ["admin", "stats"] });
      setSending(null);
      setQuery("");
      setSubmitted("");
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
      setSending(null);
      qc.invalidateQueries({ queryKey: ["admin", "request-groups"] });
    }
  }

  const rows = files.data?.rows ?? [];
  return (
    <Dialog
      open={!!group}
      onOpenChange={(o) => {
        if (!o) close();
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{group ? groupLabel(group) : ""}</DialogTitle>
          <DialogDescription>
            File chuno — {group?.pendingIds.length ?? 0} pending request
            {group?.pendingIds.length === 1 ? "" : "s"} ke sab users ko bot se file chali jayegi aur
            request fulfilled ho jayegi.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setSubmitted(query.trim());
          }}
        >
          <Input
            placeholder={group?.searchTitle}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Button type="submit" variant="outline">
            <Search className="h-4 w-4" />
          </Button>
        </form>
        {sending ? (
          <div className="flex items-center gap-2 py-6 justify-center text-sm">
            <Loader2 className="h-4 w-4 animate-spin" /> Bhej raha hai… {sending.done}/
            {sending.total}
          </div>
        ) : (
          <div className="max-h-96 overflow-auto divide-y border rounded-md">
            {files.isLoading && (
              <div className="p-4 text-sm text-muted-foreground">Files dhoondh raha hai…</div>
            )}
            {files.error && (
              <div className="p-4 text-sm text-destructive">{(files.error as Error).message}</div>
            )}
            {!files.isLoading && !files.error && rows.length === 0 && (
              <div className="p-4 text-sm text-muted-foreground">
                "{q}" ki koi file database mein nahi hai. Pehle file upload karein, ya upar doosra
                naam search karein.
              </div>
            )}
            {rows.map((m) => (
              <div key={m.id} className="flex items-center justify-between gap-3 p-2 text-sm">
                <div className="min-w-0">
                  <div className="font-medium truncate">
                    {m.title} {m.year ? `(${m.year})` : ""}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    #{m.id} · {m.quality || "—"} · {m.language || "—"}
                    {m.file_size ? ` · ${fmtSize(m.file_size)}` : ""}
                  </div>
                </div>
                <Button size="sm" onClick={() => sendTo(m.id)}>
                  <Send className="h-4 w-4 mr-1" />
                  Sabko bhejo
                </Button>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
