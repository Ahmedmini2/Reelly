#!/usr/bin/env node
/**
 * Create (or update) a Supabase auth user and promote them to admin.
 *
 * Usage:
 *   node scripts/create-admin.mjs <email> <password>
 *
 * Requires in .env.local:
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 */
import { readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

// Load .env.local
try {
  const env = await readFile(".env.local", "utf8");
  for (const line of env.split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch {
  console.error("Could not read .env.local — make sure it exists in the project root.");
  process.exit(1);
}

const [, , email, password] = process.argv;
if (!email || !password) {
  console.error("Usage: node scripts/create-admin.mjs <email> <password>");
  process.exit(1);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

// Try to find existing user first
const { data: list } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
const existing = list?.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());

let userId;
if (existing) {
  console.log(`User already exists (id=${existing.id}), updating password…`);
  const { error } = await supabase.auth.admin.updateUserById(existing.id, {
    password,
    email_confirm: true,
  });
  if (error) { console.error(error); process.exit(1); }
  userId = existing.id;
} else {
  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) { console.error(error); process.exit(1); }
  userId = data.user.id;
  console.log(`Created user id=${userId}`);
}

// Promote to admin (profiles row was auto-created by the trigger)
const { error: upErr } = await supabase
  .from("profiles")
  .update({ role: "admin" })
  .eq("id", userId);
if (upErr) { console.error(upErr); process.exit(1); }

console.log(`OK — ${email} is now admin`);
