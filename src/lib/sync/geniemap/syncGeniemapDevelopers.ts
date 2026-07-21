import type { SupabaseClient } from "@supabase/supabase-js";
import { getAllDevelopers } from "@/lib/geniemap/client";
import type { GeniemapDeveloper } from "@/lib/geniemap/types";
import { publicObjectUrl, uploadToS3 } from "@/lib/s3/client";
import { slugify } from "@/lib/s3/keys";
import type { SyncLogger } from "@/lib/sync/logger";

function extFromUrl(url: string, contentType?: string | null): string {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/\.([a-z0-9]{2,5})$/i);
    if (m) return "." + m[1].toLowerCase();
  } catch {
    // ignore
  }
  if (contentType) {
    if (contentType.includes("png")) return ".png";
    if (contentType.includes("jpeg")) return ".jpg";
    if (contentType.includes("svg")) return ".svg";
    if (contentType.includes("webp")) return ".webp";
  }
  return "";
}

/**
 * Pull every GenieMap developer, upsert to geniemap_developers, and mirror
 * logos to S3 under the geniemap/ prefix. Returns the number upserted.
 */
export async function syncGeniemapDevelopers(
  supabase: SupabaseClient,
  logger: SyncLogger,
): Promise<number> {
  await logger.info("fetching geniemap developers");
  const developers = await getAllDevelopers();
  await logger.info(`geniemap developers: ${developers.length} returned`);

  for (const dev of developers) {
    const name =
      typeof dev.name === "string" && dev.name.trim().length > 0
        ? dev.name.trim()
        : `Developer #${dev.id}`;
    await supabase.from("geniemap_developers").upsert(
      {
        id: dev.id,
        name,
        address: dev.address ?? null,
        contact_name: dev.contactName ?? null,
        contact_phone: dev.contactPhone ?? null,
        site: dev.site ?? null,
        commission_from: dev.commission?.from ?? null,
        commission_to: dev.commission?.to ?? null,
        description: dev.description ?? null,
        logo_url: dev.logoURL ?? null,
        raw: dev as unknown as Record<string, unknown>,
        synced_at: new Date().toISOString(),
      } satisfies Record<string, unknown>,
      { onConflict: "id" },
    );
  }

  // Second pass: mirror logos. Skip re-upload when the URL is unchanged AND we
  // already stored a copy (idempotency improvement over the Reelly logo sync).
  let stored = 0;
  let failed = 0;
  for (const dev of developers) {
    const logoUrl = dev.logoURL;
    if (!logoUrl) continue;

    const { data: existing } = await supabase
      .from("geniemap_developers")
      .select("logo_s3_key, logo_url")
      .eq("id", dev.id)
      .maybeSingle();
    if (existing?.logo_s3_key && existing.logo_url === logoUrl) continue;

    try {
      const res = await fetch(logoUrl);
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const contentType = res.headers.get("content-type");
      const ext = extFromUrl(logoUrl, contentType);
      const key = `geniemap/${slugify(dev.name, `developer-${dev.id}`)}/_brand/logo${ext}`;
      const { bucket } = await uploadToS3({
        key,
        body: res.body,
        contentType: contentType ?? undefined,
      });
      await supabase
        .from("geniemap_developers")
        .update({
          logo_s3_bucket: bucket,
          logo_s3_key: key,
          logo_s3_url: publicObjectUrl(key),
          logo_mime_type: contentType,
        })
        .eq("id", dev.id);
      stored++;
    } catch (err) {
      failed++;
      const msg = err instanceof Error ? err.message : String(err);
      await logger.warn(`geniemap developer ${dev.id} logo failed: ${msg}`);
    }
  }

  await logger.info(`geniemap developer logos: ${stored} stored, ${failed} failed`);
  return developers.length;
}
