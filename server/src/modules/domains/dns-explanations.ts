import { env } from '../../config/env';
import { OWNERSHIP_HOST } from '../dns/mail-dns';

/** Plain-language help text shown next to each DNS record in the dashboard. */
export function recordKeyExplanation(type: string, host: string): string {
  if (type === 'TXT' && host === OWNERSHIP_HOST) {
    return 'Proves you control this domain. We do not set up email for a domain until this record is found. You can remove it once the domain is active.';
  }
  if (type === 'MX') {
    return `Tells the internet to deliver email for your domain to ${env.MAILCOW_HOST}. Delete any other MX records, for example from a previous email provider.`;
  }
  if (type === 'TXT' && host === '@') {
    return `SPF lets receiving servers confirm we may send email for your domain. You can have only one SPF record: if you already have one, add "mx a:${env.MAILCOW_HOST}" to it instead of creating another.`;
  }
  if (host.endsWith('._domainkey')) {
    return 'DKIM signs every message so recipients can verify it really came from your domain. Copy the whole value; some DNS panels split long records automatically, which is fine.';
  }
  if (host === '_dmarc') {
    return 'DMARC tells receiving servers how to treat messages that fail SPF and DKIM. Recommended for deliverability; keep your existing DMARC record if you have one.';
  }
  if (type === 'CNAME') {
    return 'Lets email apps such as Outlook, Thunderbird and phones find your mailbox settings automatically. Optional.';
  }
  return 'DNS record used for email delivery.';
}
