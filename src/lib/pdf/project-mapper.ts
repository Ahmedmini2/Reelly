import type { ProjectTemplateContext } from "@/lib/pdf/template";
import { presignGetUrl } from "@/lib/s3/client";
import type { createSupabaseServiceClient } from "@/lib/supabase/server";

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

const PRESIGN_TTL = 60 * 5; // 5 min — only needs to outlive the render call

/**
 * NOTE on raw payload reads
 * --------------------------
 * Ask Alpha is generally NOT allowed to touch projects.raw — that's the raw
 * Reelly upstream payload, and we're moving away from it. The PDF mapper is
 * a deliberate exception: we still don't have structured columns for
 * - amenities (jsonb column exists but isn't reliably populated by sync),
 * - payment plans,
 * - typical-unit layout images.
 * Until those columns are backfilled, we read the structured column FIRST
 * and only fall back to raw.* when it's empty. Once the backfill runs,
 * delete the raw.* fallbacks here.
 */

interface ProjectRow {
  id: number;
  name: string;
  country: string | null;
  region: string | null;
  city: string | null;
  district: string | null;
  sector: string | null;
  min_price: number | null;
  max_price: number | null;
  currency: string | null;
  property_types: string[] | null;
  cover_image_url: string | null;
  amenities: unknown;
  raw: Record<string, unknown> | null;
  completion_quarter: string | null;
  completion_datetime: string | null;
  completion_date: string | null;
}

interface UnitRow {
  bedrooms: number | null;
  bathrooms: number | null;
  size: number | null;
  size_from: number | null;
  size_to: number | null;
  area_unit: string | null;
  plan_image_url: string | null;
  layout_name: string | null;
  unit_type: string | null;
}

interface AssetRow {
  id: number;
  kind: "image" | "floor_plan" | "brochure" | "other";
  filename: string | null;
  status: "pending" | "downloading" | "stored" | "failed";
  s3_key: string | null;
  position: number;
}

function range(values: number[]): string | null {
  const finite = values.filter((n) => Number.isFinite(n));
  if (finite.length === 0) return null;
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  if (min === max) return String(min);
  return `${min} – ${max}`;
}

function compactPrice(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${m >= 10 ? Math.round(m) : m.toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (n >= 1_000) {
    return `${Math.round(n / 1_000)}K`;
  }
  return n.toLocaleString();
}

function titleCase(s: string): string {
  return s.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function extractAmenities(source: unknown): string[] {
  // Source may be an array of strings OR an array of { amenity: { name } }
  // (Reelly's shape) OR an array of { name } objects directly. Be liberal.
  if (!Array.isArray(source)) return [];
  const names: string[] = [];
  for (const item of source) {
    if (typeof item === "string" && item.trim().length > 0) {
      names.push(item.trim());
    } else if (item && typeof item === "object") {
      const obj = item as Record<string, unknown>;
      const nested = (obj.amenity ?? obj) as Record<string, unknown>;
      const name = nested.name;
      if (typeof name === "string" && name.trim().length > 0) names.push(name.trim());
    }
    if (names.length >= 24) break; // page 2 grid is 3 cols × ~8 rows
  }
  return names;
}

function extractPaymentPlan(rawPlans: unknown): Array<{ stage: string; pct: string }> {
  // raw.payment_plans is an array of plans; each plan has .steps[].
  // We surface the FIRST plan's steps — sales decks rarely show two side by side.
  if (!Array.isArray(rawPlans) || rawPlans.length === 0) return [];
  const first = rawPlans[0] as Record<string, unknown>;
  const steps = Array.isArray(first.steps) ? (first.steps as Array<Record<string, unknown>>) : [];
  const out: Array<{ stage: string; pct: string }> = [];
  for (const s of steps) {
    const name =
      (typeof s.name === "string" && s.name) ||
      (typeof s.stage_type === "string" && titleCase(s.stage_type)) ||
      "Stage";
    const percentage = typeof s.percentage === "number" ? s.percentage : Number(s.percentage);
    if (Number.isFinite(percentage)) {
      out.push({ stage: name, pct: `${percentage}%` });
    } else {
      out.push({ stage: name, pct: "—" });
    }
  }
  return out;
}

function bedroomLabel(beds: number): string {
  if (beds === 0) return "Studio";
  if (beds === 1) return "1 Bedroom";
  return `${beds} Bedrooms`;
}

function buildUnitLayouts(
  units: UnitRow[],
  raw: Record<string, unknown> | null,
): Array<{ url: string; label: string; level?: string | null }> {
  // Prefer project_units rows (our structured table). Group by bedrooms,
  // pick the first row in each group that has a plan_image_url.
  const byBedrooms = new Map<number, UnitRow>();
  for (const u of units) {
    if (u.bedrooms == null) continue;
    if (!u.plan_image_url) continue;
    if (!byBedrooms.has(u.bedrooms)) byBedrooms.set(u.bedrooms, u);
  }
  if (byBedrooms.size > 0) {
    return Array.from(byBedrooms.entries())
      .sort((a, b) => a[0] - b[0])
      .slice(0, 4)
      .map(([beds, u], i) => ({
        url: u.plan_image_url!,
        label: bedroomLabel(beds),
        level: `Layout 0${i + 1}`,
      }));
  }

  // Fallback: raw.typical_units shape
  // [{ bedrooms, layout: [{ image: { url } }, ...] }, ...]
  const typical = Array.isArray(raw?.typical_units) ? (raw!.typical_units as unknown[]) : [];
  type Picked = { beds: number; url: string };
  const picked: Picked[] = [];
  for (const t of typical) {
    if (!t || typeof t !== "object") continue;
    const obj = t as Record<string, unknown>;
    const beds = typeof obj.bedrooms === "number" ? obj.bedrooms : null;
    if (beds == null) continue;
    const layouts = Array.isArray(obj.layout) ? obj.layout : [];
    let url: string | null = null;
    for (const l of layouts) {
      if (!l || typeof l !== "object") continue;
      const img = (l as Record<string, unknown>).image;
      if (img && typeof img === "object" && typeof (img as { url?: unknown }).url === "string") {
        url = (img as { url: string }).url;
        break;
      }
    }
    if (url) picked.push({ beds, url });
  }
  // Dedupe by bedrooms, keep first
  const seen = new Set<number>();
  const unique = picked.filter((p) => (seen.has(p.beds) ? false : (seen.add(p.beds), true)));
  unique.sort((a, b) => a.beds - b.beds);
  return unique.slice(0, 4).map((p, i) => ({
    url: p.url,
    label: bedroomLabel(p.beds),
    level: `Layout 0${i + 1}`,
  }));
}

function captionFromFilename(filename: string | null, fallback: string): string {
  if (!filename) return fallback;
  const base = filename
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/[-_]/g, " ")
    .replace(/p\d+\s*i\d+/i, "")
    .trim();
  if (base.length === 0) return fallback;
  return base.replace(/\b\w/g, (c) => c.toUpperCase());
}

async function presignAsset(asset: AssetRow): Promise<string | null> {
  if (asset.status !== "stored" || !asset.s3_key) return null;
  try {
    return await presignGetUrl(asset.s3_key, { expiresIn: PRESIGN_TTL });
  } catch {
    return null;
  }
}

function formatHandover(p: ProjectRow): string | null {
  if (p.completion_quarter) return p.completion_quarter;
  if (p.completion_datetime) {
    const d = new Date(p.completion_datetime);
    if (!Number.isNaN(d.getTime())) {
      const q = Math.floor(d.getMonth() / 3) + 1;
      return `Q${q} ${d.getFullYear()}`;
    }
  }
  if (p.completion_date) {
    const d = new Date(p.completion_date);
    if (!Number.isNaN(d.getTime())) {
      const q = Math.floor(d.getMonth() / 3) + 1;
      return `Q${q} ${d.getFullYear()}`;
    }
  }
  return null;
}

function formatPropertyTypes(types: string[] | null): string | null {
  if (!types || types.length === 0) return null;
  // Keep up to two so the meta cell doesn't overflow.
  return types.slice(0, 2).map(titleCase).join(" · ");
}

export interface BuildContextResult {
  context: ProjectTemplateContext;
  warnings: string[];
}

export async function buildProjectContext(
  svc: ServiceClient,
  projectId: number,
): Promise<BuildContextResult | null> {
  const { data: project } = await svc
    .from("projects")
    .select(
      "id, name, country, region, city, district, sector, min_price, max_price, currency, property_types, cover_image_url, amenities, raw, completion_quarter, completion_datetime, completion_date",
    )
    .eq("id", projectId)
    .maybeSingle();

  if (!project) return null;
  const p = project as ProjectRow;
  const raw = (p.raw ?? {}) as Record<string, unknown>;

  const { data: unitRows } = await svc
    .from("project_units")
    .select(
      "bedrooms, bathrooms, size, size_from, size_to, area_unit, plan_image_url, layout_name, unit_type",
    )
    .eq("project_id", projectId);
  const units = (unitRows ?? []) as UnitRow[];

  const { data: assetRows } = await svc
    .from("project_assets")
    .select("id, kind, filename, status, s3_key, position")
    .eq("project_id", projectId)
    .eq("status", "stored")
    .order("kind")
    .order("position");
  const assets = (assetRows ?? []) as AssetRow[];

  const warnings: string[] = [];

  // Location strings
  const community = p.district || p.sector || null;
  const cityLine = [p.city, p.country].filter(Boolean).join(", ");
  const subtitle = [community, cityLine].filter(Boolean).join(" · ");

  // Bedrooms — aggregated across units
  const bedrooms = range(units.map((u) => Number(u.bedrooms ?? NaN)));

  // Built-up area — aggregated across units
  const sqftUnits = units.filter((u) => (u.area_unit ?? "sqft").toLowerCase() === "sqft");
  const sizes = sqftUnits
    .map((u) => Number(u.size ?? u.size_from ?? NaN))
    .filter((n) => Number.isFinite(n));
  const builtup = sizes.length > 0 ? range(sizes.map((n) => Math.round(n))) : null;
  if (!bedrooms) warnings.push("no unit bedroom data");
  if (!builtup) warnings.push("no unit size data");

  // Property types + handover (replacing bathrooms / plot in the meta grid)
  const propertyTypesText = formatPropertyTypes(p.property_types);
  const handover = formatHandover(p);
  if (!propertyTypesText) warnings.push("no property_types");
  if (!handover) warnings.push("no handover date");

  // Hero image — prefer cover_image_url, else first stored image asset
  const imageAssets = assets.filter((a) => a.kind === "image");
  let heroUrl: string | null = p.cover_image_url ?? null;
  if (!heroUrl && imageAssets.length > 0) {
    heroUrl = await presignAsset(imageAssets[0]);
  }
  if (!heroUrl) warnings.push("no hero image");

  // Hero eyebrow — first property type, prettified
  const heroEyebrow =
    p.property_types && p.property_types.length > 0 ? titleCase(p.property_types[0]) : null;

  // Reference code — synthetic, deterministic
  const initials = p.name
    .split(/\s+/)
    .slice(0, 3)
    .map((w) => w[0]?.toUpperCase())
    .filter(Boolean)
    .join("");
  const referenceCode = `${initials || "PRJ"} · #${p.id}`;

  // Amenities — try our column first, fall back to raw.project_amenities.
  // The structured column may be empty if the sync only writes raw payloads;
  // the project detail page reads from raw too, so this matches what the
  // user sees on screen.
  let amenities = extractAmenities(p.amenities);
  if (amenities.length === 0) amenities = extractAmenities(raw.project_amenities);
  if (amenities.length === 0) warnings.push("no amenities");

  // Payment plan — only in raw.payment_plans for now
  const paymentPlan = extractPaymentPlan(raw.payment_plans);
  if (paymentPlan.length === 0) warnings.push("no payment plan");

  // Price rows — from min_price / max_price
  const ccy = p.currency ?? "AED";
  const priceRows: Array<{ label: string; currency: string; amount: string }> = [];
  if (p.min_price != null) {
    priceRows.push({
      label: p.max_price && p.max_price !== p.min_price ? "From" : "Starting from",
      currency: ccy,
      amount: compactPrice(Number(p.min_price)),
    });
  }
  if (p.max_price != null && p.max_price !== p.min_price) {
    priceRows.push({ label: "Up to", currency: ccy, amount: compactPrice(Number(p.max_price)) });
  }
  if (priceRows.length === 0) warnings.push("no price data");

  // Gallery — up to 6 stored images. Drop the one used as hero (if any).
  const heroAssetId = !p.cover_image_url && imageAssets[0] ? imageAssets[0].id : null;
  const galleryAssets = imageAssets.filter((a) => a.id !== heroAssetId).slice(0, 6);
  const gallery = await Promise.all(
    galleryAssets.map(async (a, i) => ({
      url: (await presignAsset(a)) ?? "",
      caption: captionFromFilename(a.filename, `Image ${i + 1}`),
    })),
  );
  const galleryUsable = gallery.filter((g) => g.url.length > 0);

  // Typical layouts — one image per bedroom variant from project_units, with
  // raw.typical_units fallback. Replaces the old "Floor Plan" section that
  // tried to render PDF assets as <img> (which never worked).
  const unitLayouts = buildUnitLayouts(units, raw);
  if (unitLayouts.length === 0) warnings.push("no unit layouts");

  // 2-page default; layouts get their own dedicated page so they don't
  // overflow the gallery/amenities page (which was the bug — the floor-plan
  // section was being clipped at the bottom of page 2).
  const totalPages = unitLayouts.length > 0 ? 3 : 2;

  return {
    context: {
      name: p.name,
      reference_code: referenceCode,
      subtitle: subtitle || null,
      hero_eyebrow: heroEyebrow,
      hero_image_url: heroUrl,
      hero_image_alt: p.name,
      bedrooms,
      property_types: propertyTypesText,
      handover,
      builtup_sqft: builtup,
      payment_plan: paymentPlan,
      price_rows: priceRows,
      gallery: galleryUsable,
      amenities,
      unit_layouts: unitLayouts,
      total_pages: totalPages,
    },
    warnings,
  };
}
