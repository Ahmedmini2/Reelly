import { NextResponse } from "next/server";
import { getAskAlphaAccess } from "@/lib/ask-alpha-access";
import { createSupabaseServerClient, createSupabaseServiceClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

async function authorize(conversationId: string) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  const svc = createSupabaseServiceClient();
  const access = await getAskAlphaAccess(svc, user.id);
  if (access === "none") return { error: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  const { data: conv } = await svc
    .from("ask_alpha_conversations")
    .select("id, user_id, title, project_id, created_at, updated_at")
    .eq("id", conversationId)
    .maybeSingle();
  if (!conv || conv.user_id !== user.id) {
    return { error: NextResponse.json({ error: "not found" }, { status: 404 }) };
  }
  return { svc, user, conv };
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const auth = await authorize(id);
  if ("error" in auth) return auth.error;
  const { svc, conv } = auth;

  const { data: messages, error } = await svc
    .from("ask_alpha_messages")
    .select("id, role, content, cards, created_at")
    .eq("conversation_id", id)
    .order("id", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ conversation: conv, messages: messages ?? [] });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const auth = await authorize(id);
  if ("error" in auth) return auth.error;
  const { svc } = auth;

  const { error } = await svc.from("ask_alpha_conversations").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
