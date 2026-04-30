"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ProjectMiniCard, type ProjectMiniCardData } from "@/components/ui/project-mini-card";

interface DeveloperHit {
  id: number;
  name: string;
  country: string | null;
  logo_url: string | null;
}

interface SearchResults {
  projects: ProjectMiniCardData[];
  developers: DeveloperHit[];
}

const EMPTY: SearchResults = { projects: [], developers: [] };

export function HeaderSearch() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<SearchResults>(EMPTY);
  const [loading, setLoading] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Debounced fetch
  useEffect(() => {
    if (q.trim().length < 2) {
      setResults(EMPTY);
      setLoading(false);
      return;
    }
    setLoading(true);
    const ac = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q.trim())}`, {
          signal: ac.signal,
        });
        if (!res.ok) {
          setResults(EMPTY);
          return;
        }
        const data = (await res.json()) as SearchResults;
        setResults(data);
      } catch {
        // aborted or network error — ignore
      } finally {
        setLoading(false);
      }
    }, 220);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [q]);

  // Close on outside click + escape
  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        inputRef.current?.blur();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  function clear() {
    setQ("");
    setResults(EMPTY);
    inputRef.current?.focus();
  }

  function navigate(url: string) {
    setOpen(false);
    setQ("");
    router.push(url);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = q.trim();
    if (trimmed.length < 1) return;
    navigate(`/projects?q=${encodeURIComponent(trimmed)}`);
  }

  const hasResults = results.projects.length > 0 || results.developers.length > 0;
  const showDropdown = open && q.trim().length >= 2;

  return (
    <div ref={wrapRef} className="relative hidden lg:block">
      <form onSubmit={onSubmit} className="relative flex items-center">
        <Search
          className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-muted-foreground"
          aria-hidden
        />
        <input
          ref={inputRef}
          type="search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => q.trim().length >= 2 && setOpen(true)}
          placeholder="Search projects, developers…"
          className="h-9 w-80 rounded-md border border-border bg-card pl-9 pr-16 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        />
        {q.length > 0 ? (
          <button
            type="button"
            onClick={clear}
            className="absolute right-2 flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-muted/60 hover:text-foreground"
            aria-label="Clear search"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <kbd className="pointer-events-none absolute right-2 rounded border border-border bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground">
            ⌘ K
          </kbd>
        )}
      </form>

      {showDropdown && (
        <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-[640px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-border/70 bg-background shadow-2xl">
          <div className="max-h-[70vh] overflow-y-auto">
            {loading && !hasResults && (
              <div className="px-4 py-6 text-center text-xs text-muted-foreground">Searching…</div>
            )}
            {!loading && !hasResults && (
              <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                No matches for &ldquo;{q.trim()}&rdquo;.
              </div>
            )}

            {results.projects.length > 0 && (
              <div className="px-4 pb-4 pt-3">
                <div className="mb-2 flex items-baseline justify-between">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Projects · {results.projects.length}
                  </span>
                  <Link
                    href={`/projects?q=${encodeURIComponent(q.trim())}`}
                    onClick={() => setOpen(false)}
                    className="text-[11px] text-[hsl(var(--brand-gold-600))] hover:underline"
                  >
                    See all →
                  </Link>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {results.projects.map((p) => (
                    <ProjectMiniCard
                      key={p.id}
                      card={p}
                      onNavigate={() => {
                        setOpen(false);
                        setQ("");
                      }}
                    />
                  ))}
                </div>
              </div>
            )}

            {results.developers.length > 0 && (
              <div className="border-t border-border/60 px-4 pb-4 pt-3">
                <div className="mb-2 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Developers · {results.developers.length}
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {results.developers.map((d) => (
                    <Link
                      key={d.id}
                      href={`/developers?q=${encodeURIComponent(d.name)}`}
                      onClick={() => navigate(`/developers?q=${encodeURIComponent(d.name)}`)}
                      className="flex items-center gap-2.5 rounded-md border border-border/70 bg-card px-2.5 py-2 transition-colors hover:border-brand-gold-500/60 hover:bg-brand-gold-500/5"
                    >
                      {d.logo_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={d.logo_url}
                          alt=""
                          className="h-7 w-7 shrink-0 rounded border border-border/70 bg-card object-contain p-0.5"
                        />
                      ) : (
                        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-border/70 bg-card font-serif text-[10px] text-[hsl(var(--brand-gold-600))]">
                          {(d.name[0] ?? "—").toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm text-foreground">{d.name}</div>
                        {d.country && (
                          <div className="truncate text-[11px] text-muted-foreground">
                            {d.country}
                          </div>
                        )}
                      </div>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
