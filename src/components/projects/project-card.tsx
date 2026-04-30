import Link from "next/link";
import { Info } from "lucide-react";

interface ProjectCardData {
  id: number;
  name: string;
  country: string | null;
  district: string | null;
  min_price: number | null;
  max_price: number | null;
  currency: string | null;
  status: string | null;
  sale_status: string | null;
  is_published: boolean;
  cover_image_url: string | null;
  completion_quarter: string | null;
  completion_datetime: string | null;
  developer_id: number | null;
  raw: Record<string, unknown> | null;
}

export interface DeveloperLookup {
  id: number;
  name: string;
  logo_url: string | null;
}

function saleLabel(sale_status: string | null): string | null {
  if (!sale_status) return null;
  switch (sale_status.toLowerCase()) {
    case "available":
    case "on_sale":
    case "selling":
      return "On Sale";
    case "reserved":
      return "Reserved";
    case "sold":
      return "Sold";
    case "coming_soon":
      return "Coming Soon";
    default:
      return sale_status
        .replaceAll("_", " ")
        .replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

function handoverLabel(p: ProjectCardData): string | null {
  if (p.completion_quarter) return p.completion_quarter;
  if (p.completion_datetime) {
    const d = new Date(p.completion_datetime);
    const q = Math.floor(d.getMonth() / 3) + 1;
    return `Q${q} ${d.getFullYear()}`;
  }
  return null;
}

function developerName(p: ProjectCardData, developers: Map<number, DeveloperLookup>): string | null {
  if (p.developer_id != null && developers.has(p.developer_id)) {
    return developers.get(p.developer_id)!.name;
  }
  const raw = p.raw ?? {};
  const dev = (raw as { developer?: unknown }).developer;
  if (typeof dev === "string") return dev;
  if (dev && typeof dev === "object" && "name" in dev) return String((dev as { name: unknown }).name);
  return null;
}

function paymentPlanLabel(raw: Record<string, unknown> | null): string {
  if (!raw) return "—";
  const plans = (raw as { payment_plans?: unknown }).payment_plans;
  if (!Array.isArray(plans) || plans.length === 0) return "—";
  // Derive a simple headline: use the first plan's total percentage across steps
  const first = plans[0] as { steps?: unknown };
  const steps = Array.isArray(first.steps) ? first.steps : [];
  const total = steps.reduce((sum: number, s: unknown) => {
    if (s && typeof s === "object" && "percentage" in s) {
      const p = Number((s as { percentage: unknown }).percentage);
      return Number.isFinite(p) ? sum + p : sum;
    }
    return sum;
  }, 0);
  if (total > 0) return `${Math.round(total)}%`;
  return `${plans.length} plan${plans.length > 1 ? "s" : ""}`;
}

export function ProjectCard({
  project,
  developers,
}: {
  project: ProjectCardData;
  developers: Map<number, DeveloperLookup>;
}) {
  const sale = saleLabel(project.sale_status);
  const handover = handoverLabel(project);
  const dev = developers.get(project.developer_id ?? -1);
  const devName = developerName(project, developers);
  const location = project.district ?? project.country ?? null;
  const paymentPlan = paymentPlanLabel(project.raw);
  const priceFrom =
    project.min_price != null
      ? `${Number(project.min_price).toLocaleString("en-US").replaceAll(",", " ")} ${project.currency ?? "AED"}`
      : "—";

  const initials =
    project.name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "—";

  return (
    <Link
      href={`/projects/${project.id}`}
      className="group flex flex-col overflow-hidden rounded-xl border border-border/70 bg-card transition-all hover:border-brand-gold-500/60 hover:shadow-[0_1px_0_0_hsl(var(--border)/0.6),0_10px_30px_-20px_hsl(var(--brand-gold-500)/0.4)]"
    >
      {/* Hero image */}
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

        {/* Top chips */}
        <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
          {sale && <Chip tone="neutral">{sale}</Chip>}
          {handover && <Chip tone="neutral">{handover}</Chip>}
          <Chip tone="advised">Advised</Chip>
        </div>
      </div>

      {/* Body */}
      <div className="flex flex-1 flex-col p-4">
        {/* Developer crest */}
        <div className="relative z-10 -mt-9 mb-3 flex h-11 w-11 items-center justify-center rounded-md border border-border/70 bg-card shadow-sm">
          {dev?.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={dev.logo_url} alt="" className="h-8 w-8 object-contain" />
          ) : (
            <span className="font-serif text-xs font-medium text-[hsl(var(--brand-gold-600))]">
              {initials}
            </span>
          )}
        </div>

        <h3 className="font-serif text-lg font-medium leading-snug text-foreground">
          {project.name}
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {location && <span>{location}</span>}
          {location && devName && <span> · </span>}
          {devName && (
            <>
              by <span className="text-foreground/80">{devName}</span>
            </>
          )}
        </p>

        {/* Divider */}
        <hr className="my-4 border-border/60" />

        {/* Footer: price + payment plan */}
        <div className="mt-auto flex items-end justify-between">
          <div>
            <div className="col-label">Price from</div>
            <div className="numeric mt-1 text-lg tabular-nums text-foreground">
              {priceFrom}
            </div>
          </div>
          <div className="text-right">
            <div className="col-label">Payment plan</div>
            <div className="mt-1 inline-flex items-center gap-1 font-serif text-lg text-foreground">
              {paymentPlan}
              <Info className="h-3.5 w-3.5 text-muted-foreground" />
            </div>
          </div>
        </div>
      </div>
    </Link>
  );
}

function Chip({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone: "neutral" | "advised";
}) {
  if (tone === "advised") {
    return (
      <span className="rounded-full bg-[hsl(var(--brand-green-800))] px-2.5 py-0.5 text-[11px] font-medium text-brand-cream shadow-sm">
        {children}
      </span>
    );
  }
  return (
    <span className="rounded-full bg-background/90 px-2.5 py-0.5 text-[11px] font-medium text-foreground shadow-sm backdrop-blur">
      {children}
    </span>
  );
}
