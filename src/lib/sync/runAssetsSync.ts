import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { downloadPendingAssets } from "./downloadAssets";
import { SyncLogger } from "./logger";

export interface RunAssetsSyncResult {
  runId: number;
  attempted: number;
  stored: number;
  stillFailed: number;
  errors: number;
}

/**
 * Re-queue any stuck or previously failed asset downloads and run them again.
 * Doesn't call Reelly — it only works from the queue already in our DB.
 *
 * Runs as its own sync_runs row of kind "assets_retry".
 */
export async function runAssetsSync(options: {
  triggeredBy?: string | null;
  projectIds?: number[];
  retryFailed?: boolean;
} = {}): Promise<RunAssetsSyncResult> {
  const supabase = createSupabaseServiceClient();

  const { data: runRow, error: runErr } = await supabase
    .from("sync_runs")
    .insert({
      kind: "assets_retry",
      triggered_by: options.triggeredBy ?? null,
      status: "running",
    })
    .select("id")
    .single();
  if (runErr || !runRow) throw new Error(`could not create sync run: ${runErr?.message}`);

  const logger = new SyncLogger(supabase, runRow.id);
  const stats: Record<string, number> = {
    attempted: 0,
    stored: 0,
    still_failed: 0,
    errors: 0,
  };

  try {
    const { attempted } = await downloadPendingAssets(supabase, logger, {
      projectIds: options.projectIds ?? null,
      retryFailed: options.retryFailed ?? true,
    });
    stats.attempted = attempted;

    // Post-run health count — how many are still in trouble?
    let storedQ = supabase
      .from("project_assets")
      .select("id", { count: "exact", head: true })
      .eq("status", "stored");
    let failedQ = supabase
      .from("project_assets")
      .select("id", { count: "exact", head: true })
      .eq("status", "failed");
    if (options.projectIds && options.projectIds.length > 0) {
      storedQ = storedQ.in("project_id", options.projectIds);
      failedQ = failedQ.in("project_id", options.projectIds);
    }
    const [{ count: storedCount }, { count: failedCount }] = await Promise.all([
      storedQ,
      failedQ,
    ]);
    stats.stored = storedCount ?? 0;
    stats.still_failed = failedCount ?? 0;

    const status = (failedCount ?? 0) > 0 ? "partial" : "succeeded";

    await supabase
      .from("sync_runs")
      .update({ status, stats, finished_at: new Date().toISOString() })
      .eq("id", runRow.id);

    return {
      runId: runRow.id,
      attempted,
      stored: stats.stored,
      stillFailed: stats.still_failed,
      errors: 0,
    };
  } catch (err) {
    stats.errors = 1;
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
