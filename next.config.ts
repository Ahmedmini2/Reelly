import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "**.amazonaws.com" },
      { protocol: "https", hostname: "**.reelly.io" },
      { protocol: "https", hostname: "api-reelly.up.railway.app" },
    ],
  },
  // Don't bundle the Chromium tarball or the puppeteer-core wrapper into the
  // serverless function — let Node require them from node_modules at runtime.
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
  // Tracing won't pick up files we read via fs.readFile from src/templates,
  // so explicitly include them in the lambda bundle for the Ask Alpha route.
  outputFileTracingIncludes: {
    "/api/ask-alpha": ["./src/templates/**/*"],
    "/api/ask-alpha/route": ["./src/templates/**/*"],
  },
  experimental: {
    serverActions: { bodySizeLimit: "10mb" },
  },
};

export default nextConfig;
