"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ExternalLink, RefreshCw } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { MailboxStatusBadge } from "@/components/ui/status-badge";
import { api } from "@/lib/api/client";
import { ApiClientError } from "@/lib/api/errors";
import { formatBytes, formatDate } from "@/lib/formatting";
import { generateMailboxPassword } from "@/lib/security/password";
import { mailboxPassword } from "@/lib/validation/schemas";
import type { Mailbox } from "@/types";

const GIB = 1024 ** 3;
const errorMessage = (err: unknown, fallback: string): string => (err instanceof ApiClientError ? err.message : fallback);

export default function MailboxDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const queryClient = useQueryClient();
  const [resetOpen, setResetOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const mailboxQuery = useQuery({
    queryKey: ["mailbox", id],
    queryFn: async () => (await api.getMailbox(id)).data,
  });
  const connectionQuery = useQuery({
    queryKey: ["mailbox-connection", id],
    queryFn: async () => (await api.getMailboxConnection(id)).data,
    enabled: Boolean(mailboxQuery.data),
  });

  const setMailbox = (mb: Mailbox) => {
    queryClient.setQueryData(["mailbox", id], mb);
    void queryClient.invalidateQueries({ queryKey: ["mailboxes"] });
  };

  const usageMutation = useMutation({
    mutationFn: () => api.refreshMailboxUsage(id),
    onSuccess: (res) => setMailbox(res.data),
    onError: (err) => toast.error(errorMessage(err, "Could not refresh usage.")),
  });

  if (mailboxQuery.isLoading) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-40" />
        <Skeleton className="h-56" />
      </div>
    );
  }

  if (mailboxQuery.isError || !mailboxQuery.data) {
    return (
      <div className="mx-auto max-w-3xl rounded-md border border-border bg-surface p-6">
        <p className="font-medium text-ink">Mailbox not found.</p>
        <Link href="/dashboard/mailboxes" className={buttonClasses("secondary", "md", "mt-3")}>
          Back to mailboxes
        </Link>
      </div>
    );
  }

  const mb = mailboxQuery.data;
  const conn = connectionQuery.data;
  const usagePct = mb.quotaBytes > 0 ? Math.min(100, Math.round((mb.usedBytes / mb.quotaBytes) * 100)) : 0;
  const manageable = mb.status === "active" || mb.status === "suspended";

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/dashboard/mailboxes" className="text-sm text-muted hover:text-ink">
            ← Mailboxes
          </Link>
          <h1 className="mt-2 break-all text-2xl font-semibold tracking-tight text-ink">{mb.email}</h1>
          {mb.displayName ? <p className="text-sm text-muted">{mb.displayName}</p> : null}
          <div className="mt-2">
            <MailboxStatusBadge status={mb.status} />
          </div>
          {mb.status === "suspended" ? (
            <p className="mt-2 text-sm text-muted">
              Sign-in is disabled. Incoming email is still being received.
              {mb.suspensionReason === "billing" ? " Renew your plan to restore access." : ""}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {mb.status === "active" && conn ? (
            <a href={conn.webmailUrl} target="_blank" rel="noopener noreferrer" className={buttonClasses("accent", "sm")}>
              Open webmail
              <ExternalLink className="size-3.5" />
            </a>
          ) : null}
          {manageable ? (
            <>
              <Button variant="secondary" size="sm" onClick={() => setEditOpen(true)}>
                Edit settings
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setResetOpen(true)}>
                Reset password
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <section className="rounded-md border border-border bg-surface p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold text-ink">Storage usage</h2>
          <Button size="sm" variant="ghost" loading={usageMutation.isPending} onClick={() => usageMutation.mutate()} disabled={mb.status !== "active" && mb.status !== "suspended"}>
            <RefreshCw className="size-3.5" />
            Refresh
          </Button>
        </div>
        <p className="mt-2 text-sm text-muted">
          {formatBytes(mb.usedBytes)} of {formatBytes(mb.quotaBytes)} used ({usagePct}%) · Created {formatDate(mb.createdAt)}
          {mb.lastUsageSyncAt ? ` · Updated ${formatDate(mb.lastUsageSyncAt)}` : ""}
        </p>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/[0.06]">
          <div
            className={usagePct >= 90 ? "h-full rounded-full bg-danger" : "h-full rounded-full bg-ink"}
            style={{ width: `${usagePct}%`, boxShadow: usagePct >= 90 ? undefined : "inset 0 -2px 0 0 #16FF00" }}
            role="progressbar"
            aria-valuenow={usagePct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Storage used"
          />
        </div>
        {mb.sendLimitPerHour ? <p className="mt-3 text-sm text-muted">Sending limit: {mb.sendLimitPerHour} messages per hour.</p> : null}
      </section>

      <section className="rounded-md border border-border bg-surface p-5">
        <h2 className="font-semibold text-ink">Connect an email app</h2>
        <p className="mt-2 text-sm text-muted">
          Use these settings in Outlook, Apple Mail, Thunderbird, Gmail app, Android or iPhone. Choose &ldquo;IMAP&rdquo; when
          asked for the account type. Your username is your full email address.
        </p>
        {connectionQuery.isError ? (
          <p className="mt-4 text-sm text-muted">Could not load connection details.</p>
        ) : connectionQuery.isLoading || !conn ? (
          <Skeleton className="mt-4 h-32" />
        ) : (
          <div className="mt-4 space-y-4">
            <ConnRow label="Webmail" value={conn.webmailUrl} />
            <ConnRow label="Username" value={conn.username} />
            <ConnRow label="Incoming (IMAP)" value={`${conn.imap.host} · port ${conn.imap.port} · ${conn.imap.encryption}`} copy={conn.imap.host} />
            <ConnRow label="Outgoing (SMTP)" value={`${conn.smtp.host} · port ${conn.smtp.port} · ${conn.smtp.encryption}${conn.smtpAlternatives?.length ? ` (or port ${conn.smtpAlternatives[0].port} · ${conn.smtpAlternatives[0].encryption})` : ""}`} copy={conn.smtp.host} />
            {conn.pop3 ? <ConnRow label="POP3 (optional)" value={`${conn.pop3.host} · port ${conn.pop3.port} · ${conn.pop3.encryption}`} copy={conn.pop3.host} /> : null}
            <p className="text-xs text-muted">Authentication: {conn.authentication ?? "normal password"}. Outgoing mail requires sign-in with the same username and password.</p>
          </div>
        )}
      </section>

      <section className="rounded-md border border-border bg-surface p-5">
        <h2 className="font-semibold text-ink">Security</h2>
        <p className="mt-2 text-sm text-muted">
          Aora never stores mailbox passwords. Never share them in chat or email; use a password manager, and reset the
          password immediately if you suspect compromise.
        </p>
      </section>

      <ResetPasswordDialog open={resetOpen} onClose={() => setResetOpen(false)} mailbox={mb} />
      {editOpen ? <EditDialog onClose={() => setEditOpen(false)} mailbox={mb} onSaved={setMailbox} /> : null}
    </div>
  );
}

function ResetPasswordDialog({ open, onClose, mailbox }: { open: boolean; onClose: () => void; mailbox: Mailbox }) {
  const [password, setPassword] = useState("");
  const [revealed, setRevealed] = useState<string | null>(null);
  const error = password ? mailboxPassword().safeParse(password).error?.issues[0]?.message : undefined;
  const mutation = useMutation({
    mutationFn: (pw?: string) => api.resetMailboxPassword(mailbox.id, pw),
    onSuccess: (res, pw) => {
      toast.success(res.message ?? "Password changed");
      if (res.data.temporaryPassword) setRevealed(res.data.temporaryPassword);
      else if (pw) close();
    },
    onError: (err) => toast.error(errorMessage(err, "Could not reset password.")),
  });
  const close = () => {
    setPassword("");
    setRevealed(null);
    onClose();
  };
  return (
    <Dialog open={open} onClose={close} title={`Reset password for ${mailbox.email}`} description="Apps signed in with the old password will be asked for the new one.">
      {revealed ? (
        <div className="space-y-4">
          <p className="text-sm text-muted">New password — copy it now. It will not be shown again.</p>
          <div className="flex items-center gap-2 rounded-md border border-border p-3">
            <code className="flex-1 break-all font-mono text-sm text-ink">{revealed}</code>
            <CopyButton value={revealed} />
          </div>
          <div className="flex justify-end">
            <Button variant="accent" onClick={close}>Done</Button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (password && !error) mutation.mutate(password);
          }}
        >
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Input label="New password" type="text" autoComplete="new-password" value={password} error={error} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <Button type="button" variant="secondary" onClick={() => setPassword(generateMailboxPassword())}>
              Generate
            </Button>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" loading={mutation.isPending && !mutation.variables} onClick={() => mutation.mutate(undefined)}>
              Let Aora choose one
            </Button>
            <Button type="submit" variant="accent" disabled={!password || Boolean(error)} loading={mutation.isPending && Boolean(mutation.variables)}>
              Set password
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function EditDialog({ onClose, mailbox, onSaved }: { onClose: () => void; mailbox: Mailbox; onSaved: (mb: Mailbox) => void }) {
  const [displayName, setDisplayName] = useState(mailbox.displayName ?? "");
  const [quotaGb, setQuotaGb] = useState(String(Math.round((mailbox.quotaBytes / GIB) * 10) / 10));
  const [sendLimit, setSendLimit] = useState(mailbox.sendLimitPerHour ? String(mailbox.sendLimitPerHour) : "");
  const maxGb = mailbox.maxQuotaBytes ? mailbox.maxQuotaBytes / GIB : null;
  const maxSend = mailbox.maxSendLimitPerHour ?? null;
  const mutation = useMutation({
    mutationFn: () =>
      api.updateMailbox(mailbox.id, {
        displayName: displayName.trim(),
        quotaBytes: Math.round(Number(quotaGb) * GIB),
        ...(sendLimit ? { sendLimitPerHour: Number(sendLimit) } : {}),
      }),
    onSuccess: (res) => {
      toast.success(res.message ?? "Mailbox updated");
      onSaved(res.data);
      onClose();
    },
    onError: (err) => toast.error(errorMessage(err, "Could not update mailbox.")),
  });
  const quotaInvalid = !(Number(quotaGb) >= 0.5) || (maxGb !== null && Number(quotaGb) > maxGb);
  const sendInvalid = Boolean(sendLimit) && (!(Number(sendLimit) >= 1) || (maxSend !== null && Number(sendLimit) > maxSend));
  return (
    <Dialog open onClose={onClose} title="Mailbox settings" description={mailbox.email}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!quotaInvalid && !sendInvalid) mutation.mutate();
        }}
      >
        <Input label="Display name" value={displayName} maxLength={100} onChange={(e) => setDisplayName(e.target.value)} />
        <Input
          label="Storage (GB)"
          type="number"
          step="0.5"
          min="0.5"
          max={maxGb ?? undefined}
          value={quotaGb}
          onChange={(e) => setQuotaGb(e.target.value)}
          error={quotaInvalid ? `Between 0.5 and ${maxGb ?? "your plan's"} GB` : undefined}
          hint={`Currently using ${formatBytes(mailbox.usedBytes)}.${maxGb ? ` Your plan allows up to ${maxGb} GB per mailbox.` : ""}`}
        />
        <Input
          label="Sending limit (messages per hour)"
          type="number"
          min="1"
          max={maxSend ?? undefined}
          value={sendLimit}
          onChange={(e) => setSendLimit(e.target.value)}
          error={sendInvalid ? `Between 1 and ${maxSend ?? "your plan's limit"}` : undefined}
          hint={maxSend ? `Your plan allows up to ${maxSend} per mailbox. Lower it to limit damage if this account is compromised.` : undefined}
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="accent" loading={mutation.isPending} disabled={quotaInvalid || sendInvalid}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function ConnRow({ label, value, copy }: { label: string; value: string; copy?: string }) {
  return (
    <div className="flex flex-col gap-2 border-b border-border pb-3 last:border-0 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
        <p className="mt-1 break-all font-mono text-sm text-ink">{value}</p>
      </div>
      <CopyButton value={copy ?? value} />
    </div>
  );
}
