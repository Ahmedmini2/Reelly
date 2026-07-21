"use client";

import { Download, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export function GeniemapSyncButtons() {
  const router = useRouter();
  const [loading, setLoading] = useState<null | "full" | "assets_remaining">(null);

  async function run(kind: "full" | "assets_remaining", confirmMsg: string) {
    if (!confirm(confirmMsg)) return;
    setLoading(kind);
    try {
      const res = await fetch("/api/sync/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: "geniemap", kind, retryFailed: true }),
      });
      const json = await res.json();
      if (!res.ok) {
        alert(`GenieMap sync failed: ${json.error ?? res.statusText}`);
        return;
      }
      if (json.message) alert(json.message);
      router.refresh();
    } finally {
      setLoading(null);
    }
  }

  return (
    <div className="flex flex-col items-stretch gap-2">
      <Button
        onClick={() =>
          run(
            "full",
            "Sync everything from GenieMap?\n\nFetches all developers and ~2,600 projects, then downloads their images and brochures to S3. The first run can take a while.",
          )
        }
        disabled={loading !== null}
      >
        <RefreshCw className={`h-3.5 w-3.5 ${loading === "full" ? "animate-spin" : ""}`} />
        {loading === "full" ? "Syncing…" : "Sync GenieMap"}
      </Button>
      <Button
        variant="outline"
        onClick={() =>
          run(
            "assets_remaining",
            "Download remaining GenieMap assets?\n\nRe-runs only projects whose files are still pending or failed. No API call to GenieMap projects is made.",
          )
        }
        disabled={loading !== null}
      >
        <Download className={`h-3.5 w-3.5 ${loading === "assets_remaining" ? "animate-pulse" : ""}`} />
        {loading === "assets_remaining" ? "Syncing…" : "GenieMap remaining assets"}
      </Button>
    </div>
  );
}
