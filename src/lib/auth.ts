import { redirect } from "next/navigation";
import { cache } from "react";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { AskAlphaAccess } from "@/lib/ask-alpha-access";

export type UserRole = "admin" | "salesagent";

export async function requireUser() {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return { user, supabase };
}

interface RequireResult {
  user: Awaited<ReturnType<typeof requireUser>>["user"];
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"];
  role: UserRole;
  ask_alpha_access: AskAlphaAccess;
  profile: {
    first_name: string | null;
    last_name: string | null;
    avatar_key: string | null;
    phone: string | null;
  };
}

/**
 * cached() — within a single React request (one page render), repeated calls
 * to loadProfile reuse the same query result. Avoids the layout, the page,
 * and shared components all hitting profiles independently.
 */
const loadProfile = cache(async (): Promise<RequireResult> => {
  const { user, supabase } = await requireUser();
  const { data } = await supabase
    .from("profiles")
    .select("role, ask_alpha_access, first_name, last_name, phone, avatar_key")
    .eq("id", user.id)
    .maybeSingle();
  const role: UserRole = data?.role === "admin" ? "admin" : "salesagent";
  const access = data?.ask_alpha_access;
  const ask_alpha_access: AskAlphaAccess =
    access === "read" || access === "write" ? access : "none";
  return {
    user,
    supabase,
    role,
    ask_alpha_access,
    profile: {
      first_name: (data?.first_name as string | null) ?? null,
      last_name: (data?.last_name as string | null) ?? null,
      phone: (data?.phone as string | null) ?? null,
      avatar_key: (data?.avatar_key as string | null) ?? null,
    },
  };
});

/**
 * Anyone signed in with a valid CMS profile (admin or salesagent).
 * Used as the gate for the (admin) layout — shared catalogue pages.
 */
export async function requireMember(): Promise<RequireResult> {
  return loadProfile();
}

/**
 * Admin only — used for /users, /sync, write-side server actions, and any
 * mutating API route. SalesAgents redirect to /dashboard rather than /login
 * so they're not surprised when they click an admin-only link.
 */
export async function requireAdmin(): Promise<RequireResult> {
  const result = await loadProfile();
  if (result.role !== "admin") {
    redirect("/dashboard");
  }
  return result;
}
