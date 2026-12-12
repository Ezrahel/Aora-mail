"use client";

import Link from "next/link";
import { useEffect } from "react";
import { buttonClasses } from "@/components/ui/button";
import { ErrorScreen } from "@/components/errors/error-screen";

export default function Error({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <ErrorScreen
      code={error.digest ? `Error · ref ${error.digest}` : "Something went wrong"}
      title="We hit a snag."
      body="Something went wrong on our side while loading this page. Your mailboxes and mail are not affected. Please try again; if it keeps happening, check our status page or tell us the reference above."
    >
      <button type="button" onClick={() => retry()} className={buttonClasses("accent", "lg")}>Try again</button>
      <Link href="/status" className={buttonClasses("secondary", "lg")}>System status</Link>
      <Link href="/" className={buttonClasses("ghost", "lg")}>Back to home</Link>
    </ErrorScreen>
  );
}
