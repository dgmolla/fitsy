/**
 * The city-launch notification email, sent only by the launch-day and notify
 * routes through launchNotify.ts. It lives apart from emailTemplates.ts because
 * routes the app calls import that file; this one is reached only by internal
 * routes, so scripts/verify/impact-plan.mjs finds it outside the app's import
 * reach (outsideAppReach) and selects no simulator run for it.
 */
import { brandEmailShell } from "@/lib/emailTemplates";

/**
 * Generates the subject and HTML body for a city-launch notification.
 * No footer — sendMarketingEmail appends it.
 */
export function launchEmailContent(city: string | null): {
  subject: string;
  html: string;
} {
  const where = city ? `in ${city}` : "in your city";
  const subject = `Fitsy just launched ${where}`;

  const bodyHtml = [
    `<h2 style="margin:0 0 16px;font-family:Georgia,serif;font-size:22px;`,
    `font-weight:400;color:#1B3A26;line-height:1.3;">We just went live ${where}.</h2>`,
    `<p style="margin:0 0 14px;">Great news — you asked us to let you know when Fitsy launched near you, so here we are.</p>`,
    `<p style="margin:0 0 14px;">We're live ${where} with hundreds of restaurants and thousands of menu items, each one mapped to its macros so you can find meals that actually fit your targets — protein, carbs, calories, whatever you're tracking.</p>`,
    `<p style="margin:0;">Download the app and tell it what you're after. We'll show you what's nearby.</p>`,
  ].join("");

  const html = brandEmailShell({
    preheader: `Fitsy is now live ${where} — find meals that fit your macros.`,
    bodyHtml,
    ctaText: "Get Fitsy on the App Store",
    ctaUrl: "https://apps.apple.com/app/id6763851364",
  });

  return { subject, html };
}
