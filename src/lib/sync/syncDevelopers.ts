import type { SupabaseClient } from "@supabase/supabase-js";
import { getAllDevelopers } from "@/lib/reelly/client";
import type { ReellyDeveloperFull } from "@/lib/reelly/types";
import { publicObjectUrl, uploadToS3 } from "@/lib/s3/client";
import { slugify } from "@/lib/s3/keys";
import type { SyncLogger } from "./logger";

function pickLogoUrl(dev: ReellyDeveloperFull): string | null {
  if (typeof dev.logo_url === "string" && dev.logo_url.length > 0) return dev.logo_url;
  if (typeof dev.logo === "string" && dev.logo.length > 0) return dev.logo;
  if (dev.logo && typeof dev.logo === "object" && "url" in dev.logo && typeof dev.logo.url === "string") {
    return dev.logo.url;
  }
  return null;
}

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
 * Pull the full developer list from Reelly, upsert each row, and mirror
 * the logo into our S3 bucket at `{slug}/_brand/logo{ext}`.
 * Returns a Map<name, id> so project upserts can link the FK even when
 * the project payload gives a plain string name.
 */
export async function syncDevelopers(
  supabase: SupabaseClient,
  logger: SyncLogger,
): Promise<Map<string, number>> {
  await logger.info("fetching developers list");
  const developers = await getAllDevelopers();
  await logger.info(`developers: ${developers.length} returned`);

  const byName = new Map<string, number>();

  for (const dev of developers) {
    const logoUrl = pickLogoUrl(dev);
    const name = typeof dev.name === "string" && dev.name.trim().length > 0
      ? dev.name.trim()
      : `Developer #${dev.id}`;

    await supabase.from("developers").upsert(
      {
        id: dev.id,
        name,
        logo_url: logoUrl,
        description: typeof dev.description === "string" ? dev.description : null,
        website: typeof dev.website === "string" ? dev.website : null,
        raw: dev,
        synced_at: new Date().toISOString(),
      },
      { onConflict: "id" },
    );

    byName.set(name.toLowerCase(), dev.id);
  }

  // Second pass: download logos (own loop so one bad logo doesn't block DB upserts)
  let logosStored = 0;
  let logosFailed = 0;
  for (const dev of developers) {
    const logoUrl = pickLogoUrl(dev);
    if (!logoUrl) continue;

    // Skip if we already have a copy in S3 with a matching key
    const { data: existing } = await supabase
      .from("developers")
      .select("logo_s3_key")
      .eq("id", dev.id)
      .maybeSingle();

    try {
      const res = await fetch(logoUrl);
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const contentType = res.headers.get("content-type");
      const ext = extFromUrl(logoUrl, contentType);
      const key = `${slugify(dev.name, `developer-${dev.id}`)}/_brand/logo${ext}`;

      // If the key would be identical, we could skip — but Reelly may have updated
      // the asset, so we re-upload every sync for freshness.
      if (existing?.logo_s3_key && existing.logo_s3_key !== key) {
        // Name slug changed → old object is orphaned but we don't delete it
        await logger.info(`developer ${dev.id} logo key changed`, { old: existing.logo_s3_key, new: key });
      }

      const { bucket } = await uploadToS3({
        key,
        body: res.body,
        contentType: contentType ?? undefined,
      });

      await supabase
        .from("developers")
        .update({
          logo_s3_bucket: bucket,
          logo_s3_key: key,
          logo_s3_url: publicObjectUrl(key),
          logo_mime_type: contentType,
        })
        .eq("id", dev.id);

      logosStored++;
    } catch (err) {
      logosFailed++;
      const msg = err instanceof Error ? err.message : String(err);
      await logger.warn(`developer ${dev.id} logo failed: ${msg}`);
    }
  }

  await logger.info(`developer logos: ${logosStored} stored, ${logosFailed} failed`);
  return byName;
}
