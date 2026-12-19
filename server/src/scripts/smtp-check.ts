/**
 * Checks transactional email (verification codes, password resets) from inside
 * the running API container, with the exact settings the API uses:
 *
 *   docker compose exec api node dist/scripts/smtp-check.js            # connect + log in only
 *   docker compose exec api node dist/scripts/smtp-check.js you@x.com  # also send a test email
 *
 * Prints which settings are present (never the password), then the full SMTP
 * conversation with credentials redacted, and the server's exact reply on failure.
 */
import nodemailer from 'nodemailer';
import { env } from '../config/env';

const to = process.argv[2];
const user = env.TRANSACTIONAL_SMTP_USER;
const pass = env.TRANSACTIONAL_SMTP_PASSWORD;
const connectHost = env.TRANSACTIONAL_SMTP_CONNECT_HOST || env.SMTP_HOST;
const fromAddress = (env.TRANSACTIONAL_FROM.match(/<([^>]+)>/)?.[1] ?? env.TRANSACTIONAL_FROM).trim();

const warnings: string[] = [];
if (!user || !pass) warnings.push('TRANSACTIONAL_SMTP_USER or TRANSACTIONAL_SMTP_PASSWORD is empty: the API cannot send email at all in production.');
if (pass !== pass.trim()) warnings.push('The password has leading/trailing whitespace (a stray space or \\r in .env.production?).');
if (/^["']|["']$/.test(pass)) warnings.push('The password starts or ends with a quote character: the quotes may have been kept as part of the password.');
if (user && fromAddress.toLowerCase() !== user.toLowerCase()) warnings.push(`TRANSACTIONAL_FROM (${fromAddress}) differs from the login (${user}); Mailcow rejects senders the login does not own (553 Sender address rejected).`);
if (!env.TRANSACTIONAL_SMTP_CONNECT_HOST) warnings.push(`TRANSACTIONAL_SMTP_CONNECT_HOST is empty, so SMTP goes to ${env.SMTP_HOST}, which this container maps to nginx (no SMTP there).`);

console.log(JSON.stringify({
  connectHost,
  port: env.SMTP_PORT,
  tlsServername: env.SMTP_HOST,
  user,
  passwordLength: pass.length,
  from: env.TRANSACTIONAL_FROM,
  warnings,
}, null, 2));

const transporter = nodemailer.createTransport({
  host: connectHost,
  port: env.SMTP_PORT,
  secure: env.SMTP_PORT === 465,
  requireTLS: env.SMTP_PORT !== 465,
  auth: { user, pass },
  tls: { servername: env.SMTP_HOST, minVersion: 'TLSv1.2' },
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 20_000,
  logger: true,
  debug: true, // nodemailer redacts AUTH payloads in its log
});

async function main(): Promise<void> {
  await transporter.verify();
  console.log('\nOK: connected, STARTTLS and login succeeded.');
  if (to) {
    const info = await transporter.sendMail({
      from: env.TRANSACTIONAL_FROM,
      to,
      subject: 'Aora Mail SMTP check',
      text: `Test from smtp-check at ${new Date().toISOString()}.`,
    });
    console.log(`OK: accepted by the server for ${to}: ${info.response}`);
  }
}

main().then(() => process.exit(0)).catch((err: NodeJS.ErrnoException & { responseCode?: number; response?: string; command?: string }) => {
  console.error('\nFAILED:', JSON.stringify({ message: err.message, code: err.code, command: err.command, responseCode: err.responseCode, response: err.response }, null, 2));
  process.exit(1);
});
