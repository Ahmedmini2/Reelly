# Allegiance CMS

Next.js + Supabase + AWS S3 admin for ingesting and editing Reelly real-estate project data.

## Quick start

1. Copy env template:

   ```bash
   cp .env.example .env.local
   ```

   Fill in:
   - `REELLY_API_KEY` — from Reelly
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` — from your Supabase project
   - `AWS_REGION`, `AWS_S3_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` — once you create the S3 bucket

2. Run the migration in Supabase SQL editor:

   ```
   supabase/migrations/0001_init.sql
   ```

3. Create an auth user in the Supabase dashboard (Authentication → Users → Add user), then promote them to admin:

   ```sql
   update profiles set role = 'admin' where email = 'you@example.com';
   ```

4. Install + run:

   ```bash
   npm install
   npm run dev
   ```

5. Log in at http://localhost:3000/login, then hit **Sync** and press **Sync all from Reelly**.

## How it works

- `GET /projects/markers` → list of every project ID (cheap call)
- For each ID → `GET /projects/{id}` (full detail with media) → upsert into Postgres
- Every brochure / floor plan / image URL is recorded in `project_assets`, then downloaded and streamed into S3 at `projects/{id}/{kind}/{sha256(url)}.{ext}`
- The CMS stores edits in `projects.overrides` — the next sync won't overwrite them
- S3 bucket is private by default; images are served via 15-minute presigned URLs (`GET /api/assets/[id]/presign`)

## AWS S3 setup notes

When you're ready for S3:

1. Create a bucket (e.g. `reelly-assets-prod`) with "Block all public access" ON
2. Create an IAM user with a policy limited to that bucket:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
         "Resource": "arn:aws:s3:::reelly-assets-prod/*"
       },
       { "Effect": "Allow", "Action": ["s3:ListBucket"], "Resource": "arn:aws:s3:::reelly-assets-prod" }
     ]
   }
   ```

3. Put the access key + secret in `.env.local`
4. Leave `AWS_S3_PUBLIC_BASE_URL` empty → the CMS will presign on read

If you later want public hotlinkable URLs, flip the bucket to public-read and set `AWS_S3_PUBLIC_BASE_URL=https://<bucket>.s3.<region>.amazonaws.com`.

## Debugging the Reelly API

```bash
REELLY_API_KEY=... node scripts/probe-reelly.mjs 12345
```

Dumps the markers list, a 3-row project list, and one full project into `tmp/*.json` so you can inspect the actual response shape.

## File map

- `supabase/migrations/0001_init.sql` — schema, enums, RLS
- `src/lib/reelly/*` — API client + zod schemas
- `src/lib/sync/*` — orchestrator, upsert, download worker
- `src/lib/s3/client.ts` — upload/presign
- `src/app/api/sync/*` — trigger + poll
- `src/app/(admin)/*` — CMS pages
