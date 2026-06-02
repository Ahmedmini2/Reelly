import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAskAlphaAccess } from "@/lib/ask-alpha-access";
import { env } from "@/lib/env";
import { generatePropertyVideo } from "@/lib/heygen/generate-property-video";
import { generatePropertyPdf } from "@/lib/pdf/generate-property-pdf";
import { createSupabaseServerClient, createSupabaseServiceClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
// PDF + video generation can each take 60–90s. The video tool polls HeyGen
// for up to 85s and then mirrors the file to S3, which can push close to 120s.
export const maxDuration = 150;

const messageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
});

const bodySchema = z.object({
  messages: z.array(messageSchema).min(1),
  projectId: z.number().optional(),
  conversationId: z.string().uuid().nullable().optional(),
});

export const READ_TOOL_NAMES = new Set([
  "search_projects",
  "get_project",
  "list_units",
  "get_unit",
  "list_project_assets",
  "search_developers",
  "get_developer",
  // Generates a PDF — produces a side-effect (S3 upload) but doesn't mutate
  // any project data, so read-only Alpha users are allowed to use it.
  "generate_property_pdf",
  // Same reasoning for video generation. Each call burns HeyGen credit
  // (~$1–2/min); rate-limit at the application layer if abuse becomes real.
  "generate_property_video",
]);

export const SYSTEM_PROMPT = `You are Ask Alpha, the in-house AI assistant for Allegiance's real-estate CMS.

You help one user (the owner of this workspace) navigate and manage:
- Projects — read and edit the structured columns on the projects table (name, location, status, sale_status, prices, currency, sizes, completion dates, brand, escrow, service charge, furnishing, descriptions, is_published, etc.) plus the amenities column (jsonb our team curates).
- Project files / assets — images, floor plans, brochures, other documents stored in our S3 bucket (project_assets table).
- Developers — name, country, logo, portfolio.
- Units — every column on project_units (unit number, layout, bedrooms, floor, size, prices, status).

Rules:
1. Use ONLY the data returned by the tools. Do NOT speculate or use any general world knowledge about real estate.
2. The data source is OUR database and OUR file system — never reference Reelly, syncing, or upstream APIs to the user. As far as the user is concerned, this is our catalogue.
3. You can edit projects via update_project and set_project_published. Use them when the user clearly asks to change something. Confirm what you changed in the reply.
4. When the user asks for projects (search, list, "find ...") DO NOT format them as a markdown table or bullet list of the same fields — the UI renders rich clickable cards automatically for any project you fetch via search_projects or get_project. Give a 1–2 sentence intro ("Found 2 projects in Dubai Marina:") and let the cards do the rest. You may add a short follow-up like highlights or a question.
5. When referencing a unit, asset, or developer, include its numeric id once.
6. For files / assets: the S3 bucket is private. Every row with status='stored' is openable — render its open_url (/api/assets/{id}/open) as a markdown link. NEVER tell the user "no public URL is available"; the open_url IS the link they should click.
7. PDFs / brochures: when the user asks for a "PDF", "brochure", "quick look", "property summary", or anything similar, call generate_property_pdf with the project id. NEVER write your own HTML or describe the layout — the tool runs it through the official Allegiance design template. Surface the returned url as a markdown link (e.g. "[Open PDF](url)").
8. Videos / pitches: when the user asks for a "video", "pitch", "clip", or "reel" of a project, FIRST call get_project to load the data, THEN compose an 80–130 word spoken script focused on location, bedrooms, price range, 2–3 standout features, and handover quarter. Script style: confident, second-person ("you'll find…"), short sentences, no markdown, no stage directions, no bullet points — pure spoken prose. THEN call generate_property_video with the project_id and the script. The avatar is automatically the calling user's HeyGen avatar — don't ask the user to pick one. The tool may take 60–90 seconds; if it returns kind=processing, surface the viewer_url so the user can watch the render finish. NEVER retry the same call.
9. Keep replies compact and scannable. Stay in scope: projects, files, developers, units.`;

const PROJECT_LIST_COLS =
  "id, name, country, region, district, sector, city, status, sale_status, is_published, min_price, max_price, currency, completion_quarter, completion_datetime, completion_date, developer_id, cover_image_url, synced_at";

const PROJECT_FULL_COLS =
  "id, name, country, region, city, district, sector, lat, lng, status, sale_status, is_published, min_price, max_price, currency, min_size, max_size, area_unit, completion_quarter, completion_datetime, completion_date, construction_start_date, construction_end_date, readiness_progress, building_count, units_count, escrow_number, has_escrow, service_charge, furnishing, post_handover, deposit_description, managing_company, brand, is_partner_project, short_description, description, amenities, overrides, developer_id, property_types, cover_image_url, synced_at, updated_at";

const UNIT_COLS =
  "id, project_id, unit_number, unit_type, layout_name, layout_type, plan_image_url, bedrooms, bathrooms, floor, size, size_from, size_to, area_unit, price, price_from, price_to, price_per_area, currency, status, reelly_id";

export const TOOLS: Anthropic.Tool[] = [
  {
    name: "search_projects",
    description:
      "Search projects in our catalogue by partial name OR by location text (matches country, region, city, district, sector). Returns project cards (id, name, location, status, sale_status, price range, completion, cover image). The UI will render these as clickable cards.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Free-text query. Matched against project name AND location columns (country, region, city, district, sector). Pass empty string to list most-recently-updated.",
        },
        status: { type: "string", description: "Optional status filter, e.g. 'presale', 'under_construction', 'completed'." },
        sale_status: { type: "string", description: "Optional sale_status filter, e.g. 'available', 'sold_out'." },
        is_published: { type: "boolean", description: "Optional published flag filter." },
        limit: { type: "number", description: "Max rows (default 12, max 50)." },
      },
      required: ["query"],
    },
  },
  {
    name: "get_project",
    description:
      "Fetch one project by id. Returns the full structured row (every column we store), the developer, a unit-status / unit-bedroom summary, and an asset-kind / asset-status summary. Does not include any upstream raw payload.",
    input_schema: {
      type: "object",
      properties: { project_id: { type: "number" } },
      required: ["project_id"],
    },
  },
  {
    name: "list_units",
    description:
      "List units for a project. Optional filters by status or bedrooms. Returns the structured columns on project_units (no raw payload).",
    input_schema: {
      type: "object",
      properties: {
        project_id: { type: "number" },
        status: { type: "string", description: "Optional unit status filter." },
        bedrooms: { type: "number", description: "Optional bedroom count filter." },
        limit: { type: "number", description: "Max rows (default 50, max 200)." },
      },
      required: ["project_id"],
    },
  },
  {
    name: "get_unit",
    description: "Fetch one unit by id (structured columns only).",
    input_schema: {
      type: "object",
      properties: { unit_id: { type: "number" } },
      required: ["unit_id"],
    },
  },
  {
    name: "list_project_assets",
    description:
      "List files / assets for a project from our S3-backed catalogue. Returns id, kind, filename, mime, size, status, position, is_stored, and open_url. Any asset with status='stored' is downloadable: the open_url field points at /api/assets/{id}/open which presigns a fresh S3 URL and redirects the browser to it. Always surface open_url to the user when they ask for files — do not say 'no public URL' just because public_url is null; the bucket is private by design.",
    input_schema: {
      type: "object",
      properties: {
        project_id: { type: "number" },
        kind: { type: "string", description: "Optional kind: image, floor_plan, brochure, other." },
        status: { type: "string", description: "Optional status: pending, downloading, stored, failed." },
      },
      required: ["project_id"],
    },
  },
  {
    name: "search_developers",
    description: "Search developers by partial name. Returns id, name, country, logo URL.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Partial developer name. Empty string lists by name." },
        limit: { type: "number" },
      },
      required: ["query"],
    },
  },
  {
    name: "get_developer",
    description: "Fetch one developer by id, plus their projects.",
    input_schema: {
      type: "object",
      properties: { developer_id: { type: "number" } },
      required: ["developer_id"],
    },
  },
  {
    name: "update_project",
    description:
      "Edit one project. Updates the structured columns AND merges the same fields into projects.overrides so the change survives a future resync. Allowed fields: name, country, region, city, district, sector, currency, min_price, max_price, sale_status, status, completion_quarter, brand, managing_company, furnishing, deposit_description, service_charge, escrow_number, post_handover, is_partner_project, short_description, description, is_published.",
    input_schema: {
      type: "object",
      properties: {
        project_id: { type: "number" },
        fields: {
          type: "object",
          description: "Object whose keys are the allowed fields above; values are the new values (use null to clear).",
        },
      },
      required: ["project_id", "fields"],
    },
  },
  {
    name: "set_project_published",
    description: "Convenience: publish or unpublish a project.",
    input_schema: {
      type: "object",
      properties: {
        project_id: { type: "number" },
        published: { type: "boolean" },
      },
      required: ["project_id", "published"],
    },
  },
  {
    name: "generate_property_pdf",
    description:
      "Generate a branded Allegiance Real Estate PDF for a project. Fetches the project from our database and renders it through the official Property Quick Look design template (2-page A4). Returns a 7-day presigned download URL plus a list of warnings for any data that wasn't available (e.g. missing payment plan or amenities). Use whenever a user asks for a PDF, brochure, quick look, or property summary. Do NOT design or describe layout yourself — the template owns all branding.",
    input_schema: {
      type: "object",
      properties: {
        project_id: {
          type: "number",
          description: "Numeric project id. If the user named a project but didn't give an id, call search_projects first.",
        },
        template: {
          type: "string",
          enum: ["quick_look"],
          description: "Which branded template to use. Currently only 'quick_look' (2-page A4 summary) is implemented.",
        },
      },
      required: ["project_id"],
    },
  },
  {
    name: "generate_property_video",
    description:
      "Render a 60–90 second talking-head property pitch video for a project, using the calling user's own HeyGen avatar. The avatar is matched automatically against the user's full name in HeyGen — DO NOT ask the user to pick one. You MUST supply a polished spoken script (80–130 words). Submit + S3 mirror takes 60–90s; the response is { kind: 'completed', download_url, viewer_url, … } when ready, or { kind: 'processing', viewer_url, download_url, … } if HeyGen needs more time. Surface viewer_url as a markdown link in either case.",
    input_schema: {
      type: "object",
      properties: {
        project_id: {
          type: "number",
          description: "Numeric project id. If the user named a project but didn't give an id, call search_projects first.",
        },
        script: {
          type: "string",
          description:
            "Spoken script the avatar will read. 80–130 words of plain prose, no markdown, no stage directions, no bullet points. Confident second-person voice ('you'll find…'). Cover: location, bedrooms, price range, 2–3 highlight features, handover quarter. Anything outside that range will be rejected by the tool.",
        },
      },
      required: ["project_id", "script"],
    },
  },
];

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

function clamp(n: unknown, fallback: number, min: number, max: number): number {
  const v = typeof n === "number" && Number.isFinite(n) ? n : fallback;
  return Math.max(min, Math.min(max, v));
}

const EDITABLE_PROJECT_KEYS = new Set([
  "name",
  "country",
  "region",
  "city",
  "district",
  "sector",
  "currency",
  "min_price",
  "max_price",
  "sale_status",
  "status",
  "completion_quarter",
  "brand",
  "managing_company",
  "furnishing",
  "deposit_description",
  "service_charge",
  "escrow_number",
  "post_handover",
  "is_partner_project",
  "short_description",
  "description",
  "is_published",
]);

export interface ProjectCardPayload {
  id: number;
  name: string;
  country: string | null;
  district: string | null;
  region: string | null;
  status: string | null;
  sale_status: string | null;
  is_published: boolean | null;
  min_price: number | null;
  max_price: number | null;
  currency: string | null;
  completion_quarter: string | null;
  cover_image_url: string | null;
  developer_id: number | null;
  developer_name?: string | null;
  developer_logo_url?: string | null;
}

function toCard(row: Record<string, unknown>): ProjectCardPayload {
  return {
    id: Number(row.id),
    name: String(row.name ?? ""),
    country: (row.country ?? null) as string | null,
    district: (row.district ?? null) as string | null,
    region: (row.region ?? null) as string | null,
    status: (row.status ?? null) as string | null,
    sale_status: (row.sale_status ?? null) as string | null,
    is_published: (row.is_published ?? null) as boolean | null,
    min_price: (row.min_price ?? null) as number | null,
    max_price: (row.max_price ?? null) as number | null,
    currency: (row.currency ?? null) as string | null,
    completion_quarter: (row.completion_quarter ?? null) as string | null,
    cover_image_url: (row.cover_image_url ?? null) as string | null,
    developer_id: (row.developer_id ?? null) as number | null,
  };
}

export async function hydrateDevelopers(svc: ServiceClient, cards: ProjectCardPayload[]) {
  const ids = Array.from(new Set(cards.map((c) => c.developer_id).filter((x): x is number => x != null)));
  if (ids.length === 0) return;
  const { data } = await svc.from("developers").select("id, name, logo_url").in("id", ids);
  const map = new Map<number, { name: string; logo_url: string | null }>();
  for (const d of data ?? []) map.set(d.id as number, { name: d.name as string, logo_url: (d.logo_url ?? null) as string | null });
  for (const c of cards) {
    if (c.developer_id != null && map.has(c.developer_id)) {
      c.developer_name = map.get(c.developer_id)!.name;
      c.developer_logo_url = map.get(c.developer_id)!.logo_url;
    }
  }
}

export async function runTool(
  name: string,
  input: Record<string, unknown>,
  supabase: ServiceClient,
  svc: ServiceClient,
  cardsOut: Map<number, ProjectCardPayload>,
  userId: string,
): Promise<unknown> {
  switch (name) {
    case "search_projects": {
      const q = String(input.query ?? "").trim();
      const status = typeof input.status === "string" ? input.status : null;
      const saleStatus = typeof input.sale_status === "string" ? input.sale_status : null;
      const isPublished = typeof input.is_published === "boolean" ? input.is_published : null;
      const limit = clamp(input.limit, 12, 1, 50);
      let query = supabase
        .from("projects")
        .select(PROJECT_LIST_COLS)
        .order("synced_at", { ascending: false })
        .limit(limit);
      if (q.length > 0) {
        const like = `%${q}%`;
        query = query.or(
          [
            `name.ilike.${like}`,
            `country.ilike.${like}`,
            `region.ilike.${like}`,
            `city.ilike.${like}`,
            `district.ilike.${like}`,
            `sector.ilike.${like}`,
          ].join(","),
        );
      }
      if (status) query = query.eq("status", status);
      if (saleStatus) query = query.eq("sale_status", saleStatus);
      if (isPublished != null) query = query.eq("is_published", isPublished);
      const { data, error } = await query;
      if (error) return { error: error.message };
      const rows = (data ?? []) as Array<Record<string, unknown>>;
      const cards = rows.map(toCard);
      for (const c of cards) cardsOut.set(c.id, c);
      return { rows, count: rows.length };
    }
    case "get_project": {
      const id = Number(input.project_id);
      if (!Number.isFinite(id)) return { error: "project_id must be a number" };
      const { data, error } = await supabase
        .from("projects")
        .select(PROJECT_FULL_COLS)
        .eq("id", id)
        .maybeSingle();
      if (error) return { error: error.message };
      if (!data) return { error: `No project with id ${id}` };

      const project = data as Record<string, unknown>;
      cardsOut.set(id, toCard(project));

      let developer: Record<string, unknown> | null = null;
      if (project.developer_id != null) {
        const { data: dev } = await supabase
          .from("developers")
          .select("id, name, country, logo_url, website_url, description")
          .eq("id", project.developer_id as number)
          .maybeSingle();
        if (dev) developer = dev as Record<string, unknown>;
      }

      const { data: unitRows } = await supabase
        .from("project_units")
        .select("status, bedrooms")
        .eq("project_id", id);
      const units_summary = {
        total: unitRows?.length ?? 0,
        by_status: (unitRows ?? []).reduce<Record<string, number>>((acc, u) => {
          const key = (u.status ?? "unknown").toString();
          acc[key] = (acc[key] ?? 0) + 1;
          return acc;
        }, {}),
        by_bedrooms: (unitRows ?? []).reduce<Record<string, number>>((acc, u) => {
          const key = u.bedrooms == null ? "unknown" : String(u.bedrooms);
          acc[key] = (acc[key] ?? 0) + 1;
          return acc;
        }, {}),
      };

      const { data: assetRows } = await supabase
        .from("project_assets")
        .select("kind, status")
        .eq("project_id", id);
      const assets_summary = {
        total: assetRows?.length ?? 0,
        by_kind: (assetRows ?? []).reduce<Record<string, number>>((acc, a) => {
          const key = a.kind ?? "other";
          acc[key] = (acc[key] ?? 0) + 1;
          return acc;
        }, {}),
        by_status: (assetRows ?? []).reduce<Record<string, number>>((acc, a) => {
          const key = a.status ?? "unknown";
          acc[key] = (acc[key] ?? 0) + 1;
          return acc;
        }, {}),
      };

      return { project, developer, units_summary, assets_summary };
    }
    case "list_units": {
      const projectId = Number(input.project_id);
      if (!Number.isFinite(projectId)) return { error: "project_id must be a number" };
      const status = typeof input.status === "string" ? input.status : null;
      const bedrooms = typeof input.bedrooms === "number" ? input.bedrooms : null;
      const limit = clamp(input.limit, 50, 1, 200);
      let q = supabase
        .from("project_units")
        .select(UNIT_COLS)
        .eq("project_id", projectId)
        .limit(limit);
      if (status) q = q.ilike("status", status);
      if (bedrooms != null) q = q.eq("bedrooms", bedrooms);
      const { data, error } = await q;
      if (error) return { error: error.message };
      const rows = (data ?? []) as Array<Record<string, unknown>>;
      const summary = rows.reduce<Record<string, number>>((acc, u) => {
        const key = (u.status ?? "unknown").toString();
        acc[key] = (acc[key] ?? 0) + 1;
        return acc;
      }, {});
      return { rows, count: rows.length, by_status: summary };
    }
    case "get_unit": {
      const id = Number(input.unit_id);
      if (!Number.isFinite(id)) return { error: "unit_id must be a number" };
      const { data, error } = await supabase
        .from("project_units")
        .select(UNIT_COLS)
        .eq("id", id)
        .maybeSingle();
      if (error) return { error: error.message };
      if (!data) return { error: `No unit with id ${id}` };
      return { unit: data };
    }
    case "list_project_assets": {
      const projectId = Number(input.project_id);
      if (!Number.isFinite(projectId)) return { error: "project_id must be a number" };
      const kind = typeof input.kind === "string" ? input.kind : null;
      const status = typeof input.status === "string" ? input.status : null;
      let q = supabase
        .from("project_assets")
        .select("id, project_id, kind, filename, mime_type, size_bytes, status, position, s3_key, s3_url, created_at")
        .eq("project_id", projectId)
        .order("kind")
        .order("position")
        .limit(500);
      if (kind) q = q.eq("kind", kind);
      if (status) q = q.eq("status", status);
      const { data, error } = await q;
      if (error) return { error: error.message };
      const rows = (data ?? []).map((a) => ({
        id: a.id,
        project_id: a.project_id,
        kind: a.kind,
        filename: a.filename,
        mime_type: a.mime_type,
        size_bytes: a.size_bytes,
        status: a.status,
        position: a.position,
        is_stored: a.status === "stored" && Boolean(a.s3_key),
        open_url: a.status === "stored" && a.s3_key ? `/api/assets/${a.id}/open` : null,
        public_url: a.s3_url ?? null,
        created_at: a.created_at,
      }));
      const by_kind = rows.reduce<Record<string, number>>((acc, a) => {
        const key = a.kind ?? "other";
        acc[key] = (acc[key] ?? 0) + 1;
        return acc;
      }, {});
      const by_status = rows.reduce<Record<string, number>>((acc, a) => {
        const key = a.status ?? "unknown";
        acc[key] = (acc[key] ?? 0) + 1;
        return acc;
      }, {});
      return { rows, count: rows.length, by_kind, by_status };
    }
    case "search_developers": {
      const q = String(input.query ?? "").trim();
      const limit = clamp(input.limit, 10, 1, 25);
      let query = supabase
        .from("developers")
        .select("id, name, country, logo_url")
        .order("name")
        .limit(limit);
      if (q.length > 0) query = query.ilike("name", `%${q}%`);
      const { data, error } = await query;
      if (error) return { error: error.message };
      return { rows: data ?? [], count: data?.length ?? 0 };
    }
    case "get_developer": {
      const id = Number(input.developer_id);
      if (!Number.isFinite(id)) return { error: "developer_id must be a number" };
      const { data, error } = await supabase
        .from("developers")
        .select("id, name, country, logo_url, website_url, description")
        .eq("id", id)
        .maybeSingle();
      if (error) return { error: error.message };
      if (!data) return { error: `No developer with id ${id}` };
      const { data: projects } = await supabase
        .from("projects")
        .select(PROJECT_LIST_COLS)
        .eq("developer_id", id)
        .order("synced_at", { ascending: false })
        .limit(25);
      const projectRows = (projects ?? []) as Array<Record<string, unknown>>;
      for (const r of projectRows) cardsOut.set(Number(r.id), toCard(r));
      return { developer: data, projects: projectRows };
    }
    case "update_project": {
      const id = Number(input.project_id);
      if (!Number.isFinite(id)) return { error: "project_id must be a number" };
      const fieldsRaw = input.fields;
      if (!fieldsRaw || typeof fieldsRaw !== "object") {
        return { error: "fields must be an object" };
      }
      const cleaned: Record<string, unknown> = {};
      const rejected: string[] = [];
      for (const [k, v] of Object.entries(fieldsRaw as Record<string, unknown>)) {
        if (EDITABLE_PROJECT_KEYS.has(k)) cleaned[k] = v ?? null;
        else rejected.push(k);
      }
      if (Object.keys(cleaned).length === 0) {
        return { error: "no editable fields supplied", rejected };
      }
      const { data: existing, error: readErr } = await svc
        .from("projects")
        .select("overrides")
        .eq("id", id)
        .maybeSingle();
      if (readErr) return { error: readErr.message };
      if (!existing) return { error: `No project with id ${id}` };
      const merged = { ...((existing.overrides as Record<string, unknown> | null) ?? {}), ...cleaned };
      const { error: updErr } = await svc
        .from("projects")
        .update({ ...cleaned, overrides: merged })
        .eq("id", id);
      if (updErr) return { error: updErr.message };
      const { data: after } = await svc.from("projects").select(PROJECT_FULL_COLS).eq("id", id).maybeSingle();
      if (after) cardsOut.set(id, toCard(after as Record<string, unknown>));
      return {
        ok: true,
        updated_fields: Object.keys(cleaned),
        rejected_fields: rejected,
        project: after,
      };
    }
    case "set_project_published": {
      const id = Number(input.project_id);
      const published = Boolean(input.published);
      if (!Number.isFinite(id)) return { error: "project_id must be a number" };
      const { data: existing } = await svc.from("projects").select("overrides").eq("id", id).maybeSingle();
      if (!existing) return { error: `No project with id ${id}` };
      const merged = { ...((existing.overrides as Record<string, unknown> | null) ?? {}), is_published: published };
      const { error } = await svc
        .from("projects")
        .update({ is_published: published, overrides: merged })
        .eq("id", id);
      if (error) return { error: error.message };
      const { data: after } = await svc.from("projects").select(PROJECT_FULL_COLS).eq("id", id).maybeSingle();
      if (after) cardsOut.set(id, toCard(after as Record<string, unknown>));
      return { ok: true, project_id: id, is_published: published };
    }
    case "generate_property_pdf": {
      const id = Number(input.project_id);
      if (!Number.isFinite(id)) return { error: "project_id must be a number" };
      const template = (input.template as "quick_look" | undefined) ?? "quick_look";
      try {
        const result = await generatePropertyPdf(svc, id, template);
        if ("error" in result) return result;
        // Surface the project as a card too so it shows up beside the PDF link.
        const { data: after } = await svc.from("projects").select(PROJECT_LIST_COLS).eq("id", id).maybeSingle();
        if (after) cardsOut.set(id, toCard(after as Record<string, unknown>));
        return result;
      } catch (err) {
        return { error: err instanceof Error ? err.message : "PDF generation failed" };
      }
    }
    case "generate_property_video": {
      const id = Number(input.project_id);
      if (!Number.isFinite(id)) return { error: "project_id must be a number" };
      const script = typeof input.script === "string" ? input.script : "";
      if (script.trim().length === 0) {
        return { error: "script is required and must be 80–130 words of plain prose" };
      }
      try {
        const result = await generatePropertyVideo(svc, {
          projectId: id,
          script,
          userId,
        });
        if (result.kind === "error") return { error: result.error };
        // Surface the project card next to the video link.
        const { data: after } = await svc.from("projects").select(PROJECT_LIST_COLS).eq("id", id).maybeSingle();
        if (after) cardsOut.set(id, toCard(after as Record<string, unknown>));
        return result;
      } catch (err) {
        return { error: err instanceof Error ? err.message : "Video generation failed" };
      }
    }
    default:
      return { error: `Unknown tool ${name}` };
  }
}

export async function POST(req: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const svc = createSupabaseServiceClient();
  const access = await getAskAlphaAccess(svc, user.id);
  if (access === "none") {
    return NextResponse.json({ error: "You don't have access to Ask Alpha." }, { status: 403 });
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await req.json());
  } catch (err) {
    const message = err instanceof Error ? err.message : "invalid body";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  // Resolve / create the conversation row.
  let conversationId = body.conversationId ?? null;
  if (conversationId) {
    const { data: existing } = await svc
      .from("ask_alpha_conversations")
      .select("id, user_id")
      .eq("id", conversationId)
      .maybeSingle();
    if (!existing || existing.user_id !== user.id) {
      return NextResponse.json({ error: "conversation not found" }, { status: 404 });
    }
  } else {
    const firstUserMsg = body.messages.find((m) => m.role === "user")?.content ?? "New chat";
    const title = firstUserMsg.slice(0, 60).trim() || "New chat";
    const { data: created, error: createErr } = await svc
      .from("ask_alpha_conversations")
      .insert({ user_id: user.id, title, project_id: body.projectId ?? null })
      .select("id")
      .maybeSingle();
    if (createErr || !created) {
      return NextResponse.json({ error: createErr?.message ?? "could not create conversation" }, { status: 500 });
    }
    conversationId = created.id as string;
  }

  // Persist the new user message (last in the array). We trust prior messages were saved on previous calls.
  const lastMsg = body.messages[body.messages.length - 1];
  if (lastMsg.role === "user") {
    await svc.from("ask_alpha_messages").insert({
      conversation_id: conversationId,
      role: "user",
      content: lastMsg.content,
    });
  }

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY() });
  const model = env.ANTHROPIC_MODEL();

  const conversation: Anthropic.MessageParam[] = body.messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));

  const systemBlocks: Anthropic.TextBlockParam[] = [{ type: "text", text: SYSTEM_PROMPT }];
  if (access === "read") {
    systemBlocks.push({
      type: "text",
      text: "This user has READ-ONLY access. The update_project and set_project_published tools are not available — if asked to change something, politely decline and tell them to contact a workspace admin.",
    });
  }
  if (body.projectId != null) {
    systemBlocks.push({
      type: "text",
      text: `Conversation context: the user is currently viewing project id ${body.projectId}. Default to this project for "this project", "the units", "files", etc.`,
    });
  }

  const tools = access === "write" ? TOOLS : TOOLS.filter((t) => READ_TOOL_NAMES.has(t.name));

  const cardsOut = new Map<number, ProjectCardPayload>();
  let finalText = "";
  let safety = 0;

  while (safety < 10) {
    safety += 1;
    const response = await client.messages.create({
      model,
      max_tokens: 2048,
      system: systemBlocks,
      tools,
      messages: conversation,
    });

    const toolUses = response.content.filter(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
    );
    const textParts = response.content.filter(
      (b): b is Anthropic.TextBlock => b.type === "text",
    );
    finalText = textParts.map((b) => b.text).join("\n").trim();

    if (response.stop_reason !== "tool_use" || toolUses.length === 0) {
      break;
    }

    conversation.push({ role: "assistant", content: response.content });

    const toolResults: Anthropic.ToolResultBlockParam[] = [];
    for (const tu of toolUses) {
      const result = await runTool(
        tu.name,
        (tu.input ?? {}) as Record<string, unknown>,
        svc,
        svc,
        cardsOut,
        user.id,
      );
      toolResults.push({
        type: "tool_result",
        tool_use_id: tu.id,
        content: JSON.stringify(result),
      });
    }
    conversation.push({ role: "user", content: toolResults });
  }

  const cards = Array.from(cardsOut.values());
  await hydrateDevelopers(svc, cards);
  const reply = finalText || "(no response)";

  await svc.from("ask_alpha_messages").insert({
    conversation_id: conversationId,
    role: "assistant",
    content: reply,
    cards: cards.length > 0 ? cards : null,
  });
  await svc.from("ask_alpha_conversations").update({ updated_at: new Date().toISOString() }).eq("id", conversationId);

  return NextResponse.json({ reply, cards, conversationId });
}
