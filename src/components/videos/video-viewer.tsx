"use client";

import { Download, Loader2, AlertCircle, CheckCircle2 } from "lucide-react";
import { useEffect, useState } from "react";

interface Snapshot {
  id: string;
  project_id: number;
  status: "processing" | "completed" | "failed";
  download_url: string | null;
  duration_sec: number | null;
  error: string | null;
  created_at: string;
}

const POLL_MS = 8000;

export function VideoViewer({ videoId }: { videoId: string }) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [fetching, setFetching] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function poll() {
      try {
        const res = await fetch(`/api/videos/${videoId}/status`, { cache: "no-store" });
        if (!res.ok) {
          if (!cancelled) setFetching(false);
          return;
        }
        const data = (await res.json()) as Snapshot;
        if (cancelled) return;
        setSnap(data);
        setFetching(false);
        if (data.status === "processing") {
          timer = setTimeout(poll, POLL_MS);
        }
      } catch {
        if (!cancelled) setFetching(false);
      }
    }

    poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [videoId]);

  if (fetching && !snap) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-border/70 bg-card px-5 py-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading status…
      </div>
    );
  }

  if (!snap) {
    return (
      <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-5 py-4 text-sm text-destructive">
        Could not load this video.
      </div>
    );
  }

  if (snap.status === "failed") {
    return (
      <div className="space-y-3">
        <div className="flex items-start gap-3 rounded-lg border border-destructive/50 bg-destructive/10 px-5 py-4 text-sm text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <div className="font-medium">Render failed</div>
            <div className="mt-0.5 opacity-90">{snap.error ?? "HeyGen reported a failure."}</div>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Try generating the video again from Ask Alpha. If it keeps failing, your HeyGen plan may
          have run out of monthly minutes.
        </p>
      </div>
    );
  }

  if (snap.status === "processing") {
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-lg border border-brand-gold-500/50 bg-brand-gold-500/10 px-5 py-4">
          <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[hsl(var(--brand-gold-600))]" />
          <div className="flex-1 text-sm">
            <div className="font-medium text-foreground">Rendering at HeyGen…</div>
            <div className="mt-0.5 text-muted-foreground">
              Generation usually completes in 1–4 minutes. This page polls for updates every{" "}
              {POLL_MS / 1000}s — leave it open or come back later, your video is queued.
            </div>
          </div>
        </div>
        <div className="aspect-video w-full max-w-3xl animate-pulse rounded-lg border border-border/70 bg-muted/40" />
      </div>
    );
  }

  // completed
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-5 py-4 text-sm text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="flex-1">
          <div className="font-medium">Ready</div>
          <div className="mt-0.5 opacity-90">
            {snap.duration_sec ? `${snap.duration_sec.toFixed(1)}s · ` : ""}Mirrored to your S3
            bucket — the link below is durable.
          </div>
        </div>
        {snap.download_url && (
          <a
            href={`/api/videos/${snap.id}/download`}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[hsl(var(--brand-green-800))] px-3 text-sm font-medium text-brand-cream shadow-sm transition hover:bg-[hsl(var(--brand-green-700))]"
            download
          >
            <Download className="h-3.5 w-3.5" /> Download MP4
          </a>
        )}
      </div>

      {snap.download_url && (
        <video
          controls
          src={snap.download_url}
          className="aspect-video w-full max-w-3xl rounded-lg border border-border/70 bg-black"
        />
      )}
    </div>
  );
}
