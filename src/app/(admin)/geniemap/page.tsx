import { ChevronRight, LayoutGrid, List, Search } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/admin/page-header";
import { GeniemapProjectCard, type GeniemapDeveloperLookup } from "@/components/geniemap/geniemap-project-card";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { requireMember } from "@/lib/auth";
import { cn } from "@/lib/utils";

interface PageProps {
  searchParams: Promise<{ q?: string; status?: string; page?: string; view?: string }>;
}

const PAGE_SIZE = 25;

const FILTERS: Array<{ label: string; value: string }> = [
  { label: "All statuses", value: "" },
  { label: "Available", value: "available" },
  { label: "Launch", value: "launch" },
  { label: "Sold out", value: "sold_out" },
];

export default async function GeniemapPage({ searchParams }: PageProps) {
  const { supabase } = await requireMember();
  const { q, status, page, view: rawView } = await searchParams;
  const view = rawView === "card" ? "card" : "list";
  const pageNum = Math.max(1, Number(page ?? 1));
  const from = (pageNum - 1) * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;

  const baseSelect =
    "id, name, country, city, district, min_price, max_price, currency, sale_status, is_published, synced_at";
  const cardExtras = ", cover_image_url, completion_quarter, developer_id";
  const selectCols = view === "card" ? baseSelect + cardExtras : baseSelect;

  let query = supabase
    .from("geniemap_projects")
    .select(selectCols, { count: "exact" })
    .order("synced_at", { ascending: false })
    .range(from, to);
  if (q) query = query.ilike("name", `%${q}%`);
  if (status) query = query.eq("sale_status", status);

  const { data, count } = await query;
  const total = count ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rangeLabel = total === 0 ? "0" : `${from + 1}–${Math.min(from + PAGE_SIZE, total)}`;

  const developers = new Map<number, GeniemapDeveloperLookup>();
  if (view === "card" && data) {
    const ids = Array.from(
      new Set(
        (data as unknown as Array<{ developer_id: number | null }>)
          .map((r) => r.developer_id)
          .filter((x): x is number => x != null),
      ),
    );
    if (ids.length > 0) {
      const { data: devs } = await supabase
        .from("geniemap_developers")
        .select("id, name, logo_url, logo_s3_url")
        .in("id", ids);
      for (const d of devs ?? []) developers.set(d.id, d as GeniemapDeveloperLookup);
    }
  }

  const viewToggleHref = (v: "list" | "card") => ({
    pathname: "/geniemap",
    query: { q, status, view: v, page: pageNum === 1 ? undefined : pageNum },
  });

  return (
    <div className="px-8 py-10">
      <PageHeader
        eyebrow="Portfolio"
        title="GenieMap"
        description={`${total.toLocaleString()} projects — synced from GenieMap, mirrored to our asset library.`}
      />

      <form className="mb-6 flex flex-wrap items-center gap-3" method="get">
        <input type="hidden" name="view" value={view} />
        <label className="relative">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            name="q"
            defaultValue={q ?? ""}
            placeholder="Search by name"
            className="h-10 w-80 rounded-md border border-border bg-card pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </label>
        <div className="flex h-10 items-center rounded-md border border-border bg-card p-0.5">
          <Link href={viewToggleHref("list")} aria-label="List view" className={cn("flex h-9 w-9 items-center justify-center rounded", view === "list" ? "bg-brand-gold-500/15 text-[hsl(var(--brand-gold-600))]" : "text-muted-foreground hover:text-foreground")}>
            <List className="h-4 w-4" />
          </Link>
          <Link href={viewToggleHref("card")} aria-label="Card view" className={cn("flex h-9 w-9 items-center justify-center rounded", view === "card" ? "bg-brand-gold-500/15 text-[hsl(var(--brand-gold-600))]" : "text-muted-foreground hover:text-foreground")}>
            <LayoutGrid className="h-4 w-4" />
          </Link>
        </div>
        <div className="flex items-center gap-1">
          {FILTERS.map((f) => {
            const active = (status ?? "") === f.value;
            return (
              <Link key={f.label} href={{ pathname: "/geniemap", query: { q, status: f.value || undefined, view } }} className={cn("rounded-md px-3 py-1.5 text-sm", active ? "border border-brand-gold-500/60 bg-brand-gold-500/10 text-[hsl(var(--brand-gold-600))]" : "text-muted-foreground hover:text-foreground")}>
                {f.label}
              </Link>
            );
          })}
        </div>
        <div className="ml-auto text-xs text-muted-foreground">
          Showing <span className="text-foreground">{rangeLabel}</span> of <span className="text-foreground">{total.toLocaleString()}</span>
        </div>
      </form>

      {view === "card" ? (
        data && data.length > 0 ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {(data as unknown as Parameters<typeof GeniemapProjectCard>[0]["project"][]).map((p) => (
              <GeniemapProjectCard key={p.id} project={p} developers={developers} />
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-border/70 bg-card p-12 text-center text-sm text-muted-foreground">
            No GenieMap projects yet. Trigger a sync from the Sync page.
          </div>
        )
      ) : (
        <div className="overflow-hidden rounded-lg border border-border/70 bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border/70 text-left [&>th]:px-5 [&>th]:py-3">
                <th className="col-label">Project</th>
                <th className="col-label">Location</th>
                <th className="col-label">Price range</th>
                <th className="col-label">Sale status</th>
                <th className="col-label">Published</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {(data as Array<{
                id: number; name: string; country: string | null; city: string | null; district: string | null;
                min_price: number | null; max_price: number | null; currency: string | null;
                sale_status: string | null; is_published: boolean;
              }> | null)?.map((p) => {
                const priceLabel =
                  p.min_price != null
                    ? `${p.currency ?? "AED"} ${Number(p.min_price).toLocaleString()}${p.max_price ? ` – ${Number(p.max_price).toLocaleString()}` : ""}`
                    : "—";
                const initials = p.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
                return (
                  <tr key={p.id} className="group border-b border-border/60 transition-colors last:border-b-0 hover:bg-muted/40">
                    <td className="px-5 py-4">
                      <Link href={`/geniemap/${p.id}`} className="flex items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-gold-500/15 font-serif text-xs font-medium text-[hsl(var(--brand-gold-600))]">
                          {initials || "—"}
                        </div>
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">{p.name}</div>
                          <div className="text-[11px] text-muted-foreground">ID #{p.id}</div>
                        </div>
                      </Link>
                    </td>
                    <td className="px-5 py-4 text-sm text-muted-foreground">
                      {[p.district, p.city, p.country].filter(Boolean).join(", ") || "—"}
                    </td>
                    <td className="px-5 py-4 tabular-nums text-foreground">{priceLabel}</td>
                    <td className="px-5 py-4">
                      {p.sale_status ? <Badge variant="outline" className="capitalize">{p.sale_status.replaceAll("_", " ")}</Badge> : "—"}
                    </td>
                    <td className="px-5 py-4">
                      {p.is_published ? <StatusBadge tone="live">Live</StatusBadge> : <StatusBadge tone="draft">Draft</StatusBadge>}
                    </td>
                    <td className="px-5 py-4 pr-5 text-right">
                      <Link href={`/geniemap/${p.id}`} className="inline-flex h-6 w-6 items-center justify-center text-muted-foreground group-hover:text-[hsl(var(--brand-gold-600))]" aria-label={`Open ${p.name}`}>
                        <ChevronRight className="h-4 w-4" />
                      </Link>
                    </td>
                  </tr>
                );
              })}
              {(!data || data.length === 0) && (
                <tr>
                  <td colSpan={6} className="p-12 text-center text-sm text-muted-foreground">
                    No GenieMap projects yet. Trigger a sync from the Sync page.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {pageCount > 1 && (
        <div className="mt-6 flex items-center justify-between text-sm">
          <div className="text-xs text-muted-foreground">
            Page <span className="text-foreground">{pageNum}</span> of <span className="text-foreground">{pageCount}</span>
          </div>
          <div className="flex gap-1">
            {Array.from({ length: pageCount }, (_, i) => i + 1).slice(0, 10).map((n) => (
              <Link key={n} href={{ pathname: "/geniemap", query: { q, status, view, page: n } }} className={cn("min-w-9 rounded-md px-3 py-1.5 text-center", n === pageNum ? "border border-brand-gold-500/60 bg-brand-gold-500/10 text-[hsl(var(--brand-gold-600))]" : "text-muted-foreground hover:text-foreground")}>
                {n}
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
