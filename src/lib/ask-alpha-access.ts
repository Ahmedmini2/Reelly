import type { createSupabaseServiceClient } from "@/lib/supabase/server";

export type AskAlphaAccess = "none" | "read" | "write";

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

export async function getAskAlphaAccess(
  svc: ServiceClient,
  userId: string,
): Promise<AskAlphaAccess> {
  const { data } = await svc
    .from("profiles")
    .select("ask_alpha_access")
    .eq("id", userId)
    .maybeSingle();
  const v = data?.ask_alpha_access;
  if (v === "read" || v === "write") return v;
  return "none";
}

export const ASK_ALPHA_ACCESS_LABELS: Record<AskAlphaAccess, string> = {
  none: "No access",
  read: "Read only",
  write: "Read & write",
};
