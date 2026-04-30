"use client";

import { Download } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export function SyncRemainingAssetsButton() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function run() {
    if (
      !confirm(
        "Sync remaining assets?\n\nThis re-runs only the projects whose files (images, floor plans, brochures) are still pending or failed in S3 — finished projects are skipped. No call to Reelly is made.",
      )
    ) {
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/sync/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "assets_remaining", retryFailed: true }),
      });
      const json = await res.json();
      if (!res.ok) {
        alert(`Sync failed: ${json.error ?? res.statusText}`);
        return;
      }
      if (json.message) alert(json.message);
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button variant="outline" onClick={run} disabled={loading}>
      <Download className={`h-3.5 w-3.5 ${loading ? "animate-pulse" : ""}`} />
      {loading ? "Syncing remaining…" : "Sync remaining assets"}
    </Button>
  );
}
