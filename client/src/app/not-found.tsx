import type { Metadata } from "next";
import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { ErrorScreen } from "@/components/errors/error-screen";

export const metadata: Metadata = { title: "Page not found", robots: { index: false, follow: true } };

export default function NotFound() {
  return (
    <ErrorScreen
      code="Error 404"
      title="This address doesn't exist."
      body="Like an email sent to a typo, this page has nowhere to land. It may have moved, or the link may be mistyped."
    >
      <Link href="/" className={buttonClasses("accent", "lg")}>Back to home</Link>
      <Link href="/pricing" className={buttonClasses("secondary", "lg")}>See pricing</Link>
      <Link href="/contact" className={buttonClasses("ghost", "lg")}>Contact us</Link>
    </ErrorScreen>
  );
}
