import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { SyncLogger } from "./logger";
import { syncDevelopers } from "./syncDevelopers";

export interface RunDevelopersSyncResult {
  runId: number;
  developersSynced: number;
  errors: number;
}

/**
 * Refresh the developers table and mirror logos to S3, without touching
 * projects/units/assets. Runs as a dedicated sync_runs row of kind
 * "developers_only" so it shows cleanly in history.
 */
export async function runDevelopersSync(options: {
  triggeredBy?: string | null;
} = {}): Promise<RunDevelopersSyncResult> {
  const supabase = createSupabaseServiceClient();

  const { data: runRow, error: runErr } = await supabase
    .from("sync_runs")
    .insert({
      kind: "developers_only",
      triggered_by: options.triggeredBy ?? null,
      status: "running",
    })
    .select("id")
    .single();
  if (runErr || !runRow) throw new Error(`could not create sync run: ${runErr?.message}`);

  const logger = new SyncLogger(supabase, runRow.id);
  const stats = { developers_synced: 0, errors: 0 };

  try {
    const devMap = await syncDevelopers(supabase, logger);
    stats.developers_synced = devMap.size;

    await supabase
      .from("sync_runs")
      .update({
        status: "succeeded",
        stats,
        finished_at: new Date().toISOString(),
      })
      .eq("id", runRow.id);

    return { runId: runRow.id, developersSynced: stats.developers_synced, errors: 0 };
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
