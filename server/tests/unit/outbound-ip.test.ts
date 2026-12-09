import { MailcowClient } from '../../src/providers/email/mailcow/mailcow.client';
import { classifyIp, detectOutboundIp } from '../../src/modules/network/outbound-ip.service';

function fakeFetch(map: Record<string, () => Response | Promise<Response>>): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    const key = Object.keys(map).find((k) => url.startsWith(k));
    if (!key) throw new Error(`unexpected url ${url}`);
    if (init?.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    return map[key]();
  }) as unknown as typeof fetch;
}

const mailcowAnswer = (status: number, body: unknown): MailcowClient =>
  new MailcowClient({ baseUrl: 'https://m.test/api/v1', apiKey: 'k', fetchImpl: (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch });

describe('classifyIp', () => {
  it('never calls a Vercel egress IP static', () => {
    expect(classifyIp('3.3.3.3', 'vercel', '').type).toBe('dynamic');
  });
  it('calls the VPS IP static only when it matches the configured provider-assigned IP', () => {
    expect(classifyIp('15.235.63.181', 'ovh-vps', '15.235.63.181').type).toBe('static');
    expect(classifyIp('15.235.63.181', 'ovh-vps', '').type).toBe('unknown');
    expect(classifyIp('1.2.3.4', 'ovh-vps', '15.235.63.181').type).toBe('unknown');
  });
  it('does not infer "static" from an unknown platform', () => {
    expect(classifyIp('1.2.3.4', 'other', '1.2.3.4').type).toBe('unknown');
  });
});

describe('detectOutboundIp', () => {
  it('reports the IP when both sources agree and Mailcow accepts the key', async () => {
    const report = await detectOutboundIp({
      fetchImpl: fakeFetch({ 'https://api.ipify.org': () => new Response('{"ip":"15.235.63.181"}'), 'https://ipv4.icanhazip.com': () => new Response('15.235.63.181\n') }),
      mailcowClient: mailcowAnswer(200, { version: '2026-11' }),
    });
    expect(report).toMatchObject({ success: true, outbound_ip: '15.235.63.181', sources_agree: true, mailcow_api: { status: 'authorized', version: '2026-11' } });
    expect(typeof report.verified_at).toBe('string');
    expect(JSON.stringify(report)).not.toMatch(/"k"|X-API-Key/i);
  });

  it('refuses to report an IP when sources disagree', async () => {
    const report = await detectOutboundIp({
      fetchImpl: fakeFetch({ 'https://api.ipify.org': () => new Response('{"ip":"1.1.1.1"}'), 'https://ipv4.icanhazip.com': () => new Response('2.2.2.2') }),
      mailcowClient: mailcowAnswer(200, { version: 'x' }),
    });
    expect(report.success).toBe(false);
    expect(report.outbound_ip).toBeNull();
  });

  it('rejects non-IPv4 answers and survives one source failing', async () => {
    const report = await detectOutboundIp({
      fetchImpl: fakeFetch({ 'https://api.ipify.org': () => new Response('{"ip":"<script>"}'), 'https://ipv4.icanhazip.com': () => new Response('9.9.9.9') }),
      mailcowClient: mailcowAnswer(200, { version: 'x' }),
    });
    expect(report.sources.find((s) => s.name === 'ipify')?.ip).toBeNull();
    expect(report.outbound_ip).toBe('9.9.9.9');
  });

  it('recommends whitelisting the address Mailcow actually saw', async () => {
    const report = await detectOutboundIp({
      fetchImpl: fakeFetch({ 'https://api.ipify.org': () => new Response('{"ip":"15.235.63.181"}'), 'https://ipv4.icanhazip.com': () => new Response('15.235.63.181') }),
      mailcowClient: mailcowAnswer(401, { type: 'error', msg: 'api access denied for ip 172.31.250.10' }),
    });
    expect(report.mailcow_api).toMatchObject({ status: 'ip_not_allowed', observed_ip: '172.31.250.10' });
    expect(report.whitelist_recommendation).toContain('172.31.250.10');
  });

  it('times out slow IP services', async () => {
    const report = await detectOutboundIp({
      fetchImpl: ((url: string, init: RequestInit) => new Promise((_r, reject) => init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('a'), { name: 'AbortError' }))))) as unknown as typeof fetch,
      mailcowClient: mailcowAnswer(200, { version: 'x' }),
      timeoutMs: 20,
    });
    expect(report.success).toBe(false);
    expect(report.sources.every((s) => s.error === 'timeout')).toBe(true);
  });
});
