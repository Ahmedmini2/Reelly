#!/usr/bin/env node
/**
 * One-off probe to see actual Reelly API response shapes.
 * Usage:
 *   REELLY_API_KEY=... node scripts/probe-reelly.mjs
 *   REELLY_API_KEY=... node scripts/probe-reelly.mjs 12345   # single project id
 *
 * Dumps JSON to ./tmp/reelly-*.json so we can refine zod schemas.
 */
import { writeFile, mkdir } from "node:fs/promises";

const base = process.env.REELLY_API_BASE ?? "https://api-reelly.up.railway.app/api/v2/clients";
const key = process.env.REELLY_API_KEY;
if (!key) { console.error("set REELLY_API_KEY"); process.exit(1); }

const headers = { "X-API-Key": key, accept: "application/json" };
await mkdir("tmp", { recursive: true });

async function hit(path, file) {
  const res = await fetch(`${base}${path}`, { headers });
  const text = await res.text();
  console.log(`${path} -> ${res.status} (${text.length} bytes)`);
  await writeFile(`tmp/${file}`, text);
}

const id = process.argv[2];
await hit("/projects/markers", "markers.json");
await hit("/projects?limit=3", "projects-list.json");
if (id) await hit(`/projects/${id}`, `project-${id}.json`);
else console.log("pass a project id as argv[2] to also dump a single project");
