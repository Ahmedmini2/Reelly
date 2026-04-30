import { presignGetUrl } from "@/lib/s3/client";

const PRESIGN_TTL = 60 * 30; // 30 min — long enough for a session

/**
 * Sign an avatar key into a temporary GET URL the browser can render.
 * Returns null if no key (caller falls back to initials).
 */
export async function presignAvatar(key: string | null | undefined): Promise<string | null> {
  if (!key) return null;
  try {
    return await presignGetUrl(key, {
      expiresIn: PRESIGN_TTL,
      responseContentType: undefined,
    });
  } catch {
    return null;
  }
}

export function avatarKey(userId: string, ext: string): string {
  const cleanExt = ext.replace(/^\./, "").toLowerCase();
  return `profile-pics/${userId}/avatar.${cleanExt}`;
}
