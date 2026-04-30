import { NextResponse } from "next/server";
import { getAskAlphaAccess } from "@/lib/ask-alpha-access";
import { createSupabaseServerClient, createSupabaseServiceClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function GET() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const svc = createSupabaseServiceClient();
  const access = await getAskAlphaAccess(svc, user.id);
  if (access === "none") return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const { data, error } = await svc
    .from("ask_alpha_conversations")
    .select("id, title, project_id, created_at, updated_at")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false })
    .limit(100);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ conversations: data ?? [] });
}
