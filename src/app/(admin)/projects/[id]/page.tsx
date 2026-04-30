import Link from "next/link";
import { notFound } from "next/navigation";
import { AssetRail } from "@/components/projects/asset-rail";
import { AssetThumbs } from "@/components/projects/asset-thumbs";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ProjectEditForm } from "@/components/projects/project-edit-form";
import { ResyncButton } from "@/components/projects/resync-button";
import { requireMember } from "@/lib/auth";

interface PageProps {
  params: Promise<{ id: string }>;
}

type Raw = Record<string, unknown>;
function arr(v: unknown): Raw[] {
  return Array.isArray(v) ? (v as Raw[]) : [];
}
function asStr(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}
function asNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function asUrl(v: unknown): string | null {
  if (!v || typeof v !== "object") return null;
  const o = v as { url?: unknown };
  return typeof o.url === "string" ? o.url : null;
}

/** Italicise the last word of the title for an editorial accent (e.g., "Palm Beach Residences"). */
function splitTitleAccent(name: string): { head: string; tail: string } {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return { head: "", tail: name };
  return { head: parts.slice(0, -1).join(" "), tail: parts[parts.length - 1] };
}

function formatAED(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 1 : 1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return n.toLocaleString();
}

export default async function ProjectDetailPage({ params }: PageProps) {
  const { supabase, role } = await requireMember();
  const { id } = await params;

  const [{ data: project }, { data: units }, { data: assets }] = await Promise.all([
    supabase.from("projects").select("*").eq("id", id).maybeSingle(),
    supabase.from("project_units").select("*").eq("project_id", id),
    supabase
      .from("project_assets")
      .select("id, kind, s3_key, s3_url, status, filename, mime_type")
      .eq("project_id", id)
      .order("kind")
      .order("position"),
  ]);
  if (!project) notFound();

  const raw = (project.raw ?? {}) as Raw;

  const images = (assets ?? []).filter((a) => a.kind === "image");
  const floorPlans = (assets ?? []).filter((a) => a.kind === "floor_plan");
  const brochures = (assets ?? []).filter((a) => a.kind === "brochure");
  const others = (assets ?? []).filter((a) => a.kind === "other");

  const developerName =
    typeof raw.developer === "string"
      ? raw.developer
      : raw.developer && typeof raw.developer === "object" && "name" in raw.developer
        ? String((raw.developer as { name: unknown }).name)
        : null;

  const locationParts = [project.district, project.sector, project.city, project.region, project.country].filter(Boolean);
  const videoReviews = arr(raw.video_reviews);
  const amenities = arr(raw.project_amenities);
  const mapPoints = arr(raw.project_map_points);
  const typicalUnits = arr(raw.typical_units);
  const paymentPlans = arr(raw.payment_plans);
  const buildings = arr(raw.buildings);
  const parkings = arr(raw.parkings);
  const propertyTypes: string[] = Array.isArray(project.property_types) ? project.property_types : [];

  const { head: titleHead, tail: titleTail } = splitTitleAccent(project.name);
  const eyebrowParts = [developerName, locationParts.slice(-2).join(", ")].filter(Boolean);

  const priceRange =
    project.min_price != null
      ? `${project.currency ?? "AED"} ${formatAED(Number(project.min_price))}${
          project.max_price ? ` – ${formatAED(Number(project.max_price))}` : ""
        }`
      : "—";

  const unitTypesLabel =
    typicalUnits.length > 0
      ? Array.from(
          new Set(
            typicalUnits
              .map((u) => asNum(u.bedrooms))
              .filter((n): n is number => n != null)
              .sort((a, b) => a - b)
              .map((n) => (n === 0 ? "Studio" : `${n} BR`)),
          ),
        ).join(" · ")
      : propertyTypes.join(" · ") || "—";

  const handover =
    project.completion_quarter ??
    (project.completion_datetime
      ? new Date(project.completion_datetime).toISOString().slice(0, 7)
      : project.completion_date ?? "—");

  const lastSyncLabel = project.synced_at
    ? new Date(project.synced_at).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

  const metadataStrip: Array<[string, React.ReactNode]> = [
    ["Price range", <span className="numeric text-xl text-foreground" key="p">{priceRange}</span>],
    ["Unit types", <span className="numeric text-xl text-foreground" key="u">{unitTypesLabel}</span>],
    [
      "Status",
      <span key="s" className="numeric text-xl capitalize text-foreground">
        {(project.status ?? "—").replaceAll("_", " ")}
      </span>,
    ],
    ["Handover", <span className="numeric text-xl text-foreground" key="h">{handover}</span>],
    ["Last sync", <span className="numeric text-xl text-foreground" key="l">{lastSyncLabel}</span>],
  ];

  const facts: Array<[string, React.ReactNode]> = [
    ["Developer", developerName ?? "—"],
    ["Property types", propertyTypes.length > 0 ? propertyTypes.join(", ") : "—"],
    ["Location", locationParts.length > 0 ? locationParts.join(" · ") : "—"],
    ["Coordinates", project.lat != null && project.lng != null ? `${project.lat}, ${project.lng}` : "—"],
    [
      "Price",
      project.min_price != null
        ? `${project.currency ?? ""} ${Number(project.min_price).toLocaleString()}${
            project.max_price ? ` – ${Number(project.max_price).toLocaleString()}` : ""
          }`
        : "—",
    ],
    [
      "Size",
      project.min_size != null
        ? `${Number(project.min_size).toLocaleString()} – ${Number(project.max_size ?? project.min_size).toLocaleString()} ${project.area_unit ?? ""}`
        : "—",
    ],
    ["Completion (quarter)", project.completion_quarter ?? "—"],
    [
      "Completion (date)",
      project.completion_datetime
        ? new Date(project.completion_datetime).toISOString().slice(0, 10)
        : project.completion_date ?? "—",
    ],
    [
      "Construction",
      [project.construction_start_date, project.construction_end_date].filter(Boolean).join(" → ") || "—",
    ],
    ["Readiness", project.readiness_progress != null ? `${Number(project.readiness_progress).toFixed(1)}%` : "—"],
    ["Buildings / units", `${project.building_count ?? 0} buildings · ${project.units_count ?? 0} units`],
    ["Escrow number", project.escrow_number ?? "—"],
    ["Service charge", project.service_charge ?? "—"],
    ["Furnishing", project.furnishing ?? "—"],
    ["Post-handover payment", project.post_handover ? "yes" : "no"],
    ["Deposit", project.deposit_description ?? "—"],
    ["Managing company", project.managing_company ?? "—"],
    ["Brand", project.brand ?? "—"],
    ["Partner project", project.is_partner_project ? "yes" : "no"],
    [
      "Last synced from Reelly",
      project.reelly_updated_at
        ? new Date(project.reelly_updated_at).toISOString().slice(0, 16).replace("T", " ")
        : "—",
    ],
  ];

  return (
    <div className="px-8 py-10">
      {/* Local breadcrumb (project name) */}
      <div className="mb-4 flex items-center gap-2 text-sm">
        <Link href="/projects" className="text-[hsl(var(--brand-gold-600))] hover:underline">
          Projects
        </Link>
        <span className="text-muted-foreground/50">/</span>
        <span className="text-foreground">{project.name}</span>
      </div>

      {/* Editorial header */}
      <div className="mb-6">
        <div className="flex items-start justify-between gap-6">
          <div className="flex min-w-0 flex-1 items-start gap-5">
            {project.cover_image_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={project.cover_image_url}
                alt=""
                className="h-28 w-44 shrink-0 rounded-md border border-border/70 object-cover shadow-sm"
              />
            )}
            <div className="min-w-0 flex-1">
              {eyebrowParts.length > 0 && (
                <span className="eyebrow">{eyebrowParts.join(" · ")}</span>
              )}
              <h1 className="page-title mt-3">
                {titleHead && <>{titleHead} </>}
                <em className="font-normal italic text-foreground">{titleTail}</em>
              </h1>
              {project.short_description && (
                <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted-foreground">
                  {project.short_description}
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {propertyTypes.map((t) => (
                  <Badge key={t} variant="outline">
                    {t}
                  </Badge>
                ))}
                {!project.is_published ? (
                  <StatusBadge tone="draft">Draft</StatusBadge>
                ) : (
                  <StatusBadge tone="live">Live</StatusBadge>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {role === "admin" && <ResyncButton projectId={project.id} />}
            {role === "admin" && (
              <Link href={`/projects/${project.id}/assets`}>
                <Button variant="outline">Preview</Button>
              </Link>
            )}
            {role === "admin" && <Button>Publish changes</Button>}
          </div>
        </div>
        <hr className="rule-gold" />
      </div>

      {/* Metadata strip */}
      <div className="mb-8 grid grid-cols-2 gap-x-6 gap-y-5 border-b border-border/60 pb-6 md:grid-cols-5">
        {metadataStrip.map(([label, value]) => (
          <div key={label}>
            <div className="col-label">{label}</div>
            <div className="mt-1">{value}</div>
          </div>
        ))}
      </div>

      {/* Body: two-column editorial layout */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {role === "admin" && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Overview</CardTitle>
              </CardHeader>
              <CardContent>
                <ProjectEditForm project={project} />
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <div className="flex items-baseline justify-between">
                <CardTitle className="text-lg">Details</CardTitle>
                <span className="col-label">Synced fields</span>
              </div>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
                {facts.map(([k, v]) => (
                  <div key={k}>
                    <dt className="col-label">{k}</dt>
                    <dd className="mt-1 text-foreground">{v}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Gallery ({images.length})</CardTitle>
            </CardHeader>
            <CardContent>
              <AssetThumbs assets={images} empty="No images yet. Run a resync to pull them." />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Floor plans ({floorPlans.length})</CardTitle>
            </CardHeader>
            <CardContent>
              <AssetThumbs assets={floorPlans} empty="No floor plans yet." />
            </CardContent>
          </Card>

          {typicalUnits.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Typical units ({typicalUnits.length})</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {typicalUnits.map((tu, i) => {
                    const bedrooms = asNum(tu.bedrooms);
                    const fromSqft = asNum(tu.from_size_sqft);
                    const toSqft = asNum(tu.to_size_sqft);
                    const fromAed = asNum(tu.from_price_aed);
                    const toAed = asNum(tu.to_price_aed);
                    const layouts = arr(tu.layout);
                    const firstImg = layouts.length > 0 ? asUrl(layouts[0].image) : null;
                    return (
                      <div key={i} className="overflow-hidden rounded-md border border-border/70">
                        <div className="flex aspect-square items-center justify-center bg-muted/40">
                          {firstImg ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={firstImg} alt="" className="h-full w-full object-contain" />
                          ) : (
                            <span className="text-xs text-muted-foreground">no image</span>
                          )}
                        </div>
                        <div className="space-y-1 p-3 text-xs">
                          <div className="font-medium text-foreground">
                            {bedrooms != null ? (bedrooms === 0 ? "Studio" : `${bedrooms} BR`) : "Typical"}
                          </div>
                          {fromSqft != null && (
                            <div className="text-muted-foreground">
                              {fromSqft === toSqft ? fromSqft : `${fromSqft} – ${toSqft}`} sqft
                            </div>
                          )}
                          {fromAed != null && (
                            <div className="text-foreground">
                              AED {fromAed === toAed ? fromAed.toLocaleString() : `${fromAed.toLocaleString()}+`}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}

          {paymentPlans.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Payment plans ({paymentPlans.length})</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {paymentPlans.map((pp, i) => {
                    const steps = arr(pp.steps);
                    const name = asStr(pp.name) ?? `Plan #${i + 1}`;
                    return (
                      <div key={i} className="rounded-md border border-border/70 p-4">
                        <div className="mb-2 flex items-center justify-between">
                          <div className="font-serif text-base font-medium text-foreground">{name}</div>
                          <div className="text-xs text-muted-foreground">
                            {pp.is_handover ? "handover" : "pre-handover"}
                            {asNum(pp.duration_months) ? ` · ${pp.duration_months} months` : ""}
                          </div>
                        </div>
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-border/60 text-left">
                              <th className="col-label py-2">Stage</th>
                              <th className="col-label py-2">Step</th>
                              <th className="col-label py-2 text-right">%</th>
                            </tr>
                          </thead>
                          <tbody>
                            {steps.map((s, j) => (
                              <tr key={j} className="border-b border-border/40 last:border-b-0">
                                <td className="py-2 text-muted-foreground">{asStr(s.stage_type) ?? "—"}</td>
                                <td className="py-2 text-foreground">{asStr(s.name) ?? "—"}</td>
                                <td className="py-2 text-right font-medium text-foreground tabular-nums">
                                  {asNum(s.percentage) ?? "—"}%
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Brochures ({brochures.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {brochures.length === 0 ? (
                <p className="text-sm text-muted-foreground">No brochures yet.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {brochures.map((b) => (
                    <li
                      key={b.id}
                      className="flex items-center justify-between gap-3 rounded-md border border-border/70 p-3"
                    >
                      <span className="truncate text-foreground">{b.filename ?? `brochure #${b.id}`}</span>
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={
                            b.status === "stored" ? "success" : b.status === "failed" ? "destructive" : "secondary"
                          }
                        >
                          {b.status}
                        </Badge>
                        {b.status === "stored" && (
                          <a
                            href={`/api/assets/${b.id}/open`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs text-[hsl(var(--brand-gold-600))] hover:underline"
                          >
                            Open
                          </a>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {amenities.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Amenities ({amenities.length})</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {amenities.map((a, i) => {
                    const nested = (a.amenity ?? a) as Raw;
                    const iconUrl = asUrl(nested.icon);
                    const name = asStr(nested.name) ?? "—";
                    return (
                      <div
                        key={i}
                        className="flex flex-col items-center gap-2 rounded-md border border-border/70 p-3 text-center"
                      >
                        {iconUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={iconUrl} alt="" className="h-10 w-10 object-contain" />
                        ) : (
                          <div className="h-10 w-10 rounded bg-muted" />
                        )}
                        <div className="text-xs text-foreground">{name}</div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}

          {buildings.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Buildings ({buildings.length})</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {buildings.map((b, i) => {
                    const cover = asUrl(b.cover_image);
                    return (
                      <div key={i} className="flex items-start gap-3 rounded-md border border-border/70 p-3">
                        {cover && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={cover} alt="" className="h-16 w-20 rounded object-cover" />
                        )}
                        <div className="flex-1 text-sm">
                          <div className="font-medium text-foreground">
                            {asStr(b.name) ?? `Building #${asNum(b.id)}`}
                          </div>
                          {asStr(b.description) && (
                            <div className="text-xs text-muted-foreground">{asStr(b.description)}</div>
                          )}
                          <div className="mt-1 flex gap-2 text-xs text-muted-foreground">
                            {asStr(b.escrow) && <span>escrow {b.escrow as string}</span>}
                            {asNum(b.floors_count) != null && <span>· {asNum(b.floors_count)} floors</span>}
                            {asStr(b.building_type) && <span>· {b.building_type as string}</span>}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}

          {parkings.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Parking allocation</CardTitle>
              </CardHeader>
              <CardContent>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border/60 text-left">
                      <th className="col-label py-2">Type</th>
                      <th className="col-label py-2">Bedrooms</th>
                      <th className="col-label py-2">Spaces</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parkings.map((p, i) => (
                      <tr key={i} className="border-b border-border/40 last:border-b-0">
                        <td className="py-2 text-foreground">{asStr(p.unit_type) ?? "—"}</td>
                        <td className="py-2 tabular-nums">{asNum(p.unit_bedrooms) ?? "—"}</td>
                        <td className="py-2 tabular-nums">{asNum(p.parking_space) ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}

          {mapPoints.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Nearby ({mapPoints.length})</CardTitle>
              </CardHeader>
              <CardContent>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border/60 text-left">
                      <th className="col-label py-2">Point</th>
                      <th className="col-label py-2">Distance</th>
                      <th className="col-label py-2">Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mapPoints.map((mp, i) => (
                      <tr key={i} className="border-b border-border/40 last:border-b-0">
                        <td className="py-2 text-foreground">{asStr(mp.map_point_name) ?? "—"}</td>
                        <td className="py-2 text-muted-foreground">
                          {asNum(mp.distance) != null ? `${mp.distance} km` : "—"}
                        </td>
                        <td className="py-2 text-muted-foreground">
                          {asNum(mp.time) != null ? `${mp.time} min` : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}

          {others.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Other files ({others.length})</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm">
                  {others.map((o) => (
                    <li
                      key={o.id}
                      className="flex items-center justify-between gap-3 rounded-md border border-border/70 p-3"
                    >
                      <span className="truncate text-foreground">{o.filename ?? `file #${o.id}`}</span>
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={
                            o.status === "stored" ? "success" : o.status === "failed" ? "destructive" : "secondary"
                          }
                        >
                          {o.status}
                        </Badge>
                        {o.status === "stored" && (
                          <a
                            href={`/api/assets/${o.id}/open`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs text-[hsl(var(--brand-gold-600))] hover:underline"
                          >
                            Open
                          </a>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {videoReviews.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Video reviews ({videoReviews.length})</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-1 text-sm">
                  {videoReviews.map((v, i) => {
                    const url = typeof v === "string" ? v : asStr((v as Raw).url);
                    return (
                      <li key={i}>
                        {url ? (
                          <a
                            className="text-[hsl(var(--brand-gold-600))] hover:underline"
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {url}
                          </a>
                        ) : (
                          <span className="text-muted-foreground">{JSON.stringify(v)}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>
          )}

          {project.description && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Long description</CardTitle>
              </CardHeader>
              <CardContent>
                <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-muted-foreground">
                  {project.description}
                </pre>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Right rail */}
        <div className="space-y-6">
          {/* Assets preview grid (matches "Assets · 38 mirrored" rail) */}
          <Card>
            <CardHeader>
              <div className="flex items-baseline justify-between">
                <span className="col-label">Assets</span>
                <span className="text-xs text-muted-foreground">
                  {assets?.length ?? 0} mirrored
                </span>
              </div>
            </CardHeader>
            <CardContent>
              <AssetRail assets={images} limit={9} />
              <Link
                href={`/projects/${project.id}/assets`}
                className="mt-4 inline-block text-xs text-[hsl(var(--brand-gold-600))] hover:underline"
              >
                Manage all assets →
              </Link>
            </CardContent>
          </Card>

          {/* Publishing card */}
          <Card>
            <CardHeader>
              <span className="col-label">Publishing</span>
            </CardHeader>
            <CardContent className="text-sm">
              <div className="flex items-center gap-2">
                {project.is_published ? (
                  <StatusBadge tone="live">Live</StatusBadge>
                ) : (
                  <StatusBadge tone="draft">Draft</StatusBadge>
                )}
                {project.synced_at && (
                  <span className="text-xs text-muted-foreground">
                    since{" "}
                    <span suppressHydrationWarning>
                      {new Date(project.synced_at).toLocaleDateString([], {
                        month: "short",
                        day: "numeric",
                      })}
                    </span>
                  </span>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-3">
                <CardTitle className="text-lg">Units ({units?.length ?? 0})</CardTitle>
                {units && units.length > 0 && (
                  <Link href={`/projects/${project.id}/units`}>
                    <Button variant="outline" size="sm">
                      View all
                    </Button>
                  </Link>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {units && units.length > 0 ? (
                <div className="max-h-[700px] overflow-auto">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-card">
                      <tr className="border-b border-border/70 text-left [&>th]:px-2 [&>th]:py-2">
                        <th className="col-label">Unit</th>
                        <th className="col-label">Layout</th>
                        <th className="col-label">BR</th>
                        <th className="col-label">Floor</th>
                        <th className="col-label">Size</th>
                        <th className="col-label">Price</th>
                        <th className="col-label">AED/sqft</th>
                        <th className="col-label">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {units.map((u) => {
                        const size = u.size ?? u.size_from;
                        return (
                          <tr key={u.id} className="border-b border-border/40 last:border-b-0">
                            <td className="px-2 py-2 font-medium text-foreground">
                              {u.unit_number ?? u.unit_type ?? "—"}
                            </td>
                            <td className="px-2 py-2">
                              <div className="flex items-center gap-2">
                                {u.plan_image_url && (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={u.plan_image_url}
                                    alt=""
                                    className="h-10 w-10 rounded border border-border/70 object-contain"
                                  />
                                )}
                                <div>
                                  <div className="text-foreground">
                                    {u.layout_name ?? u.layout_type ?? "—"}
                                  </div>
                                  {u.unit_type && (
                                    <div className="text-[10px] text-muted-foreground">{u.unit_type}</div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="px-2 py-2 tabular-nums">{u.bedrooms ?? "—"}</td>
                            <td className="px-2 py-2 tabular-nums">{u.floor ?? "—"}</td>
                            <td className="px-2 py-2 tabular-nums text-muted-foreground">
                              {size != null ? Number(size).toFixed(0) : "—"}
                            </td>
                            <td className="px-2 py-2 tabular-nums">
                              {u.price != null ? Number(u.price).toLocaleString() : "—"}
                            </td>
                            <td className="px-2 py-2 tabular-nums text-muted-foreground">
                              {u.price_per_area != null ? Number(u.price_per_area).toLocaleString() : "—"}
                            </td>
                            <td className="px-2 py-2">
                              {u.status ? <Badge variant="outline">{u.status}</Badge> : "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">No units synced.</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Raw payload</CardTitle>
            </CardHeader>
            <CardContent>
              <details>
                <summary className="cursor-pointer text-xs text-muted-foreground">show JSON</summary>
                <pre className="mt-2 max-h-96 overflow-auto rounded-md bg-muted/50 p-3 text-[11px]">
                  {JSON.stringify(project.raw, null, 2)}
                </pre>
              </details>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
