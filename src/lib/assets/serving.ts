import { NextResponse } from "next/server";
import { presignGetUrl } from "@/lib/s3/client";
import { createSupabaseServerClient, createSupabaseServiceClient } from "@/lib/supabase/server";
import { downloadPendingAssets, type AssetSourceConfig } from "@/lib/sync/downloadAssets";
import { SyncLogger } from "@/lib/sync/logger";

/**
 * Shared asset-serving logic behind /api/assets/[id]/* (Reelly) and
 * /api/geniemap-assets/[id]/* (GenieMap). Route files stay thin wrappers that
 * do the auth check and delegate here — see those files for the exact
 * request/response shape, which must stay byte-for-byte identical to the
 * pre-refactor Reelly routes.
 */

/** Guess a browser-friendly content-type from mime/kind/s3_key. */
export function resolveContentType(mime: string | null, kind: string, key: string): string | undefined {
  if (mime && !mime.includes("octet-stream") && !mime.includes("text/html")) return mime;
  const k = key.toLowerCase();
  if (k.endsWith(".pdf")) return "application/pdf";
  if (k.endsWith(".jpg") || k.endsWith(".jpeg")) return "image/jpeg";
  if (k.endsWith(".png")) return "image/png";
  if (k.endsWith(".webp")) return "image/webp";
  if (k.endsWith(".svg")) return "image/svg+xml";
  // No extension? Infer from kind — brochures and floor_plan files are almost always PDFs
  if (kind === "brochure" || kind === "floor_plan") return "application/pdf";
  return undefined;
}

export function filenameFor(kind: string, id: string, filename: string | null, contentType: string | undefined): string {
  const ext =
    contentType === "application/pdf" ? ".pdf" :
    contentType === "image/jpeg" ? ".jpg" :
    contentType === "image/png" ? ".png" :
    contentType === "image/webp" ? ".webp" :
    contentType === "image/svg+xml" ? ".svg" : "";
  const base = filename && filename.length > 0 ? filename.replace(/\.[a-z0-9]{2,5}$/i, "") : `${kind}-${id}`;
  return `${base.replace(/[^\w.\- ]+/g, "_")}${ext}`;
}

/**
 * GET /api/assets/[id]/presign (and the GenieMap equivalent).
 * Caller is responsible for the auth check — this assumes an authenticated
 * request and only handles the row lookup + presign.
 */
export async function handleAssetPresign(assetsTable: string, id: string): Promise<Response> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from(assetsTable)
    .select("s3_key, status")
    .eq("id", id)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  // Row exists but isn't downloaded yet (pending / downloading / failed).
  // Surface the actual status so the client can render a useful state
  // instead of looping on retries.
  if (!data.s3_key) {
    return NextResponse.json(
      { error: `asset is ${data.status ?? "not stored"}`, status: data.status ?? null },
      { status: 409 },
    );
  }
  const url = await presignGetUrl(data.s3_key);
  return NextResponse.json({ url });
}

/**
 * GET /api/assets/[id]/open (and the GenieMap equivalent).
 * Redirects to a short-lived presigned URL that forces the browser to open
 * the asset with the right content-type + a proper filename, even if the
 * stored S3 object was uploaded with octet-stream / no extension.
 */
export async function handleAssetOpen(assetsTable: string, id: string): Promise<Response> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from(assetsTable)
    .select("s3_key, status, mime_type, filename, kind")
    .eq("id", id)
    .maybeSingle();
  if (error || !data?.s3_key) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  if (data.status !== "stored") {
    return NextResponse.json({ error: `asset is ${data.status}` }, { status: 409 });
  }

  const contentType = resolveContentType(data.mime_type, data.kind, data.s3_key);
  const niceName = filenameFor(data.kind, id, data.filename, contentType);

  const url = await presignGetUrl(data.s3_key, {
    responseContentType: contentType,
    responseContentDisposition: `inline; filename="${niceName}"`,
  });
  return NextResponse.redirect(url, { status: 302 });
}

/**
 * POST /api/assets/[id]/reupload (and the GenieMap equivalent).
 * Flips the row back to pending, kicks off a scoped sync run, and returns the
 * refreshed row. `userId` comes from the caller's own auth check (it's the
 * `triggered_by` value for the sync_runs insert).
 */
export async function handleAssetReupload(
  opts: { assetsTable: string; runKind: string; source?: AssetSourceConfig },
  id: string,
  userId: string,
): Promise<Response> {
  const svc = createSupabaseServiceClient();

  // Flip back to pending so downloadPendingAssets picks it up
  const { data: asset, error } = await svc
    .from(opts.assetsTable)
    .update({ status: "pending", error: null })
    .eq("id", id)
    .select("id, project_id")
    .maybeSingle();
  if (error || !asset) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const { data: run } = await svc
    .from("sync_runs")
    .insert({ kind: opts.runKind, triggered_by: userId, status: "running" })
    .select("id")
    .single();
  const logger = new SyncLogger(svc, run!.id);

  const result = await downloadPendingAssets(
    svc,
    logger,
    opts.source
      ? { projectIds: [asset.project_id], source: opts.source }
      : { projectIds: [asset.project_id] },
  );

  await svc
    .from("sync_runs")
    .update({
      status: "succeeded",
      stats: { assets_attempted: result.attempted },
      finished_at: new Date().toISOString(),
    })
    .eq("id", run!.id);

  const { data: refreshed } = await svc
    .from(opts.assetsTable)
    .select("*")
    .eq("id", id)
    .maybeSingle();

  return NextResponse.json({ asset: refreshed });
}
