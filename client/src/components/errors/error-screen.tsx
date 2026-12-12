import Link from "next/link";
import { SpiralMark } from "@/components/brand/spiral-mark";
import { Logo } from "@/components/marketing/logo";
import { SITE } from "@/lib/constants/site";

/**
 * Shared layout for the 404 and error pages: the brand, a short explanation,
 * and ways forward. Kept free of data fetching so it renders when nothing else can.
 */
export function ErrorScreen({ code, title, body, children }: { code: string; title: string; body: string; children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-[100svh] flex-col bg-background">
      <header className="mx-auto flex h-16 w-full max-w-[1240px] items-center px-5 sm:px-8">
        <Link href="/" aria-label={`${SITE.name} home`}><Logo /></Link>
      </header>
      <main className="mx-auto flex w-full max-w-[1240px] flex-1 items-center px-5 py-16 sm:px-8">
        <div className="grid w-full items-center gap-12 lg:grid-cols-[1.2fr_1fr]">
          <div>
            <p className="eyebrow">{code}</p>
            <h1 className="text-display mt-6 text-ink">{title}</h1>
            <p className="mt-6 max-w-[32rem] text-[17px] leading-7 text-muted">{body}</p>
            <div className="mt-10 flex flex-wrap gap-3">{children}</div>
            <p className="mt-12 text-[14px] text-muted">
              Need help? <a href={SITE.whatsapp.url} target="_blank" rel="noopener noreferrer" className="text-ink hover:text-accent">WhatsApp {SITE.whatsapp.display}</a> or <a href={`mailto:${SITE.supportEmail}`} className="text-ink hover:text-accent">{SITE.supportEmail}</a>
            </p>
          </div>
          <div aria-hidden className="relative mx-auto hidden aspect-square w-full max-w-[380px] lg:block">
            <SpiralMark className="absolute inset-0 size-full text-accent opacity-90" />
            <SpiralMark className="absolute inset-0 size-full scale-110 text-accent opacity-10 blur-2xl" />
          </div>
        </div>
      </main>
    </div>
  );
}
