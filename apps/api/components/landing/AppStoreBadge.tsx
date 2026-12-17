import Image from "next/image";
import { APP_STORE_URL } from "@/lib/appStore";

/**
 * Apple's unaltered "Download on the App Store" badge. Apple's guidelines
 * allow only the black badge on light backgrounds and the white badge on dark
 * ones, at least 40px tall with clear space of a quarter of its height, so
 * the surrounding box keeps padding and `height` is never set below 40.
 * Both SVGs are Apple's originals, 119.66 x 40 at height 40.
 */
export function AppStoreBadge({
  tone = "black",
  height = 48,
  flushStart = false,
}: {
  tone?: "black" | "white";
  height?: number;
  /** Pull the badge's clear-space padding outside a left-aligned text edge. */
  flushStart?: boolean;
}) {
  return (
    <a
      href={APP_STORE_URL}
      style={{
        display: "inline-block",
        padding: height / 4,
        marginLeft: flushStart ? -height / 4 : undefined,
        lineHeight: 0,
      }}
    >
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
    <div style={{ textAlign: align === "center" ? "center" : undefined }}>
      <AppStoreBadge flushStart={align !== "center"} />
      <p
        style={{
          fontSize: "0.8125rem",
          lineHeight: 1.5,
          color: "var(--text-soft)",
          margin: "0",
        }}
      >
        iPhone, Los Angeles first.
      </p>
    </div>
  );
}
