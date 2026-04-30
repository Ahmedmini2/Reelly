import { NextResponse } from "next/server";
import { presignGetUrl } from "@/lib/s3/client";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/** Guess a browser-friendly content-type from mime/kind/s3_key. */
function resolveContentType(mime: string | null, kind: string, key: string): string | undefined {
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

function filenameFor(kind: string, id: string, filename: string | null, contentType: string | undefined): string {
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
 * GET /api/assets/[id]/open
 * Redirects to a short-lived presigned URL that forces the browser to open
 * the asset with the right content-type + a proper filename, even if the
 * stored S3 object was uploaded with octet-stream / no extension.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const { data, error } = await supabase
    .from("project_assets")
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
