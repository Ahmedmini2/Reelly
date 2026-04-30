import { NextResponse } from "next/server";
import { presignGetUrl } from "@/lib/s3/client";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const { data, error } = await supabase
    .from("project_assets")
    .select("s3_key, status")
    .eq("id", id)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  // Row exists but isn't downloaded yet (pending / downloading / failed).
  // Surface the actual status so the client can render a useful state
  // instead of looping on retries.
  if (!data.s3_key) {
    return NextResponse.json(
      { error: `asset is ${data.status ?? "not stored"}`, status: data.status ?? null },
      { status: 409 },
    );
  }
  const url = await presignGetUrl(data.s3_key);
  return NextResponse.json({ url });
}
