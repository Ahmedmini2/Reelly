"use client";

import Link from "next/link";

export interface ProjectMiniCardData {
  id: number;
  name: string;
  country: string | null;
  district: string | null;
  region: string | null;
  status: string | null;
  sale_status: string | null;
  is_published: boolean | null;
  min_price: number | null;
  max_price: number | null;
  currency: string | null;
  completion_quarter: string | null;
  cover_image_url: string | null;
  developer_id: number | null;
  developer_name?: string | null;
  developer_logo_url?: string | null;
}

function formatPriceRange(c: ProjectMiniCardData): string | null {
  if (c.min_price == null) return null;
  const ccy = c.currency ?? "AED";
  const fmt = (n: number) =>
    n >= 1_000_000
      ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 1 : 1).replace(/\.0$/, "")}M`
      : n >= 1_000
        ? `${(n / 1_000).toFixed(0)}K`
        : n.toLocaleString();
  return `${ccy} ${fmt(Number(c.min_price))}${c.max_price ? ` – ${fmt(Number(c.max_price))}` : ""}`;
}

function statusLabel(s: string | null): string | null {
  if (!s) return null;
  return s.replaceAll("_", " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

export function ProjectMiniCard({
  card,
  onNavigate,
}: {
  card: ProjectMiniCardData;
  onNavigate?: () => void;
}) {
  const location = [card.district, card.region, card.country].filter(Boolean).join(", ");
  const price = formatPriceRange(card);
  const initials =
    card.name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "—";

  return (
    <Link
      href={`/projects/${card.id}`}
      onClick={onNavigate}
      className="group block overflow-hidden rounded-lg border border-border/70 bg-card transition-all hover:border-brand-gold-500/60 hover:shadow-[0_1px_0_0_hsl(var(--border)/0.6),0_8px_24px_-18px_hsl(var(--brand-gold-500)/0.5)]"
    >
      <div className="relative aspect-[16/9] w-full overflow-hidden bg-muted/40">
        {card.cover_image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={card.cover_image_url}
            alt={card.name}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center font-serif text-2xl text-muted-foreground/40">
            {initials}
          </div>
        )}
        <div className="absolute left-2 top-2 flex flex-wrap gap-1">
          {statusLabel(card.sale_status) && (
            <span className="rounded-full bg-background/90 px-2 py-0.5 text-[10px] font-medium text-foreground shadow-sm backdrop-blur">
              {statusLabel(card.sale_status)}
            </span>
          )}
          {card.completion_quarter && (
            <span className="rounded-full bg-background/90 px-2 py-0.5 text-[10px] font-medium text-foreground shadow-sm backdrop-blur">
              {card.completion_quarter}
            </span>
          )}
          {card.is_published === false && (
            <span className="rounded-full bg-amber-500/90 px-2 py-0.5 text-[10px] font-medium text-white shadow-sm backdrop-blur">
              Draft
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-col p-3">
        <div className="flex items-start gap-2">
          {card.developer_logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={card.developer_logo_url}
              alt=""
              className="mt-0.5 h-7 w-7 shrink-0 rounded border border-border/70 bg-card object-contain p-0.5"
            />
          ) : (
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded border border-border/70 bg-card font-serif text-[10px] text-[hsl(var(--brand-gold-600))]">
              {initials}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate font-serif text-sm font-medium leading-tight text-foreground">
              {card.name}
            </div>
            <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {[location || null, card.developer_name].filter(Boolean).join(" · ") ||
                `ID ${card.id}`}
            </div>
          </div>
        </div>

        <div className="mt-2 flex items-end justify-between gap-2">
          <div>
            <div className="text-[9px] uppercase tracking-wide text-muted-foreground">
              Price from
            </div>
            <div className="numeric text-sm tabular-nums text-foreground">{price ?? "—"}</div>
          </div>
          <div className="text-right">
            <div className="text-[9px] uppercase tracking-wide text-muted-foreground">Status</div>
            <div className="text-xs capitalize text-foreground">
              {statusLabel(card.status) ?? "—"}
            </div>
          </div>
        </div>
      </div>
    </Link>
  );
}
