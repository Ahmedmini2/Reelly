import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { GeniemapProject } from "@/lib/geniemap/types";
import type { AssetKind } from "@/lib/s3/keys";

/**
 * Register every asset URL in a GenieMap project payload. images[] → image,
 * documents[] → brochure. Existing rows (same project_id + source_hash) are
 * left untouched (ignoreDuplicates) so stored files are not re-downloaded.
 */
export async function upsertGeniemapAssets(
  supabase: SupabaseClient,
  detail: GeniemapProject,
): Promise<number> {
  const rows: Array<{
    project_id: number;
    kind: AssetKind;
    source_url: string;
    source_hash: string;
    filename: string | null;
    position: number;
  }> = [];

  const groups: Array<[AssetKind, string[]]> = [
    ["image", Array.isArray(detail.images) ? detail.images : []],
    ["brochure", Array.isArray(detail.documents) ? detail.documents : []],
  ];

  for (const [kind, urls] of groups) {
    urls.forEach((url, idx) => {
      if (typeof url !== "string" || url.length === 0) return;
      rows.push({
        project_id: detail.id,
        kind,
        source_url: url,
        source_hash: createHash("sha256").update(url).digest("hex"),
        filename: null,
        position: idx,
      });
    });
  }

  if (rows.length === 0) return 0;

  const { error } = await supabase
    .from("geniemap_project_assets")
    .upsert(rows, { onConflict: "project_id,source_hash", ignoreDuplicates: true });
  if (error) throw new Error(`geniemap_project_assets upsert failed: ${error.message}`);

  return rows.length;
}
