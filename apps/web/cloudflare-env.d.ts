declare namespace Cloudflare {
  interface Env {
    KROAD_API_KEY?: string;
    GEMINI_API_KEY?: string;
    UWAT_MODEL?: string;
    KROAD_PHOTO_ML_MODE?: string;
    KROAD_PHOTO_ML_URL?: string;
    KROAD_PHOTO_ML_TOKEN?: string;
    KROAD_PHOTO_ML_TIMEOUT_MS?: string;
    KROAD_PUBLIC_ORIGIN?: string;
    KROAD_TEST_KEY?: string;
    KROAD_SECONDARY_ADMIN_USERNAME?: string;
    KROAD_SECONDARY_ADMIN_PASSWORD_HASH?: string;
    KROAD_ADMIN_USERNAME?: string;
    KROAD_ADMIN_PASSWORD_HASH?: string;
    KROAD_ADMIN_SESSION_SECRET?: string;
    DB?: D1Database;
    BUCKET?: R2Bucket;
  }
}
