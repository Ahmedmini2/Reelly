import Link from "next/link";
import { Bell, Plus } from "lucide-react";
import { AdminNav } from "@/components/admin/admin-nav";
import { Breadcrumb } from "@/components/admin/breadcrumb";
import { ThemeToggle } from "@/components/admin/theme-toggle";
import { AskAlpha } from "@/components/ask-alpha/ask-alpha";
import { Wordmark } from "@/components/brand/wordmark";
import { SignOutButton } from "@/components/sign-out-button";
import { requireMember } from "@/lib/auth";
import { presignAvatar } from "@/lib/avatars";
import { HeaderSearch } from "@/components/admin/header-search";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user, role, profile, ask_alpha_access: askAlphaAccess } = await requireMember();
  const avatarUrl = await presignAvatar(profile.avatar_key);

  const nav: Array<{ href: string; label: string; icon: "home" | "building" | "users" | "refresh" | "shield" | "map" }> = [
    { href: "/dashboard", label: "Dashboard", icon: "home" },
    { href: "/projects", label: "Projects", icon: "building" },
    { href: "/geniemap", label: "GenieMap", icon: "map" },
    { href: "/developers", label: "Developers", icon: "users" },
  ];
  if (role === "admin") {
    nav.push({ href: "/sync", label: "Sync", icon: "refresh" });
    nav.push({ href: "/users", label: "Users", icon: "shield" });
  }

  const fullName = [profile.first_name, profile.last_name].filter(Boolean).join(" ");
  const displayName = fullName || user.email?.split("@")[0] || "Member";
  const initials =
    fullName
      .split(/\s+/)
      .map((p) => p[0]?.toUpperCase())
      .filter(Boolean)
      .slice(0, 2)
      .join("") || (user.email ?? "??").slice(0, 2).toUpperCase();

  return (
    <div className="flex min-h-screen bg-background">
      {/* Sidebar — silk green */}
      <aside className="relative hidden w-64 shrink-0 flex-col bg-silk text-brand-cream md:flex">
        <div className="px-6 pt-7 pb-5">
          <Wordmark tone="light" />
        </div>

        <div className="mx-6 hairline" />

        <div className="flex-1 overflow-y-auto px-3 py-6">
          <div className="mb-3 px-4">
            <span className="eyebrow !text-brand-gold-300">Workspace</span>
          </div>
          <AdminNav items={nav} />
        </div>

        <div className="border-t border-brand-green-700/60">
          <div className="px-6 pt-5 pb-3">
            <span className="eyebrow !text-brand-gold-300">Account</span>
          </div>
          <div className="flex items-center gap-3 px-6 pb-4">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-brand-gold-500/40 bg-brand-green-900/40 text-xs font-medium text-brand-gold-300">
              {avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                initials
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm text-brand-cream">{displayName}</div>
              <div className="truncate text-[11px] text-brand-cream/60">{user.email}</div>
            </div>
          </div>
          <div className="px-3 pb-5">
            <SignOutButton />
          </div>
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="flex h-16 items-center justify-between border-b border-border/70 bg-background/80 px-6 backdrop-blur supports-[backdrop-filter]:bg-background/70">
          <nav className="flex items-center gap-2 text-sm">
            <Link href="/dashboard" className="text-muted-foreground hover:text-foreground">
              Allegiance
            </Link>
            <span className="text-muted-foreground/50">/</span>
            <Breadcrumb />
          </nav>

          <div className="flex items-center gap-3">
            <HeaderSearch />

            {askAlphaAccess !== "none" && <AskAlpha variant="pill" />}

            <ThemeToggle />

            <button
              type="button"
              className="flex h-9 w-9 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
            </button>

            <Link
              href="/projects"
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground shadow-sm transition hover:bg-primary/90"
            >
              <Plus className="h-3.5 w-3.5" /> New project
            </Link>
          </div>
        </header>

        <main className="min-w-0 flex-1 overflow-auto">{children}</main>
      </div>
    </div>
  );
}
