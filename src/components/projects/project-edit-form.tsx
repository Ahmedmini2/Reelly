"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveProjectOverrides } from "./actions";

interface Project {
  id: number;
  name: string;
  country: string | null;
  district: string | null;
  description: string | null;
  min_price: number | null;
  max_price: number | null;
  currency: string | null;
  is_published: boolean;
  overrides: Record<string, unknown> | null;
}

const EDITABLE: { key: keyof Project; label: string; type?: string }[] = [
  { key: "name", label: "Name" },
  { key: "country", label: "Country" },
  { key: "district", label: "District" },
  { key: "currency", label: "Currency" },
  { key: "min_price", label: "Min price", type: "number" },
  { key: "max_price", label: "Max price", type: "number" },
  { key: "description", label: "Description" },
];

export function ProjectEditForm({ project }: { project: Project }) {
  const router = useRouter();
  const [state, setState] = useState<Project>(project);
  const [pending, startTransition] = useTransition();
  const [saved, setSaved] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaved(false);
    startTransition(async () => {
      await saveProjectOverrides(project.id, {
        name: state.name,
        country: state.country,
        district: state.district,
        currency: state.currency,
        min_price: state.min_price,
        max_price: state.max_price,
        description: state.description,
        is_published: state.is_published,
      });
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <form className="space-y-5" onSubmit={onSubmit}>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {EDITABLE.map((f) => (
          <div
            key={String(f.key)}
            className={f.key === "description" ? "space-y-2 md:col-span-2" : "space-y-2"}
          >
            <Label className="col-label">{f.label}</Label>
            {f.key === "description" ? (
              <textarea
                className="min-h-24 w-full rounded-md border border-input bg-card p-3 text-sm text-foreground shadow-sm placeholder:text-muted-foreground focus-visible:border-brand-gold-500/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                value={(state[f.key] as string) ?? ""}
                onChange={(e) => setState({ ...state, [f.key]: e.target.value })}
              />
            ) : (
              <Input
                type={f.type ?? "text"}
                value={(state[f.key] as string | number | null) ?? ""}
                onChange={(e) => {
                  const v =
                    f.type === "number"
                      ? e.target.value === ""
                        ? null
                        : Number(e.target.value)
                      : e.target.value;
                  setState({ ...state, [f.key]: v } as Project);
                }}
              />
            )}
          </div>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <input
          id="is_published"
          type="checkbox"
          checked={state.is_published}
          onChange={(e) => setState({ ...state, is_published: e.target.checked })}
        />
        <Label htmlFor="is_published">Published</Label>
      </div>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        {saved && <span className="text-sm text-emerald-600">Saved.</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        Edits here persist in <code>projects.overrides</code> and will survive the next resync.
      </p>
    </form>
  );
}
