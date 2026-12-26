"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { APP_STORE_URL, appStoreUrl } from "@/components/landing/appStore";
import styles from "./app-store-badge.module.css";

/**
 * Apple's unaltered "Download on the App Store" badge. Apple's guidelines
 * allow only the black badge on light backgrounds and the white badge on dark
 * ones, at least 40px tall with clear space of a quarter of its height, so
 * the surrounding box keeps padding and `height` is never set below 40.
 * Only 40 and 48 are supported: padding lives in the CSS module per height.
 * Both SVGs are Apple's originals, 119.66 x 40 at height 40.
 */
export function AppStoreBadge({
  tone = "black",
  height = 48,
  flushStart = false,
}: {
  tone?: "black" | "white";
  height?: 40 | 48;
  /** Pull the badge's clear-space padding outside a left-aligned text edge. */
  flushStart?: boolean;
}) {
  const [href, setHref] = useState(APP_STORE_URL);
  // Read in the browser so the pages stay static; sessionStorage keeps the
  // source when a visitor moves from the landing page to a restaurant page.
  useEffect(() => {
    const fromUrl = /[?&]src=([^&]*)/.exec(window.location.search)?.[1];
    if (fromUrl && appStoreUrl(fromUrl) !== APP_STORE_URL) {
      sessionStorage.setItem("fitsy-src", fromUrl);
    }
    setHref(appStoreUrl(sessionStorage.getItem("fitsy-src")));
  }, []);
  const classes = [
    styles.badge,
    height === 40 ? styles.badgeCompact : "",
    flushStart ? styles.flush : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <a href={href} className={classes}>
      <Image
        src={`/app-store/download-${tone}.svg`}
        alt="Download on the App Store"
        width={Math.round((height * 119.66407) / 40)}
        height={height}
        unoptimized
      />
    </a>
  );
}

/** Hero and closing call to action: the badge with the availability note. */
export function AppStoreCta({ align = "start" }: { align?: "start" | "center" }) {
  return (
    <div className={align === "center" ? styles.ctaCenter : styles.cta}>
      <AppStoreBadge flushStart={align !== "center"} />
      <p className={styles.note}>iPhone, Los Angeles first.</p>
    </div>
  );
}
