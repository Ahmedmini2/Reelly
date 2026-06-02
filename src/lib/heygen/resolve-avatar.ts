import { env } from "@/lib/env";
import { findAvatarByName } from "@/lib/heygen/client";
import type { createSupabaseServiceClient } from "@/lib/supabase/server";

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

export interface ResolvedAvatar {
  avatar_id: string;
  voice_id: string;
  source: "profile_override" | "name_match" | "workspace_default";
  matched_name: string | null;
}

export class AvatarResolutionError extends Error {
  constructor(message: string, public readonly user_full_name: string | null) {
    super(message);
    this.name = "AvatarResolutionError";
  }
}

/**
 * Pick the right HeyGen avatar + voice for a user, in this order:
 *
 *   1. profiles.heygen_avatar_id (manual override)         -> use as-is
 *   2. HeyGen avatar whose name == "first_name last_name"  -> name match
 *   3. HEYGEN_DEFAULT_AVATAR_ID env var                    -> workspace fallback
 *
 * Voice follows the same precedence with HEYGEN_DEFAULT_VOICE_ID at the end.
 *
 * If none of the three resolve, we throw a helpful error so the chat can
 * tell the user exactly what to do (upload an avatar to HeyGen with their
 * name, or have an admin paste the avatar_id into their profile).
 */
export async function resolveAvatarForUser(
  svc: ServiceClient,
  userId: string,
): Promise<ResolvedAvatar> {
  const { data: profile } = await svc
    .from("profiles")
    .select("first_name, last_name, email, heygen_avatar_id, heygen_voice_id")
    .eq("id", userId)
    .maybeSingle();

  const fullName = [profile?.first_name, profile?.last_name]
    .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    .join(" ")
    .trim();

  const workspaceAvatar = env.HEYGEN_DEFAULT_AVATAR_ID();
  const workspaceVoice = env.HEYGEN_DEFAULT_VOICE_ID();

  // 1. Manual override on profile.
  if (profile?.heygen_avatar_id) {
    return {
      avatar_id: profile.heygen_avatar_id as string,
      voice_id:
        (profile.heygen_voice_id as string | null) ??
        workspaceVoice ??
        throwIfNoVoice(fullName || profile?.email || "user"),
      source: "profile_override",
      matched_name: null,
    };
  }

  // 2. Name match against HeyGen's avatar list.
  if (fullName.length > 0) {
    const found = await findAvatarByName(fullName);
    if (found) {
      return {
        avatar_id: found.avatar_id,
        voice_id:
          (profile?.heygen_voice_id as string | null) ??
          workspaceVoice ??
          throwIfNoVoice(fullName),
        source: "name_match",
        matched_name: found.avatar_name ?? found.name ?? fullName,
      };
    }
  }

  // 3. Workspace default avatar (only if env is set).
  if (workspaceAvatar) {
    return {
      avatar_id: workspaceAvatar,
      voice_id:
        (profile?.heygen_voice_id as string | null) ??
        workspaceVoice ??
        throwIfNoVoice(fullName || "user"),
      source: "workspace_default",
      matched_name: null,
    };
  }

  throw new AvatarResolutionError(
    fullName.length > 0
      ? `No HeyGen avatar found for "${fullName}". Upload an avatar in HeyGen with that exact name, or set heygen_avatar_id on the user's profile.`
      : "No first/last name set on this profile, so we can't match a HeyGen avatar by name. Set the user's name first, or paste a heygen_avatar_id on their profile.",
    fullName.length > 0 ? fullName : null,
  );
}

function throwIfNoVoice(label: string): never {
  throw new AvatarResolutionError(
    `No HeyGen voice configured for ${label}. Set HEYGEN_DEFAULT_VOICE_ID in env, or set heygen_voice_id on the user's profile.`,
    null,
  );
}
