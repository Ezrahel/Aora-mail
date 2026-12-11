jest.mock('../../src/lib/prisma', () => {
  const { fakePrisma } = jest.requireActual('../helpers/fake-prisma');
  return { prisma: fakePrisma, default: fakePrisma };
});

import { fakePrisma } from '../helpers/fake-prisma';
import { __setDomainCheckSources, alternativeExtensions, checkDomain, splitDomain } from '../../src/modules/domains/domain-availability';
import { createDomain } from '../../src/modules/domains/domains.service';

// A small stand-in for the IANA root zone list (the real one has ~1,400 entries).
const TLDS = new Set(['com', 'net', 'org', 'io', 'co', 'ng', 'africa', 'biz', 'gov', 'edu', 'mil', 'int', 'uk', 'cm', 'ca']);
const REGISTERED = new Set(['facebook.com', 'base.com', 'ademola.com', 'preference.com', 'space.io', 'facebook.ng', 'facebook.net']);
const lookups: string[] = [];

beforeEach(() => {
  fakePrisma.reset();
  lookups.length = 0;
  __setDomainCheckSources({
    tlds: async () => TLDS,
    lookup: async (domain) => { lookups.push(domain); return { status: REGISTERED.has(domain) ? 'registered' : 'available', source: 'rdap' }; },
  });
});

describe('checkDomain', () => {
  it.each(['facebook.com', 'base.com', 'ademola.com', 'preference.com', 'space.io'])('reports %s as registered and connectable', async (name) => {
    const r = await checkDomain(name);
    expect(r.status).toBe('registered');
    expect(r.canConnect).toBe(true);
  });

  it('reports an unregistered name as available, with no connection until it is registered', async () => {
    const r = await checkDomain('obi-foods-lagos.com');
    expect(r.status).toBe('available');
    expect(r.canConnect).toBe(false);
  });

  it('suggests available alternatives for a registered name', async () => {
    const r = await checkDomain('facebook.com');
    expect(r.suggestions.length).toBeGreaterThan(0);
    expect(r.suggestions[0].status).toBe('available');
    expect(r.suggestions.map((s) => s.domain)).not.toContain('facebook.com');
  });

  it('rejects an extension that does not exist and suggests the likely intended one', async () => {
    const r = await checkDomain('acme.con');
    expect(r.status).toBe('invalid_extension');
    expect(r.canConnect).toBe(false);
    expect(r.message).toBe('.con is not an available domain extension.');
    expect(r.suggestions[0]).toEqual({ domain: 'acme.com', status: 'available' });
  });

  it('treats government and school extensions as unavailable', async () => {
    for (const name of ['ministry.gov', 'agency.gov.ng', 'school.edu.ng']) {
      const r = await checkDomain(name);
      expect(r.status).toBe('restricted_extension');
      expect(r.canConnect).toBe(false);
      expect(r.suggestions.every((s) => !/\.(gov|edu)(\.ng)?$/.test(s.domain))).toBe(true);
    }
  });

  it('suggests full names when only a word is typed', async () => {
    const r = await checkDomain('acme');
    expect(r.status).toBe('invalid');
    expect(r.suggestions.map((s) => s.domain)).toContain('acme.com');
  });

  it('checks the registrable name of a subdomain and of second-level extensions', async () => {
    expect(splitDomain('mail.obifoods.com.ng')).toEqual({ registrable: 'obifoods.com.ng', extension: 'com.ng', label: 'obifoods' });
    await checkDomain('mail.base.com');
    expect(lookups[0]).toBe('base.com');
  });

  it('accepts pasted URLs', async () => {
    const r = await checkDomain('https://www.Space.io/about');
    expect(r.domain).toBe('space.io');
    expect(r.status).toBe('registered');
  });

  it('reports domains already connected to Aora', async () => {
    fakePrisma.tables.domain.push({ id: 'd1', name: 'base.com', organizationId: 'o1', ownershipVerifiedAt: new Date(), createdAt: new Date() });
    const r = await checkDomain('base.com');
    expect(r.status).toBe('connected');
    expect(r.canConnect).toBe(false);
  });

  it('falls back to "unknown" (still connectable) when the registry cannot answer', async () => {
    __setDomainCheckSources({ lookup: async () => { throw new Error('timeout'); } });
    const r = await checkDomain('obifoods.ng');
    expect(r.status).toBe('unknown');
    expect(r.canConnect).toBe(true);
  });

  it('does not reject real extensions when the IANA list is unreachable', async () => {
    __setDomainCheckSources({ tlds: async () => { throw new Error('offline'); } });
    const r = await checkDomain('obifoods.shop');
    expect(r.status).not.toBe('invalid_extension');
  });
});

describe('alternativeExtensions', () => {
  it('puts typo corrections before popular extensions', async () => {
    expect((await alternativeExtensions('nh'))[0]).toBe('ng');
    expect((await alternativeExtensions('con'))[0]).toBe('com');
  });
});

describe('createDomain enforces available extensions', () => {
  it('refuses an extension that does not exist', async () => {
    await expect(createDomain('o1', 'u1', 'acme.con')).rejects.toMatchObject({ code: 'DOMAIN_EXTENSION_UNAVAILABLE' });
  });
  it('refuses a restricted extension', async () => {
    await expect(createDomain('o1', 'u1', 'agency.gov.ng')).rejects.toMatchObject({ code: 'DOMAIN_EXTENSION_UNAVAILABLE' });
  });
});
