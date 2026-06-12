# syntax=docker/dockerfile:1
#
# Allegiance CMS — Docker image for Railway / Render / Fly / self-host.
#
# Two-stage build:
#   builder  → full toolchain to compile Next.js
#   runner   → minimal Debian + Chromium + production node_modules
#
# Picked over Nixpacks because Sparticuz's bundled Chromium needs system
# libs (libnspr4, libnss3, ...) that Nixpacks' default base image doesn't
# include. apt-installed `chromium` pulls everything it needs as transitive
# deps in one shot.

# ============================================================
# Stage 1 — build
# ============================================================
FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

# NEXT_PUBLIC_* values are inlined into the client bundle by `next build`,
# so they must exist at build time. Railway passes service variables to
# Docker builds only when a matching ARG is declared.
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY

RUN npm run build

# Drop devDependencies after the build so the runtime image is smaller.
RUN npm prune --omit=dev

# ============================================================
# Stage 2 — runtime
# ============================================================
FROM node:22-bookworm-slim AS runner

# System Chromium + the shared libs headless Chrome needs.
# `chromium` pulls libnss3, libnspr4, libatk*, libcups2, libxkbcommon0,
# libxcomposite1, libxdamage1, libxfixes3, libxrandr2, libgbm1,
# libpango-1.0-0, libcairo2, libasound2 etc. automatically — we list a
# few explicitly as belt-and-braces against base-image drift.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      chromium \
      fonts-liberation \
      fonts-noto-color-emoji \
      libnss3 \
      libnspr4 \
      ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Tell puppeteer-core exactly where Chromium lives. Our render.ts launcher
# honors PUPPETEER_EXECUTABLE_PATH first and skips Sparticuz entirely.
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
ENV NODE_ENV=production

WORKDIR /app

# Bring the built app + production node_modules over from the builder.
# Includes .next/, public/, node_modules/, src/ (templates read at
# runtime), supabase/, package.json, next.config.ts.
COPY --from=builder /app /app

EXPOSE 3000

# Railway sets $PORT; Next 16 reads it via npm start.
CMD ["npm", "run", "start"]
