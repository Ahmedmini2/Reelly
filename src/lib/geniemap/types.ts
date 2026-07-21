import { z } from "zod";

/**
 * GenieMap payload schemas. Like the Reelly schemas, everything is
 * .passthrough() — we persist the whole object in `raw` and only pull out
 * the fields we map to columns. GET /projects returns a bare array of these;
 * GET /projects/{id} returns one object with the detail-only fields
 * (description, amenities, documents, unitFeatures) populated.
 */

const emirateSchema = z
  .object({ id: z.number(), name: z.string() })
  .passthrough();

const districtSchema = z
  .object({
    id: z.number(),
    name: z.string(),
    costLevel: z.number().nullable().optional(),
    emirate: emirateSchema.nullable().optional(),
  })
  .passthrough();

const orgRefSchema = z
  .object({ id: z.number(), name: z.string() })
  .passthrough();

const pointSchema = z
  .object({ lat: z.string().nullable().optional(), lon: z.string().nullable().optional() })
  .passthrough();

const rangeSchema = z
  .object({ from: z.number().nullable().optional(), to: z.number().nullable().optional() })
  .passthrough();

const idNameSchema = z.object({ id: z.number(), name: z.string() }).passthrough();

export const geniemapProjectSchema = z
  .object({
    id: z.number(),
    name: z.string(),
    district: districtSchema.nullable().optional(),
    developer: orgRefSchema.nullable().optional(),
    seller: orgRefSchema.nullable().optional(),
    status: z.string().nullable().optional(),          // available | sold_out | launch
    point: pointSchema.nullable().optional(),
    serviceCharge: z.number().nullable().optional(),
    handover: z.string().nullable().optional(),         // ISO date-time
    noc: z.number().nullable().optional(),
    images: z.array(z.string()).nullable().optional(),
    finishes: z.array(idNameSchema).nullable().optional(),
    unitTypes: z.array(idNameSchema).nullable().optional(),
    unitLayouts: z.array(idNameSchema).nullable().optional(),
    unitPriceRange: rangeSchema.nullable().optional(),
    unitAreaRange: rangeSchema.nullable().optional(),
    eoi: z.number().nullable().optional(),
    startOfSales: z.string().nullable().optional(),
    ownershipType: z.string().nullable().optional(),    // leasehold | freehold
    saleTypes: z
      .object({ developer: z.boolean().optional(), resale: z.boolean().optional() })
      .passthrough()
      .nullable()
      .optional(),
    // Detail-only fields:
    description: z.string().nullable().optional(),
    amenities: z.array(z.unknown()).nullable().optional(),
    documents: z.array(z.string()).nullable().optional(),
    unitFeatures: z.array(z.unknown()).nullable().optional(),
  })
  .passthrough();

export const geniemapProjectListResponseSchema = z.array(geniemapProjectSchema);

export const geniemapDeveloperSchema = z
  .object({
    id: z.number(),
    name: z.string(),
    address: z.string().nullable().optional(),
    contactName: z.string().nullable().optional(),
    contactPhone: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    site: z.string().nullable().optional(),
    commission: z
      .object({ from: z.number().nullable().optional(), to: z.number().nullable().optional() })
      .passthrough()
      .nullable()
      .optional(),
    logoURL: z.string().nullable().optional(),
  })
  .passthrough();

export const geniemapDevelopersListResponseSchema = z.array(geniemapDeveloperSchema);

export type GeniemapProject = z.infer<typeof geniemapProjectSchema>;
export type GeniemapDeveloper = z.infer<typeof geniemapDeveloperSchema>;
