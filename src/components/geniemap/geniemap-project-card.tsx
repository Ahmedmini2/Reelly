import Link from "next/link";

interface GeniemapCardData {
  id: number;
  name: string;
  country: string | null;
  city: string | null;
  district: string | null;
  min_price: number | null;
  max_price: number | null;
  currency: string | null;
  sale_status: string | null;
  is_published: boolean;
  cover_image_url: string | null;
  completion_quarter: string | null;
  developer_id: number | null;
}

export interface GeniemapDeveloperLookup {
  id: number;
  name: string;
  logo_url: string | null;
  logo_s3_url: string | null;
}

export function GeniemapProjectCard({
  project,
  developers,
}: {
  project: GeniemapCardData;
  developers: Map<number, GeniemapDeveloperLookup>;
}) {
  const dev = developers.get(project.developer_id ?? -1);
  const location = project.district ?? project.city ?? project.country ?? null;
  const priceFrom =
    project.min_price != null
      ? `${Number(project.min_price).toLocaleString("en-US")} ${project.currency ?? "AED"}`
      : "—";
  const initials =
    project.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "—";
  const logo = dev?.logo_url ?? dev?.logo_s3_url ?? null;

  return (
    <Link
      href={`/geniemap/${project.id}`}
      className="group flex flex-col overflow-hidden rounded-xl border border-border/70 bg-card transition-all hover:border-brand-gold-500/60"
    >
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-muted/40">
        {project.cover_image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={project.cover_image_url}
            alt={project.name}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center font-serif text-3xl text-muted-foreground/40">
            {initials}
          </div>
        )}
        <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
          {project.sale_status && (
            <span className="rounded-full bg-background/90 px-2.5 py-0.5 text-[11px] font-medium text-foreground shadow-sm backdrop-blur">
              {project.sale_status.replaceAll("_", " ")}
            </span>
          )}
          {project.completion_quarter && (
            <span className="rounded-full bg-background/90 px-2.5 py-0.5 text-[11px] font-medium text-foreground shadow-sm backdrop-blur">
              {project.completion_quarter}
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-1 flex-col p-4">
        <div className="relative z-10 -mt-9 mb-3 flex h-11 w-11 items-center justify-center rounded-md border border-border/70 bg-card shadow-sm">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt="" className="h-8 w-8 object-contain" />
          ) : (
            <span className="font-serif text-xs font-medium text-[hsl(var(--brand-gold-600))]">{initials}</span>
          )}
        </div>
        <h3 className="font-serif text-lg font-medium leading-snug text-foreground">{project.name}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {location && <span>{location}</span>}
          {location && dev?.name && <span> · </span>}
          {dev?.name && (
            <>by <span className="text-foreground/80">{dev.name}</span></>
          )}
        </p>
        <hr className="my-4 border-border/60" />
        <div className="mt-auto">
          <div className="col-label">Price from</div>
          <div className="numeric mt-1 text-lg tabular-nums text-foreground">{priceFrom}</div>
        </div>
      </div>
    </Link>
  );
}
