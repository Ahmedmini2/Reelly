import { Badge } from "@/components/ui/badge";

interface Unit {
  id: number;
  unit_number: string | null;
  unit_type: string | null;
  layout_name: string | null;
  layout_type: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  floor: number | null;
  view: string | null;
  size: number | null;
  size_from: number | null;
  area_unit: string | null;
  price: number | null;
  price_from: number | null;
  price_per_area: number | null;
  currency: string | null;
  status: string | null;
  plan_image_url: string | null;
}

function statusTone(
  s: string | null,
):
  | "secondary"
  | "success"
  | "warning"
  | "destructive"
  | "outline" {
  if (!s) return "outline";
  const lower = s.toLowerCase();
  if (lower.includes("avail")) return "success";
  if (lower.includes("reserved") || lower.includes("hold")) return "warning";
  if (lower.includes("sold")) return "destructive";
  return "secondary";
}

export function UnitCard({ unit }: { unit: Unit }) {
  const price = unit.price ?? unit.price_from;
  const size = unit.size ?? unit.size_from;
  const layout = unit.layout_name ?? unit.layout_type ?? unit.unit_type ?? "Layout";
  const title = unit.unit_number ?? layout;
  const subtitle = unit.unit_number ? layout : null;

  const meta: Array<[string, string]> = [];
  if (unit.bedrooms != null)
    meta.push(["BR", unit.bedrooms === 0 ? "Studio" : `${unit.bedrooms}`]);
  if (unit.bathrooms != null) meta.push(["BA", String(unit.bathrooms)]);
  if (unit.floor != null) meta.push(["Floor", String(unit.floor)]);
  if (unit.view) meta.push(["View", unit.view]);

  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-border/70 bg-card transition-colors hover:border-brand-gold-500/50">
      {/* Plan preview */}
      <div className="flex aspect-[4/3] items-center justify-center bg-muted/40">
        {unit.plan_image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={unit.plan_image_url}
            alt=""
            className="h-full w-full object-contain p-4"
          />
        ) : (
          <span className="font-serif text-xs text-muted-foreground">No plan</span>
        )}
      </div>

      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="font-serif text-base font-medium text-foreground">
              {title}
            </div>
            {subtitle && (
              <div className="text-xs text-muted-foreground">{subtitle}</div>
            )}
          </div>
          {unit.status && (
            <Badge variant={statusTone(unit.status)} className="capitalize">
              {unit.status.replaceAll("_", " ")}
            </Badge>
          )}
        </div>

        {meta.length > 0 && (
          <div className="mt-3 grid grid-cols-4 gap-2 border-t border-border/60 pt-3">
            {meta.slice(0, 4).map(([k, v]) => (
              <div key={k}>
                <div className="col-label !tracking-[0.14em]">{k}</div>
                <div className="mt-0.5 text-sm text-foreground">{v}</div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-auto flex items-end justify-between border-t border-border/60 pt-3">
          <div>
            <div className="col-label">Size</div>
            <div className="mt-0.5 text-sm tabular-nums text-foreground">
              {size != null
                ? `${Number(size).toFixed(0)} ${unit.area_unit ?? "sqft"}`
                : "—"}
            </div>
          </div>
          <div className="text-right">
            <div className="col-label">Price</div>
            <div className="numeric mt-0.5 tabular-nums text-foreground">
              {price != null
                ? `${unit.currency ?? "AED"} ${Number(price).toLocaleString()}`
                : "—"}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
