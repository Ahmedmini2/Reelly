import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAllProjectUnits } from "@/lib/reelly/client";
import type { ReellyUnit } from "@/lib/reelly/types";

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}
function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function buildingIdOf(u: ReellyUnit): number | null {
  if (typeof u.building_id === "number") return u.building_id;
  const b = u.building;
  if (typeof b === "number") return b;
  if (b && typeof b === "object" && "id" in b && typeof b.id === "number") return b.id;
  return null;
}

interface LayoutImage {
  url: string;
  bedrooms: number | null;
  layoutName: string | null;
  order: number | null;
}

/** Collect every image URL across a unit's layout.images[].image.url */
function layoutImagesOf(u: ReellyUnit): LayoutImage[] {
  const layout = u.layout;
  if (!layout || typeof layout !== "object") return [];
  const images = Array.isArray(layout.images) ? layout.images : [];
  const bedrooms = numOrNull(u.bedrooms);
  const layoutName = strOrNull(layout.name);
  const out: LayoutImage[] = [];
  for (const entry of images) {
    if (!entry || typeof entry !== "object") continue;
    const img = (entry as Record<string, unknown>).image;
    if (!img || typeof img !== "object") continue;
    const url = (img as { url?: unknown }).url;
    if (typeof url !== "string" || url.length === 0) continue;
    const order = numOrNull((entry as Record<string, unknown>).order);
    out.push({ url, bedrooms, layoutName, order });
  }
  return out;
}

/**
 * Replace units for a project with a fresh pull from /projects/{id}/units.
 * Also registers every unit layout image as a floor_plan asset so the normal
 * download phase picks them up. Duplicate URLs are deduped by the existing
 * unique (project_id, source_hash) constraint.
 */
export async function syncUnitsForProject(
  supabase: SupabaseClient,
  projectId: number,
): Promise<number> {
  let units: ReellyUnit[];
  try {
    units = await getAllProjectUnits(projectId);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`units fetch failed for project ${projectId}: ${msg}`);
  }

  // Replace-all per project
  await supabase.from("project_units").delete().eq("project_id", projectId);

  if (units.length === 0) return 0;

  // Units row mapping
  const rows = units.map((u) => {
    const layout = u.layout && typeof u.layout === "object" ? u.layout : null;
    const images = layoutImagesOf(u);
    const firstImage = images[0]?.url ?? null;
    return {
      project_id: projectId,
      reelly_id: typeof u.id === "number" ? u.id : null,
      unit_number: strOrNull(u.name),
      unit_type: strOrNull(u.unit_type),
      bedrooms: numOrNull(u.bedrooms),
      bathrooms: numOrNull(u.bathrooms),
      floor: numOrNull(u.floor),
      view: strOrNull(u.view),
      orientation: strOrNull(u.orientation),
      status: strOrNull(u.status),
      price: numOrNull(u.price),
      price_per_area: numOrNull(u.price_per_area),
      size: numOrNull(u.size),
      // Keep the from/to columns populated for any query that uses them
      size_from: numOrNull(u.size),
      size_to: numOrNull(u.size),
      price_from: numOrNull(u.price),
      price_to: numOrNull(u.price),
      currency: strOrNull(u.currency ?? u.price_currency),
      area_unit: strOrNull(u.area_unit),
      layout_id: typeof layout?.id === "number" ? layout.id : null,
      layout_name: strOrNull(layout?.name),
      layout_type: strOrNull(u.layout_type),
      layout_images: images.length > 0 ? images : null,
      plan_image_url: firstImage,
      building_id: buildingIdOf(u),
      modified_at: strOrNull(u.modified),
      raw: u,
    };
  });

  const { error } = await supabase.from("project_units").insert(rows);
  if (error) throw new Error(`project_units insert failed: ${error.message}`);

  // Register each unique layout image as a floor_plan asset.
  // Many units often share the same layout + image, so we dedupe on URL first.
  const layoutAssetMap = new Map<string, LayoutImage>();
  for (const u of units) {
    for (const img of layoutImagesOf(u)) {
      if (!layoutAssetMap.has(img.url)) layoutAssetMap.set(img.url, img);
    }
  }

  if (layoutAssetMap.size > 0) {
    const assetRows = Array.from(layoutAssetMap.values()).map((img, idx) => {
      const label = img.layoutName ?? (img.bedrooms != null ? `${img.bedrooms} BR` : "Layout");
      return {
        project_id: projectId,
        kind: "floor_plan" as const,
        source_url: img.url,
        source_hash: createHash("sha256").update(img.url).digest("hex"),
        filename: label,
        position: 1000 + idx, // push below floor_plans pulled from the project detail
      };
    });
    const { error: aErr } = await supabase
      .from("project_assets")
      .upsert(assetRows, { onConflict: "project_id,source_hash", ignoreDuplicates: true });
    if (aErr) throw new Error(`unit layout assets upsert failed: ${aErr.message}`);
  }

  return rows.length;
}
