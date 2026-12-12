import { OG_SIZE, OG_TYPE, renderOgImage } from "@/lib/seo/og-image";

export const alt = "About Aora Mail: the most affordable business email platform in Nigeria";
export const size = OG_SIZE;
export const contentType = OG_TYPE;

export default function Image() {
  return renderOgImage({ eyebrow: "About Aora", title: "Professional email, priced for every business." });
}
