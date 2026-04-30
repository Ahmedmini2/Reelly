import { notFound } from "next/navigation";
import { AssetGrid } from "@/components/projects/asset-grid";
import { Badge } from "@/components/ui/badge";
import { requireAdmin } from "@/lib/auth";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function AssetsPage({ params }: PageProps) {
  const { supabase } = await requireAdmin();
  const { id } = await params;

  const [{ data: project }, { data: assets }] = await Promise.all([
    supabase.from("projects").select("id, name").eq("id", id).maybeSingle(),
    supabase
      .from("project_assets")
      .select("*")
      .eq("project_id", id)
      .order("kind")
      .order("position"),
  ]);
  if (!project) notFound();

  const grouped = {
    image: (assets ?? []).filter((a) => a.kind === "image"),
    floor_plan: (assets ?? []).filter((a) => a.kind === "floor_plan"),
    payment_plan: (assets ?? []).filter((a) => a.kind === "payment_plan"),
    brochure: (assets ?? []).filter((a) => a.kind === "brochure"),
    other: (assets ?? []).filter((a) => a.kind === "other"),
  };

  return (
    <div className="p-8">
      <div className="mb-6">
        <div className="text-xs text-muted-foreground">Project #{project.id}</div>
        <h1 className="text-2xl font-semibold">{project.name} — Assets</h1>
        <div className="mt-2 flex flex-wrap gap-3 text-sm text-muted-foreground">
          <Badge variant="outline">Images: {grouped.image.length}</Badge>
          <Badge variant="outline">Floor plans: {grouped.floor_plan.length}</Badge>
          <Badge variant="outline">Payment plans: {grouped.payment_plan.length}</Badge>
          <Badge variant="outline">Brochures: {grouped.brochure.length}</Badge>
          {grouped.other.length > 0 && <Badge variant="outline">Other: {grouped.other.length}</Badge>}
        </div>
      </div>

      <div className="space-y-10">
        <AssetGrid title="Images" assets={grouped.image} />
        <AssetGrid title="Floor plans" assets={grouped.floor_plan} />
        <AssetGrid title="Payment plans" assets={grouped.payment_plan} />
        <AssetGrid title="Brochures" assets={grouped.brochure} />
        {grouped.other.length > 0 && <AssetGrid title="Other" assets={grouped.other} />}
      </div>
    </div>
  );
}
