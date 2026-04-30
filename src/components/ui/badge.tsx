import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        outline: "border-border/70 text-foreground",
        success:
          "border-transparent bg-emerald-600/15 text-emerald-800 dark:text-emerald-300",
        warning:
          "border-transparent bg-brand-gold-500/20 text-[hsl(var(--brand-gold-600))]",
        destructive:
          "border-transparent bg-destructive/15 text-destructive",
        live:
          "border-transparent bg-emerald-600/15 text-emerald-800 dark:text-emerald-300",
        draft:
          "border-transparent bg-brand-gold-500/20 text-[hsl(var(--brand-gold-600))]",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

/* Gentle "status dot" variant (● live) */
export function StatusBadge({
  tone = "live",
  children,
  className,
}: {
  tone?: "live" | "draft" | "muted";
  children: React.ReactNode;
  className?: string;
}) {
  const colors = {
    live: "bg-emerald-600/15 text-emerald-800 before:bg-emerald-600 dark:text-emerald-300",
    draft: "bg-brand-gold-500/20 text-[hsl(var(--brand-gold-600))] before:bg-brand-gold-500",
    muted: "bg-muted text-muted-foreground before:bg-muted-foreground",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium before:h-1.5 before:w-1.5 before:rounded-full before:content-['']",
        colors[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
