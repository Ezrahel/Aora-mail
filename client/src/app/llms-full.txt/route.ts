import { llmsFullTxt, markdownResponse } from "@/lib/seo/llms";

export const dynamic = "force-static";

/** Everything an AI agent needs to describe Aora accurately, in one file. */
export function GET() {
  return markdownResponse(llmsFullTxt());
}
