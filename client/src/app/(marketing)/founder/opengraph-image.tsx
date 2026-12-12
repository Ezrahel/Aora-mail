import { FOUNDER, SITE } from "@/lib/constants/site";
import { OG_SIZE, OG_TYPE, renderOgImage } from "@/lib/seo/og-image";

export const alt = `${FOUNDER.name}, ${FOUNDER.role} of ${SITE.legalName}`;
export const size = OG_SIZE;
export const contentType = OG_TYPE;

export default function Image() {
  return renderOgImage({ eyebrow: `${FOUNDER.role}, ${SITE.legalName}`, title: FOUNDER.name });
}
