import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { extractAssetUrls, type NormalizedAsset, type ReellyProjectDetail } from "@/lib/reelly/types";
import type { AssetKind } from "@/lib/s3/keys";

/** Reelly's detail payload keys vary; we probe a few candidates per kind. */
function pick(detail: Record<string, unknown>, keys: string[]): unknown[] {
  for (const k of keys) {
    const v = detail[k];
    if (Array.isArray(v)) return v;
  }
  return [];
}

/** Accept both {url} and {file} shaped single-object fields. */
function singleUrl(obj: unknown, name?: string): NormalizedAsset[] {
  if (!obj || typeof obj !== "object") return [];
  const o = obj as { url?: unknown; file?: unknown };
  const url =
    typeof o.url === "string" ? o.url :
    typeof o.file === "string" ? o.file : null;
  if (!url) return [];
  return [{ url, name }];
}

/**
 * Register every asset referenced in a project's payload.
 * Existing rows (same project_id + source_hash) are left alone — their status
 * stays as 'stored' so we don't re-download.
 */
export async function upsertPendingAssets(
  supabase: SupabaseClient,
  detail: ReellyProjectDetail,
) {
  const rows: Array<{
    project_id: number;
    kind: AssetKind;
    source_url: string;
    source_hash: string;
    filename: string | null;
    position: number;
  }> = [];

  const payload = detail as unknown as Record<string, unknown>;

  // --- IMAGES ---------------------------------------------------------------
  // cover_image (single), gallery/images (array), lobby, interior,
  // architecture, + each building's cover_image
  const coverImageRefs: NormalizedAsset[] = detail.cover_image?.url
    ? [{ url: detail.cover_image.url, name: "cover" }]
    : [];

  const galleryRefs = pick(payload, ["images", "gallery", "photos"]);
  const lobbyRefs = pick(payload, ["lobby"]);
  const interiorRefs = pick(payload, ["interior"]);
  const architectureRefs = pick(payload, ["architecture"]);

  const buildingImageRefs: NormalizedAsset[] = [];
  const buildings = Array.isArray(payload.buildings) ? payload.buildings : [];
  for (const b of buildings) {
    if (b && typeof b === "object") {
      const name = typeof (b as Record<string, unknown>).name === "string"
        ? (b as Record<string, string>).name
        : undefined;
      buildingImageRefs.push(
        ...singleUrl((b as Record<string, unknown>).cover_image, name ? `${name} cover` : undefined),
      );
    }
  }

  // --- FLOOR PLANS ----------------------------------------------------------
  // floor_plans[{id, file, name}], general_plan (single), typical_units[].layout[].image
  const floorPlanRefs = pick(payload, ["floor_plans", "floorplans", "floor_plan", "plans"]);
  const generalPlanRefs = singleUrl(payload.general_plan, "General Plan");

  const typicalLayoutRefs: NormalizedAsset[] = [];
  const typicalUnits = Array.isArray(payload.typical_units) ? payload.typical_units : [];
  for (const tu of typicalUnits) {
    if (!tu || typeof tu !== "object") continue;
    const tuObj = tu as Record<string, unknown>;
    const bedrooms = typeof tuObj.bedrooms === "number" ? `${tuObj.bedrooms}BR` : "typical";
    const layouts = Array.isArray(tuObj.layout) ? tuObj.layout : [];
    for (const l of layouts) {
      if (!l || typeof l !== "object") continue;
      typicalLayoutRefs.push(...singleUrl((l as Record<string, unknown>).image, `Layout ${bedrooms}`));
    }
  }

  // --- BROCHURES ------------------------------------------------------------
  const brochureRefs = pick(payload, ["brochures", "brochure", "documents_brochures"]);
  const marketingBrochureRefs: NormalizedAsset[] =
    typeof payload.marketing_brochure === "string" && payload.marketing_brochure.length > 0
      ? [{ url: payload.marketing_brochure as string, name: "Marketing Brochure" }]
      : [];

  // --- OTHER ----------------------------------------------------------------
  const otherRefs = pick(payload, ["documents", "files", "attachments"]);

  const groups: Array<[AssetKind, NormalizedAsset[]]> = [
    ["image", [
      ...coverImageRefs,
      ...extractAssetUrls(galleryRefs),
      ...extractAssetUrls(lobbyRefs),
      ...extractAssetUrls(interiorRefs),
      ...extractAssetUrls(architectureRefs),
      ...buildingImageRefs,
    ]],
    ["floor_plan", [
      ...extractAssetUrls(floorPlanRefs),
      ...generalPlanRefs,
      ...typicalLayoutRefs,
    ]],
    ["brochure", [
      ...extractAssetUrls(brochureRefs),
      ...marketingBrochureRefs,
    ]],
    // payment_plan: Reelly returns these as structured data, not files —
    // nothing to download. Displayed directly from `projects.raw`.
    ["payment_plan", []],
    ["other", extractAssetUrls(otherRefs)],
  ];

  for (const [kind, items] of groups) {
    items.forEach((item, idx) => {
      rows.push({
        project_id: detail.id,
        kind,
        source_url: item.url,
        source_hash: createHash("sha256").update(item.url).digest("hex"),
        filename: item.name ?? null,
        position: idx,
      });
    });
  }

  if (rows.length === 0) return 0;

  const { error } = await supabase
    .from("project_assets")
    .upsert(rows, { onConflict: "project_id,source_hash", ignoreDuplicates: true });
  if (error) throw new Error(`project_assets upsert failed: ${error.message}`);

  return rows.length;
}
