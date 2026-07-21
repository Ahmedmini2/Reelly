"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export function GeniemapResyncButton({ projectId }: { projectId: number }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function run() {
    setLoading(true);
    try {
      const res = await fetch("/api/sync/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: "geniemap", projectIds: [projectId] }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(`Sync failed: ${err.error ?? res.statusText}`);
      }
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button variant="outline" onClick={run} disabled={loading}>
      {loading ? "Resyncing…" : "Resync from GenieMap"}
    </Button>
  );
}
