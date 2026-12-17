import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import localFont from "next/font/local";
import "./globals.css";
import { APP_STORE_ID, SHARE_IMAGE, SITE_URL } from "@/components/landing/appStore";

const newsreader = localFont({
  src: [
    { path: "./fonts/newsreader.woff2", weight: "400", style: "normal" },
    { path: "./fonts/newsreader.woff2", weight: "700", style: "normal" },
    { path: "./fonts/newsreader-italic.woff2", weight: "400", style: "italic" },
    { path: "./fonts/newsreader-italic.woff2", weight: "700", style: "italic" },
  ],
  display: "swap",
  variable: "--font-newsreader",
  adjustFontFallback: "Times New Roman",
});

const outfit = localFont({
  src: "./fonts/outfit.woff2",
  display: "swap",
  variable: "--font-body",
  weight: "100 900",
});

const fraunces = localFont({
  src: [
    { path: "./fonts/fraunces.woff2", weight: "100 900", style: "normal" },
    { path: "./fonts/fraunces-italic.woff2", weight: "100 900", style: "italic" },
  ],
  display: "swap",
  variable: "--font-fraunces",
  adjustFontFallback: "Times New Roman",
  // Both local files retain the optical size axis used by the display CSS.
});

const nunito = localFont({
  src: [
    { path: "./fonts/nunito-sans.woff2", weight: "300", style: "normal" },
    { path: "./fonts/nunito-sans.woff2", weight: "400", style: "normal" },
    { path: "./fonts/nunito-sans.woff2", weight: "600", style: "normal" },
    { path: "./fonts/nunito-sans.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
  variable: "--font-nunito",
});

const SHARE_TITLE = "Fitsy — Find food that fits your macros";
const SHARE_DESCRIPTION =
  "Fitsy finds restaurants near you with meals that match your protein, carb, and fat targets. Eat out without blowing your plan.";
const SHARE_IMAGES = [
  { url: SHARE_IMAGE, width: 1200, height: 630, alt: "Fitsy: find food that fits your macros" },
];

// metadataBase makes the relative share-image URL absolute, which Open Graph
// and X crawlers require. Pages that set their own openGraph replace this
// whole object, so they re-declare their image instead of inheriting it.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SHARE_TITLE,
  description: SHARE_DESCRIPTION,
  itunes: { appId: APP_STORE_ID },
  openGraph: {
    type: "website",
    siteName: "Fitsy",
    title: SHARE_TITLE,
    description: SHARE_DESCRIPTION,
    images: SHARE_IMAGES,
  },
  // X falls back to the og:* tags for title, description and image, so child
  // pages that set their own openGraph keep a matching X preview.
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${newsreader.variable} ${outfit.variable} ${fraunces.variable} ${nunito.variable}`}>
      <body>{children}</body>
    </html>
  );
}
