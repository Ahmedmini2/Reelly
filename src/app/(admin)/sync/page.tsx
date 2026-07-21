import { PageHeader } from "@/components/admin/page-header";
import { GeniemapSyncButtons } from "@/components/geniemap/geniemap-sync-buttons";
import { SyncAllButton } from "@/components/sync/sync-all-button";
import { SyncPanel } from "@/components/sync/sync-panel";
import { SyncRemainingAssetsButton } from "@/components/sync/sync-remaining-assets-button";
import { requireAdmin } from "@/lib/auth";

export default async function SyncPage() {
  const { supabase } = await requireAdmin();
  const { data: runs } = await supabase
    .from("sync_runs")
    .select("*")
    .order("id", { ascending: false })
    .limit(20);

  const { count: failedAssets } = await supabase
    .from("project_assets")
    .select("id", { count: "exact", head: true })
    .eq("status", "failed");

  return (
    <div className="px-8 py-10">
      <PageHeader
        eyebrow="Data stewardship"
        title="Sync"
        description="Trigger a refresh from the Reelly source of record, or review the last twenty runs."
        actions={
          <div className="flex flex-wrap items-start gap-4">
            <div className="flex flex-col items-stretch gap-2">
              <SyncAllButton />
              <SyncRemainingAssetsButton />
            </div>
            <div className="flex flex-col items-stretch gap-2 border-l border-border/60 pl-4">
              <GeniemapSyncButtons />
            </div>
          </div>
        }
      />
      <SyncPanel recentRuns={runs ?? []} failedAssetsCount={failedAssets ?? 0} />
    </div>
  );
}
