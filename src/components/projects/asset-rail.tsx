"use client";

import { useEffect, useState } from "react";

interface Asset {
  id: number;
  s3_key: string | null;
  s3_url: string | null;
  status: string;
  mime_type: string | null;
}

export function AssetRail({
  assets,
  limit = 9,
  presignBase = "/api/assets",
}: {
  assets: Asset[];
  limit?: number;
  presignBase?: string;
}) {
  if (assets.length === 0) {
    return <p className="text-sm text-muted-foreground">No images yet.</p>;
  }
  return (
    <div className="grid grid-cols-3 gap-2">
      {assets.slice(0, limit).map((a) => (
        <RailThumb key={a.id} asset={a} presignBase={presignBase} />
      ))}
    </div>
  );
}

function RailThumb({ asset, presignBase }: { asset: Asset; presignBase: string }) {
  const [url, setUrl] = useState<string | null>(asset.s3_url);
  const [errorState, setErrorState] = useState<string | null>(null);

  useEffect(() => {
    if (url || errorState || !asset.s3_key || asset.status !== "stored") return;
    let cancelled = false;
    (async () => {
      const res = await fetch(`${presignBase}/${asset.id}/presign`);
      if (cancelled) return;
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setErrorState(body.status ?? body.error ?? "unavailable");
        return;
      }
      const { url: signed } = await res.json();
      setUrl(signed);
    })();
    return () => {
      cancelled = true;
    };
  }, [asset.id, asset.s3_key, asset.status, url, errorState]);

  const isPdf = (asset.mime_type ?? "").includes("pdf");
  const placeholder =
    errorState ??
    (asset.status !== "stored" ? asset.status : isPdf ? "PDF" : "…");

  return (
    <div className="aspect-square w-full overflow-hidden rounded-md border border-border/70 bg-muted/40">
      {url && !isPdf ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-[10px] text-muted-foreground">
          {placeholder}
        </div>
      )}
    </div>
  );
}
