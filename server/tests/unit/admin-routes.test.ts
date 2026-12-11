jest.mock('../../src/lib/prisma', () => {
  const { fakePrisma } = jest.requireActual('../helpers/fake-prisma');
  return { prisma: fakePrisma, default: fakePrisma };
});
jest.mock('../../src/modules/network/outbound-ip.service', () => ({
  detectOutboundIp: jest.fn(async () => ({ success: true, outbound_ip: '198.51.100.4', environment: 'test', verified_at: new Date().toISOString(), mailcow_api: { status: 'authorized' } })),
  checkMailcowAccess: jest.fn(async () => ({ status: 'authorized', detail: '' })),
}));

import request from 'supertest';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import { fakePrisma } from '../helpers/fake-prisma';
import { detectOutboundIp } from '../../src/modules/network/outbound-ip.service';

const app = createApp();
const cookieFor = (userId: string, organizationId = 'o1'): string => `aora_session=${jwt.sign({ userId, organizationId, email: `${userId}@t.test` }, env.JWT_SECRET)}`;

beforeEach(() => {
  fakePrisma.reset();
  (detectOutboundIp as jest.Mock).mockClear();
  fakePrisma.tables.user.push(
    { id: 'admin1', email: 'ops@joinaoramail.com', name: 'Ops', isPlatformAdmin: true, emailVerified: true },
    { id: 'cust1', email: 'admin@aora.ng', name: 'Customer', isPlatformAdmin: false, emailVerified: true },
  );
  fakePrisma.tables.organizationMember.push(
    { id: 'm1', organizationId: 'o1', userId: 'admin1', role: 'owner' },
    { id: 'm2', organizationId: 'o1', userId: 'cust1', role: 'owner' },
  );
});

describe('GET /api/admin/network/outbound-ip', () => {
  it('rejects anonymous requests', async () => {
    const res = await request(app).get('/api/admin/network/outbound-ip');
    expect(res.status).toBe(401);
    expect(detectOutboundIp).not.toHaveBeenCalled();
  });

  it('rejects signed-in customers, including the legacy hardcoded admin email', async () => {
    const res = await request(app).get('/api/admin/network/outbound-ip').set('Cookie', cookieFor('cust1'));
    expect(res.status).toBe(403);
    expect(detectOutboundIp).not.toHaveBeenCalled();
  });

  it('ignores the old X-Admin-Token bypass', async () => {
    process.env.ADMIN_TOKEN = 'letmein';
    const res = await request(app).get('/api/admin/network/outbound-ip').set('X-Admin-Token', 'letmein');
    expect(res.status).toBe(401);
    delete process.env.ADMIN_TOKEN;
  });

  it('rejects forged tokens', async () => {
    const forged = jwt.sign({ userId: 'admin1', organizationId: 'o1' }, 'not-the-secret');
    const res = await request(app).get('/api/admin/network/outbound-ip').set('Cookie', `aora_session=${forged}`);
    expect(res.status).toBe(401);
  });

  it('returns the diagnostic to platform admins without caching', async () => {
    const res = await request(app).get('/api/admin/network/outbound-ip').set('Cookie', cookieFor('admin1'));
    expect(res.status).toBe(200);
    expect(res.body.outbound_ip).toBe('198.51.100.4');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(fakePrisma.tables.auditLog.some((a) => a.action === 'ADMIN_ACTION')).toBe(true);
  });
});

describe('admin data exposure', () => {
  it('never returns password hashes or tokens from /admin/customers', async () => {
    fakePrisma.tables.user[1].passwordHash = '$2b$10$secrethash';
    fakePrisma.tables.user[1].resetToken = 'reset-secret';
    const res = await request(app).get('/api/admin/customers').set('Cookie', cookieFor('admin1'));
    expect(res.status).toBe(200);
    // The fake ignores `select`, so assert the service asked for an explicit projection.
    const svc = await import('../../src/modules/admin/admin.service');
    const spy = jest.spyOn(fakePrisma.user, 'findMany');
    await svc.listCustomers({ page: 1, limit: 10 });
    const args = spy.mock.calls[0][0] as { select?: Record<string, boolean> };
    expect(args.select).toBeDefined();
    expect(args.select).not.toHaveProperty('passwordHash');
    expect(args.select).not.toHaveProperty('resetToken');
  });
});

describe('organization roles', () => {
  it('lets members read but not change mail resources', async () => {
    fakePrisma.tables.user.push({ id: 'member1', email: 'm@t.test', name: 'M', isPlatformAdmin: false, emailVerified: true });
    fakePrisma.tables.organizationMember.push({ id: 'm3', organizationId: 'o1', userId: 'member1', role: 'member' });
    const read = await request(app).get('/api/domains').set('Cookie', cookieFor('member1'));
    expect(read.status).toBe(200);
    const write = await request(app).post('/api/domains').set('Cookie', [cookieFor('member1'), 'aora_csrf=t']).set('X-CSRF-Token', 't').send({ name: 'acme.ng' });
    expect(write.status).toBe(403);
  });

  it('drops access when membership is removed even if the JWT is still valid', async () => {
    fakePrisma.tables.organizationMember = fakePrisma.tables.organizationMember.filter((m) => m.userId !== 'cust1');
    const res = await request(app).get('/api/domains').set('Cookie', cookieFor('cust1'));
    expect(res.status).toBe(401);
  });

  it('requires the CSRF token on state-changing requests', async () => {
    const res = await request(app).post('/api/domains').set('Cookie', cookieFor('cust1')).send({ name: 'acme.ng' });
    expect(res.status).toBe(403);
  });
});
