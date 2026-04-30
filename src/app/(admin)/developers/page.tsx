import { ArrowUpRight, Filter, Plus } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { requireMember } from "@/lib/auth";

function crestTone(index: number) {
  // Rotate through a small palette of tinted crests (muted luxury tones)
  const tones = [
    "bg-[hsl(168_40%_22%)] text-brand-cream",
    "bg-[hsl(35_35%_62%)] text-primary",
    "bg-[hsl(35_18%_42%)] text-brand-cream",
    "bg-[hsl(168_80%_11%)] text-brand-cream",
    "bg-[hsl(40_35%_78%)] text-primary",
    "bg-[hsl(168_25%_30%)] text-brand-cream",
  ];
  return tones[index % tones.length];
}

export default async function DevelopersPage() {
  const { supabase } = await requireMember();

  const [{ data: developers }, { data: projectDevIds }] = await Promise.all([
    supabase
      .from("developers")
      .select("id, name, logo_url, logo_s3_key, website, description, synced_at")
      .order("name"),
    supabase.from("projects").select("developer_id").not("developer_id", "is", null),
  ]);

  const byDeveloper = new Map<number, number>();
  for (const row of projectDevIds ?? []) {
    const k = row.developer_id as number;
    byDeveloper.set(k, (byDeveloper.get(k) ?? 0) + 1);
  }

  const total = developers?.length ?? 0;

  return (
    <div className="px-8 py-10">
      <PageHeader
        eyebrow="Roster"
        title="Developers"
        description={`${total} developer relationships — introduction status and asset mirror health.`}
        actions={
          <>
            <Button variant="outline">
              <Filter className="h-3.5 w-3.5" /> Filter
            </Button>
            <Button>
              <Plus className="h-3.5 w-3.5" /> Add developer
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {developers?.map((d, i) => {
          const initials =
            d.name
              .split(/\s+/)
              .slice(0, 2)
              .map((w: string) => w[0]?.toUpperCase())
              .join("") || "—";
          const synced = d.synced_at ? relative(d.synced_at) : null;
          const host = d.website ? hostname(d.website) : null;
          return (
            <Card key={d.id} className="flex flex-col">
              <CardContent className="flex flex-1 flex-col gap-4 p-5">
                <div className="flex items-start gap-4">
                  {d.logo_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={d.logo_url}
                      alt={d.name}
                      className="h-12 w-12 shrink-0 rounded-md border border-border/70 bg-muted/40 object-contain p-1"
                    />
                  ) : (
                    <div
                      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-md font-serif text-sm font-medium ${crestTone(i)}`}
                    >
                      {initials}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-serif text-lg font-medium leading-snug text-foreground">
                          {d.name}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {byDeveloper.get(d.id) ?? 0} mandates
                        </div>
                      </div>
                      {d.logo_s3_key ? (
                        <Badge variant="success" title={d.logo_s3_key}>
                          S3
                        </Badge>
                      ) : (
                        <Badge variant="outline">no mirror</Badge>
                      )}
                    </div>
                  </div>
                </div>

                {d.description && (
                  <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                    {d.description}
                  </p>
                )}

                <div className="mt-auto flex items-center justify-between border-t border-border/60 pt-3 text-xs text-muted-foreground">
                  {host ? (
                    <a
                      href={d.website!}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[hsl(var(--brand-gold-600))] hover:underline"
                    >
                      {host}
                      <ArrowUpRight className="h-3 w-3" />
                    </a>
                  ) : (
                    <span />
                  )}
                  {synced && <span>synced {synced}</span>}
                </div>
              </CardContent>
            </Card>
          );
        })}
        {(!developers || developers.length === 0) && (
          <Card className="col-span-full">
            <CardContent className="p-12 text-center text-sm text-muted-foreground">
              No developers yet. Run a sync to populate.
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

function hostname(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function relative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const h = Math.round(diff / 3_600_000);
  if (h < 1) return "just now";
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d}d ago`;
}
