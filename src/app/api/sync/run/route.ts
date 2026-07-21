import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient, createSupabaseServiceClient } from "@/lib/supabase/server";
import { runAssetsSync } from "@/lib/sync/runAssetsSync";
import { runDevelopersSync } from "@/lib/sync/runDevelopersSync";
import { runProjectsSync } from "@/lib/sync/runProjectsSync";
import { runGeniemapAssetsSync } from "@/lib/sync/geniemap/runGeniemapAssetsSync";
import { runGeniemapSync } from "@/lib/sync/geniemap/runGeniemapSync";

export const runtime = "nodejs";
export const maxDuration = 300;

const bodySchema = z.object({
  projectIds: z.array(z.number()).optional(),
  kind: z.enum(["full", "developers", "assets", "assets_remaining"]).optional(),
  retryFailed: z.boolean().optional(),
  source: z.enum(["reelly", "geniemap"]).optional(),
});

/**
 * Find every project id that still has at least one asset row in
 * 'pending' or 'failed' state. Pages through to bypass the 1000-row limit.
 */
async function findProjectsWithRemainingAssets(
  svc: ReturnType<typeof createSupabaseServiceClient>,
  assetsTable = "project_assets",
): Promise<number[]> {
  const ids = new Set<number>();
  const PAGE = 1000;
  let from = 0;
  for (;;) {
    const { data, error } = await svc
      .from(assetsTable)
      .select("project_id")
      .in("status", ["pending", "failed"])
      .order("project_id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`remaining-assets lookup failed: ${error.message}`);
    if (!data || data.length === 0) break;
    for (const r of data) {
      if (typeof r.project_id === "number") ids.add(r.project_id);
    }
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return Array.from(ids).sort((a, b) => a - b);
}

export async function POST(req: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const svc = createSupabaseServiceClient();
  const { data: profile } = await svc
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.role !== "admin") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  let body: z.infer<typeof bodySchema> = {};
  try {
    body = bodySchema.parse(await req.json());
  } catch {
    // empty/invalid body → full sync
  }

  try {
    if (body.source === "geniemap") {
      switch (body.kind) {
        case "assets": {
          const result = await runGeniemapAssetsSync({
            triggeredBy: user.id,
            projectIds: body.projectIds,
            retryFailed: body.retryFailed ?? true,
          });
          return NextResponse.json(result);
        }
        case "assets_remaining": {
          const remainingIds =
            body.projectIds && body.projectIds.length > 0
              ? body.projectIds
              : await findProjectsWithRemainingAssets(svc, "geniemap_project_assets");
          if (remainingIds.length === 0) {
            return NextResponse.json({
              runId: null,
              attempted: 0,
              stored: 0,
              stillFailed: 0,
              errors: 0,
              message: "All GenieMap assets are already mirrored — nothing to do.",
            });
          }
          const result = await runGeniemapAssetsSync({
            triggeredBy: user.id,
            projectIds: remainingIds,
            retryFailed: body.retryFailed ?? true,
          });
          return NextResponse.json({ ...result, projectsTouched: remainingIds.length });
        }
        default: {
          // "full" or targeted projectIds
          const result = await runGeniemapSync({
            projectIds: body.projectIds,
            triggeredBy: user.id,
          });
          return NextResponse.json(result);
        }
      }
    }

    switch (body.kind) {
      case "developers": {
        const result = await runDevelopersSync({ triggeredBy: user.id });
        return NextResponse.json(result);
      }
      case "assets": {
        const result = await runAssetsSync({
          triggeredBy: user.id,
          projectIds: body.projectIds,
          retryFailed: body.retryFailed ?? true,
        });
        return NextResponse.json(result);
      }
      case "assets_remaining": {
        const remainingIds =
          body.projectIds && body.projectIds.length > 0
            ? body.projectIds
            : await findProjectsWithRemainingAssets(svc);
        if (remainingIds.length === 0) {
          return NextResponse.json({
            runId: null,
            attempted: 0,
            stored: 0,
            stillFailed: 0,
            errors: 0,
            message: "All assets are already mirrored — nothing to do.",
          });
        }
        const result = await runAssetsSync({
          triggeredBy: user.id,
          projectIds: remainingIds,
          retryFailed: body.retryFailed ?? true,
        });
        return NextResponse.json({ ...result, projectsTouched: remainingIds.length });
      }
      default: {
        // "full" or unspecified — projects pipeline also runs developers + assets
        const result = await runProjectsSync({
          projectIds: body.projectIds,
          triggeredBy: user.id,
        });
        return NextResponse.json(result);
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
