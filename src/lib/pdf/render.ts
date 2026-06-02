import fs from "node:fs";
import path from "node:path";
import type { Browser } from "puppeteer-core";

/**
 * Common install paths for Google Chrome / Microsoft Edge per platform.
 * We try each in order and use the first that exists on disk. This means
 * `npm run dev` on a developer laptop "just works" without anyone having
 * to set PUPPETEER_EXECUTABLE_PATH.
 */
function findSystemBrowser(): string | null {
  const candidates: string[] = [];

  if (process.platform === "win32") {
    const programFiles = process.env["ProgramFiles"] ?? "C:\\Program Files";
    const programFilesX86 = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
    const localAppData = process.env["LOCALAPPDATA"] ?? "";
    candidates.push(
      path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
      localAppData ? path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe") : "",
      path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(programFiles, "Chromium", "Application", "chrome.exe"),
    );
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    );
  } else if (process.platform === "linux") {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/snap/bin/chromium",
    );
  }

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Launch headless Chromium.
 *
 * Order of preference:
 *   1. Explicit override via PUPPETEER_EXECUTABLE_PATH.
 *   2. On Linux serverless (Vercel, AWS Lambda, etc.) → @sparticuz/chromium,
 *      which ships a precompiled Linux x64 binary bundled in a tarball.
 *   3. Anywhere else (local dev on Windows / macOS / Linux desktop) → an
 *      autodetected system Chrome / Edge / Chromium.
 *
 * We DO NOT use @sparticuz/chromium on Windows or macOS — its binary is a
 * Linux ELF and `puppeteer.launch()` will throw "Failed to launch the
 * browser process" with no useful detail.
 */
async function launchBrowser(): Promise<Browser> {
  const puppeteer = (await import("puppeteer-core")).default;

  // 1. Explicit override always wins.
  const override = process.env.PUPPETEER_EXECUTABLE_PATH;
  if (override) {
    console.log(`[pdf] launching Chromium via PUPPETEER_EXECUTABLE_PATH: ${override}`);
    return puppeteer.launch({
      executablePath: override,
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });
  }

  // 2. Linux containers (Railway, Render, Fly, Vercel, Lambda, Docker, etc.)
  //    → @sparticuz/chromium. We try a system browser first so a developer
  //    on a Linux desktop with Chrome installed gets the native binary, but
  //    fall back to Sparticuz so a fresh Linux container "just works"
  //    without anyone provisioning Chromium via the buildpack.
  if (process.platform === "linux") {
    const systemBrowser = findSystemBrowser();
    if (systemBrowser) {
      console.log(`[pdf] launching Chromium via system browser: ${systemBrowser}`);
      return puppeteer.launch({
        executablePath: systemBrowser,
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox"],
      });
    }
    console.log("[pdf] no system browser found on Linux — falling back to @sparticuz/chromium");
    try {
      const chromiumModule = (await import("@sparticuz/chromium")) as unknown as {
        default: {
          args: string[];
          defaultViewport: { width: number; height: number; deviceScaleFactor: number } | null;
          executablePath: (path?: string) => Promise<string>;
          headless: boolean | "shell";
        };
      };
      const chromium = chromiumModule.default;
      const path = await chromium.executablePath();
      console.log(`[pdf] Sparticuz Chromium resolved at ${path}`);
      return puppeteer.launch({
        args: chromium.args,
        defaultViewport: chromium.defaultViewport ?? undefined,
        executablePath: path,
        headless: chromium.headless as unknown as boolean,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        "PDF generation: no system Chromium and @sparticuz/chromium failed to load. " +
          "On Railway, add nixpacks.toml with aptPkgs=[chromium] to install /usr/bin/chromium. " +
          `Underlying error: ${detail}`,
      );
    }
  }

  // 3. Windows / macOS dev → autodetect a system Chrome / Edge.
  const systemBrowser = findSystemBrowser();
  if (!systemBrowser) {
    throw new Error(
      "PDF generation: no Chrome / Edge / Chromium found on this machine. " +
        "Install Google Chrome or Microsoft Edge, or set PUPPETEER_EXECUTABLE_PATH " +
        "in .env.local to the path of your browser executable.",
    );
  }
  return puppeteer.launch({
    executablePath: systemBrowser,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });
}

export interface RenderPdfOptions {
  /** Full HTML document. We set it via page.setContent so no temp file is written. */
  html: string;
  /** Render-time hard cap; fails fast instead of holding a Lambda open. */
  timeoutMs?: number;
}

/**
 * Render an HTML document to a print-ready A4 PDF buffer using headless
 * Chromium. The CSS already declares `@page { size: A4; margin: 0 }` and
 * handles its own internal padding, so we MUST pass margin: 0 here too —
 * any non-zero PDF margin would stack on top of the CSS padding.
 *
 * print_background is non-negotiable: the design relies on filled section
 * backgrounds (deep green price card, cream surfaces). Without this flag
 * Chromium drops them.
 */
export async function renderPdf({ html, timeoutMs = 45_000 }: RenderPdfOptions): Promise<Buffer> {
  let browser: Browser;
  try {
    browser = await launchBrowser();
  } catch (err) {
    // Re-throw with a cleaner prefix so the agent's tool_result reads sensibly.
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Could not launch headless Chromium for PDF render: ${message}`);
  }
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(timeoutMs);
    page.setDefaultNavigationTimeout(timeoutMs);
    // `networkidle0` waits until there are 0 in-flight requests for ≥500ms.
    // Required so Google Fonts (Playfair Display) and S3 image URLs finish
    // loading before we capture — otherwise the first page falls back to
    // system serif and looks generic.
    await page.setContent(html, { waitUntil: "networkidle0", timeout: timeoutMs });

    // Belt-and-braces: explicitly wait for fonts to be ready in case
    // networkidle fires before font face load resolves.
    await page.evaluateHandle("document.fonts.ready");

    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: "0", right: "0", bottom: "0", left: "0" },
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => {});
  }
}
