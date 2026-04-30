"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface SyncRun {
  id: number;
  kind: string;
  status: "running" | "succeeded" | "failed" | "partial";
  stats: Record<string, unknown>;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

interface LogRow {
  id: number;
  level: "info" | "warn" | "error";
  message: string;
  created_at: string;
}

export function SyncPanel({
  recentRuns,
  failedAssetsCount = 0,
}: {
  recentRuns: SyncRun[];
  failedAssetsCount?: number;
}) {
  const [runs, setRuns] = useState<SyncRun[]>(recentRuns);
  const [activeRun, setActiveRun] = useState<SyncRun | null>(null);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [triggering, setTriggering] = useState(false);
  const [resetting, setResetting] = useState(false);
  const sinceLogId = useRef(0);

  // How long a "running" row can sit without the poller seeing progress before
  // we treat it as stale. Kept short because a real sync emits logs every
  // couple of seconds, so a silent gap almost always means the process died.
  const STALE_THRESHOLD_MS = 90_000; // 90 seconds
  const isStale = (r: SyncRun) =>
    r.status === "running" && Date.now() - new Date(r.started_at).getTime() > STALE_THRESHOLD_MS;

  const liveRun = runs.find((r) => r.status === "running" && !isStale(r));
  const staleRun = runs.find((r) => r.status === "running" && isStale(r));
  const anyRunning = runs.some((r) => r.status === "running");

  const activeId = activeRun?.id ?? liveRun?.id ?? runs[0]?.id ?? null;
  const isRunning =
    (activeRun?.status === "running" && !isStale(activeRun)) || Boolean(liveRun);

  const latestProjects = useMemo(() => runs.find((r) => r.kind.startsWith("project")), [runs]);
  const latestDevelopers = useMemo(() => runs.find((r) => r.kind.startsWith("developer")), [runs]);
  const latestAssets = useMemo(() => runs.find((r) => r.kind.startsWith("asset")), [runs]);

  const poll = useCallback(async () => {
    if (!activeId) return;
    const res = await fetch(`/api/sync/status?runId=${activeId}&sinceLogId=${sinceLogId.current}`);
    if (!res.ok) return;
    const { run, logs: newLogs } = (await res.json()) as { run: SyncRun | null; logs: LogRow[] };
    if (run) {
      setActiveRun(run);
      setRuns((prev) => {
        const i = prev.findIndex((r) => r.id === run.id);
        if (i >= 0) {
          const copy = [...prev];
          copy[i] = run;
          return copy;
        }
        return [run, ...prev].slice(0, 20);
      });
    }
    if (newLogs.length > 0) {
      sinceLogId.current = Math.max(
        sinceLogId.current,
        newLogs[newLogs.length - 1].id,
      );
      setLogs((prev) => {
        const seen = new Set(prev.map((l) => l.id));
        const fresh = newLogs.filter((l) => !seen.has(l.id));
        if (fresh.length === 0) return prev;
        return [...prev, ...fresh].slice(-500);
      });
    }
  }, [activeId]);

  useEffect(() => {
    if (!isRunning) return;
    const t = setInterval(poll, 2000);
    return () => clearInterval(t);
  }, [isRunning, poll]);

  // On mount, auto-reset any "running" row older than the stale threshold.
  // A row that old almost certainly means the process was killed/crashed.
  const autoResetRanRef = useRef(false);
  useEffect(() => {
    if (autoResetRanRef.current) return;
    const staleOnLoad = recentRuns.some(
      (r) =>
        r.status === "running" &&
        Date.now() - new Date(r.started_at).getTime() > STALE_THRESHOLD_MS,
    );
    if (!staleOnLoad) return;
    autoResetRanRef.current = true;
    (async () => {
      const res = await fetch("/api/sync/reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ olderThanMinutes: Math.ceil(STALE_THRESHOLD_MS / 60_000) }),
      });
      if (!res.ok) return;
      const json = await res.json();
      const ids = new Set<number>(json.resetIds ?? []);
      if (ids.size === 0) return;
      setRuns((prev) =>
        prev.map((r) =>
          ids.has(r.id)
            ? {
                ...r,
                status: "failed",
                error: "Marked as interrupted — process ended before finishing.",
                finished_at: new Date().toISOString(),
              }
            : r,
        ),
      );
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function triggerSync(
    kind: "full" | "developers" | "assets",
    opts: { confirm?: string; displayKind: string } = { displayKind: "projects_full" },
  ) {
    if (opts.confirm && !confirm(opts.confirm)) return;
    setTriggering(true);
    sinceLogId.current = 0;
    setLogs([]);
    try {
      const res = await fetch("/api/sync/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind }),
      });
      const json = await res.json();
      if (!res.ok) {
        alert(`Sync failed: ${json.error ?? res.statusText}`);
        return;
      }
      setActiveRun({
        id: json.runId,
        kind: opts.displayKind,
        status: "succeeded",
        stats: { ...json },
        error: null,
        started_at: new Date().toISOString(),
        finished_at: new Date().toISOString(),
      });
      poll();
    } finally {
      setTriggering(false);
    }
  }

  const triggerFullSync = () =>
    triggerSync("full", {
      confirm: "Start a full sync? This fetches developers, all projects, and re-downloads any failed assets. It can take a few minutes.",
      displayKind: "projects_full",
    });

  const triggerDevelopersSync = () =>
    triggerSync("developers", {
      confirm: "Refresh the developer list and logos?",
      displayKind: "developers_only",
    });

  const triggerAssetsSync = () =>
    triggerSync("assets", {
      confirm: "Retry all failed and pending asset downloads?",
      displayKind: "assets_retry",
    });

  async function resetStuck(
    target: { runId?: number; all?: boolean; olderThanMinutes?: number } = {},
  ) {
    setResetting(true);
    try {
      const body: Record<string, unknown> = {};
      if (target.runId) body.runId = target.runId;
      else if (target.all) body.all = true;
      else body.olderThanMinutes = target.olderThanMinutes ?? 2;
      const res = await fetch("/api/sync/reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        alert(`Reset failed: ${json.error ?? res.statusText}`);
        return;
      }
      const ids = new Set<number>(json.resetIds ?? []);
      setRuns((prev) =>
        prev.map((r) =>
          ids.has(r.id)
            ? {
                ...r,
                status: "failed",
                error: "Marked as interrupted — process ended before finishing.",
                finished_at: new Date().toISOString(),
              }
            : r,
        ),
      );
      if (activeRun && ids.has(activeRun.id)) {
        setActiveRun((r) =>
          r
            ? {
                ...r,
                status: "failed",
                error: "Marked as interrupted — process ended before finishing.",
                finished_at: new Date().toISOString(),
              }
            : r,
        );
      }
    } finally {
      setResetting(false);
    }
  }

  const runningKind = liveRun?.kind ?? null;

  const actions: Array<{
    key: string;
    title: string;
    description: string;
    lastRun?: SyncRun;
    cta: string;
    onClick: () => void;
    disabled?: boolean;
    pendingLabel?: string | null;
    running?: boolean;
  }> = [
    {
      key: "projects",
      title: "Projects",
      description: "Fetch every project from Reelly, upsert, pull units, and download fresh assets.",
      lastRun: latestProjects,
      cta: "Run sync",
      onClick: triggerFullSync,
      disabled: triggering || isRunning,
      running:
        (runningKind?.startsWith("project") && !runningKind?.startsWith("assets")) || triggering,
    },
    {
      key: "developers",
      title: "Developers",
      description: "Refresh /v1/developers and mirror logos to S3 only.",
      lastRun: latestDevelopers,
      cta: "Run sync",
      onClick: triggerDevelopersSync,
      disabled: triggering || isRunning,
      running: runningKind?.startsWith("developer"),
    },
    {
      key: "assets",
      title: "Assets",
      description: "Re-queue failed and stuck asset downloads — no Reelly call.",
      lastRun: latestAssets,
      pendingLabel:
        failedAssetsCount > 0 ? `${failedAssetsCount} failed assets pending` : "All assets mirrored",
      cta: failedAssetsCount > 0 ? "Retry failed" : "Run sync",
      onClick: triggerAssetsSync,
      disabled: triggering || isRunning,
      running: runningKind?.startsWith("asset"),
    },
  ];

  return (
    <div className="space-y-8">
      {staleRun && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-brand-gold-500/50 bg-brand-gold-500/10 px-4 py-3 text-sm">
          <StatusBadge tone="draft">stalled</StatusBadge>
          <div className="flex-1 min-w-[220px]">
            <div className="font-medium text-foreground">
              Run #{staleRun.id} ({staleRun.kind.replaceAll("_", " ")}) appears stuck
            </div>
            <div className="text-xs text-muted-foreground">
              Started{" "}
              <span suppressHydrationWarning>
                {new Date(staleRun.started_at).toLocaleString([], {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
              {" — "}
              the process likely ended before finishing. Reset to unblock.
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => resetStuck({ runId: staleRun.id })}
            disabled={resetting}
          >
            {resetting ? "Resetting…" : "Reset run"}
          </Button>
        </div>
      )}

      {/* Force-reset escape hatch — visible whenever ANY row is "running",
          even if we haven't hit the stale threshold. Useful when the dev
          server was just killed and the user is staring at a stuck button. */}
      {anyRunning && !staleRun && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
          <span>
            A sync is marked as running. If nothing is actually happening (process
            killed, server restarted), clear it manually.
          </span>
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            onClick={() => {
              if (!confirm("Force-reset every sync currently marked as running?")) return;
              resetStuck({ all: true });
            }}
            disabled={resetting}
          >
            {resetting ? "Resetting…" : "Force reset"}
          </Button>
        </div>
      )}

      {/* Action cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {actions.map((a) => (
          <Card key={a.key} className="flex flex-col">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-[1.35rem]">{a.title}</CardTitle>
                {a.running && <StatusBadge tone="draft">running</StatusBadge>}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">{a.description}</p>
            </CardHeader>
            <CardContent className="mt-auto flex items-center justify-between border-t border-border/60 pt-4 text-xs text-muted-foreground">
              <span suppressHydrationWarning>
                {a.lastRun
                  ? `Last: ${new Date(a.lastRun.started_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                  : a.pendingLabel ?? "No runs yet"}
              </span>
              <Button
                size="sm"
                variant={a.running ? "outline" : "default"}
                onClick={a.onClick}
                disabled={a.disabled}
              >
                {a.running ? "Running…" : a.cta}
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Active run detail */}
      {activeRun && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <span className="col-label">Current run</span>
                <CardTitle className="mt-1 capitalize">
                  Run #{activeRun.id} — {activeRun.kind}
                </CardTitle>
              </div>
              <StatusBadge
                tone={
                  activeRun.status === "succeeded"
                    ? "live"
                    : activeRun.status === "running" || activeRun.status === "partial"
                      ? "draft"
                      : "muted"
                }
              >
                {activeRun.status}
              </StatusBadge>
            </div>
          </CardHeader>
          <CardContent>
            <pre className="mb-3 overflow-x-auto rounded-md bg-muted/50 p-3 font-mono text-[11px] text-muted-foreground">
              {JSON.stringify(activeRun.stats, null, 2)}
            </pre>
            <div className="max-h-80 overflow-y-auto rounded-md border border-border/70 bg-[hsl(var(--brand-green-900))] p-3 font-mono text-[11px] text-brand-cream/80">
              {logs.length === 0 ? (
                <div className="text-brand-cream/40">No logs yet.</div>
              ) : (
                logs.map((l) => (
                  <div
                    key={l.id}
                    className={
                      l.level === "error"
                        ? "text-red-300"
                        : l.level === "warn"
                          ? "text-[hsl(var(--brand-gold-300))]"
                          : undefined
                    }
                  >
                    <span suppressHydrationWarning className="text-brand-cream/40">
                      [{new Date(l.created_at).toLocaleTimeString()}]
                    </span>{" "}
                    {l.message}
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* History */}
      <div>
        <div className="mb-3 flex items-baseline justify-between">
          <span className="col-label">History</span>
          <h2 className="font-serif text-xl font-medium tracking-tight text-foreground">
            Recent runs
          </h2>
        </div>
        <div className="overflow-hidden rounded-lg border border-border/70 bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border/70 text-left [&>th]:px-5 [&>th]:py-3">
                <th className="col-label">Run</th>
                <th className="col-label">Kind</th>
                <th className="col-label">Status</th>
                <th className="col-label">Started</th>
                <th className="col-label">Duration</th>
                <th className="col-label text-right">Fetched · Updated · New · Skipped</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => {
                const dur = r.finished_at
                  ? formatDuration(+new Date(r.finished_at) - +new Date(r.started_at))
                  : "…";
                const s = (r.stats ?? {}) as Record<string, unknown>;
                const fetched = Number(s.fetched ?? 0);
                const updated = Number(s.updated ?? 0);
                const created = Number(s.created ?? s.new ?? 0);
                const skipped = Number(s.skipped ?? 0);
                return (
                  <tr
                    key={r.id}
                    className="cursor-pointer border-b border-border/60 transition-colors last:border-b-0 hover:bg-muted/40"
                    onClick={() => setActiveRun(r)}
                  >
                    <td className="px-5 py-3 tabular-nums text-muted-foreground">#{r.id}</td>
                    <td className="px-5 py-3 font-medium capitalize text-foreground">
                      {r.kind.replaceAll("_", " ")}
                    </td>
                    <td className="px-5 py-3">
                      <StatusBadge
                        tone={
                          r.status === "succeeded"
                            ? "live"
                            : r.status === "partial" || r.status === "running"
                              ? "draft"
                              : "muted"
                        }
                      >
                        {r.status === "succeeded" ? "completed" : r.status}
                      </StatusBadge>
                    </td>
                    <td
                      className="px-5 py-3 text-muted-foreground"
                      suppressHydrationWarning
                    >
                      {new Date(r.started_at).toLocaleString([], {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="px-5 py-3 font-mono text-[12px] text-muted-foreground">
                      {dur}
                    </td>
                    <td className="px-5 py-3 text-right text-muted-foreground">
                      <span className="tabular-nums text-foreground">{fetched}</span> ·{" "}
                      <span className="tabular-nums text-foreground">{updated}</span> ·{" "}
                      <span className="tabular-nums text-[hsl(var(--brand-gold-600))]">{created}</span> ·{" "}
                      <span className="tabular-nums">{skipped}</span>
                    </td>
                  </tr>
                );
              })}
              {runs.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-12 text-center text-sm text-muted-foreground">
                    No runs yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function formatDuration(ms: number): string {
  if (ms < 0) return "—";
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total.toFixed(0)}s`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
