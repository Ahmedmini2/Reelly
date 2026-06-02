import { env } from "@/lib/env";

/**
 * Minimal HeyGen v2 API wrapper.
 *
 * Auth: HeyGen uses an `X-Api-Key` header (NOT Bearer). All endpoints under
 * `/v2/...` use the same key; the older `/v1/video_status.get` endpoint is
 * still the canonical way to poll status.
 */

export class HeyGenError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body?: unknown,
  ) {
    super(message);
    this.name = "HeyGenError";
  }
}

interface HeyGenAvatar {
  avatar_id: string;
  avatar_name?: string;
  /** Some endpoints return `name` instead of `avatar_name`. */
  name?: string;
  preview_image_url?: string;
  gender?: string;
}

interface HeyGenAvatarListResponse {
  data?: { avatars?: HeyGenAvatar[]; talking_photos?: HeyGenAvatar[] };
  error?: unknown;
}

interface HeyGenSubmitResponse {
  data?: { video_id?: string };
  error?: unknown;
}

export interface HeyGenStatus {
  status: "processing" | "completed" | "failed" | "pending" | "waiting" | string;
  video_url: string | null;
  duration: number | null;
  error: string | null;
}

interface HeyGenStatusResponse {
  data?: {
    status?: string;
    video_url?: string | null;
    duration?: number | null;
    error?: { message?: string } | null;
  };
  error?: unknown;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${env.HEYGEN_API_BASE().replace(/\/$/, "")}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      "X-Api-Key": env.HEYGEN_API_KEY(),
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = await res.text().catch(() => null);
  }
  if (!res.ok) {
    throw new HeyGenError(`HeyGen ${res.status} on ${path}`, res.status, body);
  }
  return body as T;
}

// ============================================================================
// Avatars — used to resolve a user's full_name → avatar_id at submit time.
// ============================================================================
export async function listAvatars(): Promise<HeyGenAvatar[]> {
  const res = await call<HeyGenAvatarListResponse>("/v2/avatars");
  const avatars = res.data?.avatars ?? [];
  const talkingPhotos = res.data?.talking_photos ?? [];
  return [...avatars, ...talkingPhotos];
}

/**
 * Cached avatar lookup. We cache the list per-runtime for 5 min so
 * back-to-back generations don't hammer the avatars endpoint.
 */
let _avatarCache: { fetched_at: number; avatars: HeyGenAvatar[] } | null = null;
const AVATAR_CACHE_MS = 5 * 60 * 1000;

export async function findAvatarByName(fullName: string): Promise<HeyGenAvatar | null> {
  const target = fullName.trim().toLowerCase();
  if (target.length === 0) return null;
  const fresh =
    _avatarCache && Date.now() - _avatarCache.fetched_at < AVATAR_CACHE_MS
      ? _avatarCache.avatars
      : null;
  const list = fresh ?? (await listAvatars());
  if (!fresh) _avatarCache = { fetched_at: Date.now(), avatars: list };
  for (const a of list) {
    const candidates = [a.avatar_name, a.name].filter((s): s is string => typeof s === "string");
    for (const c of candidates) {
      if (c.trim().toLowerCase() === target) return a;
    }
  }
  return null;
}

// ============================================================================
// Submit & status
// ============================================================================
export interface SubmitVideoInput {
  script: string;
  avatar_id: string;
  voice_id: string;
  /** Default 1280×720; override only if you have a reason. */
  width?: number;
  height?: number;
  /** Optional title shown in HeyGen dashboard. */
  title?: string;
}

export async function submitVideo(input: SubmitVideoInput): Promise<{ video_id: string }> {
  const body = {
    title: input.title,
    video_inputs: [
      {
        character: {
          type: "avatar",
          avatar_id: input.avatar_id,
          avatar_style: "normal",
        },
        voice: {
          type: "text",
          input_text: input.script,
          voice_id: input.voice_id,
        },
        background: {
          type: "color",
          value: "#06342c", // brand green
        },
      },
    ],
    dimension: {
      width: input.width ?? 1280,
      height: input.height ?? 720,
    },
  };

  const res = await call<HeyGenSubmitResponse>("/v2/video/generate", {
    method: "POST",
    body: JSON.stringify(body),
  });
  const id = res.data?.video_id;
  if (!id) {
    throw new HeyGenError("HeyGen returned no video_id", 502, res);
  }
  return { video_id: id };
}

export async function getStatus(video_id: string): Promise<HeyGenStatus> {
  const res = await call<HeyGenStatusResponse>(
    `/v1/video_status.get?video_id=${encodeURIComponent(video_id)}`,
  );
  const data = res.data ?? {};
  return {
    status: (data.status ?? "processing") as HeyGenStatus["status"],
    video_url: data.video_url ?? null,
    duration: data.duration ?? null,
    error: data.error?.message ?? null,
  };
}

/**
 * Poll until the video is `completed` / `failed`, or the deadline hits.
 * Designed to live INSIDE Alpha's 120-second tool window — caller passes
 * a budget shorter than that.
 */
export async function pollUntilDone(
  video_id: string,
  options: { maxMs?: number; intervalMs?: number } = {},
): Promise<HeyGenStatus> {
  const maxMs = options.maxMs ?? 90_000;
  const intervalMs = options.intervalMs ?? 6_000;
  const deadline = Date.now() + maxMs;
  while (true) {
    const s = await getStatus(video_id);
    if (s.status === "completed" || s.status === "failed") return s;
    if (Date.now() + intervalMs > deadline) return s;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
