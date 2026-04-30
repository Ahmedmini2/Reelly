import { PageHeader } from "@/components/admin/page-header";
import { AddUserManually } from "@/components/users/add-user-manually";
import { InviteUser } from "@/components/users/invite-user";
import { UserRow } from "@/components/users/user-row";
import { presignAvatar } from "@/lib/avatars";
import { requireAdmin } from "@/lib/auth";
import { createSupabaseServiceClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface ProfileRow {
  id: string;
  email: string | null;
  role: "admin" | "salesagent";
  ask_alpha_access: "none" | "read" | "write";
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  avatar_key: string | null;
  created_at: string;
}

export default async function UsersPage() {
  const { user } = await requireAdmin();

  const svc = createSupabaseServiceClient();
  const { data, error } = await svc
    .from("profiles")
    .select(
      "id, email, role, ask_alpha_access, first_name, last_name, phone, avatar_key, created_at",
    )
    .order("created_at", { ascending: false });

  const rows = (data ?? []) as ProfileRow[];

  // Presign every avatar in one parallel batch — single round-trip per row.
  const avatarUrls = await Promise.all(rows.map((p) => presignAvatar(p.avatar_key)));

  return (
    <div className="px-8 py-10">
      <PageHeader
        eyebrow="Workspace"
        title="Users & access"
        description="Add team members, control what they can edit, and manage Ask Alpha access."
      />

      <div className="mb-6 flex flex-wrap items-center justify-end gap-2">
        <InviteUser />
        <AddUserManually />
      </div>

      {error && (
        <div className="mb-4 rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error.message}
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-border/70 bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border/70 text-left [&>th]:px-5 [&>th]:py-3">
              <th className="col-label">Member</th>
              <th className="col-label">CMS role</th>
              <th className="col-label">Ask Alpha</th>
              <th className="col-label w-16 text-right" />
            </tr>
          </thead>
          <tbody>
            {rows.map((p, i) => (
              <UserRow
                key={p.id}
                id={p.id}
                email={p.email}
                role={p.role}
                ask_alpha_access={p.ask_alpha_access}
                first_name={p.first_name}
                last_name={p.last_name}
                phone={p.phone}
                avatar_url={avatarUrls[i]}
                created_at={p.created_at}
                isSelf={p.id === user.id}
              />
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="p-12 text-center text-sm text-muted-foreground">
                  No users yet. Invite someone or add them manually above.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-4 grid gap-3 text-xs text-muted-foreground sm:grid-cols-3">
        <div className="rounded-md border border-border/70 bg-card px-3 py-2">
          <div className="font-medium text-foreground">CMS roles</div>
          Admin gets full CMS access, including users &amp; sync. SalesAgent can browse Projects
          and Developers (read-only).
        </div>
        <div className="rounded-md border border-border/70 bg-card px-3 py-2">
          <div className="font-medium text-foreground">Ask Alpha access</div>
          None hides the assistant. Read lets the user query data. Read &amp; write lets the user
          edit projects through chat.
        </div>
        <div className="rounded-md border border-border/70 bg-card px-3 py-2">
          <div className="font-medium text-foreground">Invite vs Add manually</div>
          Invite sends a magic-link email. Manual creates the account immediately with a password
          you set — useful when SMTP is down or for in-person onboarding.
        </div>
      </div>
    </div>
  );
}
