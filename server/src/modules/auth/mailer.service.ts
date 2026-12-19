import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../../config/env';
import { AppError } from '../../common/errors/app-error';
import { logger } from '../../common/logging/logger';

/**
 * Transactional email (verification, password reset) sent through our own
 * Mailcow server using authenticated submission on SMTP_PORT (587, STARTTLS
 * required) with a dedicated sending mailbox, e.g. no-reply@joinaoramail.com.
 * Falls back to EMAIL_DELIVERY_WEBHOOK_URL when SMTP credentials are absent.
 */

let transporter: Transporter | null = null;

function getTransporter(): Transporter | null {
  if (!env.TRANSACTIONAL_SMTP_USER || !env.TRANSACTIONAL_SMTP_PASSWORD) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.TRANSACTIONAL_SMTP_CONNECT_HOST || env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      requireTLS: env.SMTP_PORT !== 465,
      auth: { user: env.TRANSACTIONAL_SMTP_USER, pass: env.TRANSACTIONAL_SMTP_PASSWORD },
      tls: { servername: env.SMTP_HOST, minVersion: 'TLSv1.2' },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }
  return transporter;
}

export async function sendTransactionalEmail(input: { to: string; subject: string; text: string; html?: string }): Promise<void> {
  const smtp = getTransporter();
  if (smtp) {
    try {
      await smtp.sendMail({ from: env.TRANSACTIONAL_FROM, to: input.to, subject: input.subject, text: input.text, html: input.html });
      return;
    } catch (err) {
      // The SMTP code and server reply are what tell a login failure (535) from a sender rejection (553) or a network error.
      const e = err as NodeJS.ErrnoException & { responseCode?: number; response?: string; command?: string };
      logger.error({ err: e.message, code: e.code, command: e.command, responseCode: e.responseCode, response: e.response, subject: input.subject }, 'Transactional SMTP send failed');
      throw new AppError(502, 'INTERNAL_ERROR', 'We could not send email right now. Please try again shortly.');
    }
  }

  const endpoint = process.env.EMAIL_DELIVERY_WEBHOOK_URL;
  if (endpoint) {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.EMAIL_DELIVERY_WEBHOOK_TOKEN ?? ''}` }, body: JSON.stringify(input) });
    if (!response.ok) throw new AppError(502, 'INTERNAL_ERROR', 'We could not send email right now.');
    return;
  }

  if (env.isProduction) throw new AppError(503, 'INTERNAL_ERROR', 'Email delivery is not configured.');
  // Development only: the link is needed to test the flow locally.
  logger.info({ to: input.to, subject: input.subject, text: input.text }, 'Email delivery not configured — logged instead (development only)');
}

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Minimal, brand-consistent HTML with a plain-text twin. */
export function actionEmail(opts: { heading: string; body: string; actionLabel: string; actionUrl: string; footer: string }): { text: string; html: string } {
  const text = `${opts.heading}\n\n${opts.body}\n\n${opts.actionLabel}: ${opts.actionUrl}\n\n${opts.footer}\n\nAora Mail · ${env.APP_URL}`;
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f2;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#333333">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border-radius:8px;border:1px solid #e5e5e0" cellpadding="0" cellspacing="0"><tr><td style="padding:32px">
<p style="margin:0 0 24px;font-weight:600;font-size:16px">Aora Mail</p>
<h1 style="margin:0 0 12px;font-size:20px;color:#111">${escapeHtml(opts.heading)}</h1>
<p style="margin:0 0 24px;line-height:1.5;color:#6B7280">${escapeHtml(opts.body)}</p>
<a href="${escapeHtml(opts.actionUrl)}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:600">${escapeHtml(opts.actionLabel)}</a>
<p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#6B7280">${escapeHtml(opts.footer)}</p>
</td></tr></table>
<p style="font-size:12px;color:#9ca3af;margin-top:16px"><a href="${escapeHtml(env.APP_URL)}" style="color:#9ca3af">${escapeHtml(env.APP_URL.replace(/^https?:\/\//, ''))}</a></p>
</td></tr></table></body></html>`;
  return { text, html };
}

/** A one-time code shown large, for flows the customer completes on the page they are on. */
export function codeEmail(opts: { heading: string; body: string; code: string; footer: string }): { text: string; html: string } {
  const text = `${opts.heading}\n\n${opts.body}\n\nYour code: ${opts.code}\n\n${opts.footer}\n\nAora Mail · ${env.APP_URL}`;
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f2;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#333333">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border-radius:8px;border:1px solid #e5e5e0" cellpadding="0" cellspacing="0"><tr><td style="padding:32px">
<p style="margin:0 0 24px;font-weight:600;font-size:16px">Aora Mail</p>
<h1 style="margin:0 0 12px;font-size:20px;color:#111">${escapeHtml(opts.heading)}</h1>
<p style="margin:0 0 24px;line-height:1.5;color:#6B7280">${escapeHtml(opts.body)}</p>
<p style="margin:0;font-family:SFMono-Regular,Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#111">${escapeHtml(opts.code)}</p>
<p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#6B7280">${escapeHtml(opts.footer)}</p>
</td></tr></table>
<p style="font-size:12px;color:#9ca3af;margin-top:16px"><a href="${escapeHtml(env.APP_URL)}" style="color:#9ca3af">${escapeHtml(env.APP_URL.replace(/^https?:\/\//, ''))}</a></p>
</td></tr></table></body></html>`;
  return { text, html };
}
