import { getStatus } from "@/lib/heygen/client";
import { mirrorVideoToS3, videoS3Key } from "@/lib/heygen/mirror-to-s3";
import { presignGetUrl } from "@/lib/s3/client";
import type { createSupabaseServiceClient } from "@/lib/supabase/server";

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

export interface VideoSnapshot {
  id: string;
  project_id: number;
  status: "processing" | "completed" | "failed";
  /** Long-lived presigned download URL — only populated when status=completed. */
  download_url: string | null;
  duration_sec: number | null;
  error: string | null;
  created_at: string;
}

/**
 * Authoritative read for a video row. Always asks HeyGen for the latest
 * status when our copy says "processing" so the viewer page and download
 * endpoint don't lag behind reality.
 *
 * Side effect: when HeyGen reports completed and we don't yet have an
 * s3_key, this function downloads the MP4 and mirrors it to our bucket.
 * Idempotent — concurrent calls race harmlessly (whoever finishes the
 * upload last wins; both copies are the same file).
 */
export async function refreshVideo(
  svc: ServiceClient,
  videoId: string,
  caller: { userId: string; isAdmin: boolean },
): Promise<VideoSnapshot | null> {
  const { data: row } = await svc
    .from("heygen_videos")
    .select(
      "id, project_id, created_by, heygen_video_id, status, heygen_url, s3_key, duration_sec, error, created_at",
    )
    .eq("id", videoId)
    .maybeSingle();

  if (!row) return null;
  if (!caller.isAdmin && row.created_by !== caller.userId) return null;

  let status = row.status as "processing" | "completed" | "failed";
  let s3Key = (row.s3_key as string | null) ?? null;
  let durationSec = (row.duration_sec as number | null) ?? null;
  let error = (row.error as string | null) ?? null;

  // If HeyGen might have new news for us, ask.
  if (status === "processing") {
    try {
      const fresh = await getStatus(row.heygen_video_id as string);
      if (fresh.status === "failed") {
        status = "failed";
        error = fresh.error ?? error ?? "HeyGen reported failure";
        await svc
          .from("heygen_videos")
          .update({ status, error })
          .eq("id", videoId);
      } else if (fresh.status === "completed" && fresh.video_url) {
        // Mirror to S3 if we haven't yet.
        if (!s3Key) {
          const key = videoS3Key(videoId);
          try {
            await mirrorVideoToS3({ heygenUrl: fresh.video_url, key });
            s3Key = key;
          } catch (err) {
            // Mirror failed — still mark completed; downloader can retry.
            error = err instanceof Error ? `mirror failed: ${err.message}` : "mirror failed";
          }
        }
        status = "completed";
        durationSec = fresh.duration ?? durationSec;
        await svc
          .from("heygen_videos")
          .update({
            status,
            heygen_url: fresh.video_url,
            s3_key: s3Key,
            duration_sec: durationSec,
            error,
          })
          .eq("id", videoId);
      }
    } catch (err) {
      // Don't propagate — the row stays in processing and we'll try again
      // on the next refresh.
      error = err instanceof Error ? err.message : String(err);
    }
  }

  let downloadUrl: string | null = null;
  if (status === "completed" && s3Key) {
    try {
      downloadUrl = await presignGetUrl(s3Key, {
        expiresIn: 60 * 60 * 24, // 1 day
        responseContentType: "video/mp4",
        responseContentDisposition: `inline; filename="property-pitch.mp4"`,
      });
    } catch {
      downloadUrl = null;
    }
  }

  return {
    id: videoId,
    project_id: row.project_id as number,
    status,
    download_url: downloadUrl,
    duration_sec: durationSec,
    error,
    created_at: row.created_at as string,
  };
}
