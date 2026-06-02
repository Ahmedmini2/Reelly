import { NextResponse } from "next/server";
import { runAlphaTurn } from "@/lib/ask-alpha/run-turn";
import { env } from "@/lib/env";
import { refreshVideo } from "@/lib/heygen/refresh-video";
import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { sendDocumentFromUrl, sendText, sendVideoFromUrl, markRead } from "@/lib/whatsapp/client";
import { identifySender } from "@/lib/whatsapp/identify-sender";
import { verifySignature } from "@/lib/whatsapp/verify-signature";

export const runtime = "nodejs";
// Webhook ack must return in <5s — but the actual Alpha work runs after we
// return. Set the runtime ceiling generously so the background promise
// (Anthropic + tool loop + WhatsApp send) has room to finish.
export const maxDuration = 300;

// ============================================================================
// GET — Meta's webhook verification handshake
// ============================================================================
export async function GET(req: Request) {
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");

  if (mode === "subscribe" && token === env.META_WHATSAPP_VERIFY_TOKEN()) {
    return new Response(challenge ?? "", { status: 200 });
  }
  return NextResponse.json({ error: "verification failed" }, { status: 403 });
}

// ============================================================================
// POST — Inbound message (and status callbacks we ignore for now)
// ============================================================================

interface MetaIncomingMessage {
  from: string; // sender's E.164 minus the +
  id: string;
  timestamp: string;
  type: "text" | "image" | "video" | "audio" | "document" | "interactive" | "location" | string;
  text?: { body: string };
}

interface MetaWebhookPayload {
  object?: string;
  entry?: Array<{
    id: string;
    changes?: Array<{
      field: string;
      value: {
        messaging_product?: string;
        metadata?: { display_phone_number?: string; phone_number_id?: string };
        contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
        messages?: MetaIncomingMessage[];
        statuses?: unknown[];
      };
    }>;
  }>;
}

export async function POST(req: Request) {
  // Read RAW body so the HMAC matches (parsing first would re-stringify).
  const rawBody = await req.text();
  const sigHeader = req.headers.get("x-hub-signature-256");

  if (!verifySignature(rawBody, sigHeader)) {
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }

  let payload: MetaWebhookPayload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  // Acknowledge to Meta immediately. They retry aggressively if we hold
  // the connection open or return non-2xx, so we kick the actual work
  // off into a fire-and-forget promise.
  const responsePromise = NextResponse.json({ received: true });

  // Each entry can carry multiple changes / messages. Start one task per
  // text message; ignore everything else for v1 (no images/voice/etc.).
  const tasks: Promise<void>[] = [];
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages") continue;
      const messages = change.value?.messages ?? [];
      for (const m of messages) {
        if (m.type !== "text" || !m.text?.body) continue;
        tasks.push(handleInboundText(m).catch((err) => {
          console.error("[whatsapp] handleInboundText failed", { from: m.from, err });
        }));
      }
    }
  }

  // Don't await — let them run in the background. The container stays
  // alive until they finish (we run on Railway, not on a 30s lambda).
  void Promise.allSettled(tasks);

  return responsePromise;
}

// ============================================================================
// One inbound text → Alpha turn → WhatsApp reply
// ============================================================================
async function handleInboundText(msg: MetaIncomingMessage): Promise<void> {
  const svc = createSupabaseServiceClient();

  // 1. Mark the message read so the sender sees blue ticks. Best-effort.
  markRead(msg.id).catch(() => {});

  // 2. Map sender phone → profile.
  const sender = await identifySender(svc, msg.from);
  if (!sender) {
    await sendText(
      msg.from,
      "Sorry, this number isn't registered with Allegiance CMS. Ask an admin to add your phone number to your profile to chat with Alpha here.",
    );
    return;
  }
  if (sender.ask_alpha_access === "none") {
    await sendText(
      msg.from,
      "You're registered but Ask Alpha access isn't enabled on your account. An admin can flip this on at /users.",
    );
    return;
  }

  // 3. Find or create the WhatsApp thread for this sender.
  const conversationId = await findOrCreateConversation(svc, sender.user_id, msg.from, msg.text!.body);

  // 4. Load conversation history (older first). Capped to keep token cost sane.
  const history = await loadHistory(svc, conversationId);

  // 5. Run Alpha. This can take 30–120s for video/PDF generation. The
  //    webhook already returned 200 to Meta, so we have headroom.
  const result = await runAlphaTurn({
    svc,
    conversationId,
    userId: sender.user_id,
    userMessage: msg.text!.body,
    history,
    access: sender.ask_alpha_access,
    projectId: null, // no URL context on WhatsApp
  });

  // 6. Send reply. Plain text + auto-preview links is the v1 contract.
  await sendText(msg.from, result.reply, { previewUrl: true });

  // 7. If the reply mentions a generated video, also send the MP4 as a
  //    native attachment so the broker has it on their phone.
  await maybeForwardMedia(svc, sender.user_id, msg.from, result.reply);
}

// ----------------------------------------------------------------------------

async function findOrCreateConversation(
  svc: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  threadId: string,
  firstMessage: string,
): Promise<string> {
  const { data: existing } = await svc
    .from("ask_alpha_conversations")
    .select("id")
    .eq("user_id", userId)
    .eq("channel", "whatsapp")
    .eq("whatsapp_thread_id", threadId)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing?.id) return existing.id as string;

  const title = firstMessage.slice(0, 60).trim() || "WhatsApp chat";
  const { data: created, error } = await svc
    .from("ask_alpha_conversations")
    .insert({
      user_id: userId,
      title,
      channel: "whatsapp",
      whatsapp_thread_id: threadId,
    })
    .select("id")
    .single();
  if (error || !created) {
    throw new Error(error?.message ?? "could not create whatsapp conversation");
  }
  return created.id as string;
}

async function loadHistory(
  svc: ReturnType<typeof createSupabaseServiceClient>,
  conversationId: string,
): Promise<Array<{ role: "user" | "assistant"; content: string }>> {
  const { data } = await svc
    .from("ask_alpha_messages")
    .select("role, content, id")
    .eq("conversation_id", conversationId)
    .order("id", { ascending: true })
    .limit(40); // keep token cost bounded
  return (data ?? []).map((m) => ({
    role: m.role as "user" | "assistant",
    content: m.content as string,
  }));
}

// ----------------------------------------------------------------------------
// Auto-forward generated media as attachments.
//
// Meta fetches media URLs server-side, with no cookies. So we CAN'T point
// them at /api/videos/.../download — that endpoint requires a session. We
// resolve videos to their underlying presigned S3 URL directly, and PDFs
// already arrive as presigned S3 URLs in the reply text.
// ----------------------------------------------------------------------------

async function maybeForwardMedia(
  svc: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  to: string,
  reply: string,
): Promise<void> {
  // Videos — resolve /api/videos/{uuid}/download → S3 presigned URL.
  const videoIds = new Set(
    Array.from(reply.matchAll(/\/api\/videos\/([0-9a-f-]{36})\/download/g)).map((m) => m[1]),
  );
  for (const id of videoIds) {
    try {
      const snap = await refreshVideo(svc, id, { userId, isAdmin: true });
      if (snap?.status === "completed" && snap.download_url) {
        await sendVideoFromUrl(to, snap.download_url, "Property pitch");
      }
    } catch (err) {
      console.error("[whatsapp] sendVideo failed", { id, err });
    }
  }

  // PDFs — generated by the PDF tool already come back as presigned S3 URLs
  // (host: *.s3.*.amazonaws.com) so Meta can fetch directly.
  const pdfMatches = Array.from(
    reply.matchAll(/https:\/\/[a-zA-Z0-9.-]*\.amazonaws\.com\/[^\s)]+\.pdf[^\s)]*/g),
  );
  for (const m of pdfMatches) {
    try {
      await sendDocumentFromUrl(to, m[0], "property-quick-look.pdf", "Property quick look");
    } catch (err) {
      console.error("[whatsapp] sendDocument failed", { url: m[0], err });
    }
  }
}
