import { Suspense } from "react";
import { Wordmark } from "@/components/brand/wordmark";
import { LoginForm } from "./login-form";

export default function LoginPage() {
  return (
    <main className="grid min-h-screen grid-cols-1 lg:grid-cols-2">
      {/* Silk brand panel */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-silk p-12 text-brand-cream lg:flex">
        <div>
          <Wordmark tone="light" suffix="Global Investment Advisory" />
        </div>

        <div className="max-w-md">
          <span className="eyebrow !text-brand-gold-300">Content Management</span>
          <h1 className="page-title mt-4 !text-brand-cream">
            The portfolio, <em className="font-normal italic">stewarded</em> from one quiet room.
          </h1>
          <hr className="rule-gold" />
          <p className="mt-6 text-sm leading-relaxed text-brand-cream/70">
            Mandates, developer records, and asset libraries — curated, mirrored, and published on
            behalf of our advisors and their clients.
          </p>
        </div>

        <div className="text-[11px] uppercase tracking-label text-brand-cream/50">
          London · New York · Dubai · Geneva · Singapore
        </div>
      </aside>

      {/* Ivory form */}
      <section className="flex items-center justify-center bg-background px-6 py-16">
        <div className="w-full max-w-sm">
          <Suspense>
            <LoginForm />
          </Suspense>
        </div>
      </section>
    </main>
  );
}
