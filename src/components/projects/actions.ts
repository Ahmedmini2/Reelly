"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient, createSupabaseServiceClient } from "@/lib/supabase/server";

const EDITABLE_KEYS = [
  "name",
  "country",
  "district",
  "currency",
  "min_price",
  "max_price",
  "description",
  "is_published",
] as const;

type Editable = Partial<Record<(typeof EDITABLE_KEYS)[number], unknown>>;

export async function saveProjectOverrides(projectId: number, patch: Editable) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("unauthorized");

  const svc = createSupabaseServiceClient();
  const { data: profile } = await svc
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.role !== "admin") {
    throw new Error("forbidden");
  }

  // Clean patch: only known keys
  const cleaned: Record<string, unknown> = {};
  for (const k of EDITABLE_KEYS) {
    if (k in patch) cleaned[k] = patch[k] ?? null;
  }

  // Merge into existing overrides so unedited fields stay in the override set
  const { data: existing } = await svc
    .from("projects")
    .select("overrides")
    .eq("id", projectId)
    .maybeSingle();
  const merged = { ...(existing?.overrides ?? {}), ...cleaned };

  const { error } = await svc
    .from("projects")
    .update({ ...cleaned, overrides: merged })
    .eq("id", projectId);
  if (error) throw new Error(error.message);

  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/projects");
}

export async function reorderAsset(assetId: number, newPosition: number) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("unauthorized");
  const svc = createSupabaseServiceClient();
  await svc.from("project_assets").update({ position: newPosition }).eq("id", assetId);
}

export async function deleteAsset(assetId: number) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("unauthorized");
  const svc = createSupabaseServiceClient();
  await svc.from("project_assets").delete().eq("id", assetId);
}
