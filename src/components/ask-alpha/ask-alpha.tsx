"use client";

import { usePathname } from "next/navigation";
import { History, Plus, Send, Sparkles, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ProjectMiniCard, type ProjectMiniCardData } from "@/components/ui/project-mini-card";
import { cn } from "@/lib/utils";

interface AskAlphaProps {
  variant?: "icon" | "pill";
}

type ProjectCard = ProjectMiniCardData;

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  cards?: ProjectCard[];
}

interface ConversationSummary {
  id: string;
  title: string;
  project_id: number | null;
  updated_at: string;
}

function relativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString();
}

function renderInline(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /\[([^\]]+)\]\(([^)\s]+)\)|((?:https?:\/\/|\/api\/)[^\s)]+)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const [whole, label, url, bareUrl] = m;
    const href = url ?? bareUrl ?? whole;
    const display = label ?? bareUrl ?? whole;
    out.push(
      <a
        key={`l${key++}`}
        href={href}
        target="_blank"
        rel="noreferrer"
        className="text-[hsl(var(--brand-gold-600))] underline-offset-2 hover:underline"
      >
        {display}
      </a>,
    );
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function AskAlpha({ variant = "pill" }: AskAlphaProps) {
  const pathname = usePathname();
  const projectId = useMemo(() => {
    const m = pathname?.match(/^\/projects\/(\d+)/);
    return m ? Number(m[1]) : undefined;
  }, [pathname]);

  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"chat" | "history">("chat");
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => inputRef.current?.focus(), 50);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (view === "chat") {
      scrollerRef.current?.scrollTo({ top: scrollerRef.current.scrollHeight, behavior: "smooth" });
    }
  }, [messages, loading, view]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    if (open) window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const loadConversations = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await fetch("/api/ask-alpha/conversations");
      const data = await res.json();
      if (res.ok) setConversations(data.conversations ?? []);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void loadConversations();
  }, [open, loadConversations]);

  async function openConversation(id: string) {
    setError(null);
    setLoading(true);
    setView("chat");
    try {
      const res = await fetch(`/api/ask-alpha/conversations/${id}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to load conversation");
        return;
      }
      setConversationId(id);
      setMessages(
        (data.messages as Array<{ role: "user" | "assistant"; content: string; cards: ProjectCard[] | null }>).map(
          (m) => ({ role: m.role, content: m.content, cards: m.cards ?? [] }),
        ),
      );
    } finally {
      setLoading(false);
    }
  }

  function newChat() {
    setConversationId(null);
    setMessages([]);
    setError(null);
    setView("chat");
    setTimeout(() => inputRef.current?.focus(), 50);
  }

  async function deleteConversation(id: string) {
    const res = await fetch(`/api/ask-alpha/conversations/${id}`, { method: "DELETE" });
    if (res.ok) {
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (conversationId === id) newChat();
    }
  }

  async function send() {
    const text = input.trim();
    if (!text || loading) return;
    const next: ChatMessage[] = [...messages, { role: "user", content: text }];
    setMessages(next);
    setInput("");
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/ask-alpha", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          messages: next.map((m) => ({ role: m.role, content: m.content })),
          projectId,
          conversationId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Something went wrong.");
      } else {
        if (data.conversationId) setConversationId(data.conversationId);
        setMessages((m) => [
          ...m,
          { role: "assistant", content: data.reply, cards: data.cards ?? [] },
        ]);
        void loadConversations();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    } finally {
      setLoading(false);
    }
  }

  const suggestions = projectId
    ? [
        "Show me the available units",
        "What's the price range and handover?",
        "List the brochures and floor plans",
      ]
    : [
        "Find projects in Dubai Marina",
        "Which developers do we have?",
        "Show me unpublished projects",
      ];

  const headerSubtitle =
    view === "history"
      ? `${conversations.length} conversation${conversations.length === 1 ? "" : "s"}`
      : projectId
        ? `Scoped to project #${projectId}`
        : "Projects, files, developers, units";

  return (
    <>
      {variant === "icon" ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="group relative inline-flex h-9 w-9 items-center justify-center rounded-md border border-brand-gold-500/60 bg-brand-gold-500/10 text-[hsl(var(--brand-gold-600))] shadow-sm transition hover:bg-brand-gold-500/20"
          aria-label="Ask Alpha"
          title="Ask Alpha"
        >
          <Sparkles className="h-4 w-4" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-brand-gold-500/60 bg-brand-gold-500/10 px-3 text-sm font-medium text-[hsl(var(--brand-gold-600))] shadow-sm transition hover:bg-brand-gold-500/20"
          aria-label="Ask Alpha"
        >
          <Sparkles className="h-3.5 w-3.5" />
          Ask Alpha
        </button>
      )}

      {open && mounted && createPortal(
        <div className="fixed inset-0 z-[100] flex justify-end">
          <button
            type="button"
            aria-label="Close Ask Alpha"
            onClick={() => setOpen(false)}
            className="absolute inset-0 bg-black/30 backdrop-blur-sm"
          />
          <aside className="relative flex h-full w-full max-w-md flex-col border-l border-border/70 bg-background shadow-2xl">
            <header className="flex items-start justify-between gap-3 border-b border-border/70 px-5 py-4">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-brand-gold-500/60 bg-brand-gold-500/15 text-[hsl(var(--brand-gold-600))]">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="font-serif text-base font-medium text-foreground">Ask Alpha</div>
                  <div className="truncate text-[11px] text-muted-foreground">{headerSubtitle}</div>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setView((v) => (v === "history" ? "chat" : "history"))}
                  className={cn(
                    "flex h-8 w-8 items-center justify-center rounded-md transition-colors",
                    view === "history"
                      ? "bg-brand-gold-500/15 text-[hsl(var(--brand-gold-600))]"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  aria-label="Chat history"
                  title="Chat history"
                >
                  <History className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={newChat}
                  className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                  aria-label="New chat"
                  title="New chat"
                >
                  <Plus className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </header>

            {view === "history" ? (
              <div className="flex-1 overflow-y-auto px-3 py-3">
                {historyLoading && (
                  <p className="px-2 py-1 text-xs text-muted-foreground">Loading…</p>
                )}
                {!historyLoading && conversations.length === 0 && (
                  <p className="px-2 py-6 text-center text-sm text-muted-foreground">
                    No conversations yet.
                  </p>
                )}
                <ul className="space-y-1">
                  {conversations.map((c) => (
                    <li
                      key={c.id}
                      className={cn(
                        "group flex items-center gap-2 rounded-md px-2 py-2 transition-colors",
                        c.id === conversationId
                          ? "bg-brand-gold-500/10"
                          : "hover:bg-muted/60",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => openConversation(c.id)}
                        className="flex min-w-0 flex-1 flex-col items-start text-left"
                      >
                        <span className="truncate text-sm text-foreground">{c.title}</span>
                        <span className="text-[10px] text-muted-foreground">
                          {relativeTime(c.updated_at)}
                          {c.project_id ? ` · project #${c.project_id}` : ""}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteConversation(c.id)}
                        className="opacity-0 transition-opacity group-hover:opacity-100"
                        aria-label="Delete conversation"
                        title="Delete conversation"
                      >
                        <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <>
                <div ref={scrollerRef} className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
                  {messages.length === 0 && !loading && (
                    <div className="space-y-3">
                      <p className="text-sm text-muted-foreground">
                        Hi — I can search and edit projects, look up units, files and developers.
                        Click any project card to open it.
                      </p>
                      <div className="space-y-2">
                        {suggestions.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => setInput(s)}
                            className="block w-full rounded-md border border-border/70 bg-card px-3 py-2 text-left text-sm text-foreground transition hover:border-brand-gold-500/60 hover:bg-brand-gold-500/5"
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {messages.map((m, i) => (
                    <div key={i} className="space-y-2">
                      <div className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
                        <div
                          className={cn(
                            "max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm leading-relaxed",
                            m.role === "user"
                              ? "bg-[hsl(var(--brand-green-800))] text-brand-cream"
                              : "border border-border/70 bg-card text-foreground",
                          )}
                        >
                          {m.role === "assistant" ? renderInline(m.content) : m.content}
                        </div>
                      </div>
                      {m.role === "assistant" && m.cards && m.cards.length > 0 && (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {m.cards.map((c) => (
                            <ProjectMiniCard key={c.id} card={c} onNavigate={() => setOpen(false)} />
                          ))}
                        </div>
                      )}
                    </div>
                  ))}

                  {loading && (
                    <div className="flex justify-start">
                      <div className="flex items-center gap-1 rounded-lg border border-border/70 bg-card px-3 py-2 text-sm text-muted-foreground">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current [animation-delay:120ms]" />
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current [animation-delay:240ms]" />
                      </div>
                    </div>
                  )}

                  {error && (
                    <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                      {error}
                    </div>
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    send();
                  }}
                  className="border-t border-border/70 bg-card/40 px-4 py-3"
                >
                  <div className="flex items-end gap-2">
                    <textarea
                      ref={inputRef}
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          send();
                        }
                      }}
                      rows={1}
                      placeholder={projectId ? `Ask about project #${projectId}…` : "Ask Alpha anything…"}
                      className="min-h-[40px] max-h-32 flex-1 resize-none rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                    <button
                      type="submit"
                      disabled={loading || input.trim().length === 0}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-md bg-[hsl(var(--brand-green-800))] text-brand-cream shadow-sm transition hover:bg-[hsl(var(--brand-green-700))] disabled:cursor-not-allowed disabled:opacity-40"
                      aria-label="Send"
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  </div>
                  <p className="mt-2 text-[10px] text-muted-foreground">
                    Powered by Claude · history is saved to your account
                  </p>
                </form>
              </>
            )}
          </aside>
        </div>,
        document.body,
      )}
    </>
  );
}
