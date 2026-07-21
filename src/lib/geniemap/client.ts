import { env } from "@/lib/env";
import {
  geniemapDevelopersListResponseSchema,
  geniemapProjectListResponseSchema,
  geniemapProjectSchema,
  type GeniemapDeveloper,
  type GeniemapProject,
} from "./types";

export class GeniemapApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: string) {
    super(message);
  }
}

async function geniemapFetch(
  path: string,
  search?: Record<string, string | number | undefined>,
) {
  const url = new URL(env.GENIEMAP_API_BASE() + path);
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
        Authorization: `Bearer ${env.GENI_MAP_API_KEY()}`,
        accept: "application/json",
      },
      cache: "no-store",
    });
    if (res.ok) return res.json();

    const body = await res.text().catch(() => "");
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      throw new GeniemapApiError(`GenieMap ${res.status} on ${path}`, res.status, body);
    }
    lastError = new GeniemapApiError(`GenieMap ${res.status} on ${path}`, res.status, body);
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt - 1)));
    }
  }
  throw lastError ?? new Error("GenieMap request failed");
}

export async function listProjects(
  params: { limit?: number; offset?: number } = {},
): Promise<GeniemapProject[]> {
  const data = await geniemapFetch("/projects", params);
  return geniemapProjectListResponseSchema.parse(data);
}

export async function getProject(id: number): Promise<GeniemapProject> {
  const data = await geniemapFetch(`/projects/${id}`);
  return geniemapProjectSchema.parse(data);
}

export async function getAllDevelopers(): Promise<GeniemapDeveloper[]> {
  const out: GeniemapDeveloper[] = [];
  const pageSize = 1000;
  let offset = 0;
  for (let i = 0; i < 100; i++) {
    const data = await geniemapFetch("/developers", { limit: pageSize, offset });
    const page = geniemapDevelopersListResponseSchema.parse(data);
    if (page.length === 0) break;
    out.push(...page);
    if (page.length < pageSize) break;
    offset += page.length;
  }
  return out;
}
