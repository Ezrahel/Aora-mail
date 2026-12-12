import { FOUNDER, SITE, SOCIAL_LINKS } from "@/lib/constants/site";
import { JOURNEY_STEPS } from "@/lib/constants/journey";
import type { Plan } from "@/types";

const ORGANIZATION_ID = `${SITE.url}/#organization`;
const FOUNDER_ID = `${SITE.url}/founder#person`;

const founderPerson = {
  "@type": "Person",
  "@id": FOUNDER_ID,
  name: FOUNDER.name,
  alternateName: FOUNDER.alternateName,
  givenName: FOUNDER.givenName,
  familyName: FOUNDER.familyName,
  jobTitle: `${FOUNDER.role}, ${SITE.legalName}`,
  url: `${SITE.url}/founder`,
  sameAs: [...FOUNDER.linkedIn.map((profile) => profile.url), FOUNDER.website],
  description: `${FOUNDER.role} of ${SITE.legalName}. ${FOUNDER.headline}.`,
  knowsAbout: [...FOUNDER.knowsAbout],
  alumniOf: { "@type": "CollegeOrUniversity", name: FOUNDER.alumniOf },
  nationality: { "@type": "Country", name: "Nigeria" },
  worksFor: { "@id": ORGANIZATION_ID },
  ...(FOUNDER.image ? { image: `${SITE.url}${FOUNDER.image}` } : {}),
};

/** Structured data, escaped so that content can't break out of the script tag. */
export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

export const siteGraph = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": ORGANIZATION_ID,
      name: SITE.name,
      legalName: SITE.legalName,
      url: SITE.url,
      logo: `${SITE.url}/icons/icon-512.png`,
      description: SITE.description,
      email: SITE.supportEmail,
      slogan: SITE.tagline,
      sameAs: SOCIAL_LINKS.map((link) => link.url),
      founder: { "@id": FOUNDER_ID },
      areaServed: [{ "@type": "Country", name: "Nigeria" }, "Worldwide"],
      knowsAbout: ["Business email hosting", "Custom domain email", "DNS configuration", "MX, SPF, DKIM and DMARC records"],
      contactPoint: [
        { "@type": "ContactPoint", contactType: "customer support", email: SITE.supportEmail, telephone: SITE.whatsapp.display.replace(/\s/g, ""), url: `${SITE.url}/contact`, areaServed: "NG", availableLanguage: ["English"] },
      ],
    },
    {
      "@type": "WebSite",
      "@id": `${SITE.url}/#website`,
      url: SITE.url,
      name: SITE.name,
      description: SITE.description,
      inLanguage: "en-NG",
      publisher: { "@id": ORGANIZATION_ID },
    },
    founderPerson,
  ],
};

export function aboutGraph() {
  return {
    "@context": "https://schema.org",
    "@type": "AboutPage",
    "@id": `${SITE.url}/about#page`,
    url: `${SITE.url}/about`,
    name: `About ${SITE.legalName}`,
    description: `${SITE.legalName} is the most affordable business email platform in Nigeria.`,
    isPartOf: { "@id": `${SITE.url}/#website` },
    about: { "@id": ORGANIZATION_ID },
    mainEntity: { "@id": ORGANIZATION_ID },
  };
}

export function founderGraph() {
  return {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    "@id": `${SITE.url}/founder#page`,
    url: `${SITE.url}/founder`,
    name: `${FOUNDER.name}, ${FOUNDER.role} of ${SITE.legalName}`,
    isPartOf: { "@id": `${SITE.url}/#website` },
    mainEntity: { "@id": FOUNDER_ID },
  };
}

export function pricingGraph(plans: Plan[]) {
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    name: "Business email hosting",
    serviceType: "Business email hosting",
    description: SITE.description,
    provider: { "@id": ORGANIZATION_ID },
    areaServed: { "@type": "Country", name: "Nigeria" },
    offers: plans.map((plan) => ({
      "@type": "Offer",
      name: `${plan.name} plan`,
      description: plan.features.join(", "),
      url: `${SITE.url}/register?plan=${plan.slug}`,
      availability: "https://schema.org/InStock",
      priceSpecification: [
        { "@type": "UnitPriceSpecification", price: plan.priceYearlyUsd, priceCurrency: SITE.currency, unitText: "YEAR" },
        ...(plan.priceSemiannualUsd != null
          ? [{ "@type": "UnitPriceSpecification", price: plan.priceSemiannualUsd, priceCurrency: SITE.currency, referenceQuantity: { "@type": "QuantitativeValue", value: 6, unitCode: "MON" } }]
          : []),
        ...(plan.priceMonthlyUsd != null
          ? [{ "@type": "UnitPriceSpecification", price: plan.priceMonthlyUsd, priceCurrency: SITE.currency, unitText: "MONTH" }]
          : []),
      ],
    })),
  };
}

export function howToGraph() {
  return {
    "@context": "https://schema.org",
    "@type": "HowTo",
    name: "How to set up business email on your own domain",
    description: "Set up professional email on a domain you own in four guided steps with Aora.",
    totalTime: "PT15M",
    tool: [{ "@type": "HowToTool", name: "A registered domain name" }],
    step: JOURNEY_STEPS.map((step, index) => ({
      "@type": "HowToStep",
      position: index + 1,
      name: step.title,
      text: step.body,
      url: `${SITE.url}/how-it-works#journey`,
    })),
  };
}

export function faqGraph(items: Array<{ q: string; a: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };
}
