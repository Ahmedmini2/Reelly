import type { SupabaseClient } from "@supabase/supabase-js";
import type { GeniemapProject } from "@/lib/geniemap/types";

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** GenieMap point lat/lon are decimal-degree strings. */
function coord(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.length > 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** "2026-02-28T00:00:00Z" → date part "2026-02-28"; else null. */
function isoDatePart(s: string | null | undefined): string | null {
  if (!s) return null;
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

/** "2026-02-28T00:00:00Z" → "2026-Q1" (month→quarter); else null. */
function isoQuarter(s: string | null | undefined): string | null {
  const d = isoDatePart(s);
  if (!d) return null;
  const month = Number(d.slice(5, 7));
  if (!Number.isFinite(month) || month < 1 || month > 12) return null;
  const q = Math.floor((month - 1) / 3) + 1;
  return `${d.slice(0, 4)}-Q${q}`;
}

export async function upsertGeniemapProject(
  supabase: SupabaseClient,
  detail: GeniemapProject,
): Promise<void> {
  // Best-effort stub developer so the FK resolves even on a single-project
  // resync that runs before the developers pass. ignoreDuplicates keeps the
  // richer row from syncGeniemapDevelopers intact.
  let developerId: number | null = null;
  if (detail.developer && typeof detail.developer === "object") {
    developerId = detail.developer.id;
    await supabase.from("geniemap_developers").upsert(
      {
        id: detail.developer.id,
        name: detail.developer.name,
        raw: detail.developer as unknown as Record<string, unknown>,
        synced_at: new Date().toISOString(),
      },
      { onConflict: "id", ignoreDuplicates: true },
    );
  }

  const district = detail.district ?? null;
  const emirate = district?.emirate ?? null;
  const propertyTypes = Array.isArray(detail.unitTypes)
    ? detail.unitTypes.map((t) => t.name).filter((n): n is string => typeof n === "string")
    : [];

  const row = {
    id: detail.id,
    name: detail.name,
    developer_id: developerId,
    country: "United Arab Emirates",
    city: emirate?.name ?? null,
    district: district?.name ?? null,
    district_id: district?.id ?? null,
    emirate_id: emirate?.id ?? null,
    district_cost_level: numOrNull(district?.costLevel),
    seller_id: detail.seller?.id ?? null,
    seller_name: detail.seller?.name ?? null,
    lat: coord(detail.point?.lat),
    lng: coord(detail.point?.lon),
    min_price: numOrNull(detail.unitPriceRange?.from),
    max_price: numOrNull(detail.unitPriceRange?.to),
    currency: "AED",
    area_unit: "sqft",
    min_size: numOrNull(detail.unitAreaRange?.from),
    max_size: numOrNull(detail.unitAreaRange?.to),
    sale_status: typeof detail.status === "string" ? detail.status : null,
    status: null,
    completion_quarter: isoQuarter(detail.handover),
    completion_date: isoDatePart(detail.handover),
    completion_datetime: typeof detail.handover === "string" ? detail.handover : null,
    description: typeof detail.description === "string" ? detail.description : null,
    amenities: detail.amenities ?? null,
    finishes: detail.finishes ?? null,
    sale_types: detail.saleTypes ?? null,
    property_types: propertyTypes.length > 0 ? propertyTypes : null,
    ownership_type: typeof detail.ownershipType === "string" ? detail.ownershipType : null,
    service_charge: detail.serviceCharge != null ? String(detail.serviceCharge) : null,
    noc_fee: numOrNull(detail.noc),
    eoi_amount: numOrNull(detail.eoi),
    start_of_sales: typeof detail.startOfSales === "string" ? detail.startOfSales : null,
    cover_image_url: Array.isArray(detail.images) && detail.images.length > 0 ? detail.images[0] : null,
    raw: detail as unknown as Record<string, unknown>,
    synced_at: new Date().toISOString(),
  };

  const { data: existing } = await supabase
    .from("geniemap_projects")
    .select("overrides")
    .eq("id", detail.id)
    .maybeSingle();

  const merged = { ...row, ...((existing?.overrides as Record<string, unknown>) ?? {}) };
  const { error } = await supabase.from("geniemap_projects").upsert(merged, { onConflict: "id" });
  if (error) throw new Error(`geniemap_projects upsert failed: ${error.message}`);
}
