export const APP_STORE_ID = "6763851364";
export const APP_STORE_URL = `https://apps.apple.com/app/id${APP_STORE_ID}`;
export const SITE_URL = "https://fitsy.org";
export const SHARE_IMAGE = "/og/fitsy-share.png";

/** Apple provider token for App Store Connect campaign links; it is public in every link. */
export const APP_STORE_PROVIDER_TOKEN = "128829215";

/**
 * Sources fitsy.org will pass on as Apple's campaign token (`ct`). Anything
 * else, including a stray or hostile `?src=`, falls back to the plain link so
 * App Store Connect never lists junk campaigns.
 */
export const APP_STORE_SOURCES = [
  "instagram",
  "tiktok",
  "youtube",
  "x",
  "threads",
  "facebook",
  "meta-ad",
  "meta-p1",
  "meta-p2",
  "meta-a1",
  "meta-a2",
  "meta-b1",
  "meta-b2",
] as const;

export function appStoreUrl(src?: string | null): string {
  const source = src?.trim().toLowerCase();
  if (!source || !(APP_STORE_SOURCES as readonly string[]).includes(source)) return APP_STORE_URL;
  return `${APP_STORE_URL}?pt=${APP_STORE_PROVIDER_TOKEN}&ct=${source}&mt=8`;
}
