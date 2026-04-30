/**
 * Group-wide loading skeleton for the admin pages. Renders while the next
 * server component tree resolves so navigation never shows a blank panel.
 */
export default function AdminLoading() {
  return (
    <div className="px-8 py-10">
      <div className="mb-8 space-y-3">
        <div className="h-3 w-24 animate-pulse rounded bg-muted/60" />
        <div className="h-9 w-72 animate-pulse rounded bg-muted/60" />
        <div className="h-3 w-96 animate-pulse rounded bg-muted/40" />
        <hr className="rule-gold mt-4" />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-28 animate-pulse rounded-lg border border-border/70 bg-muted/30" />
        ))}
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <div className="h-72 animate-pulse rounded-lg border border-border/70 bg-muted/30 lg:col-span-3" />
        <div className="h-72 animate-pulse rounded-lg border border-border/70 bg-muted/30 lg:col-span-2" />
      </div>
    </div>
  );
}
