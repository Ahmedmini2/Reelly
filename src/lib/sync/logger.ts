import type { SupabaseClient } from "@supabase/supabase-js";

export class SyncLogger {
  constructor(
    private supabase: SupabaseClient,
    private runId: number,
  ) {}

  private async write(level: "info" | "warn" | "error", message: string, meta?: unknown) {
    await this.supabase.from("sync_run_logs").insert({
      run_id: this.runId,
      level,
      message,
      meta: meta ?? null,
    });
    // Also mirror to server console for local dev
    const fn = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
    fn(`[sync#${this.runId}] ${message}`, meta ?? "");
  }

  info(message: string, meta?: unknown) { return this.write("info", message, meta); }
  warn(message: string, meta?: unknown) { return this.write("warn", message, meta); }
  error(message: string, meta?: unknown) { return this.write("error", message, meta); }
}
