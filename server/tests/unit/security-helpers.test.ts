import crypto from 'crypto';
import { verifyWebhook } from '../../src/modules/payments/bachs.service';
import { scrubPayload } from '../../src/modules/provisioning/provisioning.service';
import { toCustomerError } from '../../src/providers/email/provider-errors';
import { MailcowError } from '../../src/providers/email/mailcow/mailcow.client';
import { generateSecurePassword } from '../../src/modules/mailboxes/mailboxes.service';
import { isReservedDomain, isValidDomain, normaliseDomain } from '../../src/modules/domains/domains.service';

describe('payment webhook signature', () => {
  const secret = process.env.BACHS_WEBHOOK_SECRET!;
  const body = JSON.stringify({ id: 'evt_1', type: 'collection.succeeded' });
  const sign = (ts: number, raw = body): string => crypto.createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex');

  it('accepts a fresh, correctly signed payload', () => {
    const ts = Math.floor(Date.now() / 1000);
    expect(verifyWebhook(body, String(ts), `v1=${sign(ts)}`)).toBe(true);
  });
  it('rejects tampered bodies, wrong secrets and replays', () => {
    const ts = Math.floor(Date.now() / 1000);
    expect(verifyWebhook(body.replace('evt_1', 'evt_2'), String(ts), `v1=${sign(ts)}`)).toBe(false);
    expect(verifyWebhook(body, String(ts), 'v1=' + crypto.createHmac('sha256', 'other').update(`${ts}.${body}`).digest('hex'))).toBe(false);
    const old = ts - 3600;
    expect(verifyWebhook(body, String(old), `v1=${sign(old)}`)).toBe(false);
    expect(verifyWebhook(body, undefined, `v1=${sign(ts)}`)).toBe(false);
  });
});

describe('secret handling', () => {
  it('scrubs secrets from provisioning payloads', () => {
    expect(scrubPayload({ email: 'a@b.ng', password: 'x', password2: 'x', apiKey: 'k', quotaBytes: 1 })).toEqual({ email: 'a@b.ng', quotaBytes: 1 });
  });

  it('does not leak Mailcow details or IPs to customers', () => {
    const err = toCustomerError(new MailcowError('ip_not_allowed', 'denied', [], 401, '172.31.250.10'));
    expect(err.statusCode).toBe(503);
    expect(err.message).not.toMatch(/172\.31|mailcow|api/i);
  });

  it('maps Mailcow rejections to actionable customer errors', () => {
    expect(toCustomerError(new MailcowError('rejected', '', ['password_complexity'])).statusCode).toBe(422);
    expect(toCustomerError(new MailcowError('rejected', '', ['object_exists'])).statusCode).toBe(409);
    expect(toCustomerError(new MailcowError('rejected', '', ['max_mailbox_exceeded'])).code).toBe('MAILBOX_LIMIT_EXCEEDED');
  });

  it('generates strong random mailbox passwords', () => {
    const a = generateSecurePassword();
    expect(a).toHaveLength(20);
    expect(a).toMatch(/[A-Z]/);
    expect(a).toMatch(/[a-z]/);
    expect(a).toMatch(/[0-9]/);
    expect(generateSecurePassword()).not.toBe(a);
  });
});

describe('domain input', () => {
  it('normalises IDNs and case', () => {
    expect(normaliseDomain('Café.NG.')).toBe('xn--caf-dma.ng');
  });
  it('rejects malformed and reserved names', () => {
    expect(isValidDomain('acme.ng')).toBe(true);
    expect(isValidDomain('-bad.ng')).toBe(false);
    expect(isValidDomain('a..b.ng')).toBe(false);
    expect(isValidDomain('host.local')).toBe(false);
    expect(isReservedDomain('joinaoramail.com')).toBe(true);
    expect(isReservedDomain('mail.joinaoramail.com')).toBe(true);
    expect(isReservedDomain('notjoinaoramail.com')).toBe(false);
  });
});
