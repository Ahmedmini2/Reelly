import { NextResponse } from "next/server";
import { createSupabaseServerClient, createSupabaseServiceClient } from "@/lib/supabase/server";
import { downloadPendingAssets } from "@/lib/sync/downloadAssets";
import { SyncLogger } from "@/lib/sync/logger";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const svc = createSupabaseServiceClient();

  // Flip back to pending so downloadPendingAssets picks it up
  const { data: asset, error } = await svc
    .from("project_assets")
    .update({ status: "pending", error: null })
    .eq("id", id)
    .select("id, project_id")
    .maybeSingle();
  if (error || !asset) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const { data: run } = await svc
    .from("sync_runs")
    .insert({ kind: "assets_only", triggered_by: user.id, status: "running" })
    .select("id")
    .single();
  const logger = new SyncLogger(svc, run!.id);

  const result = await downloadPendingAssets(svc, logger, {
    projectIds: [asset.project_id],
  });

  await svc
    .from("sync_runs")
    .update({
      status: "succeeded",
      stats: { assets_attempted: result.attempted },
      finished_at: new Date().toISOString(),
    })
    .eq("id", run!.id);

  const { data: refreshed } = await svc
    .from("project_assets")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  return NextResponse.json({ asset: refreshed });
}
