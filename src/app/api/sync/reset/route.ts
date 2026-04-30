import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient, createSupabaseServiceClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const bodySchema = z.object({
  runId: z.number().optional(),
  olderThanMinutes: z.number().min(0).max(1440).optional(),
  /** When true, every "running" row is reset regardless of age. */
  all: z.boolean().optional(),
});

/**
 * Marks stuck "running" sync_runs as failed with an "interrupted" note.
 * Targets either a specific runId or any running row older than N minutes
 * (default 10). This unblocks the UI when a prior sync process was killed.
 */
export async function POST(req: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const svc = createSupabaseServiceClient();
  const { data: profile } = await svc
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.role !== "admin") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  let body: z.infer<typeof bodySchema> = {};
  try {
    body = bodySchema.parse(await req.json());
  } catch {
    // empty body is fine → fall back to age-based reset
  }

  const now = new Date().toISOString();
  const errorMessage = "Marked as interrupted — process ended before finishing.";

  let query = svc
    .from("sync_runs")
    .update({ status: "failed", error: errorMessage, finished_at: now })
    .eq("status", "running");

  if (body.runId) {
    query = query.eq("id", body.runId);
  } else if (!body.all) {
    const minutes = body.olderThanMinutes ?? 2;
    const cutoff = new Date(Date.now() - minutes * 60_000).toISOString();
    query = query.lt("started_at", cutoff);
  }
  // else body.all === true → no date filter; reset every running row

  const { data, error } = await query.select("id");
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ resetIds: (data ?? []).map((r) => r.id) });
}
