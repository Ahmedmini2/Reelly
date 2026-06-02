import crypto from "node:crypto";
import { env } from "@/lib/env";

/**
 * Meta signs every webhook POST with the app secret as
 *   X-Hub-Signature-256: sha256=<hex>
 *
 * We MUST verify this before trusting the body — otherwise anyone who
 * guesses the URL can impersonate Meta and trigger Alpha tool calls
 * (which costs us money).
 *
 * Pass the RAW body (not parsed JSON) — the HMAC is computed over the
 * exact bytes Meta sent.
 */
export function verifySignature(rawBody: string, header: string | null): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = header.slice("sha256=".length);
  const hmac = crypto
    .createHmac("sha256", env.META_WHATSAPP_APP_SECRET())
    .update(rawBody, "utf8")
    .digest("hex");

  // Constant-time compare — prevents timing attacks on the signature.
  if (expected.length !== hmac.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(hmac, "hex"));
}
