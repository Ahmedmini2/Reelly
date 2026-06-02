import { NextResponse } from "next/server";
import { refreshVideo } from "@/lib/heygen/refresh-video";
import { createSupabaseServerClient, createSupabaseServiceClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/**
 * 302-redirects to the presigned S3 URL when the video is ready, otherwise
 * returns 425 Too Early with the current status so the caller can retry.
 *
 * This is the URL Ask Alpha hands the user — single click, works the moment
 * HeyGen finishes rendering.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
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
  const isAdmin = profile?.role === "admin";

  const { id } = await params;
  const snapshot = await refreshVideo(svc, id, { userId: user.id, isAdmin });
  if (!snapshot) return NextResponse.json({ error: "not found" }, { status: 404 });

  if (snapshot.status === "failed") {
    return NextResponse.json(
      { error: snapshot.error ?? "Video generation failed" },
      { status: 410 },
    );
  }

  if (snapshot.status === "completed" && snapshot.download_url) {
    return NextResponse.redirect(snapshot.download_url, { status: 302 });
  }

  // Still processing — 425 Too Early is the semantically correct status.
  return NextResponse.json(
    {
      status: snapshot.status,
      message:
        "The video is still rendering. Check back in 30–60 seconds, or open the viewer page for a live status.",
      viewer_url: `/videos/${id}`,
    },
    { status: 425 },
  );
}
