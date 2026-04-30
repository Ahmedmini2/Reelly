import {
  DeleteObjectCommand,
  GetObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "@/lib/env";

let _client: S3Client | null = null;

export function s3(): S3Client {
  if (_client) return _client;
  const credentials =
    env.AWS_ACCESS_KEY_ID() && env.AWS_SECRET_ACCESS_KEY()
      ? {
          accessKeyId: env.AWS_ACCESS_KEY_ID()!,
          secretAccessKey: env.AWS_SECRET_ACCESS_KEY()!,
        }
      : undefined;
  _client = new S3Client({ region: env.AWS_REGION(), credentials });
  return _client;
}

export interface UploadStreamInput {
  key: string;
  body: ReadableStream | Buffer | Uint8Array;
  contentType?: string;
  contentLength?: number;
}

export async function uploadToS3(input: UploadStreamInput) {
  const bucket = env.AWS_S3_BUCKET();
  const uploader = new Upload({
    client: s3(),
    params: {
      Bucket: bucket,
      Key: input.key,
      Body: input.body as unknown as ReadableStream,
      ContentType: input.contentType,
      ContentLength: input.contentLength,
    },
  });
  await uploader.done();
  return { bucket, key: input.key };
}

export async function deleteFromS3(key: string) {
  await s3().send(new DeleteObjectCommand({ Bucket: env.AWS_S3_BUCKET(), Key: key }));
}

export interface PresignGetOptions {
  expiresIn?: number;
  /** Override Content-Type header S3 returns (useful when stored object has octet-stream) */
  responseContentType?: string;
  /** Override Content-Disposition (e.g. `inline; filename="brochure.pdf"`) */
  responseContentDisposition?: string;
}

export async function presignGetUrl(key: string, options: PresignGetOptions = {}): Promise<string> {
  return getSignedUrl(
    s3(),
    new GetObjectCommand({
      Bucket: env.AWS_S3_BUCKET(),
      Key: key,
      ResponseContentType: options.responseContentType,
      ResponseContentDisposition: options.responseContentDisposition,
    }),
    { expiresIn: options.expiresIn ?? 900 },
  );
}

export function publicObjectUrl(key: string): string | null {
  const base = env.AWS_S3_PUBLIC_BASE_URL();
  return base ? `${base.replace(/\/$/, "")}/${key}` : null;
}
