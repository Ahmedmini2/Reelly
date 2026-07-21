import Link from "next/link";
import { notFound } from "next/navigation";
import { AssetRail } from "@/components/projects/asset-rail";
import { AssetThumbs } from "@/components/projects/asset-thumbs";
import { GeniemapResyncButton } from "@/components/geniemap/geniemap-resync-button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireMember } from "@/lib/auth";

interface PageProps {
  params: Promise<{ id: string }>;
}

const PRESIGN_BASE = "/api/geniemap-assets";

export default async function GeniemapDetailPage({ params }: PageProps) {
  const { supabase, role } = await requireMember();
  const { id } = await params;

  const [{ data: project }, { data: assets }] = await Promise.all([
    supabase.from("geniemap_projects").select("*").eq("id", id).maybeSingle(),
    supabase
      .from("geniemap_project_assets")
      .select("id, kind, s3_key, s3_url, status, filename, mime_type")
      .eq("project_id", id)
      .order("kind")
      .order("position"),
  ]);
  if (!project) notFound();

  type DeveloperInfo = { name: string; logo_url: string | null; logo_s3_url: string | null; site: string | null } | null;
  let developer: DeveloperInfo = null;
  if (project.developer_id != null) {
    const { data: dev } = await supabase
      .from("geniemap_developers")
      .select("name, logo_url, logo_s3_url, site")
      .eq("id", project.developer_id)
      .maybeSingle();
    developer = (dev as DeveloperInfo) ?? null;
  }

  const images = (assets ?? []).filter((a) => a.kind === "image");
  const brochures = (assets ?? []).filter((a) => a.kind === "brochure");
  const amenities: Array<{ id?: number; name?: string; code?: string }> = Array.isArray(project.amenities) ? project.amenities : [];
  const propertyTypes: string[] = Array.isArray(project.property_types) ? project.property_types : [];
  const locationParts = [project.district, project.city, project.country].filter(Boolean);

  const priceRange =
    project.min_price != null
      ? `${project.currency ?? "AED"} ${Number(project.min_price).toLocaleString()}${project.max_price ? ` – ${Number(project.max_price).toLocaleString()}` : ""}`
      : "—";

  const facts: Array<[string, React.ReactNode]> = [
    ["Developer", developer?.name ?? "—"],
    ["Seller", project.seller_name ?? "—"],
    ["Location", locationParts.length > 0 ? locationParts.join(" · ") : "—"],
    ["Coordinates", project.lat != null && project.lng != null ? `${project.lat}, ${project.lng}` : "—"],
    ["Price", priceRange],
    ["Size", project.min_size != null ? `${Number(project.min_size).toLocaleString()} – ${Number(project.max_size ?? project.min_size).toLocaleString()} ${project.area_unit ?? ""}` : "—"],
    ["Sale status", project.sale_status ?? "—"],
    ["Handover (quarter)", project.completion_quarter ?? "—"],
    ["Handover (date)", project.completion_date ?? "—"],
    ["Ownership", project.ownership_type ?? "—"],
    ["Service charge", project.service_charge ?? "—"],
    ["NOC fee", project.noc_fee != null ? String(project.noc_fee) : "—"],
    ["Property types", propertyTypes.length > 0 ? propertyTypes.join(", ") : "—"],
  ];

  return (
    <div className="px-8 py-10">
      <div className="mb-4 flex items-center gap-2 text-sm">
        <Link href="/geniemap" className="text-[hsl(var(--brand-gold-600))] hover:underline">GenieMap</Link>
        <span className="text-muted-foreground/50">/</span>
        <span className="text-foreground">{project.name}</span>
      </div>

      <div className="mb-6 flex items-start justify-between gap-6">
        <div className="flex min-w-0 flex-1 items-start gap-5">
          {project.cover_image_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={project.cover_image_url} alt="" className="h-28 w-44 shrink-0 rounded-md border border-border/70 object-cover shadow-sm" />
          )}
          <div className="min-w-0 flex-1">
            {(developer?.name || locationParts.length > 0) && (
              <span className="eyebrow">{[developer?.name, locationParts.slice(-2).join(", ")].filter(Boolean).join(" · ")}</span>
            )}
            <h1 className="page-title mt-3">{project.name}</h1>
            {project.description && (
              <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted-foreground">{project.description}</p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {propertyTypes.map((t) => <Badge key={t} variant="outline">{t}</Badge>)}
              {project.is_published ? <StatusBadge tone="live">Live</StatusBadge> : <StatusBadge tone="draft">Draft</StatusBadge>}
            </div>
          </div>
        </div>
        {role === "admin" && <GeniemapResyncButton projectId={project.id} />}
      </div>
      <hr className="rule-gold" />

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader><CardTitle className="text-lg">Details</CardTitle></CardHeader>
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
            <CardHeader><CardTitle className="text-lg">Gallery ({images.length})</CardTitle></CardHeader>
            <CardContent>
              <AssetThumbs assets={images} empty="No images yet. Run a resync to pull them." presignBase={PRESIGN_BASE} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-lg">Documents ({brochures.length})</CardTitle></CardHeader>
            <CardContent>
              {brochures.length === 0 ? (
                <p className="text-sm text-muted-foreground">No documents yet.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {brochures.map((b) => (
                    <li key={b.id} className="flex items-center justify-between gap-3 rounded-md border border-border/70 p-3">
                      <span className="truncate text-foreground">{b.filename ?? `document #${b.id}`}</span>
                      <div className="flex items-center gap-2">
                        <Badge variant={b.status === "stored" ? "success" : b.status === "failed" ? "destructive" : "secondary"}>{b.status}</Badge>
                        {b.status === "stored" && (
                          <a href={`${PRESIGN_BASE}/${b.id}/open`} target="_blank" rel="noreferrer" className="text-xs text-[hsl(var(--brand-gold-600))] hover:underline">Open</a>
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
              <CardHeader><CardTitle className="text-lg">Amenities ({amenities.length})</CardTitle></CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {amenities.map((a, i) => (
                    <Badge key={a.id ?? i} variant="outline">{a.name ?? String(a.code ?? "—")}</Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-baseline justify-between">
                <span className="col-label">Assets</span>
                <span className="text-xs text-muted-foreground">{assets?.length ?? 0} mirrored</span>
              </div>
            </CardHeader>
            <CardContent>
              <AssetRail assets={images} limit={9} presignBase={PRESIGN_BASE} />
            </CardContent>
          </Card>

          {developer && (
            <Card>
              <CardHeader><span className="col-label">Developer</span></CardHeader>
              <CardContent className="space-y-2 text-sm">
                <div className="flex items-center gap-3">
                  {(developer.logo_url ?? developer.logo_s3_url) && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={(developer.logo_url ?? developer.logo_s3_url)!} alt="" className="h-10 w-10 object-contain" />
                  )}
                  <div className="font-medium text-foreground">{developer.name}</div>
                </div>
                {developer.site && (
                  <a href={developer.site} target="_blank" rel="noreferrer" className="text-xs text-[hsl(var(--brand-gold-600))] hover:underline">{developer.site}</a>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader><CardTitle className="text-lg">Raw payload</CardTitle></CardHeader>
            <CardContent>
              <details>
                <summary className="cursor-pointer text-xs text-muted-foreground">show JSON</summary>
                <pre className="mt-2 max-h-96 overflow-auto rounded-md bg-muted/50 p-3 text-[11px]">{JSON.stringify(project.raw, null, 2)}</pre>
              </details>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
