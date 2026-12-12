import type { MetadataRoute } from "next";
import { SITE } from "@/lib/constants/site";

/** Account screens and the API are private; everything else is open to read. */
const PRIVATE = ["/api/", "/dashboard", "/onboarding"];

/**
 * AI crawlers named outright, so the site stays readable by assistants and
 * answer engines even if a host or CDN starts blocking unknown bots by default.
 */
const AI_AGENTS = [
  "GPTBot", "OAI-SearchBot", "ChatGPT-User",
  "ClaudeBot", "Claude-SearchBot", "Claude-User", "anthropic-ai",
  "PerplexityBot", "Perplexity-User",
  "Google-Extended", "Applebot-Extended",
  "Amazonbot", "meta-externalagent", "DuckAssistBot", "MistralAI-User", "cohere-ai", "CCBot",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: PRIVATE },
      { userAgent: AI_AGENTS, allow: ["/", "/llms.txt", "/llms-full.txt"], disallow: PRIVATE },
    ],
    sitemap: `${SITE.url}/sitemap.xml`,
    host: SITE.url,
  };
}
