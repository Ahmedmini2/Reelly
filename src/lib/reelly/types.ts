import { z } from "zod";

/**
 * Schemas use .passthrough() everywhere — Reelly's docs don't publish
 * the full field list, so we keep every unknown field in `raw` and only
 * pull out what we need with .optional().
 */

export const reellyMarkerSchema = z
  .object({
    id: z.number(),
    lat: z.number().nullable().optional(),
    lng: z.number().nullable().optional(),
    name: z.string().nullable().optional(),
  })
  .passthrough();

export type ReellyMarker = z.infer<typeof reellyMarkerSchema>;

export const reellyMarkersResponseSchema = z.union([
  z.array(reellyMarkerSchema),
  z.object({ results: z.array(reellyMarkerSchema) }).passthrough(),
]);

/** Minimal developer ref as embedded in a project payload. */
export const reellyDeveloperSchema = z
  .object({
    id: z.number(),
    name: z.string(),
    logo: z.union([z.string(), z.object({ url: z.string() }).passthrough()]).nullable().optional(),
    logo_url: z.string().nullable().optional(),
  })
  .passthrough();

/** Full developer record from /developers or /developers/logos. */
export const reellyDeveloperFullSchema = z
  .object({
    id: z.number(),
    name: z.string().nullable().optional(),
    logo: z.union([
      z.string(),
      z.object({ url: z.string(), metadata: z.unknown().optional() }).passthrough(),
    ]).nullable().optional(),
    logo_url: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    website: z.string().nullable().optional(),
  })
  .passthrough();

export const reellyDevelopersListResponseSchema = z.union([
  z.array(reellyDeveloperFullSchema),
  z.object({
    count: z.number().optional(),
    next: z.string().nullable().optional(),
    previous: z.string().nullable().optional(),
    results: z.array(reellyDeveloperFullSchema),
  }).passthrough(),
]);

export type ReellyDeveloperFull = z.infer<typeof reellyDeveloperFullSchema>;

export const reellyLocationSchema = z
  .object({
    id: z.number().optional(),
    country: z.union([z.number(), z.string()]).nullable().optional(),
    region: z.union([z.number(), z.string()]).nullable().optional(),
    city: z.union([z.number(), z.string()]).nullable().optional(),
    district: z.union([z.number(), z.string()]).nullable().optional(),
    sector: z.union([z.number(), z.string()]).nullable().optional(),
    village: z.union([z.number(), z.string()]).nullable().optional(),
    latitude: z.number().nullable().optional(),
    longitude: z.number().nullable().optional(),
    polygon: z.unknown().nullable().optional(),
  })
  .passthrough();

export const reellyCoverImageSchema = z
  .object({
    url: z.string(),
    metadata: z
      .object({
        mime: z.string().optional(),
        size: z.number().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

/**
 * Layout image entries returned inside unit.layout.images.
 * Each entry wraps an image object with {url, metadata}.
 */
export const reellyLayoutImageSchema = z
  .object({
    id: z.number().optional(),
    image: z.object({
      url: z.string(),
      metadata: z.unknown().optional(),
    }).passthrough().nullable().optional(),
    name: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    order: z.number().nullable().optional(),
  })
  .passthrough();

export const reellyUnitLayoutSchema = z
  .object({
    id: z.number().optional(),
    name: z.string().nullable().optional(),
    images: z.array(reellyLayoutImageSchema).nullable().optional(),
    created: z.string().nullable().optional(),
    modified: z.string().nullable().optional(),
  })
  .passthrough();

export const reellyUnitSchema = z
  .object({
    id: z.number().optional(),
    name: z.string().nullable().optional(),                // unit number, e.g. "G01"
    price: z.number().nullable().optional(),
    price_per_area: z.number().nullable().optional(),
    size: z.number().nullable().optional(),
    status: z.string().nullable().optional(),
    bedrooms: z.union([z.string(), z.number()]).nullable().optional(),
    bathrooms: z.union([z.string(), z.number()]).nullable().optional(),
    floor: z.union([z.string(), z.number()]).nullable().optional(),
    layout: z.union([z.number(), reellyUnitLayoutSchema]).nullable().optional(),
    layout_type: z.string().nullable().optional(),
    unit_type: z.string().nullable().optional(),
    view: z.string().nullable().optional(),
    orientation: z.string().nullable().optional(),
    building_id: z.number().nullable().optional(),
    building: z.union([z.number(), z.object({ id: z.number() }).passthrough()]).nullable().optional(),
    currency: z.string().nullable().optional(),
    price_currency: z.string().nullable().optional(),
    area_unit: z.string().nullable().optional(),
    modified: z.string().nullable().optional(),
  })
  .passthrough();

export const reellyUnitsListResponseSchema = z.union([
  z.array(reellyUnitSchema),
  z.object({
    count: z.number().optional(),
    next: z.string().nullable().optional(),
    previous: z.string().nullable().optional(),
    results: z.array(reellyUnitSchema),
  }).passthrough(),
]);

export type ReellyUnit = z.infer<typeof reellyUnitSchema>;

/**
 * An asset reference inside a project payload. Reelly returns these in
 * several shapes (plain URL string, {url,name}, {file,file_name}) — we
 * normalize them at the call site via extractAssetUrls().
 */
export const reellyAssetRefSchema = z.union([
  z.string().url(),
  z
    .object({
      url: z.string().url().optional(),
      file: z.string().url().optional(),
      name: z.string().optional(),
      file_name: z.string().optional(),
      title: z.string().optional(),
    })
    .passthrough(),
]);

export const reellyProjectSummarySchema = z
  .object({
    id: z.number(),
    name: z.string(),
    developer: z.union([z.string(), z.number(), reellyDeveloperSchema]).nullable().optional(),
    construction_status: z.string().nullable().optional(),
    sale_status: z.string().nullable().optional(),
    overview: z.string().nullable().optional(),
    short_description: z.string().nullable().optional(),
    managing_company: z.string().nullable().optional(),
    completion_date: z.string().nullable().optional(),       // e.g. "Q2 2026"
    completion_datetime: z.string().nullable().optional(),   // ISO date
    brand: z.string().nullable().optional(),
    construction_start_date: z.string().nullable().optional(),
    construction_end_date: z.string().nullable().optional(),
    is_partner_project: z.boolean().nullable().optional(),
    building_count: z.number().nullable().optional(),
    units_count: z.number().nullable().optional(),
    location: reellyLocationSchema.nullable().optional(),
    min_price: z.number().nullable().optional(),
    max_price: z.number().nullable().optional(),
    min_size: z.number().nullable().optional(),
    max_size: z.number().nullable().optional(),
    price_currency: z.string().nullable().optional(),
    area_unit: z.string().nullable().optional(),
    video_reviews: z.array(z.unknown()).nullable().optional(),
    is_published: z.boolean().nullable().optional(),
    cover_image: reellyCoverImageSchema.nullable().optional(),
    updated_at: z.string().nullable().optional(),
  })
  .passthrough();

export const reellyProjectDetailSchema = reellyProjectSummarySchema.extend({
  has_escrow: z.boolean().nullable().optional(),
  post_handover: z.boolean().nullable().optional(),
  amenities: z.array(z.unknown()).nullable().optional(),
  units: z.array(reellyUnitSchema).nullable().optional(),
  brochures: z.array(reellyAssetRefSchema).nullable().optional(),
  floor_plans: z.array(reellyAssetRefSchema).nullable().optional(),
  images: z.array(reellyAssetRefSchema).nullable().optional(),
  gallery: z.array(reellyAssetRefSchema).nullable().optional(),
  // New fields surfaced from full detail payload
  escrow_number: z.string().nullable().optional(),
  service_charge: z.string().nullable().optional(),
  furnishing: z.string().nullable().optional(),
  deposit_description: z.string().nullable().optional(),
  readiness_progress: z.number().nullable().optional(),
  marketing_brochure: z.string().nullable().optional(),
  buildings: z.array(z.unknown()).nullable().optional(),
  parkings: z.array(z.unknown()).nullable().optional(),
  typical_units: z.array(z.unknown()).nullable().optional(),
  project_amenities: z.array(z.unknown()).nullable().optional(),
  project_map_points: z.array(z.unknown()).nullable().optional(),
  payment_plans: z.array(z.unknown()).nullable().optional(),
  lobby: z.array(z.unknown()).nullable().optional(),
  interior: z.array(z.unknown()).nullable().optional(),
  architecture: z.array(z.unknown()).nullable().optional(),
  general_plan: z.unknown().nullable().optional(),
});

export const reellyProjectListResponseSchema = z.union([
  z.array(reellyProjectSummarySchema),
  z
    .object({
      count: z.number().optional(),
      next: z.string().nullable().optional(),
      previous: z.string().nullable().optional(),
      results: z.array(reellyProjectSummarySchema),
    })
    .passthrough(),
]);

export type ReellyProjectSummary = z.infer<typeof reellyProjectSummarySchema>;
export type ReellyProjectDetail = z.infer<typeof reellyProjectDetailSchema>;
export type ReellyAssetRef = z.infer<typeof reellyAssetRefSchema>;

export interface NormalizedAsset {
  url: string;
  name?: string;
}

export function extractAssetUrls(list: unknown): NormalizedAsset[] {
  if (!Array.isArray(list)) return [];
  const out: NormalizedAsset[] = [];
  for (const item of list) {
    if (typeof item === "string") {
      out.push({ url: item });
    } else if (item && typeof item === "object") {
      const obj = item as { url?: unknown; file?: unknown; name?: unknown; file_name?: unknown; title?: unknown };
      const url = typeof obj.url === "string" ? obj.url : typeof obj.file === "string" ? obj.file : null;
      if (url) {
        const name =
          typeof obj.name === "string" ? obj.name :
          typeof obj.file_name === "string" ? obj.file_name :
          typeof obj.title === "string" ? obj.title : undefined;
        out.push({ url, name });
      }
    }
  }
  return out;
}
