import { uploadToS3 } from "@/lib/s3/client";

/**
 * Stream a HeyGen-hosted MP4 into our S3 bucket so the link survives
 * HeyGen's CDN expiry. Returns the new S3 key.
 *
 * Idempotent at the row level — caller passes the already-allocated key,
 * derived from the heygen_videos row id.
 */
export async function mirrorVideoToS3(input: {
  heygenUrl: string;
  key: string;
}): Promise<{ key: string; size_bytes: number | null; content_type: string | null }> {
  const res = await fetch(input.heygenUrl);
  if (!res.ok || !res.body) {
    throw new Error(`Could not download HeyGen video: HTTP ${res.status} ${res.statusText}`);
  }
  const contentType = res.headers.get("content-type") ?? "video/mp4";
  const contentLengthHeader = res.headers.get("content-length");
  const contentLength = contentLengthHeader ? Number(contentLengthHeader) : undefined;

  await uploadToS3({
    key: input.key,
    body: res.body,
    contentType,
    contentLength,
  });

  return {
    key: input.key,
    size_bytes: contentLength ?? null,
    content_type: contentType,
  };
}

export function videoS3Key(videoRowId: string): string {
  return `generated-videos/${videoRowId}.mp4`;
}
