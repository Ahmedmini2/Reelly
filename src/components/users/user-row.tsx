"use client";

import { useTransition } from "react";
import { Trash2 } from "lucide-react";
import { deleteUser, updateUserAccess } from "@/app/(admin)/users/actions";

interface UserRowProps {
  id: string;
  email: string | null;
  role: "admin" | "salesagent";
  ask_alpha_access: "none" | "read" | "write";
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  avatar_url: string | null;
  created_at: string;
  isSelf: boolean;
}

export function UserRow(props: UserRowProps) {
  const [pending, startTransition] = useTransition();

  function commit(patch: { role?: UserRowProps["role"]; ask_alpha_access?: UserRowProps["ask_alpha_access"] }) {
    startTransition(async () => {
      try {
        await updateUserAccess(props.id, patch);
      } catch (err) {
        alert(err instanceof Error ? err.message : "Update failed");
      }
    });
  }

  function remove() {
    if (!confirm(`Delete ${props.email}? This cannot be undone.`)) return;
    startTransition(async () => {
      try {
        await deleteUser(props.id);
      } catch (err) {
        alert(err instanceof Error ? err.message : "Delete failed");
      }
    });
  }

  const fullName = [props.first_name, props.last_name].filter(Boolean).join(" ");
  const displayName = fullName || (props.email ?? "—");
  const initials =
    fullName
      .split(/\s+/)
      .map((p) => p[0]?.toUpperCase())
      .filter(Boolean)
      .slice(0, 2)
      .join("") || (props.email ?? "??").slice(0, 2).toUpperCase();
  const created = new Date(props.created_at).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

  return (
    <tr className="border-b border-border/60 transition-colors last:border-b-0 hover:bg-muted/40">
      <td className="px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-brand-gold-500/40 bg-brand-gold-500/10 text-xs font-medium text-[hsl(var(--brand-gold-600))]">
            {props.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={props.avatar_url} alt="" className="h-full w-full object-cover" />
            ) : (
              initials
            )}
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm text-foreground">
              {displayName}
              {props.isSelf && (
                <span className="ml-2 rounded-full border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  you
                </span>
              )}
            </div>
            <div className="truncate text-[11px] text-muted-foreground">{props.email}</div>
            {props.phone && (
              <div className="truncate text-[11px] text-muted-foreground">{props.phone}</div>
            )}
            <div className="text-[10px] text-muted-foreground/70">added {created}</div>
          </div>
        </div>
      </td>
      <td className="px-5 py-4">
        <select
          disabled={pending || props.isSelf}
          value={props.role}
          onChange={(e) => commit({ role: e.target.value as UserRowProps["role"] })}
          className="h-9 rounded-md border border-border bg-card px-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        >
          <option value="salesagent">SalesAgent</option>
          <option value="admin">Admin</option>
        </select>
        <div className="mt-1 text-[10px] text-muted-foreground">
          {props.role === "admin"
            ? "Full CMS access · can manage users + sync"
            : "Projects + Developers (read-only)"}
        </div>
      </td>
      <td className="px-5 py-4">
        <select
          disabled={pending}
          value={props.ask_alpha_access}
          onChange={(e) =>
            commit({ ask_alpha_access: e.target.value as UserRowProps["ask_alpha_access"] })
          }
          className="h-9 rounded-md border border-border bg-card px-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        >
          <option value="none">No access</option>
          <option value="read">Read only</option>
          <option value="write">Read &amp; write</option>
        </select>
        <div className="mt-1 text-[10px] text-muted-foreground">
          {props.ask_alpha_access === "write"
            ? "Can chat &amp; edit projects via Alpha"
            : props.ask_alpha_access === "read"
              ? "Can chat with Alpha (read-only)"
              : "Hidden from this user"}
        </div>
      </td>
      <td className="px-5 py-4 text-right">
        {props.isSelf ? (
          <span className="text-xs text-muted-foreground">{pending ? "Saving…" : "Saved"}</span>
        ) : (
          <button
            type="button"
            onClick={remove}
            disabled={pending}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="Delete user"
            title="Delete user"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </td>
    </tr>
  );
}
