import pLimit from "p-limit";
import { getProject, listProjects, GeniemapApiError } from "@/lib/geniemap/client";
import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { downloadPendingAssets } from "@/lib/sync/downloadAssets";
import { SyncLogger } from "@/lib/sync/logger";
import { geniemapAssetSource } from "./geniemapMeta";
import { syncGeniemapDevelopers } from "./syncGeniemapDevelopers";
import { upsertGeniemapAssets } from "./upsertGeniemapAssets";
import { upsertGeniemapProject } from "./upsertGeniemapProject";

export interface RunGeniemapSyncResult {
  runId: number;
  projectsAttempted: number;
  projectsUpserted: number;
  assetsQueued: number;
  assetsAttempted: number;
  errors: number;
}

export async function runGeniemapSync(
  options: {
    projectIds?: number[];
    triggeredBy?: string | null;
    projectConcurrency?: number;
  } = {},
): Promise<RunGeniemapSyncResult> {
  const supabase = createSupabaseServiceClient();
  const targeted = options.projectIds && options.projectIds.length > 0;

  const { data: runRow, error: runErr } = await supabase
    .from("sync_runs")
    .insert({
      kind: targeted ? "geniemap_single" : "geniemap_full",
      triggered_by: options.triggeredBy ?? null,
      status: "running",
    })
    .select("id")
    .single();
  if (runErr || !runRow) throw new Error(`could not create sync run: ${runErr?.message}`);

  const logger = new SyncLogger(supabase, runRow.id);
  const stats = {
    developers_synced: 0,
    projects_attempted: 0,
    projects_upserted: 0,
    assets_queued: 0,
    assets_attempted: 0,
    errors: 0,
  };

  try {
    // 1. Developers first (full runs only). GenieMap projects embed the
    //    developer object, so there is no name→id map to build.
    if (!targeted) {
      try {
        stats.developers_synced = await syncGeniemapDevelopers(supabase, logger);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await logger.warn(`geniemap developers sync failed (continuing): ${msg}`);
      }
    }

    // 2. Determine the project id set.
    let ids: number[];
    if (targeted) {
      ids = options.projectIds!;
      await logger.info(`targeted geniemap sync for ${ids.length} project(s)`);
    } else {
      const pageSize = 1000;
      const collected: number[] = [];
      let offset = 0;
      for (let i = 0; i < 1000; i++) {
        const page = await listProjects({ limit: pageSize, offset });
        if (page.length === 0) break;
        collected.push(...page.map((p) => p.id));
        if (page.length < pageSize) break;
        offset += page.length;
      }
      ids = [...new Set(collected)];
      await logger.info(`paginated geniemap list → ${ids.length} project id(s)`);
    }

    // 3. Per-project detail → upsert → register assets.
    const limit = pLimit(options.projectConcurrency ?? 3);
    await Promise.all(
      ids.map((id) =>
        limit(async () => {
          stats.projects_attempted++;
          try {
            const detail = await getProject(id);
            await upsertGeniemapProject(supabase, detail);
            stats.assets_queued += await upsertGeniemapAssets(supabase, detail);
            stats.projects_upserted++;
            if (stats.projects_upserted % 25 === 0) {
              await logger.info(`progress: ${stats.projects_upserted}/${ids.length}`);
            }
          } catch (err) {
            stats.errors++;
            const msg =
              err instanceof GeniemapApiError
                ? `geniemap ${err.status}`
                : err instanceof Error
                  ? err.message
                  : String(err);
            await logger.error(`geniemap project ${id} failed: ${msg}`);
          }
        }),
      ),
    );

    // 4. Drain the GenieMap asset queue into S3 (retry failed rows too).
    const { attempted } = await downloadPendingAssets(supabase, logger, {
      projectIds: options.projectIds ?? null,
      retryFailed: true,
      concurrency: 3,
      source: geniemapAssetSource,
    });
    stats.assets_attempted = attempted;

    // 5. Finalize.
    const { count: failedCount } = await supabase
      .from("geniemap_project_assets")
      .select("id", { count: "exact", head: true })
      .eq("status", "failed");
    const status = stats.errors > 0 || (failedCount ?? 0) > 0 ? "partial" : "succeeded";

    await supabase
      .from("sync_runs")
      .update({ status, stats, finished_at: new Date().toISOString() })
      .eq("id", runRow.id);

    return {
      runId: runRow.id,
      projectsAttempted: stats.projects_attempted,
      projectsUpserted: stats.projects_upserted,
      assetsQueued: stats.assets_queued,
      assetsAttempted: stats.assets_attempted,
      errors: stats.errors,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await logger.error(`fatal: ${msg}`);
    await supabase
      .from("sync_runs")
      .update({ status: "failed", stats, error: msg, finished_at: new Date().toISOString() })
      .eq("id", runRow.id);
    throw err;
  }
}
