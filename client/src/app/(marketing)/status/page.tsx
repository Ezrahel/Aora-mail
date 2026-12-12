import type { Metadata } from "next";
import { StatusBoard } from "@/components/status/status-board";
import { publicPage } from "@/lib/seo/metadata";

export const metadata: Metadata = publicPage({
  title: "System Status",
  description: "Live status of Aora Mail: incoming and outgoing mail, mailbox access, webmail and the customer dashboard.",
  path: "/status",
  sharedCard: true,
});

export default function StatusPage() {
  return (
    <div data-scene={5} className="mx-auto max-w-[920px] px-5 pb-24 pt-32 sm:px-8 sm:pt-40">
      <p className="eyebrow rise">System status</p>
      <h1 className="text-title rise mt-6 text-ink" style={{ "--i": 1 } as React.CSSProperties}>Is Aora working right now?</h1>
      <StatusBoard />
    </div>
  );
}
