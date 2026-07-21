import type { SupabaseClient } from "@supabase/supabase-js";
import type { AssetSourceConfig, ProjectMeta } from "@/lib/sync/downloadAssets";

/**
 * Build project_id → {name, developerName} for GenieMap projects, paging to
 * dodge Supabase's 1000-row select cap. Kept off `raw` (matches the Reelly
 * loader's rationale: joining the big JSONB per row times out at scale).
 */
export async function loadGeniemapProjectMetaMap(
  supabase: SupabaseClient,
  projectIds: number[] | null,
): Promise<Map<number, ProjectMeta>> {
  const PAGE = 1000;
  const map = new Map<number, ProjectMeta>();

  const devMap = new Map<number, string>();
  {
    let offset = 0;
    for (;;) {
      const { data, error } = await supabase
        .from("geniemap_developers")
        .select("id, name")
        .order("id", { ascending: true })
        .range(offset, offset + PAGE - 1);
      if (error) throw new Error(`geniemap developer meta query failed: ${error.message}`);
      if (!data || data.length === 0) break;
      for (const d of data) if (typeof d.name === "string") devMap.set(d.id as number, d.name);
      if (data.length < PAGE) break;
      offset += data.length;
    }
  }

  let offset = 0;
  for (;;) {
    let q = supabase
      .from("geniemap_projects")
      .select("id, name, developer_id")
      .order("id", { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (projectIds) q = q.in("id", projectIds);
    const { data, error } = await q;
    if (error) throw new Error(`geniemap project meta query failed: ${error.message}`);
    if (!data || data.length === 0) break;
    for (const p of data as Array<{ id: number; name: string; developer_id: number | null }>) {
      const developerName =
        p.developer_id != null && devMap.has(p.developer_id) ? devMap.get(p.developer_id)! : null;
      map.set(p.id, { name: p.name, developerName });
    }
    if (data.length < PAGE) break;
    offset += data.length;
  }

  return map;
}

export const geniemapAssetSource: AssetSourceConfig = {
  assetsTable: "geniemap_project_assets",
  keyPrefix: "geniemap",
  loadProjectMeta: loadGeniemapProjectMetaMap,
};
