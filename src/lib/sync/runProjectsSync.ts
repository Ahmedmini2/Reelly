import pLimit from "p-limit";
import { getProject, listProjects, ReellyApiError } from "@/lib/reelly/client";
import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { downloadPendingAssets } from "./downloadAssets";
import { SyncLogger } from "./logger";
import { syncDevelopers } from "./syncDevelopers";
import { syncUnitsForProject } from "./syncUnits";
import { upsertPendingAssets } from "./upsertAssets";
import { upsertProjectWithRelations } from "./upsertProject";

export interface RunSyncOptions {
  /** If provided, only these project IDs are synced. Otherwise markers → all. */
  projectIds?: number[];
  /** Who kicked off the run (auth user id). */
  triggeredBy?: string | null;
  /** Parallelism for /projects/{id} calls. */
  projectConcurrency?: number;
}

export interface RunSyncResult {
  runId: number;
  projectsAttempted: number;
  projectsUpserted: number;
  assetsQueued: number;
  assetsAttempted: number;
  errors: number;
}

export async function runProjectsSync(options: RunSyncOptions = {}): Promise<RunSyncResult> {
  const supabase = createSupabaseServiceClient();

  // 1. Create sync_runs row
  const { data: runRow, error: runErr } = await supabase
    .from("sync_runs")
    .insert({
      kind: options.projectIds ? "project_single" : "projects_full",
      triggered_by: options.triggeredBy ?? null,
      status: "running",
    })
    .select("id")
    .single();
  if (runErr || !runRow) throw new Error(`could not create sync run: ${runErr?.message}`);

  const logger = new SyncLogger(supabase, runRow.id);
  const stats = {
    developers_synced: 0,
    units_synced: 0,
    projects_attempted: 0,
    projects_upserted: 0,
    assets_queued: 0,
    assets_attempted: 0,
    errors: 0,
  };

  try {
    // 1b. Developers first — builds name→id map used by project upserts
    let devMap = new Map<string, number>();
    if (!options.projectIds || options.projectIds.length === 0) {
      try {
        devMap = await syncDevelopers(supabase, logger);
        stats.developers_synced = devMap.size;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await logger.warn(`developers sync failed (continuing): ${msg}`);
      }
    } else {
      // For targeted single-project resyncs, reuse what's already in the DB
      const { data } = await supabase.from("developers").select("id, name");
      for (const d of data ?? []) {
        if (typeof d.name === "string") devMap.set(d.name.trim().toLowerCase(), d.id as number);
      }
    }

    // 2. Determine ID set — paginate through /projects for all IDs
    let ids: number[];
    if (options.projectIds && options.projectIds.length > 0) {
      ids = options.projectIds;
      await logger.info(`targeted sync for ${ids.length} project(s)`);
    } else {
      const pageSize = 100;
      const collected: number[] = [];
      let offset = 0;
      let total: number | undefined;
      // Safety cap so a bad API response can't loop forever
      for (let i = 0; i < 1000; i++) {
        const { results, count } = await listProjects({ limit: pageSize, offset });
        total = count ?? total;
        if (!results || results.length === 0) break;
        collected.push(...results.map((r) => r.id));
        if (total != null && collected.length >= total) break;
        if (results.length < pageSize) break;
        offset += results.length;
      }
      // Dedup just in case
      ids = [...new Set(collected)];
      await logger.info(`paginated list → ${ids.length} project id(s)`);
    }

    // 3. Upsert each project + units + register assets
    const limit = pLimit(options.projectConcurrency ?? 3);
    await Promise.all(
      ids.map((id) =>
        limit(async () => {
          stats.projects_attempted++;
          try {
            const detail = await getProject(id);
            await upsertProjectWithRelations(supabase, detail, devMap);
            const queued = await upsertPendingAssets(supabase, detail);
            try {
              const unitCount = await syncUnitsForProject(supabase, id);
              stats.units_synced += unitCount;
            } catch (unitErr) {
              const umsg = unitErr instanceof Error ? unitErr.message : String(unitErr);
              await logger.warn(`project ${id} units: ${umsg}`);
            }
            stats.projects_upserted++;
            stats.assets_queued += queued;
            if (stats.projects_upserted % 25 === 0) {
              await logger.info(`progress: ${stats.projects_upserted}/${ids.length}`);
            }
          } catch (err) {
            stats.errors++;
            const msg = err instanceof ReellyApiError
              ? `reelly ${err.status}`
              : err instanceof Error ? err.message : String(err);
            await logger.error(`project ${id} failed: ${msg}`);
          }
        }),
      ),
    );

    // 4. Download asset files — retry failed rows so a full sync self-heals.
    const { attempted } = await downloadPendingAssets(supabase, logger, {
      projectIds: options.projectIds ?? null,
      retryFailed: true,
      concurrency: 3,
    });
    stats.assets_attempted = attempted;

    // 5. Finalize run
    const { count: failedCount } = await supabase
      .from("project_assets")
      .select("id", { count: "exact", head: true })
      .eq("status", "failed");

    const status =
      stats.errors > 0 || (failedCount ?? 0) > 0 ? "partial" : "succeeded";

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
      .update({
        status: "failed",
        stats,
        error: msg,
        finished_at: new Date().toISOString(),
      })
      .eq("id", runRow.id);
    throw err;
  }
}
