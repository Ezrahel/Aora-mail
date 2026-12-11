jest.mock('../../src/lib/prisma', () => {
  const { fakePrisma } = jest.requireActual('../helpers/fake-prisma');
  return { prisma: fakePrisma, default: fakePrisma };
});
// IP rate limits are covered elsewhere; here every request comes from one test client.
jest.mock('../../src/common/middleware/rate-limit', () => {
  const pass = (_req: unknown, _res: unknown, next: () => void): void => next();
  return new Proxy({}, { get: (_t, key) => (key === '__esModule' ? false : key === 'createRateLimiter' ? () => pass : pass) });
});
const sent: Array<{ to: string; subject: string; text: string }> = [];
jest.mock('../../src/modules/auth/mailer.service', () => {
  const actual = jest.requireActual('../../src/modules/auth/mailer.service');
  return { ...actual, sendTransactionalEmail: jest.fn(async (m: { to: string; subject: string; text: string }) => { sent.push(m); }) };
});

import request from 'supertest';
import { createApp } from '../../src/app';
import { fakePrisma } from '../helpers/fake-prisma';

const app = createApp();
const signup = { name: 'Ada Obi', businessName: 'Obi Foods', email: 'ada@obifoods.ng', password: 'Sup3rSecret', acceptTerms: true };
const cookies = (res: { headers: Record<string, unknown> }): string => String(res.headers['set-cookie'] ?? '');
const lastCode = (): string => /Your code: (\d{6})/.exec(sent[sent.length - 1].text)![1];
const post = (path: string, body: object) => request(app).post(path).send(body);

beforeEach(() => {
  fakePrisma.reset();
  sent.length = 0;
});

describe('registration requires a confirmation code', () => {
  it('creates an unconfirmed account, emails a code and opens no session', async () => {
    const res = await post('/api/auth/register', signup);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ verificationRequired: true, email: 'ada@obifoods.ng', codeSent: true });
    expect(cookies(res)).not.toContain('aora_session');
    expect(fakePrisma.tables.user[0].emailVerified).toBeFalsy();
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('ada@obifoods.ng');
    // The code is never stored in plain text.
    expect(JSON.stringify(fakePrisma.tables.user[0])).not.toContain(lastCode());
  });

  it('opens a session only after the right code', async () => {
    await post('/api/auth/register', signup);
    const code = lastCode();
    const wrong = code === '000000' ? '111111' : '000000';

    const bad = await post('/api/auth/verify-code', { email: signup.email, code: wrong });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VERIFICATION_CODE_INVALID');
    expect(bad.body.error.message).toContain('4 attempts left');

    const ok = await post('/api/auth/verify-code', { email: signup.email, code });
    expect(ok.status).toBe(200);
    expect(cookies(ok)).toContain('aora_session=');
    expect(ok.body.data.user).toMatchObject({ email: signup.email, emailVerified: true });
    expect(fakePrisma.tables.user[0].emailVerifyCodeHash).toBeNull();
  });

  it('invalidates the code after five wrong attempts', async () => {
    await post('/api/auth/register', signup);
    const code = lastCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await post('/api/auth/verify-code', { email: signup.email, code: wrong });
    const res = await post('/api/auth/verify-code', { email: signup.email, code });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VERIFICATION_CODE_EXPIRED');
  });

  it('rejects an expired code', async () => {
    await post('/api/auth/register', signup);
    const code = lastCode();
    fakePrisma.tables.user[0].emailVerifyCodeExpiresAt = new Date(Date.now() - 1000);
    const res = await post('/api/auth/verify-code', { email: signup.email, code });
    expect(res.body.error.code).toBe('VERIFICATION_CODE_EXPIRED');
  });

  it('asks an unconfirmed user for a code at sign-in instead of signing them in', async () => {
    await post('/api/auth/register', signup);
    const res = await post('/api/auth/login', { email: signup.email, password: signup.password });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    expect(cookies(res)).not.toContain('aora_session');
  });

  it('rate-limits resends to one a minute', async () => {
    await post('/api/auth/register', signup);
    const res = await post('/api/auth/resend-code', { email: signup.email });
    expect(res.status).toBe(429);
    fakePrisma.tables.user[0].emailVerifyCodeSentAt = new Date(Date.now() - 61_000);
    const again = await post('/api/auth/resend-code', { email: signup.email });
    expect(again.status).toBe(200);
    expect(sent).toHaveLength(2);
  });

  it('lets the real owner take over an abandoned, unconfirmed sign-up', async () => {
    await post('/api/auth/register', { ...signup, name: 'Someone Else' });
    const res = await post('/api/auth/register', signup);
    expect(res.status).toBe(201);
    expect(fakePrisma.tables.user).toHaveLength(1);
    expect(fakePrisma.tables.user[0].name).toBe('Ada Obi');
  });

  it('refuses to re-register a confirmed email', async () => {
    await post('/api/auth/register', signup);
    await post('/api/auth/verify-code', { email: signup.email, code: lastCode() });
    const res = await post('/api/auth/register', signup);
    expect(res.status).toBe(409);
  });
});
