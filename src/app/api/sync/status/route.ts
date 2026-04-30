import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const runIdParam = searchParams.get("runId");
  const sinceLogId = Number(searchParams.get("sinceLogId") ?? 0);

  // Latest run if none specified
  let runId: number | null = runIdParam ? Number(runIdParam) : null;
  if (!runId) {
    const { data } = await supabase
      .from("sync_runs")
      .select("id")
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    runId = data?.id ?? null;
  }
  if (!runId) return NextResponse.json({ run: null, logs: [] });

  const [{ data: run }, { data: logs }] = await Promise.all([
    supabase.from("sync_runs").select("*").eq("id", runId).maybeSingle(),
    supabase
      .from("sync_run_logs")
      .select("*")
      .eq("run_id", runId)
      .gt("id", sinceLogId)
      .order("id", { ascending: true })
      .limit(500),
  ]);

  return NextResponse.json({ run, logs: logs ?? [] });
}
