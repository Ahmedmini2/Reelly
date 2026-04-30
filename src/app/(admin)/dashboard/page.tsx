import { PageHeader } from "@/components/admin/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/badge";
import { requireMember } from "@/lib/auth";

export default async function DashboardPage() {
  const { user, supabase, role } = await requireMember();

  const [
    { count: projectCount },
    { count: developerCount },
    { count: assetCount },
    { count: failedAssetCount },
    { data: latestRun },
    { data: recentRunsRaw },
  ] = await Promise.all([
    supabase.from("projects").select("id", { count: "exact", head: true }),
    supabase.from("developers").select("id", { count: "exact", head: true }),
    supabase.from("project_assets").select("id", { count: "exact", head: true }).eq("status", "stored"),
    supabase.from("project_assets").select("id", { count: "exact", head: true }).eq("status", "failed"),
    role === "admin"
      ? supabase
          .from("sync_runs")
          .select("*")
          .order("id", { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    role === "admin"
      ? supabase
          .from("sync_runs")
          .select("id, kind, status, started_at, finished_at, stats")
          .order("id", { ascending: false })
          .limit(6)
      : Promise.resolve({ data: [] as Array<{
          id: number;
          kind: string;
          status: string;
          started_at: string;
          finished_at: string | null;
          stats: Record<string, unknown> | null;
        }> }),
  ]);

  const recentRuns = (recentRunsRaw ?? []) as Array<{
    id: number;
    kind: string;
    status: string;
    started_at: string;
    finished_at: string | null;
    stats: Record<string, unknown> | null;
  }>;

  const stats = [
    { label: "Projects", value: projectCount ?? 0, hint: "Synced from Reelly" },
    { label: "Developers", value: developerCount ?? 0, hint: "Across markets" },
    { label: "Assets stored", value: assetCount ?? 0, hint: "Mirrored to S3" },
    {
      label: "Assets failed",
      value: failedAssetCount ?? 0,
      hint: (failedAssetCount ?? 0) > 0 ? "Retry on asset page" : "Healthy",
      highlight: (failedAssetCount ?? 0) > 0,
    },
  ];

  const firstName =
    user.email?.split("@")[0]?.split(/[._-]/)[0]?.replace(/^./, (c) => c.toUpperCase()) ?? "there";

  const runStats = (latestRun?.stats ?? {}) as Record<string, unknown>;
  const fetched = Number(runStats.fetched ?? runStats.pages_fetched ?? 0);
  const updated = Number(runStats.updated ?? 0);
  const created = Number(runStats.created ?? runStats.new ?? 0);
  const skipped = Number(runStats.skipped ?? 0);

  const activity = recentRuns.map((r) => {
    const s = (r.stats ?? {}) as Record<string, unknown>;
    const f = Number(s.fetched ?? s.pages_fetched ?? 0);
    const u = Number(s.updated ?? 0);
    const c = Number(s.created ?? s.new ?? 0);
    const summary =
      r.status === "running"
        ? "in progress"
        : r.status === "failed"
          ? "failed"
          : f + u + c > 0
            ? `${(f + u + c).toLocaleString()} records`
            : r.status;
    return {
      kind: r.kind.replaceAll("_", " "),
      summary,
      status: r.status,
      when: relativeTime(r.started_at),
    };
  });

  const currentQuarter = `Q${Math.floor(new Date().getMonth() / 3) + 1} ${new Date().getFullYear()}`;

  return (
    <div className="px-8 py-10">
      <PageHeader
        eyebrow={`Overview · ${currentQuarter}`}
        title={<>Good morning, {firstName}.</>}
        description="A standing view of the portfolio — newly synced mandates, developer activity, and the health of the asset mirror."
      />

      {/* Stat cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((s) => (
          <Card key={s.label}>
            <CardHeader className="pb-2">
              <CardDescription>{s.label}</CardDescription>
              <div className="numeric text-4xl text-foreground">
                {s.value.toLocaleString()}
              </div>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              {s.highlight ? (
                <span className="inline-flex items-center gap-1.5 text-[hsl(var(--brand-gold-600))] before:h-1.5 before:w-1.5 before:rounded-full before:bg-brand-gold-500 before:content-['']">
                  {s.hint}
                </span>
              ) : (
                s.hint
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Latest run + activity */}
      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        {role !== "admin" ? null : latestRun ? (
          <Card className="lg:col-span-3">
            <CardHeader>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <CardDescription>Latest sync run</CardDescription>
                  <CardTitle className="mt-1">
                    <span className="capitalize">{latestRun.kind.replaceAll("_", " ")}</span>{" "}
                    <span className="font-sans text-sm font-normal text-muted-foreground">
                      ·{" "}
                      <span suppressHydrationWarning>
                        {new Date(latestRun.started_at).toLocaleString([], {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </span>
                  </CardTitle>
                </div>
                <StatusBadge
                  tone={
                    latestRun.status === "succeeded" || latestRun.status === "completed"
                      ? "live"
                      : latestRun.status === "partial" || latestRun.status === "running"
                        ? "draft"
                        : "muted"
                  }
                >
                  {latestRun.status === "succeeded" ? "completed" : latestRun.status}
                </StatusBadge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-4 gap-4 border-t border-border/60 pt-4">
                <RunStat label="Fetched" value={fetched} />
                <RunStat label="Updated" value={updated} />
                <RunStat label="New" value={created} />
                <RunStat label="Skipped" value={skipped} />
              </div>
              <pre className="overflow-x-auto rounded-md bg-muted/50 p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
                {JSON.stringify(latestRun.stats ?? {}, null, 2)}
              </pre>
            </CardContent>
          </Card>
        ) : (
          <Card className="lg:col-span-3">
            <CardHeader>
              <CardDescription>Latest sync run</CardDescription>
              <CardTitle>No runs yet</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              Trigger a sync from the Sync page to populate the portfolio.
            </CardContent>
          </Card>
        )}

        {role === "admin" && (
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardDescription>Recent activity</CardDescription>
            </CardHeader>
            <CardContent>
              {activity.length === 0 ? (
                <p className="text-sm text-muted-foreground">No sync runs recorded yet.</p>
              ) : (
                <ul className="space-y-3 text-sm">
                  {activity.map((a, i) => (
                    <li key={i} className="flex items-start gap-3">
                      <span
                        className={
                          "mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full " +
                          (a.status === "failed"
                            ? "bg-destructive"
                            : a.status === "running"
                              ? "bg-brand-gold-500 animate-pulse"
                              : "bg-brand-gold-500")
                        }
                      />
                      <div className="flex-1 leading-snug">
                        <span className="font-medium capitalize text-foreground">{a.kind}</span>{" "}
                        <span className="text-muted-foreground">· {a.summary}</span>
                      </div>
                      <span className="shrink-0 text-[11px] text-muted-foreground">{a.when}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

function relativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  });
}

function RunStat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="col-label">{label}</div>
      <div className="numeric mt-1 text-2xl text-foreground">{value.toLocaleString()}</div>
    </div>
  );
}

function CardDescription({ children }: { children: React.ReactNode }) {
  return <span className="col-label">{children}</span>;
}
