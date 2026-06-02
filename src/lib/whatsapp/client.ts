import { env } from "@/lib/env";

/**
 * Minimal Meta WhatsApp Cloud API wrapper. Only what the bot needs:
 *
 *  - sendText(to, body, preview_url=true)
 *  - sendVideoFromUrl(to, url, caption?)
 *  - sendDocumentFromUrl(to, url, filename, caption?)
 *  - markRead(message_id)
 *
 * Auth: Bearer token (META_WHATSAPP_ACCESS_TOKEN).
 * Endpoint: POST /{phone_number_id}/messages
 */

interface MetaMessageResponse {
  messaging_product?: string;
  contacts?: Array<{ wa_id: string }>;
  messages?: Array<{ id: string }>;
  error?: { message: string; code: number; type?: string };
}

export class WhatsAppError extends Error {
  constructor(message: string, public readonly status: number, public readonly body?: unknown) {
    super(message);
    this.name = "WhatsAppError";
  }
}

function endpoint(): string {
  const base = env.META_WHATSAPP_API_BASE().replace(/\/$/, "");
  const phoneId = env.META_WHATSAPP_PHONE_NUMBER_ID();
  return `${base}/${phoneId}/messages`;
}

async function postMessage(payload: Record<string, unknown>): Promise<MetaMessageResponse> {
  const res = await fetch(endpoint(), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.META_WHATSAPP_ACCESS_TOKEN()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
    cache: "no-store",
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = await res.text().catch(() => null);
  }
  if (!res.ok) {
    const message =
      (body && typeof body === "object" && "error" in body
        ? (body as { error?: { message?: string } }).error?.message
        : null) ?? `${res.status} ${res.statusText}`;
    throw new WhatsAppError(`WhatsApp send failed: ${message}`, res.status, body);
  }
  return body as MetaMessageResponse;
}

// ============================================================================
// Send text — link previews are on by default so /projects/{id} URLs render
// as a card-ish thumbnail in the chat.
// ============================================================================
export async function sendText(
  to: string,
  bodyText: string,
  options: { previewUrl?: boolean } = {},
): Promise<MetaMessageResponse> {
  return postMessage({
    to,
    type: "text",
    text: {
      body: bodyText,
      preview_url: options.previewUrl ?? true,
    },
  });
}

// ============================================================================
// Send a video by URL — Meta downloads it from us once, then re-hosts it.
// The URL must be publicly fetchable (no auth) — for our presigned S3 links
// that's fine, the signature is in the query string.
// ============================================================================
export async function sendVideoFromUrl(
  to: string,
  videoUrl: string,
  caption?: string,
): Promise<MetaMessageResponse> {
  return postMessage({
    to,
    type: "video",
    video: {
      link: videoUrl,
      ...(caption ? { caption } : {}),
    },
  });
}

// ============================================================================
// Send a PDF (or any file) by URL.
// ============================================================================
export async function sendDocumentFromUrl(
  to: string,
  docUrl: string,
  filename: string,
  caption?: string,
): Promise<MetaMessageResponse> {
  return postMessage({
    to,
    type: "document",
    document: {
      link: docUrl,
      filename,
      ...(caption ? { caption } : {}),
    },
  });
}

// ============================================================================
// Mark an incoming message as "read" (the blue ticks). Optional but polite.
// ============================================================================
export async function markRead(messageId: string): Promise<MetaMessageResponse> {
  return postMessage({
    status: "read",
    message_id: messageId,
  });
}
