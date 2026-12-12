import { ArrowUpRight, Mail } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { InstagramIcon } from "@/components/brand/instagram-icon";
import { WhatsAppIcon } from "@/components/brand/whatsapp-icon";
import { FOUNDER, SITE, SOCIAL_LINKS } from "@/lib/constants/site";
import { publicPage } from "@/lib/seo/metadata";

export const metadata: Metadata = publicPage({
  title: "Contact Aora Mail",
  description: `Talk to the Aora Mail team about business email for your company. Email ${SITE.supportEmail}, chat on WhatsApp at ${SITE.whatsapp.display}, or follow us on Instagram.`,
  path: "/contact",
});

const instagram = SOCIAL_LINKS[0];

const CHANNELS = [
  {
    icon: WhatsAppIcon,
    label: "WhatsApp",
    value: SITE.whatsapp.display,
    body: "The quickest way to reach us for questions about plans, setup or your account.",
    href: SITE.whatsapp.url,
    cta: "Chat on WhatsApp",
    external: true,
    primary: true,
  },
  {
    icon: Mail,
    label: "Email support",
    value: SITE.supportEmail,
    body: "For account, billing and technical questions. Include your domain so we can help faster.",
    href: `mailto:${SITE.supportEmail}`,
    cta: "Send an email",
    external: false,
    primary: false,
  },
  {
    icon: InstagramIcon,
    label: "Instagram",
    value: instagram.handle,
    body: "Product news, tips for professional email, and updates from the team.",
    href: instagram.url,
    cta: "Follow us",
    external: true,
    primary: false,
  },
];

export default function ContactPage() {
  return (
    <div data-scene={5} className="mx-auto max-w-[1240px] px-5 pb-24 pt-32 sm:px-8 sm:pt-40">
      <header className="max-w-[44rem]">
        <p className="eyebrow rise">Contact</p>
        <h1 className="text-display rise mt-6 text-ink" style={{ "--i": 1 } as React.CSSProperties}>Talk to a person.</h1>
        <p className="rise mt-6 text-[18px] leading-8 text-ink-soft" style={{ "--i": 2 } as React.CSSProperties}>
          Whether you are choosing a plan, connecting a domain or need help with a mailbox, the Aora team is here to help.
        </p>
      </header>

      <div className="rise mt-14 grid gap-4 md:grid-cols-3" style={{ "--i": 3 } as React.CSSProperties}>
        {CHANNELS.map(({ icon: Icon, ...channel }) => (
          <a
            key={channel.label}
            href={channel.href}
            {...(channel.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            className={`panel crosshair group flex flex-col rounded-lg p-7 transition hover:border-border-strong ${channel.primary ? "ring-1 ring-accent/40" : ""}`}
          >
            <Icon className={`size-6 ${channel.primary ? "text-accent" : "text-ink"}`} />
            <p className="eyebrow mt-6">{channel.label}</p>
            <p className="mt-3 text-[20px] font-medium tracking-[-0.02em] text-ink">{channel.value}</p>
            <p className="mt-3 flex-1 text-[15px] leading-6 text-muted">{channel.body}</p>
            <span className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-ink transition group-hover:text-accent">{channel.cta} <ArrowUpRight className="size-4" /></span>
          </a>
        ))}
      </div>

      <section className="mt-16 grid gap-8 border-t border-border pt-14 md:grid-cols-3">
        <div>
          <p className="eyebrow">Already a customer?</p>
          <p className="mt-4 text-[15px] leading-6 text-muted">Sign in to manage mailboxes, DNS and billing yourself. <Link href="/login" className="text-ink underline decoration-border-strong underline-offset-4 hover:text-accent">Customer login</Link></p>
        </div>
        <div>
          <p className="eyebrow">Is something down?</p>
          <p className="mt-4 text-[15px] leading-6 text-muted">Check live mail and dashboard status before getting in touch. <Link href="/status" className="text-ink underline decoration-border-strong underline-offset-4 hover:text-accent">System status</Link></p>
        </div>
        <div>
          <p className="eyebrow">Press and partnerships</p>
          <p className="mt-4 text-[15px] leading-6 text-muted">Logos, company facts and founder details are in the <Link href="/press" className="text-ink underline decoration-border-strong underline-offset-4 hover:text-accent">press kit</Link>. To reach {FOUNDER.name} directly, use <a href={FOUNDER.linkedIn[0].url} target="_blank" rel="noopener noreferrer" className="text-ink underline decoration-border-strong underline-offset-4 hover:text-accent">LinkedIn</a>.</p>
        </div>
      </section>
    </div>
  );
}
