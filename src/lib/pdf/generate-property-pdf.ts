import { randomUUID } from "node:crypto";
import { buildProjectContext } from "@/lib/pdf/project-mapper";
import { renderPdf } from "@/lib/pdf/render";
import { renderQuickLookHtml } from "@/lib/pdf/template";
import { presignGetUrl, uploadToS3 } from "@/lib/s3/client";
import type { createSupabaseServiceClient } from "@/lib/supabase/server";

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;

export type PropertyPdfTemplate = "quick_look";

export interface GeneratePropertyPdfResult {
  url: string;
  key: string;
  project_id: number;
  project_name: string;
  template_used: PropertyPdfTemplate;
  page_count: number;
  size_bytes: number;
  warnings: string[];
}

export async function generatePropertyPdf(
  svc: ServiceClient,
  projectId: number,
  template: PropertyPdfTemplate = "quick_look",
): Promise<GeneratePropertyPdfResult | { error: string }> {
  const built = await buildProjectContext(svc, projectId);
  if (!built) return { error: `No project with id ${projectId}` };

  const html = await renderQuickLookHtml(built.context);
  const pdfBuffer = await renderPdf({ html });

  const key = `generated-pdfs/${projectId}/${randomUUID()}.pdf`;
  await uploadToS3({
    key,
    body: pdfBuffer,
    contentType: "application/pdf",
    contentLength: pdfBuffer.byteLength,
  });

  // 7-day presigned download link for the agent's reply.
  const url = await presignGetUrl(key, {
    expiresIn: 60 * 60 * 24 * 7,
    responseContentType: "application/pdf",
    responseContentDisposition: `inline; filename="${built.context.name.replace(/[^\w.\- ]+/g, "_")} - Quick Look.pdf"`,
  });

  return {
    url,
    key,
    project_id: projectId,
    project_name: built.context.name,
    template_used: template,
    page_count: built.context.total_pages ?? 2,
    size_bytes: pdfBuffer.byteLength,
    warnings: built.warnings,
  };
}
