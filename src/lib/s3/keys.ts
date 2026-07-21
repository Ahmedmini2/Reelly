export type AssetKind = "image" | "floor_plan" | "payment_plan" | "brochure" | "other";

const KIND_FOLDER: Record<AssetKind, string> = {
  image: "images",
  floor_plan: "floor-plans",
  payment_plan: "payment-plans",
  brochure: "brochures",
  other: "other",
};

/**
 * URL/filesystem-safe slug. Handles unicode, collapses whitespace/punctuation,
 * strips leading/trailing dashes, caps length.
 */
export function slugify(input: string | null | undefined, fallback = "untitled"): string {
  if (!input) return fallback;
  const slug = input
    .normalize("NFKD")
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 64);
  return slug || fallback;
}

/** Extract a human-readable filename stem from a URL path, e.g.
 *  "https://x.com/path/LIV-LUX-Daytime.jpg" → "liv-lux-daytime"
 */
function stemFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const base = decodeURIComponent(u.pathname.split("/").pop() ?? "");
    const noExt = base.replace(/\.[a-z0-9]{2,5}$/i, "");
    return slugify(noExt, "");
  } catch {
    return "";
  }
}

export interface BuildKeyInput {
  developerName: string | null | undefined;
  projectName: string;
  kind: AssetKind;
  sourceUrl: string;
  sourceHash: string; // sha256 hex of URL — provides collision safety
  extension: string; // ".jpg", ".pdf", ""
  keyPrefix?: string; // e.g. "geniemap" — namespaces the object; omit for Reelly
}

/**
 * S3 key layout:
 *   {developer}/{project}/{kind}/{filename}-{hash8}{ext}
 *
 * Example:
 *   ellington/ellington-ocean-house/images/20-a1b2c3d4.jpg
 *
 * The hash8 suffix keeps the key stable (re-sync overwrites same object)
 * and avoids collisions when two URLs end with the same filename.
 */
export function buildAssetKey(input: BuildKeyInput): string {
  const developer = slugify(input.developerName, "unknown-developer");
  const project = slugify(input.projectName, `project-${input.sourceHash.slice(0, 8)}`);
  const folder = KIND_FOLDER[input.kind];
  const stem = stemFromUrl(input.sourceUrl) || input.sourceHash.slice(0, 12);
  const short = input.sourceHash.slice(0, 8);
  const filename = `${stem}-${short}${input.extension}`;
  const prefix = input.keyPrefix ? `${input.keyPrefix.replace(/\/$/, "")}/` : "";
  return `${prefix}${developer}/${project}/${folder}/${filename}`;
}
