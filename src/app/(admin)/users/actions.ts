"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { avatarKey } from "@/lib/avatars";
import { uploadToS3 } from "@/lib/s3/client";
import { createSupabaseServerClient, createSupabaseServiceClient } from "@/lib/supabase/server";

const ROLES = ["admin", "salesagent"] as const;
const ALPHA_ACCESS = ["none", "read", "write"] as const;
type Role = (typeof ROLES)[number];
type AlphaAccess = (typeof ALPHA_ACCESS)[number];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+0-9 \-()]{6,30}$/;
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const ALLOWED_AVATAR_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);

function extFromMime(mime: string): string {
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  return "jpg";
}

async function requireSelfAdmin() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("unauthorized");
  const svc = createSupabaseServiceClient();
  const { data: profile } = await svc
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.role !== "admin") throw new Error("forbidden");
  return { user, svc };
}

function cleanText(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function uploadAvatar(svc: ReturnType<typeof createSupabaseServiceClient>, userId: string, file: File): Promise<string> {
  if (!ALLOWED_AVATAR_MIME.has(file.type)) {
    throw new Error(`Avatar type ${file.type} is not supported. Use JPEG, PNG or WebP.`);
  }
  if (file.size > MAX_AVATAR_BYTES) {
    throw new Error("Avatar is too large (max 5 MB).");
  }
  const buf = Buffer.from(await file.arrayBuffer());
  const key = avatarKey(userId, extFromMime(file.type));
  await uploadToS3({ key, body: buf, contentType: file.type, contentLength: buf.byteLength });
  await svc.from("profiles").update({ avatar_key: key }).eq("id", userId);
  return key;
}

// ============================================================================
// Update — admins edit a user's role / Ask Alpha permission inline.
// ============================================================================
export async function updateUserAccess(
  userId: string,
  patch: { role?: Role; ask_alpha_access?: AlphaAccess },
) {
  const { user, svc } = await requireSelfAdmin();

  const update: Record<string, unknown> = {};
  if (patch.role && ROLES.includes(patch.role)) {
    if (userId === user.id && patch.role !== "admin") {
      throw new Error("You cannot remove your own admin role.");
    }
    update.role = patch.role;
  }
  if (patch.ask_alpha_access && ALPHA_ACCESS.includes(patch.ask_alpha_access)) {
    update.ask_alpha_access = patch.ask_alpha_access;
  }
  if (Object.keys(update).length === 0) return;

  const { error } = await svc.from("profiles").update(update).eq("id", userId);
  if (error) throw new Error(error.message);

  revalidatePath("/users");
}

// ============================================================================
// Invite — sends a magic-link email; user picks their own password.
// ============================================================================
export async function inviteUser(form: FormData): Promise<{ user_id: string; message: string }> {
  const { svc } = await requireSelfAdmin();

  const email = (cleanText(form.get("email")) ?? "").toLowerCase();
  if (!EMAIL_RE.test(email)) throw new Error("Enter a valid email address.");

  const roleInput = cleanText(form.get("role"));
  const role: Role = roleInput && ROLES.includes(roleInput as Role) ? (roleInput as Role) : "salesagent";

  const accessInput = cleanText(form.get("ask_alpha_access"));
  const askAlpha: AlphaAccess =
    accessInput && ALPHA_ACCESS.includes(accessInput as AlphaAccess)
      ? (accessInput as AlphaAccess)
      : "none";

  const first_name = cleanText(form.get("first_name"));
  const last_name = cleanText(form.get("last_name"));
  const phone = cleanText(form.get("phone"));
  if (phone && !PHONE_RE.test(phone)) throw new Error("Phone format looks invalid.");

  const h = await headers();
  const proto = h.get("x-forwarded-proto") ?? "https";
  const host = h.get("host") ?? "";
  const redirectTo = host ? `${proto}://${host}/login` : undefined;

  const { data, error } = await svc.auth.admin.inviteUserByEmail(email, { redirectTo });
  if (error || !data?.user) throw new Error(error?.message ?? "Could not send invite.");

  const userId = data.user.id;
  const { error: updErr } = await svc
    .from("profiles")
    .update({
      role,
      ask_alpha_access: askAlpha,
      email,
      first_name,
      last_name,
      phone,
    })
    .eq("id", userId);
  if (updErr) throw new Error(updErr.message);

  const avatar = form.get("avatar");
  if (avatar instanceof File && avatar.size > 0) {
    await uploadAvatar(svc, userId, avatar);
  }

  revalidatePath("/users");
  return { user_id: userId, message: `Invite sent to ${email}.` };
}

// ============================================================================
// Manual create — admin sets a password directly. User can sign in immediately
// with the provided email + password. No email is sent.
// ============================================================================
export async function createUserManually(
  form: FormData,
): Promise<{ user_id: string; message: string }> {
  const { svc } = await requireSelfAdmin();

  const email = (cleanText(form.get("email")) ?? "").toLowerCase();
  if (!EMAIL_RE.test(email)) throw new Error("Enter a valid email address.");

  const password = typeof form.get("password") === "string" ? (form.get("password") as string) : "";
  if (password.length < 8) throw new Error("Password must be at least 8 characters.");

  const roleInput = cleanText(form.get("role"));
  const role: Role = roleInput && ROLES.includes(roleInput as Role) ? (roleInput as Role) : "salesagent";

  const accessInput = cleanText(form.get("ask_alpha_access"));
  const askAlpha: AlphaAccess =
    accessInput && ALPHA_ACCESS.includes(accessInput as AlphaAccess)
      ? (accessInput as AlphaAccess)
      : "none";

  const first_name = cleanText(form.get("first_name"));
  const last_name = cleanText(form.get("last_name"));
  const phone = cleanText(form.get("phone"));
  if (phone && !PHONE_RE.test(phone)) throw new Error("Phone format looks invalid.");

  // email_confirm: true -> user can sign in immediately, no confirmation email.
  const { data, error } = await svc.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data?.user) throw new Error(error?.message ?? "Could not create user.");

  const userId = data.user.id;
  const { error: updErr } = await svc
    .from("profiles")
    .update({
      role,
      ask_alpha_access: askAlpha,
      email,
      first_name,
      last_name,
      phone,
    })
    .eq("id", userId);
  if (updErr) throw new Error(updErr.message);

  const avatar = form.get("avatar");
  if (avatar instanceof File && avatar.size > 0) {
    await uploadAvatar(svc, userId, avatar);
  }

  revalidatePath("/users");
  return {
    user_id: userId,
    message: `${email} created. They can sign in with the password you set.`,
  };
}

// ============================================================================
// Edit profile fields (name, phone) and replace avatar.
// ============================================================================
export async function updateUserProfile(userId: string, form: FormData) {
  const { svc } = await requireSelfAdmin();

  const update: Record<string, unknown> = {};
  const first_name = cleanText(form.get("first_name"));
  const last_name = cleanText(form.get("last_name"));
  const phone = cleanText(form.get("phone"));

  if (first_name !== null || form.has("first_name")) update.first_name = first_name;
  if (last_name !== null || form.has("last_name")) update.last_name = last_name;
  if (phone !== null || form.has("phone")) {
    if (phone && !PHONE_RE.test(phone)) throw new Error("Phone format looks invalid.");
    update.phone = phone;
  }

  if (Object.keys(update).length > 0) {
    const { error } = await svc.from("profiles").update(update).eq("id", userId);
    if (error) throw new Error(error.message);
  }

  const avatar = form.get("avatar");
  if (avatar instanceof File && avatar.size > 0) {
    await uploadAvatar(svc, userId, avatar);
  }

  revalidatePath("/users");
}

// ============================================================================
// Delete a user entirely.
// ============================================================================
export async function deleteUser(userId: string) {
  const { user, svc } = await requireSelfAdmin();
  if (userId === user.id) throw new Error("You cannot delete your own account.");
  const { error } = await svc.auth.admin.deleteUser(userId);
  if (error) throw new Error(error.message);
  revalidatePath("/users");
}
