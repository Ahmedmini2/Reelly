"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, Home, Map, RefreshCw, Shield, Users, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type IconKey = "home" | "building" | "users" | "refresh" | "shield" | "map";

const icons: Record<IconKey, LucideIcon> = {
  home: Home,
  building: Building2,
  users: Users,
  refresh: RefreshCw,
  shield: Shield,
  map: Map,
};

interface NavItem {
  href: string;
  label: string;
  icon: IconKey;
}

export function AdminNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();

  return (
    <nav className="space-y-0.5">
      {items.map((item) => {
        const Icon = icons[item.icon];
        const active = pathname === item.href || pathname?.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              "group relative flex items-center gap-3 rounded-md px-4 py-2 text-sm transition-colors",
              active
                ? "text-brand-cream"
                : "text-brand-cream/70 hover:text-brand-cream",
            )}
          >
            {active && (
              <span
                aria-hidden
                className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-brand-gold-500"
              />
            )}
            <Icon
              className={cn(
                "h-4 w-4 shrink-0 transition-colors",
                active ? "text-brand-gold-300" : "text-brand-cream/60 group-hover:text-brand-cream",
              )}
            />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
