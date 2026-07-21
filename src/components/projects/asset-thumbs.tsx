"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";

interface Asset {
  id: number;
  s3_key: string | null;
  s3_url: string | null;
  status: string;
  filename: string | null;
  mime_type: string | null;
}

/**
 * Thumbnail grid for project assets. When s3_url is null (private bucket),
 * we lazily presign on mount so the images still render.
 */
export function AssetThumbs({
  assets,
  empty,
  presignBase = "/api/assets",
}: {
  assets: Asset[];
  empty: string;
  presignBase?: string;
}) {
  if (assets.length === 0) {
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
      {assets.map((a) => (
        <Thumb key={a.id} asset={a} presignBase={presignBase} />
      ))}
    </div>
  );
}

function Thumb({ asset, presignBase }: { asset: Asset; presignBase: string }) {
  const [url, setUrl] = useState<string | null>(asset.s3_url);
  const [errorState, setErrorState] = useState<string | null>(null);

  useEffect(() => {
    if (url || errorState || !asset.s3_key || asset.status !== "stored") return;
    let cancelled = false;
    (async () => {
      const res = await fetch(`${presignBase}/${asset.id}/presign`);
      if (cancelled) return;
      if (!res.ok) {
        // Don't keep retrying — surface the row's true state.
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
    (asset.status !== "stored" ? asset.status : isPdf ? "PDF" : "loading…");

  return (
    <div className="overflow-hidden rounded-md border">
      <div className="flex aspect-square items-center justify-center bg-muted">
        {url && !isPdf ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="p-3 text-center text-xs text-muted-foreground">
            {placeholder}
          </div>
        )}
      </div>
      <div className="flex items-center justify-between p-1 text-[10px]">
        <Badge
          variant={asset.status === "stored" ? "success" : asset.status === "failed" ? "destructive" : "secondary"}
          className="text-[10px]"
        >
          {asset.status}
        </Badge>
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="truncate text-muted-foreground hover:underline"
          >
            open
          </a>
        )}
      </div>
    </div>
  );
}
