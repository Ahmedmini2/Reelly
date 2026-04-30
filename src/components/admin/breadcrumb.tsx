"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const labels: Record<string, string> = {
  dashboard: "Dashboard",
  projects: "Projects",
  developers: "Developers",
  sync: "Sync",
  assets: "Assets",
};

export function Breadcrumb() {
  const pathname = usePathname() ?? "/";
  const parts = pathname.split("/").filter(Boolean);

  if (parts.length === 0) return null;

  const crumbs = parts.map((segment, i) => {
    const href = "/" + parts.slice(0, i + 1).join("/");
    const label = labels[segment] ?? decodeURIComponent(segment);
    const isLast = i === parts.length - 1;
    return { href, label, isLast };
  });

  return (
    <div className="flex items-center gap-2 text-sm">
      {crumbs.map((c, i) => (
        <span key={c.href} className="flex items-center gap-2">
          {i > 0 && <span className="text-muted-foreground/50">/</span>}
          {c.isLast ? (
            <span className="text-foreground">{c.label}</span>
          ) : (
            <Link href={c.href} className="text-muted-foreground hover:text-foreground">
              {c.label}
            </Link>
          )}
        </span>
      ))}
    </div>
  );
}
