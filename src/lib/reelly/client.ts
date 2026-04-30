import { env } from "@/lib/env";
import {
  reellyDevelopersListResponseSchema,
  reellyMarkersResponseSchema,
  reellyProjectDetailSchema,
  reellyProjectListResponseSchema,
  reellyUnitsListResponseSchema,
  type ReellyDeveloperFull,
  type ReellyMarker,
  type ReellyProjectDetail,
  type ReellyProjectSummary,
  type ReellyUnit,
} from "./types";

export class ReellyApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: string) {
    super(message);
  }
}

async function reellyFetch(path: string, search?: Record<string, string | number | undefined>) {
  const url = new URL(env.REELLY_API_BASE() + path);
  if (search) {
    for (const [k, v] of Object.entries(search)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
  }

  const maxAttempts = 3;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await fetch(url, {
      headers: {
        "X-API-Key": env.REELLY_API_KEY(),
        accept: "application/json",
      },
      cache: "no-store",
    });
    if (res.ok) return res.json();

    const body = await res.text().catch(() => "");
    // 401/403/404 are not retriable
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      throw new ReellyApiError(`Reelly ${res.status} on ${path}`, res.status, body);
    }
    lastError = new ReellyApiError(`Reelly ${res.status} on ${path}`, res.status, body);
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt - 1)));
    }
  }
  throw lastError ?? new Error("Reelly request failed");
}

export async function getMarkers(): Promise<ReellyMarker[]> {
  const data = await reellyFetch("/projects/markers");
  const parsed = reellyMarkersResponseSchema.parse(data);
  return Array.isArray(parsed) ? parsed : parsed.results;
}

export interface ListProjectsParams {
  limit?: number | "all";
  offset?: number;
  search_query?: string;
  updated_at_after?: string;
  project_ids?: string;
  preferred_currency?: "AED" | "USD";
  preferred_area_unit?: "m2" | "sqft";
  language?: string;
}

export async function listProjects(params: ListProjectsParams = {}): Promise<{
  results: ReellyProjectSummary[];
  count?: number;
}> {
  const data = await reellyFetch("/projects", params as Record<string, string | number | undefined>);
  const parsed = reellyProjectListResponseSchema.parse(data);
  if (Array.isArray(parsed)) return { results: parsed };
  return { results: parsed.results, count: parsed.count };
}

export async function getProject(id: number): Promise<ReellyProjectDetail> {
  const data = await reellyFetch(`/projects/${id}`, {
    preferred_currency: "AED",
    preferred_area_unit: "sqft",
  });
  return reellyProjectDetailSchema.parse(data);
}

/**
 * Fetch all developers with logos. Uses /developers/logos (lightweight list)
 * which supports limit=all.
 */
export async function getAllDevelopers(): Promise<ReellyDeveloperFull[]> {
  const data = await reellyFetch("/developers/logos", { limit: "all" });
  const parsed = reellyDevelopersListResponseSchema.parse(data);
  return Array.isArray(parsed) ? parsed : parsed.results;
}

/** Retrieve full detail for a single developer. */
export async function getDeveloper(id: number): Promise<ReellyDeveloperFull> {
  const data = await reellyFetch(`/developers/${id}`);
  // The endpoint returns a single object, not a list
  const parsed = reellyDevelopersListResponseSchema.parse([data]);
  return Array.isArray(parsed) ? parsed[0] : parsed.results[0];
}

/** Page through /projects/{id}/units until we have every unit. */
export async function getAllProjectUnits(projectId: number): Promise<ReellyUnit[]> {
  const pageSize = 100;
  const out: ReellyUnit[] = [];
  let offset = 0;
  let total: number | undefined;
  for (let i = 0; i < 100; i++) {
    const data = await reellyFetch(`/projects/${projectId}/units`, {
      limit: pageSize,
      offset,
      preferred_currency: "AED",
      preferred_area_unit: "sqft",
    });
    const parsed = reellyUnitsListResponseSchema.parse(data);
    const results = Array.isArray(parsed) ? parsed : parsed.results;
    const count = Array.isArray(parsed) ? undefined : parsed.count;
    total = count ?? total;
    if (!results || results.length === 0) break;
    out.push(...results);
    if (total != null && out.length >= total) break;
    if (results.length < pageSize) break;
    offset += results.length;
  }
  return out;
}
