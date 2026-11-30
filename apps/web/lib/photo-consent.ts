export const PHOTO_CONSENT_KEY = "kroad-photo-consent-v1";
export const PHOTO_CONSENT_VERSION = "2026-11-30";
export function hasPhotoConsent(raw: string | null): boolean {
  try {
    const value = JSON.parse(raw ?? "null");
    return value?.version === PHOTO_CONSENT_VERSION && value.granted === true && typeof value.grantedAt === "string" && Number.isFinite(Date.parse(value.grantedAt));
  } catch { return false; }
}
export function photoConsentRecord() {
  return JSON.stringify({ version: PHOTO_CONSENT_VERSION, granted: true, grantedAt: new Date().toISOString() });
}
