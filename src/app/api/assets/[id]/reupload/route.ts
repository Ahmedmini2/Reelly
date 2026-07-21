import { NextResponse } from "next/server";
import { handleAssetReupload } from "@/lib/assets/serving";
import { createSupabaseServerClient } from "@/lib/supabase/server";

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
  return handleAssetReupload(
    { assetsTable: "project_assets", runKind: "assets_only" },
    id,
    user.id,
  );
}
