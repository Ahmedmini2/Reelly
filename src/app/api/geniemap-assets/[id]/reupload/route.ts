import { NextResponse } from "next/server";
import { handleAssetReupload } from "@/lib/assets/serving";
import { geniemapAssetSource } from "@/lib/sync/geniemap/geniemapMeta";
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
    { assetsTable: "geniemap_project_assets", runKind: "geniemap_assets_only", source: geniemapAssetSource },
    id,
    user.id,
  );
}
