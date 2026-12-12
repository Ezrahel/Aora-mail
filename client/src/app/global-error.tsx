"use client";

import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { ErrorScreen } from "@/components/errors/error-screen";
import { buttonClasses } from "@/components/ui/button";
import "./globals.css";

/** Replaces the root layout when it fails, so it brings its own html, body and styles. */
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <html lang="en-NG" className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`}>
      <body className="min-h-full bg-background text-ink">
        <title>Something went wrong | Aora</title>
        <ErrorScreen
          code={error.digest ? `Error · ref ${error.digest}` : "Something went wrong"}
          title="Aora couldn't load."
          body="An unexpected error stopped the site from loading. Your mailboxes and mail are not affected. Please try again in a moment."
        >
          <button type="button" onClick={() => retry()} className={buttonClasses("accent", "lg")}>Try again</button>
          {/* A plain link: client navigation may be what failed. */}
          <a href="/status" className={buttonClasses("secondary", "lg")}>System status</a>
        </ErrorScreen>
      </body>
    </html>
  );
}
