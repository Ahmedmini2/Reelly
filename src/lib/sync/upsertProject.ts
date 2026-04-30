import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReellyProjectDetail } from "@/lib/reelly/types";

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** Accept string or number (Reelly sometimes returns numeric IDs for city/district). */
function textOrNull(v: unknown): string | null {
  if (typeof v === "string" && v.length > 0) return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

/** Reelly uses numeric country IDs (e.g. 219 = UAE). Map the ones we know. */
const COUNTRY_BY_ID: Record<number, string> = {
  219: "United Arab Emirates",
};

function countryLabel(raw: unknown): string | null {
  if (typeof raw === "string" && raw.length > 0) return raw;
  if (typeof raw === "number") return COUNTRY_BY_ID[raw] ?? String(raw);
  return null;
}

/** Parse "Q2 2026" / "2026 Q2" / "DEC 2024" → "2026-Q2" or null. */
function parseQuarter(s: string | null): string | null {
  if (!s) return null;
  const m =
    s.match(/Q([1-4])\s*[-\s]?\s*(\d{4})/i) ||
    s.match(/(\d{4})\s*[-\s]?\s*Q([1-4])/i);
  if (m) {
    const q = m[1].length === 1 ? m[1] : m[2];
    const y = m[1].length === 4 ? m[1] : m[2];
    return `${y}-Q${q}`;
  }
  const mm = s.match(/^([A-Z]{3,})\s+(\d{4})$/i);
  if (mm) {
    const months: Record<string, number> = { JAN: 1, FEB: 1, MAR: 1, APR: 2, MAY: 2, JUN: 2, JUL: 3, AUG: 3, SEP: 3, OCT: 4, NOV: 4, DEC: 4 };
    const q = months[mm[1].slice(0, 3).toUpperCase()];
    if (q) return `${mm[2]}-Q${q}`;
  }
  return null;
}

/** Accept "2026-06-30T00:00:00Z" or "2026-06-30"; reject anything else. */
function parseIsoDate(s: string | null): string | null {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return null;
}

/**
 * Upsert a project. Developer FK is resolved from the passed-in name→id map
 * (populated by the dedicated /developers sync step that runs first).
 * Units are NOT written here anymore — syncUnitsForProject handles them via
 * the richer /projects/{id}/units endpoint.
 *
 * CMS edits live in `projects.overrides`; after upsert we re-apply overrides
 * so user edits survive a resync.
 */
export async function upsertProjectWithRelations(
  supabase: SupabaseClient,
  detail: ReellyProjectDetail,
  developerIdByName: Map<string, number> = new Map(),
) {
  // Developer: detail may give a string name, a numeric id, or an embedded object.
  let developerId: number | null = null;
  if (detail.developer && typeof detail.developer === "object") {
    const dev = detail.developer;
    developerId = dev.id;
    // Best-effort refresh of the row — the dedicated developers sync does this
    // more thoroughly, but we still want the row to exist if Reelly's embedded
    // object mentions a developer the list endpoint missed.
    await supabase.from("developers").upsert(
      {
        id: dev.id,
        name: dev.name,
        logo_url: typeof dev.logo_url === "string" ? dev.logo_url :
                  typeof dev.logo === "string" ? dev.logo : null,
        raw: dev,
        synced_at: new Date().toISOString(),
      },
      { onConflict: "id" },
    );
  } else if (typeof detail.developer === "number") {
    developerId = detail.developer;
  } else if (typeof detail.developer === "string") {
    const key = detail.developer.trim().toLowerCase();
    developerId = developerIdByName.get(key) ?? null;
  }

  const loc = detail.location ?? null;
  const completionDate =
    parseIsoDate(strOrNull(detail.completion_datetime)) ??
    parseIsoDate(strOrNull(detail.completion_date));
  const completionQuarter = parseQuarter(strOrNull(detail.completion_date));

  // Aggregate unique property types from parkings[].unit_type
  const parkings = Array.isArray(detail.parkings) ? detail.parkings : [];
  const propertyTypes = Array.from(
    new Set(
      parkings
        .map((p) => (p && typeof p === "object" ? (p as Record<string, unknown>).unit_type : null))
        .filter((v): v is string => typeof v === "string" && v.length > 0),
    ),
  );

  const projectRow = {
    id: detail.id,
    name: detail.name,
    developer_id: developerId,
    country: countryLabel(loc?.country),
    region: textOrNull(loc?.region),
    district: textOrNull(loc?.district),
    city: textOrNull(loc?.city),
    sector: textOrNull(loc?.sector),
    lat: numOrNull(loc?.latitude),
    lng: numOrNull(loc?.longitude),
    min_price: numOrNull(detail.min_price),
    max_price: numOrNull(detail.max_price),
    currency: strOrNull(detail.price_currency),
    area_unit: strOrNull(detail.area_unit),
    min_size: numOrNull(detail.min_size),
    max_size: numOrNull(detail.max_size),
    sale_status: strOrNull(detail.sale_status),
    status: strOrNull(detail.construction_status),
    completion_date: completionDate,
    completion_datetime: strOrNull(detail.completion_datetime),
    completion_quarter: completionQuarter,
    construction_start_date: parseIsoDate(strOrNull(detail.construction_start_date)),
    construction_end_date: parseIsoDate(strOrNull(detail.construction_end_date)),
    has_escrow: typeof detail.has_escrow === "boolean"
      ? detail.has_escrow
      : typeof detail.escrow_number === "string" && detail.escrow_number.length > 0
        ? true
        : null,
    post_handover: typeof detail.post_handover === "boolean" ? detail.post_handover : null,
    escrow_number: strOrNull(detail.escrow_number),
    service_charge: strOrNull(detail.service_charge),
    furnishing: strOrNull(detail.furnishing),
    deposit_description: strOrNull(detail.deposit_description),
    readiness_progress: numOrNull(detail.readiness_progress),
    marketing_brochure_url: strOrNull(detail.marketing_brochure),
    property_types: propertyTypes.length > 0 ? propertyTypes : null,
    description: strOrNull(detail.overview) ?? strOrNull(detail.short_description),
    short_description: strOrNull(detail.short_description),
    managing_company: strOrNull(detail.managing_company),
    brand: strOrNull(detail.brand),
    amenities: detail.amenities ?? null,
    units_count: numOrNull(detail.units_count),
    building_count: numOrNull(detail.building_count),
    is_partner_project: typeof detail.is_partner_project === "boolean" ? detail.is_partner_project : null,
    cover_image_url: detail.cover_image?.url ?? null,
    is_published: typeof detail.is_published === "boolean" ? detail.is_published : true,
    raw: detail,
    reelly_updated_at: strOrNull(detail.updated_at),
    synced_at: new Date().toISOString(),
  };

  // Fetch existing overrides first so we don't clobber CMS edits
  const { data: existing } = await supabase
    .from("projects")
    .select("overrides")
    .eq("id", detail.id)
    .maybeSingle();

  const merged = { ...projectRow, ...(existing?.overrides ?? {}) };

  const { error } = await supabase.from("projects").upsert(merged, { onConflict: "id" });
  if (error) throw new Error(`projects upsert failed: ${error.message}`);
}
