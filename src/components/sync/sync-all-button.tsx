"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export function SyncAllButton() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function run() {
    if (
      !confirm(
        "Sync everything from Reelly?\n\nThis refreshes developers, all projects, all units, and re-downloads any failed/stuck assets. It can take several minutes.",
      )
    ) {
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/sync/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "full" }),
      });
      const json = await res.json();
      if (!res.ok) {
        alert(`Sync failed: ${json.error ?? res.statusText}`);
        return;
      }
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button onClick={run} disabled={loading}>
      <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
      {loading ? "Syncing…" : "Sync everything"}
    </Button>
  );
}
