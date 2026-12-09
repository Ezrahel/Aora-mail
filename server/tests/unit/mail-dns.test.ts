import { evaluateDkim, evaluateDmarc, evaluateMx, evaluateOwnership, evaluateSpf, mailRecords, ownershipValue } from '../../src/modules/dns/mail-dns';

const HOST = 'mail.joinaoramail.com';
const spfOpts = { mailHost: HOST, mailIp: '15.235.63.181', mxVerified: true, platformDomains: ['joinaoramail.com'] };

describe('ownership verification', () => {
  it('requires the exact token', () => {
    expect(evaluateOwnership([ownershipValue('tok123')], 'tok123').status).toBe('verified');
    expect(evaluateOwnership(['aora-verification=someone-else'], 'tok123').status).toBe('error');
    expect(evaluateOwnership([], 'tok123').status).toBe('missing');
  });
});

describe('MX', () => {
  it('verifies when every MX points to the mail host (trailing dot tolerated)', () => {
    expect(evaluateMx([{ exchange: `${HOST}.`, priority: 10 }], HOST).status).toBe('verified');
  });
  it('flags leftover MX records from a previous provider', () => {
    const r = evaluateMx([{ exchange: HOST, priority: 10 }, { exchange: 'aspmx.l.google.com', priority: 1 }], HOST);
    expect(r.status).toBe('error');
    expect(r.problem).toMatch(/Other MX/);
  });
  it('reports missing and wrong MX', () => {
    expect(evaluateMx([], HOST).status).toBe('missing');
    expect(evaluateMx([{ exchange: 'mx.other.com', priority: 10 }], HOST).status).toBe('error');
  });
});

describe('SPF', () => {
  it('accepts the recommended record and common equivalents', () => {
    expect(evaluateSpf([`v=spf1 mx a:${HOST} ~all`], spfOpts).status).toBe('verified');
    expect(evaluateSpf(['v=spf1 include:joinaoramail.com -all'], spfOpts).status).toBe('verified');
    expect(evaluateSpf(['v=spf1 ip4:15.235.63.181 ~all'], spfOpts).status).toBe('verified');
  });
  it('does not accept "mx" alone when MX is not ours', () => {
    expect(evaluateSpf(['v=spf1 mx ~all'], { ...spfOpts, mxVerified: false }).status).toBe('error');
  });
  it('rejects multiple SPF records and +all', () => {
    expect(evaluateSpf(['v=spf1 mx ~all', 'v=spf1 include:_spf.google.com ~all'], spfOpts).problem).toMatch(/More than one/);
    expect(evaluateSpf([`v=spf1 a:${HOST} +all`], spfOpts).status).toBe('error');
  });
  it('ignores unrelated TXT records', () => {
    expect(evaluateSpf(['google-site-verification=abc'], spfOpts).status).toBe('missing');
  });
});

describe('DKIM', () => {
  const expected = 'v=DKIM1;k=rsa;t=s;s=email;p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIB';
  it('matches the public key regardless of spacing/chunking', () => {
    expect(evaluateDkim(['v=DKIM1; k=rsa; t=s; s=email; p=MIIBIjANBgkqhkiG9w0B AQEFAAOCAQ8AMIIB'], expected).status).toBe('verified');
  });
  it('detects a truncated key', () => {
    expect(evaluateDkim(['v=DKIM1;k=rsa;p=MIIBIjANBgkqhkiG9w0BAQEF'], expected).status).toBe('error');
  });
});

describe('DMARC', () => {
  it('accepts exactly one policy', () => {
    expect(evaluateDmarc(['v=DMARC1; p=none']).status).toBe('verified');
    expect(evaluateDmarc(['v=DMARC1; p=none', 'v=DMARC1; p=reject']).status).toBe('error');
    expect(evaluateDmarc([]).status).toBe('missing');
  });
});

describe('expected records', () => {
  it('points customers at the production mail host and marks DMARC/autodiscover optional', () => {
    const recs = mailRecords('acme.ng', { host: 'dkim._domainkey', value: 'v=DKIM1;p=K' });
    expect(recs.find((r) => r.key === 'mx')).toMatchObject({ value: HOST, priority: 10, required: true });
    expect(recs.find((r) => r.key === 'spf')?.value).toBe(`v=spf1 mx a:${HOST} ~all`);
    expect(recs.find((r) => r.key === 'dkim')).toMatchObject({ host: 'dkim._domainkey', required: true });
    expect(recs.filter((r) => !r.required).map((r) => r.key)).toEqual(['dmarc', 'autodiscover', 'autoconfig']);
  });
});
