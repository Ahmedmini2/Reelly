"use client";

import { useState, useTransition } from "react";
import { UserPlus, X } from "lucide-react";
import { createUserManually } from "@/app/(admin)/users/actions";
import { AvatarPicker } from "@/components/users/avatar-picker";

export function AddUserManually() {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setFeedback(null);
    startTransition(async () => {
      try {
        const res = await createUserManually(form);
        setFeedback({ ok: true, message: res.message });
        (e.target as HTMLFormElement).reset();
      } catch (err) {
        setFeedback({
          ok: false,
          message: err instanceof Error ? err.message : "Failed to create user.",
        });
      }
    });
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground shadow-sm transition hover:bg-primary/90"
      >
        <UserPlus className="h-3.5 w-3.5" /> Add manually
      </button>
    );
  }

  return (
    <div className="rounded-lg border border-border/70 bg-card p-5 shadow-sm">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="font-serif text-base font-medium text-foreground">Add user manually</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Creates the account immediately with a password you set. No email is sent — share the
            credentials with them yourself.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
          aria-label="Cancel"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
        <AvatarPicker />

        <div className="grid gap-3 md:col-span-1">
          <Field name="email" label="Email" type="email" required autoComplete="off" />
          <Field name="password" label="Password" type="password" required minLength={8} autoComplete="new-password" />
          <Field name="phone" label="Phone" type="tel" placeholder="+971 …" autoComplete="off" />
        </div>

        <Field name="first_name" label="First name" autoComplete="off" />
        <Field name="last_name" label="Last name" autoComplete="off" />

        <SelectField name="role" label="CMS role" defaultValue="salesagent">
          <option value="salesagent">SalesAgent</option>
          <option value="admin">Admin</option>
        </SelectField>
        <SelectField name="ask_alpha_access" label="Ask Alpha" defaultValue="none">
          <option value="none">No access</option>
          <option value="read">Read only</option>
          <option value="write">Read &amp; write</option>
        </SelectField>

        <div className="md:col-span-2 flex items-center justify-end gap-3 border-t border-border/60 pt-4">
          {feedback && (
            <div
              className={
                feedback.ok
                  ? "flex-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300"
                  : "flex-1 rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              }
            >
              {feedback.message}
            </div>
          )}
          <button
            type="submit"
            disabled={pending}
            className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {pending ? "Creating…" : "Create user"}
          </button>
        </div>
      </form>
    </div>
  );
}

function Field({
  name,
  label,
  type = "text",
  required = false,
  placeholder,
  minLength,
  autoComplete,
}: {
  name: string;
  label: string;
  type?: string;
  required?: boolean;
  placeholder?: string;
  minLength?: number;
  autoComplete?: string;
}) {
  return (
    <label className="space-y-1.5">
      <span className="col-label">{label}</span>
      <input
        name={name}
        type={type}
        required={required}
        placeholder={placeholder}
        minLength={minLength}
        autoComplete={autoComplete}
        className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
      />
    </label>
  );
}

function SelectField({
  name,
  label,
  defaultValue,
  children,
}: {
  name: string;
  label: string;
  defaultValue: string;
  children: React.ReactNode;
}) {
  return (
    <label className="space-y-1.5">
      <span className="col-label">{label}</span>
      <select
        name={name}
        defaultValue={defaultValue}
        className="h-9 w-full rounded-md border border-input bg-card px-2 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-ring"
      >
        {children}
      </select>
    </label>
  );
}
