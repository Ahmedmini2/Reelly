"use client";

import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

export function SignOutButton() {
  const router = useRouter();
  async function handle() {
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }
  return (
    <button
      type="button"
      onClick={handle}
      className="flex w-full items-center gap-3 rounded-md px-4 py-2 text-sm text-brand-cream/70 transition-colors hover:text-brand-cream"
    >
      <LogOut className="h-4 w-4 text-brand-cream/60" />
      Sign out
    </button>
  );
}
