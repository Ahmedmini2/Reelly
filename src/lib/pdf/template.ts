import fs from "node:fs/promises";
import path from "node:path";
import nunjucks from "nunjucks";

let _env: nunjucks.Environment | null = null;
let _inlineCss: string | null = null;
let _logoGreen: string | null = null;

const TEMPLATES_DIR = path.join(process.cwd(), "src", "templates");

function getEnv(): nunjucks.Environment {
  if (_env) return _env;
  _env = new nunjucks.Environment(new nunjucks.FileSystemLoader(TEMPLATES_DIR), {
    autoescape: true,
    throwOnUndefined: false,
  });
  return _env;
}

async function loadInlineCss(): Promise<string> {
  if (_inlineCss != null) return _inlineCss;
  const css = await fs.readFile(path.join(TEMPLATES_DIR, "assets", "colors_and_type.css"), "utf8");
  // The shipped tokens file imports a local fonts.css. We replaced the local
  // font-face block with a Google Fonts <link> in the template head, so strip
  // the @import here to avoid a 404 when the renderer tries to resolve it.
  _inlineCss = css.replace(/@import\s+url\(['"]?\.\/fonts\/fonts\.css['"]?\);?/g, "");
  return _inlineCss;
}

async function loadLogoDataUrl(filename: string): Promise<string> {
  const buf = await fs.readFile(path.join(TEMPLATES_DIR, "assets", filename));
  return `data:image/png;base64,${buf.toString("base64")}`;
}

export interface ProjectTemplateContext {
  name: string;
  reference_code?: string | null;
  subtitle?: string | null;
  hero_eyebrow?: string | null;
  hero_image_url?: string | null;
  hero_image_alt?: string | null;
  /** Page 1 meta grid: 4 cells. */
  bedrooms?: string | null;
  property_types?: string | null;
  handover?: string | null;
  builtup_sqft?: string | null;
  /** Page 1 left column: payment plan stages (replaces Key Features). */
  payment_plan?: Array<{ stage: string; pct: string }>;
  price_rows?: Array<{ label: string; currency: string; amount: string }>;
  /** Page 2 sections. */
  gallery?: Array<{ url: string; caption?: string | null }>;
  amenities?: string[];
  /** Per-bedroom-variant floor plans, sourced from project_units / typical_units. */
  unit_layouts?: Array<{ url: string; label: string; level?: string | null }>;
  /** 2 by default. Becomes 3 when unit_layouts exist (their own page). */
  total_pages?: number;
}

export async function renderQuickLookHtml(project: ProjectTemplateContext): Promise<string> {
  const env = getEnv();
  if (!_logoGreen) _logoGreen = await loadLogoDataUrl("allegiance-green.png");
  const inlineCss = await loadInlineCss();
  return env.render("villa-quick-look.njk", {
    project,
    inline_css: inlineCss,
    logo_green: _logoGreen,
  });
}
