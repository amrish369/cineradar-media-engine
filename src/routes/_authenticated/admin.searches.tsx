import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getSearchReport } from "@/lib/admin/searches.functions";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Search } from "lucide-react";

export const Route = createFileRoute("/_authenticated/admin/searches")({
  head: () => ({
    meta: [
      { title: "CineRadar Search Report" },
      {
        name: "description",
        content: "What users searched in the CineRadar bot and which searches found nothing.",
      },
      { property: "og:title", content: "CineRadar Search Report" },
      {
        property: "og:description",
        content: "What users searched in the CineRadar bot and which searches found nothing.",
      },
    ],
  }),
  component: SearchesPage,
});

const DAYS = [1, 7, 30, 90];

function SearchesPage() {
  const report = useServerFn(getSearchReport);
  const [mode, setMode] = useState<"top" | "zero">("zero");
  const [days, setDays] = useState(7);
  const [search, setSearch] = useState("");
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin", "search-report", mode, days, search],
    queryFn: () => report({ data: { days, zeroOnly: mode === "zero", search, limit: 200 } }),
  });
  const t = data?.totals;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl md:text-3xl font-bold">Searches</h1>
        <p className="text-sm text-muted-foreground">
          Users ne bot mein kya search kiya, aur kisme database se 0 result aaya — yahi movies
          demand mein hain jo abhi aapke paas nahi.
        </p>
      </div>

      {data && !data.ready && (
        <Card className="p-4 text-sm border-amber-500/40 bg-amber-500/5">
          Search report ke liye database migration{" "}
          <code>20261218010000_dashboard_insights.sql</code> abhi run nahi hua. Supabase SQL editor
          mein run karein — uske baad ki searches yahan dikhne lagengi.
        </Card>
      )}

      {t && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Mini label="Searches" value={t.searches} />
          <Mini
            label="0 result"
            value={t.zeroSearches}
            sub={t.searches ? `${Math.round((t.zeroSearches / t.searches) * 100)}%` : undefined}
          />
          <Mini label="Users" value={t.users} />
          <Mini label="Alag titles" value={t.uniqueQueries} />
        </div>
      )}

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Tabs value={mode} onValueChange={(v) => setMode(v as "top" | "zero")}>
          <TabsList>
            <TabsTrigger value="zero">Nahi mila (0 result)</TabsTrigger>
            <TabsTrigger value="top">Top searches</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex gap-2">
          <div className="relative flex-1 md:w-60">
            <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-8"
              placeholder="Filter…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            className="h-9 rounded-md border bg-background px-2 text-sm"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            aria-label="Period"
          >
            {DAYS.map((d) => (
              <option key={d} value={d}>
                {d === 1 ? "Last 24 hours" : `Last ${d} days`}
              </option>
            ))}
          </select>
        </div>
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th className="p-2">#</th>
              <th className="p-2">Search</th>
              <th className="p-2 text-right">Users</th>
              <th className="p-2 text-right">Searches</th>
              <th className="p-2 text-right">Latest result</th>
              <th className="p-2">Last searched</th>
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
            {data?.ready && data.rows.length === 0 && (
              <tr>
                <td colSpan={6} className="p-6 text-center text-muted-foreground">
                  {mode === "zero"
                    ? "Is period mein har search ka result mila. 🎉"
                    : "Is period mein koi search nahi hui."}
                </td>
              </tr>
            )}
            {(data?.rows ?? []).map((r, i) => (
              <tr key={r.key} className="border-t">
                <td className="p-2 text-muted-foreground">{i + 1}</td>
                <td className="p-2 font-medium">{r.query}</td>
                <td className="p-2 text-right font-bold">{r.users}</td>
                <td className="p-2 text-right">{r.searches}</td>
                <td className="p-2 text-right">
                  {r.lastResultCount === 0 ? (
                    <span className="text-xs rounded px-2 py-0.5 bg-red-500/10 text-red-600">
                      0 · nahi mila
                    </span>
                  ) : (
                    <span className="text-xs rounded px-2 py-0.5 bg-green-500/10 text-green-600">
                      {r.lastResultCount} files
                    </span>
                  )}
                </td>
                <td className="p-2 text-xs text-muted-foreground">
                  {new Date(r.lastAt).toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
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
