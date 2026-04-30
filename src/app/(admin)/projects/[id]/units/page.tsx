import { LayoutGrid, List } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/admin/page-header";
import { UnitCard } from "@/components/projects/unit-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireMember } from "@/lib/auth";
import { cn } from "@/lib/utils";

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string; q?: string; status?: string }>;
}

export default async function ProjectUnitsPage({ params, searchParams }: PageProps) {
  const { supabase } = await requireMember();
  const { id } = await params;
  const { view: rawView, q, status } = await searchParams;
  const view = rawView === "list" ? "list" : "card";

  const { data: project } = await supabase
    .from("projects")
    .select("id, name")
    .eq("id", id)
    .maybeSingle();
  if (!project) notFound();

  let query = supabase
    .from("project_units")
    .select(
      "id, unit_number, unit_type, layout_name, layout_type, bedrooms, bathrooms, floor, view, size, size_from, area_unit, price, price_from, price_per_area, currency, status, plan_image_url",
    )
    .eq("project_id", id);

  if (q) {
    query = query.or(
      `unit_number.ilike.%${q}%,unit_type.ilike.%${q}%,layout_name.ilike.%${q}%`,
    );
  }
  if (status) query = query.eq("status", status);

  const { data: units } = await query.order("unit_number", { ascending: true });

  const total = units?.length ?? 0;

  // Gather available statuses from the full set for filter chips
  const { data: allStatuses } = await supabase
    .from("project_units")
    .select("status")
    .eq("project_id", id);
  const statusSet = Array.from(
    new Set((allStatuses ?? []).map((r) => r.status).filter(Boolean)),
  ) as string[];

  const viewHref = (v: "list" | "card") => ({
    pathname: `/projects/${project.id}/units`,
    query: { view: v, q, status },
  });

  return (
    <div className="px-8 py-10">
      {/* Breadcrumb */}
      <div className="mb-4 flex items-center gap-2 text-sm">
        <Link href="/projects" className="text-[hsl(var(--brand-gold-600))] hover:underline">
          Projects
        </Link>
        <span className="text-muted-foreground/50">/</span>
        <Link
          href={`/projects/${project.id}`}
          className="text-[hsl(var(--brand-gold-600))] hover:underline"
        >
          {project.name}
        </Link>
        <span className="text-muted-foreground/50">/</span>
        <span className="text-foreground">Units</span>
      </div>

      <PageHeader
        eyebrow={project.name}
        title="Units"
        description={`${total.toLocaleString()} ${total === 1 ? "unit" : "units"} across this mandate.`}
        actions={
          <Link href={`/projects/${project.id}`}>
            <Button variant="outline">Back to project</Button>
          </Link>
        }
      />

      {/* Controls */}
      <form className="mb-6 flex flex-wrap items-center gap-3" method="get">
        <input type="hidden" name="view" value={view} />
        <input
          type="search"
          name="q"
          defaultValue={q ?? ""}
          placeholder="Search unit, layout, type…"
          className="h-10 w-72 rounded-md border border-border bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        />

        {/* View toggle */}
        <div className="flex h-10 items-center rounded-md border border-border bg-card p-0.5">
          <Link
            href={viewHref("list")}
            aria-label="List view"
            aria-pressed={view === "list"}
            className={cn(
              "flex h-9 w-9 items-center justify-center rounded transition-colors",
              view === "list"
                ? "bg-brand-gold-500/15 text-[hsl(var(--brand-gold-600))]"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <List className="h-4 w-4" />
          </Link>
          <Link
            href={viewHref("card")}
            aria-label="Card view"
            aria-pressed={view === "card"}
            className={cn(
              "flex h-9 w-9 items-center justify-center rounded transition-colors",
              view === "card"
                ? "bg-brand-gold-500/15 text-[hsl(var(--brand-gold-600))]"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <LayoutGrid className="h-4 w-4" />
          </Link>
        </div>

        {statusSet.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <Link
              href={{
                pathname: `/projects/${project.id}/units`,
                query: { view, q },
              }}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm transition-colors",
                !status
                  ? "border border-brand-gold-500/60 bg-brand-gold-500/10 text-[hsl(var(--brand-gold-600))]"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              All
            </Link>
            {statusSet.map((s) => (
              <Link
                key={s}
                href={{
                  pathname: `/projects/${project.id}/units`,
                  query: { view, q, status: s },
                }}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm capitalize transition-colors",
                  status === s
                    ? "border border-brand-gold-500/60 bg-brand-gold-500/10 text-[hsl(var(--brand-gold-600))]"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {s.replaceAll("_", " ")}
              </Link>
            ))}
          </div>
        )}

        <div className="ml-auto text-xs text-muted-foreground">
          <span className="text-foreground">{total.toLocaleString()}</span>{" "}
          {total === 1 ? "unit" : "units"}
        </div>
      </form>

      {total === 0 ? (
        <div className="rounded-lg border border-border/70 bg-card p-12 text-center text-sm text-muted-foreground">
          No units match these filters.
        </div>
      ) : view === "card" ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {units!.map((u) => (
            <UnitCard key={u.id} unit={u} />
          ))}
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border/70 bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border/70 text-left [&>th]:px-4 [&>th]:py-3">
                <th className="col-label">Unit</th>
                <th className="col-label">Layout</th>
                <th className="col-label">BR</th>
                <th className="col-label">BA</th>
                <th className="col-label">Floor</th>
                <th className="col-label">Size</th>
                <th className="col-label text-right">Price</th>
                <th className="col-label text-right">AED / sqft</th>
                <th className="col-label">Status</th>
              </tr>
            </thead>
            <tbody>
              {units!.map((u) => {
                const size = u.size ?? u.size_from;
                const price = u.price ?? u.price_from;
                return (
                  <tr
                    key={u.id}
                    className="border-b border-border/60 transition-colors last:border-b-0 hover:bg-muted/40"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        {u.plan_image_url && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={u.plan_image_url}
                            alt=""
                            className="h-10 w-10 shrink-0 rounded border border-border/70 bg-muted/40 object-contain"
                          />
                        )}
                        <div className="font-medium text-foreground">
                          {u.unit_number ?? u.unit_type ?? "—"}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {u.layout_name ?? u.layout_type ?? "—"}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {u.bedrooms != null
                        ? u.bedrooms === 0
                          ? "Studio"
                          : u.bedrooms
                        : "—"}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{u.bathrooms ?? "—"}</td>
                    <td className="px-4 py-3 tabular-nums">{u.floor ?? "—"}</td>
                    <td className="px-4 py-3 tabular-nums text-muted-foreground">
                      {size != null ? `${Number(size).toFixed(0)} ${u.area_unit ?? "sqft"}` : "—"}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-foreground">
                      {price != null
                        ? `${u.currency ?? "AED"} ${Number(price).toLocaleString()}`
                        : "—"}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                      {u.price_per_area != null
                        ? Number(u.price_per_area).toLocaleString()
                        : "—"}
                    </td>
                    <td className="px-4 py-3">
                      {u.status ? (
                        <Badge variant="outline" className="capitalize">
                          {u.status.replaceAll("_", " ")}
                        </Badge>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
