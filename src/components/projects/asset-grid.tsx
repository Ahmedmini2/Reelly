"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { deleteAsset } from "./actions";

interface Asset {
  id: number;
  kind: "image" | "floor_plan" | "payment_plan" | "brochure" | "other";
  source_url: string;
  s3_key: string | null;
  s3_url: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  status: string;
  error: string | null;
  filename: string | null;
}

export function AssetGrid({ title, assets }: { title: string; assets: Asset[] }) {
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold">{title}</h2>
      {assets.length === 0 ? (
        <p className="text-sm text-muted-foreground">No assets.</p>
      ) : (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
          {assets.map((a) => (
            <AssetCard key={a.id} asset={a} />
          ))}
        </div>
      )}
    </section>
  );
}

function AssetCard({ asset }: { asset: Asset }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"reupload" | "delete" | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(asset.s3_url);

  async function loadPresigned() {
    if (previewUrl || !asset.s3_key) return;
    const res = await fetch(`/api/assets/${asset.id}/presign`);
    if (res.ok) {
      const { url } = await res.json();
      setPreviewUrl(url);
    }
  }

  async function reupload() {
    setBusy("reupload");
    try {
      const res = await fetch(`/api/assets/${asset.id}/reupload`, { method: "POST" });
      if (!res.ok) alert("Reupload failed");
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!confirm("Delete this asset? (S3 file will remain)")) return;
    setBusy("delete");
    try {
      await deleteAsset(asset.id);
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  const isImage = (asset.mime_type ?? "").startsWith("image/") || asset.kind === "image";

  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex aspect-square items-center justify-center bg-muted">
        {isImage && previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={previewUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <button
            onClick={loadPresigned}
            className="p-4 text-center text-xs text-muted-foreground"
          >
            {asset.kind} · {asset.status}
            {!previewUrl && asset.s3_key && <div className="mt-1 underline">preview</div>}
          </button>
        )}
      </div>
      <div className="space-y-2 p-3 text-xs">
        <div className="flex items-center gap-1">
          <Badge variant={asset.status === "stored" ? "success" : asset.status === "failed" ? "destructive" : "secondary"}>
            {asset.status}
          </Badge>
          {asset.size_bytes != null && (
            <span className="text-muted-foreground">{(asset.size_bytes / 1024).toFixed(0)} KB</span>
          )}
        </div>
        {asset.error && <p className="truncate text-destructive" title={asset.error}>{asset.error}</p>}
        <div className="flex flex-wrap gap-2">
          {asset.status === "stored" && (
            <Button size="sm" variant="outline" asChild>
              <a href={`/api/assets/${asset.id}/open`} target="_blank" rel="noreferrer">
                Open
              </a>
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={reupload} disabled={busy !== null}>
            {busy === "reupload" ? "…" : "Re-download"}
          </Button>
          <Button size="sm" variant="ghost" onClick={remove} disabled={busy !== null}>
            {busy === "delete" ? "…" : "Delete"}
          </Button>
        </div>
      </div>
    </div>
  );
}
