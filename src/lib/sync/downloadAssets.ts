import type { SupabaseClient } from "@supabase/supabase-js";
import pLimit from "p-limit";
import { publicObjectUrl, uploadToS3 } from "@/lib/s3/client";
import { buildAssetKey, type AssetKind } from "@/lib/s3/keys";
import type { SyncLogger } from "./logger";

interface AssetRow {
  id: number;
  project_id: number;
  kind: AssetKind;
  source_url: string;
  source_hash: string;
  status: string;
}

export interface ProjectMeta {
  name: string;
  developerName: string | null;
}

/**
 * Per-source configuration so the same download engine serves both Reelly and
 * GenieMap. Reelly callers pass nothing and get `reellyAssetSource` — identical
 * behavior to before this was parameterized.
 */
export interface AssetSourceConfig {
  /** Table holding the asset queue rows. */
  assetsTable: string;
  /** S3 key namespace (e.g. "geniemap"). Omit for Reelly. */
  keyPrefix?: string;
  /** Build the project_id → {name, developerName} lookup for this source. */
  loadProjectMeta: (
    supabase: SupabaseClient,
    projectIds: number[] | null,
  ) => Promise<Map<number, ProjectMeta>>;
}

function extFromUrl(url: string, contentType?: string | null): string {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/\.([a-z0-9]{2,5})$/i);
    if (m) return "." + m[1].toLowerCase();
  } catch {
    // fall through
  }
  if (contentType) {
    if (contentType.includes("pdf")) return ".pdf";
    if (contentType.includes("jpeg")) return ".jpg";
    if (contentType.includes("png")) return ".png";
    if (contentType.includes("webp")) return ".webp";
    if (contentType.includes("svg")) return ".svg";
  }
  return "";
}

function extFromFilename(name: string | null | undefined): string {
  if (!name) return "";
  const m = name.match(/\.([a-z0-9]{2,5})(?:$|[?#])/i);
  return m ? "." + m[1].toLowerCase() : "";
}

/** RFC 6266: both plain and UTF-8 forms. */
function filenameFromContentDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = header.match(/filename\*\s*=\s*[^']*''([^;]+)/i);
  if (star) {
    try {
      return decodeURIComponent(star[1].replace(/["']/g, "").trim());
    } catch {
      // fall through
    }
  }
  const plain = header.match(/filename\s*=\s*"?([^";]+)"?/i);
  return plain ? plain[1].trim() : null;
}

/**
 * Rewrite share URLs that return HTML viewers into direct-download URLs.
 * - Google Drive: /file/d/ID/view → /uc?export=download&id=ID
 * - Dropbox:     ?dl=0 → ?dl=1
 * Leaves every other URL untouched.
 */
function normalizeDownloadUrl(url: string): string {
  try {
    const u = new URL(url);

    if (u.hostname.includes("drive.google.com")) {
      const pathMatch = u.pathname.match(/\/file\/d\/([^/]+)/);
      const id = pathMatch?.[1] ?? u.searchParams.get("id");
      if (id) return `https://drive.google.com/uc?export=download&id=${id}`;
    }

    if (u.hostname.includes("dropbox.com")) {
      u.searchParams.set("dl", "1");
      return u.toString();
    }

    return url;
  } catch {
    return url;
  }
}

/**
 * For Drive files >~100 MB, the direct URL returns an HTML confirmation page.
 * Parse it and follow the hidden `confirm` token one time.
 */
async function fetchWithDriveConfirm(url: string): Promise<Response> {
  const first = await fetch(url, { redirect: "follow" });
  const contentType = first.headers.get("content-type") ?? "";
  if (!contentType.includes("text/html") || !url.includes("drive.google.com")) {
    return first;
  }
  const html = await first.text();
  const confirm = html.match(/name="confirm"\s+value="([^"]+)"/)?.[1]
              ?? html.match(/confirm=([0-9A-Za-z_-]+)/)?.[1];
  if (!confirm) return new Response(html, { status: first.status, headers: first.headers });
  const u = new URL(url);
  u.searchParams.set("confirm", confirm);
  return fetch(u.toString(), { redirect: "follow" });
}

/**
 * Build a lightweight lookup of project_id → {name, developerName}.
 * Avoids joining `projects.raw` (a huge JSONB blob) during the asset pagination
 * loop, which used to time out Supabase's 60s statement limit.
 */
export async function loadProjectMetaMap(
  supabase: SupabaseClient,
  projectIds: number[] | null,
): Promise<Map<number, ProjectMeta>> {
  const PAGE = 1000;
  const map = new Map<number, ProjectMeta>();

  // Developers — tiny: id, name
  const devMap = new Map<number, string>();
  {
    let offset = 0;
    for (;;) {
      const { data, error } = await supabase
        .from("developers")
        .select("id, name")
        .order("id", { ascending: true })
        .range(offset, offset + PAGE - 1);
      if (error) throw new Error(`developer meta query failed: ${error.message}`);
      if (!data || data.length === 0) break;
      for (const d of data) if (typeof d.name === "string") devMap.set(d.id as number, d.name);
      if (data.length < PAGE) break;
      offset += data.length;
    }
  }

  // Projects — we only need id, name, developer_id, and the developer string
  // stashed in raw (for legacy rows where the FK wasn't resolved). Pulling
  // `raw->>developer` as text is cheap; pulling `raw` is not.
  let offset = 0;
  for (;;) {
    let q = supabase
      .from("projects")
      .select("id, name, developer_id, raw_developer_text:raw->>developer")
      .order("id", { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (projectIds) q = q.in("id", projectIds);
    const { data, error } = await q;
    if (error) throw new Error(`project meta query failed: ${error.message}`);
    if (!data || data.length === 0) break;

    for (const p of data as Array<{
      id: number;
      name: string;
      developer_id: number | null;
      raw_developer_text: string | null;
    }>) {
      let developerName: string | null = null;
      if (p.developer_id != null && devMap.has(p.developer_id)) {
        developerName = devMap.get(p.developer_id)!;
      } else if (typeof p.raw_developer_text === "string" && p.raw_developer_text.length > 0) {
        // Legacy rows: raw.developer may be a bare string. Anything that looks
        // like a JSON object (starts with `{`) we leave null rather than use
        // the whole blob as a path segment.
        const s = p.raw_developer_text.trim();
        if (!s.startsWith("{") && !s.startsWith("[")) developerName = s;
      }
      map.set(p.id, { name: p.name, developerName });
    }

    if (data.length < PAGE) break;
    offset += data.length;
  }

  return map;
}

async function downloadOne(
  supabase: SupabaseClient,
  logger: SyncLogger,
  row: AssetRow,
  projectMeta: ProjectMeta | undefined,
  assetsTable: string,
  keyPrefix: string | undefined,
) {
  await supabase.from(assetsTable).update({ status: "downloading" }).eq("id", row.id);

  try {
    const fetchUrl = normalizeDownloadUrl(row.source_url);
    const res = fetchUrl.includes("drive.google.com")
      ? await fetchWithDriveConfirm(fetchUrl)
      : await fetch(fetchUrl);

    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const contentType = res.headers.get("content-type");

    // Reject HTML masquerading as a file — usually means Drive's share page
    // or a login wall. Better to fail visibly than store HTML as "PDF".
    if (row.kind !== "other" && contentType && contentType.includes("text/html")) {
      throw new Error(
        `got HTML instead of a file — the URL likely needs auth or is larger than Drive's auto-scan limit (~100 MB)`,
      );
    }

    const contentLength = Number(res.headers.get("content-length") ?? 0) || undefined;

    const cdFilename = filenameFromContentDisposition(res.headers.get("content-disposition"));
    const extension =
      extFromFilename(cdFilename) ||
      extFromUrl(row.source_url, contentType) ||
      extFromUrl(fetchUrl, contentType) ||
      ((row.kind === "brochure" || row.kind === "floor_plan") ? ".pdf" : "");

    let effectiveContentType = contentType ?? undefined;
    if (
      extension === ".pdf" &&
      (!effectiveContentType ||
        effectiveContentType.includes("octet-stream") ||
        effectiveContentType.includes("text/html"))
    ) {
      effectiveContentType = "application/pdf";
    }

    const key = buildAssetKey({
      developerName: projectMeta?.developerName ?? null,
      projectName: projectMeta?.name ?? `project-${row.project_id}`,
      kind: row.kind,
      sourceUrl: row.source_url,
      sourceHash: row.source_hash,
      extension,
      keyPrefix,
    });

    const { bucket } = await uploadToS3({
      key,
      body: res.body,
      contentType: effectiveContentType,
      contentLength,
    });

    await supabase
      .from(assetsTable)
      .update({
        status: "stored",
        s3_bucket: bucket,
        s3_key: key,
        s3_url: publicObjectUrl(key),
        mime_type: effectiveContentType ?? null,
        size_bytes: contentLength ?? null,
        downloaded_at: new Date().toISOString(),
        error: null,
      })
      .eq("id", row.id);

    await logger.info(`stored ${row.kind} #${row.id}`, { key });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await supabase
      .from(assetsTable)
      .update({ status: "failed", error: message })
      .eq("id", row.id);
    await logger.error(`asset ${row.id} failed`, { url: row.source_url, message });
  }
}

/**
 * Download every asset currently in 'pending' state for the given project IDs
 * (or all projects if ids is null). Concurrency-bounded.
 *
 * Supabase caps a single `select` response at 1000 rows, so we page through
 * the work in chunks. We also revive rows stuck in `downloading` (from a
 * process that was killed mid-flight) and optionally retry `failed` rows.
 *
 * The pagination query deliberately does NOT join projects — that would pull
 * the huge `projects.raw` JSONB per row and time out at scale. Instead we
 * build an in-memory project metadata map once up front.
 */
export async function downloadPendingAssets(
  supabase: SupabaseClient,
  logger: SyncLogger,
  options: {
    projectIds?: number[] | null;
    concurrency?: number;
    /** When true, failed rows are reset to pending and retried. */
    retryFailed?: boolean;
    source?: AssetSourceConfig;
  } = {},
) {
  const source = options.source ?? reellyAssetSource;
  const table = source.assetsTable;
  const limit = pLimit(options.concurrency ?? 5);
  const PAGE_SIZE = 500;
  const projectIds =
    options.projectIds && options.projectIds.length > 0 ? options.projectIds : null;

  // 1. Revive rows stuck in "downloading" from a prior interrupted run.
  {
    let q = supabase
      .from(table)
      .update({ status: "pending" })
      .eq("status", "downloading");
    if (projectIds) q = q.in("project_id", projectIds);
    const { error } = await q;
    if (error) await logger.warn(`reset stuck downloads: ${error.message}`);
  }

  // 2. Optionally re-queue failed rows.
  if (options.retryFailed) {
    let q = supabase
      .from(table)
      .update({ status: "pending", error: null })
      .eq("status", "failed");
    if (projectIds) q = q.in("project_id", projectIds);
    const { error } = await q;
    if (error) await logger.warn(`reset failed downloads: ${error.message}`);
  }

  // 3. Count total pending (just for a useful log line).
  let countQ = supabase
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq("status", "pending");
  if (projectIds) countQ = countQ.in("project_id", projectIds);
  const { count } = await countQ;
  const totalPending = count ?? 0;

  if (totalPending === 0) {
    await logger.info("no pending assets to download");
    return { attempted: 0 };
  }
  await logger.info(`downloading ${totalPending} assets`);

  // 4. Build the project → {name, developerName} lookup once.
  const projectMeta = await source.loadProjectMeta(supabase, projectIds);
  await logger.info(`project metadata cached (${projectMeta.size} projects)`);

  // 5. Page through pending rows. Because each downloaded row moves out of
  //    "pending", we can keep re-selecting the first PAGE_SIZE rows until
  //    the set is empty.
  let attempted = 0;
  let emptyStreak = 0;
  // Hard cap to avoid runaway loops if status transitions fail silently.
  const MAX_ITERATIONS = Math.ceil(totalPending / PAGE_SIZE) + 5;

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    let pageQ = supabase
      .from(table)
      .select("id, project_id, kind, source_url, source_hash, status")
      .eq("status", "pending")
      .order("id", { ascending: true })
      .limit(PAGE_SIZE);
    if (projectIds) pageQ = pageQ.in("project_id", projectIds);
    const { data, error } = await pageQ;
    if (error) throw new Error(`asset query failed: ${error.message}`);

    if (!data || data.length === 0) {
      // One retry in case a concurrent writer is still settling transitions
      if (++emptyStreak >= 2) break;
      continue;
    }
    emptyStreak = 0;

    await Promise.all(
      data.map((row) =>
        limit(() =>
          downloadOne(
            supabase,
            logger,
            row as unknown as AssetRow,
            projectMeta.get((row as unknown as AssetRow).project_id),
            table,
            source.keyPrefix,
          ),
        ),
      ),
    );
    attempted += data.length;
    await logger.info(`asset batch: ${attempted}/${totalPending} attempted`);
  }

  return { attempted };
}

export const reellyAssetSource: AssetSourceConfig = {
  assetsTable: "project_assets",
  loadProjectMeta: loadProjectMetaMap,
};
