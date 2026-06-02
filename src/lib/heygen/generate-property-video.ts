import { pollUntilDone, submitVideo } from "@/lib/heygen/client";
import { mirrorVideoToS3, videoS3Key } from "@/lib/heygen/mirror-to-s3";
import { resolveAvatarForUser, AvatarResolutionError } from "@/lib/heygen/resolve-avatar";
import type { createSupabaseServiceClient } from "@/lib/supabase/server";

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

const MIN_SCRIPT_WORDS = 50;
const MAX_SCRIPT_WORDS = 160; // ~80s of speech — hard cap to control HeyGen cost.

export interface GenerateVideoInput {
  projectId: number;
  script: string;
  userId: string;
}

export type GenerateVideoResult =
  | {
      kind: "completed";
      video_row_id: string;
      project_id: number;
      project_name: string;
      download_url: string;
      viewer_url: string;
      duration_sec: number | null;
      avatar_match: string | null;
      avatar_source: "profile_override" | "name_match" | "workspace_default";
    }
  | {
      kind: "processing";
      video_row_id: string;
      project_id: number;
      project_name: string;
      viewer_url: string;
      download_url: string;
      avatar_match: string | null;
      avatar_source: "profile_override" | "name_match" | "workspace_default";
      message: string;
    }
  | { kind: "error"; error: string };

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export async function generatePropertyVideo(
  svc: ServiceClient,
  input: GenerateVideoInput,
): Promise<GenerateVideoResult> {
  // 1. Validate script length up front so we don't burn a HeyGen submit on garbage.
  const words = wordCount(input.script);
  if (words < MIN_SCRIPT_WORDS) {
    return {
      kind: "error",
      error: `Script is too short (${words} words). Aim for ${MIN_SCRIPT_WORDS}–${MAX_SCRIPT_WORDS} words for a useful 60–80s video.`,
    };
  }
  if (words > MAX_SCRIPT_WORDS) {
    return {
      kind: "error",
      error: `Script is too long (${words} words). Cap is ${MAX_SCRIPT_WORDS} to keep HeyGen cost predictable.`,
    };
  }

  // 2. Project exists + we know its name for the response.
  const { data: project } = await svc
    .from("projects")
    .select("id, name")
    .eq("id", input.projectId)
    .maybeSingle();
  if (!project) {
    return { kind: "error", error: `No project with id ${input.projectId}` };
  }

  // 3. Resolve avatar + voice for the calling user.
  let resolved;
  try {
    resolved = await resolveAvatarForUser(svc, input.userId);
  } catch (err) {
    if (err instanceof AvatarResolutionError) return { kind: "error", error: err.message };
    throw err;
  }

  // 4. Submit to HeyGen.
  const { video_id } = await submitVideo({
    title: `${project.name} — Property pitch`,
    script: input.script,
    avatar_id: resolved.avatar_id,
    voice_id: resolved.voice_id,
  });

  // 5. Persist the row immediately so the polling endpoint works even if the
  //    user closes the chat before we finish polling here.
  const { data: inserted, error: insertErr } = await svc
    .from("heygen_videos")
    .insert({
      project_id: input.projectId,
      created_by: input.userId,
      heygen_video_id: video_id,
      script: input.script,
      avatar_id: resolved.avatar_id,
      voice_id: resolved.voice_id,
      status: "processing",
    })
    .select("id")
    .single();
  if (insertErr || !inserted) {
    return { kind: "error", error: insertErr?.message ?? "Could not record the video job." };
  }

  const rowId = inserted.id as string;
  const viewer_url = `/videos/${rowId}`;
  const download_url = `/api/videos/${rowId}/download`;

  // 6. Poll for up to ~85s. Tool budget is 120s; we leave headroom for the
  //    S3 mirror step that follows.
  const status = await pollUntilDone(video_id, { maxMs: 85_000, intervalMs: 6_000 });

  if (status.status === "failed") {
    await svc
      .from("heygen_videos")
      .update({
        status: "failed",
        error: status.error ?? "HeyGen reported failure",
      })
      .eq("id", rowId);
    return { kind: "error", error: status.error ?? "HeyGen reported failure" };
  }

  if (status.status !== "completed" || !status.video_url) {
    // Still rendering — return the polling links and let the user check back.
    return {
      kind: "processing",
      video_row_id: rowId,
      project_id: input.projectId,
      project_name: project.name as string,
      viewer_url,
      download_url,
      avatar_match: resolved.matched_name,
      avatar_source: resolved.source,
      message:
        "Render is taking longer than usual. Open the viewer or download link — they'll start working as soon as HeyGen finishes (usually 1–3 more minutes).",
    };
  }

  // 7. Completed — mirror to S3 and update the row.
  const key = videoS3Key(rowId);
  try {
    const mirror = await mirrorVideoToS3({ heygenUrl: status.video_url, key });
    await svc
      .from("heygen_videos")
      .update({
        status: "completed",
        heygen_url: status.video_url,
        s3_key: mirror.key,
        duration_sec: status.duration ?? null,
      })
      .eq("id", rowId);
  } catch (err) {
    // Mirror failed but HeyGen has the file. Save the HeyGen URL only — the
    // viewer/download endpoints will retry the mirror on demand.
    await svc
      .from("heygen_videos")
      .update({
        status: "completed",
        heygen_url: status.video_url,
        duration_sec: status.duration ?? null,
        error: err instanceof Error ? `mirror failed: ${err.message}` : "mirror failed",
      })
      .eq("id", rowId);
  }

  return {
    kind: "completed",
    video_row_id: rowId,
    project_id: input.projectId,
    project_name: project.name as string,
    download_url,
    viewer_url,
    duration_sec: status.duration ?? null,
    avatar_match: resolved.matched_name,
    avatar_source: resolved.source,
  };
}
