import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const PROJECT_COLS =
  "id, name, country, region, district, status, sale_status, is_published, min_price, max_price, currency, completion_quarter, cover_image_url, developer_id";

export async function GET(req: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  if (q.length < 2) {
    return NextResponse.json({ projects: [], developers: [] });
  }

  const like = `%${q}%`;

  const [projectsRes, developersRes] = await Promise.all([
    supabase
      .from("projects")
      .select(PROJECT_COLS)
      .or(
        [
          `name.ilike.${like}`,
          `country.ilike.${like}`,
          `region.ilike.${like}`,
          `district.ilike.${like}`,
          `city.ilike.${like}`,
        ].join(","),
      )
      .order("synced_at", { ascending: false })
      .limit(5),
    supabase
      .from("developers")
      .select("id, name, country, logo_url")
      .ilike("name", like)
      .limit(5),
  ]);

  const projectRows = projectsRes.data ?? [];
  const developerRows = developersRes.data ?? [];

  // Hydrate project developer name + logo (so cards show the developer crest).
  const devIds = Array.from(
    new Set(
      (projectRows as Array<{ developer_id: number | null }>)
        .map((p) => p.developer_id)
        .filter((x): x is number => x != null),
    ),
  );
  const devLookup = new Map<number, { name: string; logo_url: string | null }>();
  if (devIds.length > 0) {
    const { data } = await supabase
      .from("developers")
      .select("id, name, logo_url")
      .in("id", devIds);
    for (const d of data ?? []) {
      devLookup.set(d.id as number, {
        name: d.name as string,
        logo_url: (d.logo_url ?? null) as string | null,
      });
    }
  }

  const projects = (projectRows as Array<Record<string, unknown>>).map((p) => {
    const devId = p.developer_id as number | null;
    const dev = devId != null ? devLookup.get(devId) : undefined;
    return {
      id: p.id,
      name: p.name,
      country: p.country ?? null,
      region: p.region ?? null,
      district: p.district ?? null,
      status: p.status ?? null,
      sale_status: p.sale_status ?? null,
      is_published: p.is_published ?? null,
      min_price: p.min_price ?? null,
      max_price: p.max_price ?? null,
      currency: p.currency ?? null,
      completion_quarter: p.completion_quarter ?? null,
      cover_image_url: p.cover_image_url ?? null,
      developer_id: devId,
      developer_name: dev?.name ?? null,
      developer_logo_url: dev?.logo_url ?? null,
    };
  });

  return NextResponse.json({ projects, developers: developerRows });
}
