import { llmsTxt, markdownResponse } from "@/lib/seo/llms";

export const dynamic = "force-static";

/** https://llmstxt.org: a short Markdown map of the site for AI agents. */
export function GET() {
  return markdownResponse(llmsTxt());
}
