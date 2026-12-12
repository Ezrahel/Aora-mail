import net from 'node:net';
import { env } from '../../config/env';
import { prisma } from '../../lib/prisma';

/**
 * Public service status for /status. Reports only coarse states, never hosts,
 * ports or error messages, so it is safe to expose without authentication.
 */

export type ComponentState = 'operational' | 'degraded' | 'outage';
export interface ComponentStatus { id: string; name: string; description: string; status: ComponentState }
export interface ServiceStatus { status: ComponentState; components: ComponentStatus[]; checkedAt: string }

type Probe = () => Promise<boolean>;

/** The mail server, reached the way this API reaches it (see TRANSACTIONAL_SMTP_CONNECT_HOST). */
function probeHost() {
  return process.env.STATUS_PROBE_HOST || env.TRANSACTIONAL_SMTP_CONNECT_HOST || env.SMTP_HOST;
}

export function tcpProbe(port: number, host = probeHost(), timeoutMs = 4000): Probe {
  return () => new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok: boolean) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

const databaseProbe: Probe = async () => {
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000)),
    ]);
    return true;
  } catch {
    return false;
  }
};

export interface StatusCheck { id: string; name: string; description: string; probe: Probe; critical: boolean }

export function defaultChecks(): StatusCheck[] {
  return [
    { id: 'dashboard', name: 'Website and dashboard', description: 'Sign-in, account management and billing.', probe: databaseProbe, critical: true },
    { id: 'inbound', name: 'Incoming mail', description: 'Receiving email from other providers (SMTP, port 25).', probe: tcpProbe(25), critical: true },
    { id: 'outbound', name: 'Sending mail', description: 'Sending from email apps (SMTP submission, port 587).', probe: tcpProbe(587), critical: true },
    { id: 'imap', name: 'Mailbox access', description: 'Reading mail in Outlook, Apple Mail and phones (IMAP, port 993).', probe: tcpProbe(993), critical: true },
    { id: 'webmail', name: 'Webmail', description: 'Reading and sending mail in the browser.', probe: tcpProbe(443), critical: false },
  ];
}

export async function collectStatus(checks: StatusCheck[] = defaultChecks()): Promise<ServiceStatus> {
  const results = await Promise.all(checks.map(async (check) => ({ check, ok: await check.probe().catch(() => false) })));
  const components = results.map(({ check, ok }) => ({ id: check.id, name: check.name, description: check.description, status: (ok ? 'operational' : 'outage') as ComponentState }));
  const down = results.filter((result) => !result.ok);
  const status: ComponentState = down.length === 0 ? 'operational' : down.length === results.length ? 'outage' : 'degraded';
  return { status, components, checkedAt: new Date().toISOString() };
}

const CACHE_MS = 30_000;
let cached: { at: number; value: Promise<ServiceStatus> } | null = null;

/** At most one round of probes every 30 seconds, however many people are watching. */
export function getStatus(): Promise<ServiceStatus> {
  if (!cached || Date.now() - cached.at > CACHE_MS) {
    cached = { at: Date.now(), value: collectStatus() };
  }
  return cached.value;
}
