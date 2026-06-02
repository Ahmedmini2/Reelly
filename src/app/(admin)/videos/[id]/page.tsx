import { notFound } from "next/navigation";
import { PageHeader } from "@/components/admin/page-header";
import { VideoViewer } from "@/components/videos/video-viewer";
import { requireMember } from "@/lib/auth";
import { createSupabaseServiceClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function VideoViewerPage({ params }: PageProps) {
  const { user, role } = await requireMember();
  const { id } = await params;

  // Quick existence + ownership check on the server so we don't render
  // the whole page for someone else's video.
  const svc = createSupabaseServiceClient();
  const { data } = await svc
    .from("heygen_videos")
    .select("id, project_id, created_by, created_at")
    .eq("id", id)
    .maybeSingle();
  if (!data) notFound();
  if (role !== "admin" && data.created_by !== user.id) notFound();

  const { data: project } = await svc
    .from("projects")
    .select("id, name")
    .eq("id", data.project_id)
    .maybeSingle();

  return (
    <div className="px-8 py-10">
      <PageHeader
        eyebrow={project?.name ? `Video · ${project.name}` : "Video"}
        title="Property pitch"
        description="Generated through HeyGen with the calling user's avatar. The download URL becomes active the moment HeyGen finishes rendering."
      />
      <VideoViewer videoId={id} />
    </div>
  );
}
