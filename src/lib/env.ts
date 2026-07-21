function required(name: string, value: string | undefined): string {
  if (!value || value.length === 0) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const env = {
  REELLY_API_KEY: () => required("REELLY_API_KEY", process.env.REELLY_API_KEY),
  REELLY_API_BASE: () =>
    process.env.REELLY_API_BASE ?? "https://api-reelly.up.railway.app/api/v2/clients",

  GENI_MAP_API_KEY: () => required("GENI_MAP_API_KEY", process.env.GENI_MAP_API_KEY),
  GENIEMAP_API_BASE: () =>
    process.env.GENIEMAP_API_BASE ?? "https://api.geniemap.net/v1",

  SUPABASE_URL: () =>
    required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
  SUPABASE_ANON_KEY: () =>
    required("NEXT_PUBLIC_SUPABASE_ANON_KEY", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  SUPABASE_SERVICE_ROLE_KEY: () =>
    required("SUPABASE_SERVICE_ROLE_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY),

  AWS_REGION: () => required("AWS_REGION", process.env.AWS_REGION),
  AWS_S3_BUCKET: () => required("AWS_S3_BUCKET", process.env.AWS_S3_BUCKET),
  AWS_S3_PUBLIC_BASE_URL: () => process.env.AWS_S3_PUBLIC_BASE_URL ?? "",
  AWS_ACCESS_KEY_ID: () => process.env.AWS_ACCESS_KEY_ID,
  AWS_SECRET_ACCESS_KEY: () => process.env.AWS_SECRET_ACCESS_KEY,

  ANTHROPIC_API_KEY: () => required("ANTHROPIC_API_KEY", process.env.ANTHROPIC_API_KEY),
  ANTHROPIC_MODEL: () => process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-6",

  HEYGEN_API_KEY: () => required("HEYGEN_API_KEY", process.env.HEYGEN_API_KEY),
  HEYGEN_API_BASE: () => process.env.HEYGEN_API_BASE ?? "https://api.heygen.com",
  HEYGEN_DEFAULT_VOICE_ID: () => process.env.HEYGEN_DEFAULT_VOICE_ID ?? null,
  HEYGEN_DEFAULT_AVATAR_ID: () => process.env.HEYGEN_DEFAULT_AVATAR_ID ?? null,

  // WhatsApp Cloud API. The webhook reads these directly so they're
  // required-on-use (not at module load).
  META_WHATSAPP_PHONE_NUMBER_ID: () =>
    required("META_WHATSAPP_PHONE_NUMBER_ID", process.env.META_WHATSAPP_PHONE_NUMBER_ID),
  META_WHATSAPP_ACCESS_TOKEN: () =>
    required("META_WHATSAPP_ACCESS_TOKEN", process.env.META_WHATSAPP_ACCESS_TOKEN),
  META_WHATSAPP_APP_SECRET: () =>
    required("META_WHATSAPP_APP_SECRET", process.env.META_WHATSAPP_APP_SECRET),
  META_WHATSAPP_VERIFY_TOKEN: () =>
    required("META_WHATSAPP_VERIFY_TOKEN", process.env.META_WHATSAPP_VERIFY_TOKEN),
  META_WHATSAPP_API_BASE: () =>
    process.env.META_WHATSAPP_API_BASE ?? "https://graph.facebook.com/v22.0",
};
