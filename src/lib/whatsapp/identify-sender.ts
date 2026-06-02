import type { createSupabaseServiceClient } from "@/lib/supabase/server";
import type { AskAlphaAccess } from "@/lib/ask-alpha-access";

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

export interface IdentifiedSender {
  user_id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  ask_alpha_access: AskAlphaAccess;
  role: "admin" | "salesagent";
}

/**
 * Map an incoming WhatsApp phone number (e.g. "971501234567" — no plus,
 * E.164 minus the leading +) to a profile in our DB.
 *
 * We accept the number with and without the leading +, with and without
 * spaces / parentheses, since admins might paste profile numbers in
 * various formats.
 */
function normalize(phone: string): string {
  return phone.replace(/[^\d]/g, "");
}

export async function identifySender(
  svc: ServiceClient,
  fromPhone: string,
): Promise<IdentifiedSender | null> {
  const target = normalize(fromPhone);
  if (target.length < 6) return null;

  // Pull every profile that has a phone set. Numbers vary in format
  // (with/without +, spaces, etc.) so we normalize on read and compare.
  const { data } = await svc
    .from("profiles")
    .select("id, email, first_name, last_name, phone, ask_alpha_access, role")
    .not("phone", "is", null);

  for (const row of data ?? []) {
    const candidate = normalize((row.phone as string | null) ?? "");
    if (candidate.length === 0) continue;
    // Match if the full target equals the candidate, OR either is a
    // suffix of the other (handles users who stored their number with
    // or without country code).
    if (
      candidate === target ||
      candidate.endsWith(target) ||
      target.endsWith(candidate)
    ) {
      const access = row.ask_alpha_access;
      const ask_alpha_access: AskAlphaAccess =
        access === "read" || access === "write" ? access : "none";
      const role = row.role === "admin" ? "admin" : "salesagent";
      return {
        user_id: row.id as string,
        email: (row.email as string | null) ?? null,
        first_name: (row.first_name as string | null) ?? null,
        last_name: (row.last_name as string | null) ?? null,
        ask_alpha_access,
        role,
      };
    }
  }

  return null;
}
