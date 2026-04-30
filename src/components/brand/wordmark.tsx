import { cn } from "@/lib/utils";

interface WordmarkProps {
  className?: string;
  tone?: "light" | "dark";
  suffix?: string | null;
}

export function Wordmark({ className, tone = "dark", suffix = "CMS" }: WordmarkProps) {
  const isLight = tone === "light";
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <div
        className={cn(
          "wordmark flex items-baseline text-xl",
          isLight ? "text-brand-cream" : "text-primary",
        )}
      >
        <span>Allegia</span>
        
        <span>nce</span>
      </div>
      {suffix && (
        <>
          <span
            className={cn(
              "h-3.5 w-px",
              isLight ? "bg-brand-gold-500/50" : "bg-brand-gold-500/60",
            )}
            aria-hidden
          />
          <span
            className={cn(
              "text-[0.6rem] font-medium uppercase tracking-eyebrow",
              isLight ? "text-brand-gold-300" : "text-brand-gold-600",
            )}
          >
            {suffix}
          </span>
        </>
      )}
    </div>
  );
}
