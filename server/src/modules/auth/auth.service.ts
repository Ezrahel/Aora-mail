import crypto from 'crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { v4 as uuid } from 'uuid';
import { prisma } from '../../lib/prisma';
import { env } from '../../config/env';
import { AppError, conflict, unauthorized } from '../../common/errors/app-error';
import type { AuthPayload } from '../../common/middleware/auth';
import { createAuditLog } from '../audit/audit.service';
import { actionEmail, codeEmail, sendTransactionalEmail } from './mailer.service';
import { logger } from '../../common/logging/logger';
import { passwordSchema } from '../../common/validation/schemas';

const BCRYPT_ROUNDS = 10;

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN } as jwt.SignOptions);
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) + '-' + uuid().slice(0, 6);
}

type SessionResult = { user: { id: string; name: string; email: string; emailVerified: boolean }; organization: { id: string; name: string; slug: string }; token: string };

/** Sign-up confirmation codes: 6 digits, valid 15 minutes, 5 tries, one email per minute. */
export const VERIFICATION_CODE_TTL_MS = 15 * 60 * 1000;
export const VERIFICATION_CODE_MAX_ATTEMPTS = 5;
export const VERIFICATION_CODE_RESEND_MS = 60 * 1000;

/** Keyed hash so a leaked database row does not reveal a usable code. */
export function hashVerificationCode(userId: string, code: string): string {
  return crypto.createHmac('sha256', env.JWT_SECRET).update(`email-verify:${userId}:${code}`).digest('hex');
}

/**
 * Creates the account in an unconfirmed state. No session is issued: the
 * customer signs in by entering the 6-digit code emailed to them.
 */
export async function register(input: { name: string; businessName: string; email: string; password: string }): Promise<{ email: string; userId: string }> {
  const email = input.email.toLowerCase().trim();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing?.emailVerified) throw conflict('CONFLICT', 'An account with this email already exists.', { email: 'This email is already registered' });

  const passwordHash = await hashPassword(input.password);

  if (existing) {
    // Nobody has proven they own this address yet. An abandoned sign-up must
    // not block the real owner, so the newest details replace it — unless the
    // account already holds data, in which case the owner should sign in.
    const membership = await prisma.organizationMember.findFirst({ where: { userId: existing.id, role: 'owner' }, include: { organization: true } });
    if (membership) {
      const [domains, subscriptions] = await Promise.all([
        prisma.domain.count({ where: { organizationId: membership.organizationId } }),
        prisma.subscription.count({ where: { organizationId: membership.organizationId } }),
      ]);
      if (domains > 0 || subscriptions > 0) {
        throw conflict('CONFLICT', 'An account with this email already exists. Sign in to confirm it.', { email: 'This email is already registered' });
      }
      await prisma.organization.update({ where: { id: membership.organizationId }, data: { name: input.businessName } });
    } else {
      await createOrganizationFor(existing.id, input.businessName);
    }
    await prisma.user.update({ where: { id: existing.id }, data: { name: input.name, passwordHash, failedLoginAttempts: 0, lockedUntil: null } });
    return { email, userId: existing.id };
  }

  const user = await prisma.user.create({
    data: { id: uuid(), email, name: input.name, passwordHash },
  });
  const organization = await createOrganizationFor(user.id, input.businessName);
  await createAuditLog({ action: 'USER_REGISTERED', actorId: user.id, organizationId: organization.id, metadata: { email } });
  return { email, userId: user.id };
}

async function createOrganizationFor(userId: string, businessName: string): Promise<{ id: string }> {
  const organization = await prisma.organization.create({ data: { name: businessName, slug: slugify(businessName), ownerId: userId } });
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId, role: 'owner' } });
  return organization;
}

/**
 * Emails a fresh confirmation code, unless one was sent within the last
 * minute (that code stays valid). Returns seconds until another may be sent.
 */
export async function sendVerificationCode(userId: string, opts: { respectCooldown?: boolean } = {}): Promise<{ sent: boolean; retryAfterSeconds: number }> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.emailVerified) return { sent: false, retryAfterSeconds: 0 };
  const now = Date.now();
  const sinceLast = user.emailVerifyCodeSentAt ? now - user.emailVerifyCodeSentAt.getTime() : Infinity;
  const codeStillUsable = Boolean(user.emailVerifyCodeHash && user.emailVerifyCodeExpiresAt && user.emailVerifyCodeExpiresAt.getTime() > now && user.emailVerifyCodeAttempts < VERIFICATION_CODE_MAX_ATTEMPTS);
  if (opts.respectCooldown !== false && sinceLast < VERIFICATION_CODE_RESEND_MS && codeStillUsable) {
    return { sent: false, retryAfterSeconds: Math.ceil((VERIFICATION_CODE_RESEND_MS - sinceLast) / 1000) };
  }

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await prisma.user.update({
    where: { id: user.id },
    data: {
      emailVerifyCodeHash: hashVerificationCode(user.id, code),
      emailVerifyCodeExpiresAt: new Date(now + VERIFICATION_CODE_TTL_MS),
      emailVerifyCodeSentAt: new Date(now),
      emailVerifyCodeAttempts: 0,
    },
  });
  const content = codeEmail({
    heading: 'Your Aora Mail confirmation code',
    body: `Hi ${user.name}, enter this code to confirm your email address and finish creating your account. It expires in 15 minutes.`,
    code,
    footer: 'If you did not create an Aora Mail account, you can ignore this email. Never share this code with anyone.',
  });
  await sendTransactionalEmail({ to: user.email, subject: `${code} is your Aora Mail confirmation code`, ...content });
  return { sent: true, retryAfterSeconds: Math.ceil(VERIFICATION_CODE_RESEND_MS / 1000) };
}

/** Checks the code and, when it matches, confirms the email and opens a session. */
export async function verifyCode(emailInput: string, code: string): Promise<SessionResult> {
  const email = emailInput.toLowerCase().trim();
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) throw new AppError(400, 'VERIFICATION_CODE_INVALID', 'That code is not correct. Check the email we sent you.', { code: 'Incorrect code' });
  if (user.emailVerified) throw conflict('CONFLICT', 'This email is already confirmed. Sign in to continue.');

  const expired = !user.emailVerifyCodeHash || !user.emailVerifyCodeExpiresAt || user.emailVerifyCodeExpiresAt < new Date() || user.emailVerifyCodeAttempts >= VERIFICATION_CODE_MAX_ATTEMPTS;
  if (expired) throw new AppError(400, 'VERIFICATION_CODE_EXPIRED', 'This code has expired. Request a new one.', { code: 'Code expired' });

  const expected = Buffer.from(user.emailVerifyCodeHash!, 'hex');
  const actual = Buffer.from(hashVerificationCode(user.id, code.trim()), 'hex');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    const attempts = user.emailVerifyCodeAttempts + 1;
    await prisma.user.update({ where: { id: user.id }, data: { emailVerifyCodeAttempts: attempts } });
    const left = VERIFICATION_CODE_MAX_ATTEMPTS - attempts;
    if (left <= 0) throw new AppError(400, 'VERIFICATION_CODE_EXPIRED', 'Too many incorrect attempts. Request a new code.', { code: 'Code expired' });
    throw new AppError(400, 'VERIFICATION_CODE_INVALID', `That code is not correct. ${left} attempt${left === 1 ? '' : 's'} left.`, { code: 'Incorrect code' });
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { emailVerified: true, emailVerifyToken: null, emailVerifyCodeHash: null, emailVerifyCodeExpiresAt: null, emailVerifyCodeAttempts: 0 },
  });
  return openSession({ ...user, emailVerified: true });
}

/** Resends a code for an unconfirmed account. Silent for unknown addresses. */
export async function resendVerificationCode(emailInput: string): Promise<{ retryAfterSeconds: number }> {
  const user = await prisma.user.findUnique({ where: { email: emailInput.toLowerCase().trim() } });
  if (!user || user.emailVerified) return { retryAfterSeconds: Math.ceil(VERIFICATION_CODE_RESEND_MS / 1000) };
  const result = await sendVerificationCode(user.id);
  if (!result.sent) throw new AppError(429, 'RATE_LIMITED', `Please wait ${result.retryAfterSeconds} seconds before requesting another code.`);
  return { retryAfterSeconds: result.retryAfterSeconds };
}

async function openSession(user: { id: string; name: string; email: string; emailVerified: boolean }): Promise<SessionResult> {
  const membership = await prisma.organizationMember.findFirst({ where: { userId: user.id }, include: { organization: true } });
  if (!membership) throw new AppError(500, 'INTERNAL_ERROR', 'We couldn\'t load your account. Please try again.');
  const token = signToken({ userId: user.id, organizationId: membership.organization.id, email: user.email });
  await createAuditLog({ action: 'USER_LOGIN', actorId: user.id, organizationId: membership.organization.id });
  return {
    user: { id: user.id, name: user.name, email: user.email, emailVerified: user.emailVerified },
    organization: { id: membership.organization.id, name: membership.organization.name, slug: membership.organization.slug },
    token,
  };
}

export async function login(input: { email: string; password: string }): Promise<SessionResult> {
  const email = input.email.toLowerCase().trim();
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) throw unauthorized('Incorrect email or password.');

  // Check lock
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new AppError(423, 'RATE_LIMITED', 'Account temporarily locked due to multiple failed attempts. Please try again later.');
  }

  const valid = await verifyPassword(input.password, user.passwordHash);
  if (!valid) {
    const attempts = user.failedLoginAttempts + 1;
    const lockedUntil = attempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000) : null;
    await prisma.user.update({ where: { id: user.id }, data: { failedLoginAttempts: attempts, lockedUntil } });
    throw unauthorized('Incorrect email or password.');
  }

  // Reset attempts on success
  await prisma.user.update({ where: { id: user.id }, data: { failedLoginAttempts: 0, lockedUntil: null } });

  if (!user.emailVerified) {
    // The password is right, so it is the owner: send a code and ask for it.
    await sendVerificationCode(user.id).catch((err: unknown) => {
      logger.error({ err: (err as Error).message, userId: user.id }, 'Verification code email failed');
    });
    throw new AppError(403, 'EMAIL_NOT_VERIFIED', `Confirm your email to continue. We sent a 6-digit code to ${user.email}.`);
  }

  return openSession(user);
}

export async function verifyEmail(token: string): Promise<void> {
  const user = await prisma.user.findFirst({ where: { emailVerifyToken: token } });
  if (!user) throw new AppError(400, 'VALIDATION_ERROR', 'Verification link is invalid or expired.');
  await prisma.user.update({ where: { id: user.id }, data: { emailVerified: true, emailVerifyToken: null } });
}

export async function requestPasswordReset(email: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
  if (!user) return; // Don't reveal existence
  const token = crypto.randomBytes(32).toString('base64url');
  await prisma.user.update({ where: { id: user.id }, data: { resetToken: token, resetTokenExpiry: new Date(Date.now() + 60 * 60 * 1000) } });
  const content = actionEmail({
    heading: 'Reset your password',
    body: 'We received a request to reset the password for your Aora Mail account. This link expires in one hour.',
    actionLabel: 'Choose a new password',
    actionUrl: `${env.APP_URL}/reset-password?token=${encodeURIComponent(token)}`,
    footer: 'If you did not ask for this, you can ignore this email; your password will not change.',
  });
  await sendTransactionalEmail({ to: user.email, subject: 'Reset your Aora Mail password', ...content });
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { resetToken: token } });
  if (!user || !user.resetTokenExpiry || user.resetTokenExpiry < new Date()) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Reset link is invalid or expired.');
  }
  passwordSchema.parse(newPassword);
  const hash = await hashPassword(newPassword);
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: hash, resetToken: null, resetTokenExpiry: null, failedLoginAttempts: 0, lockedUntil: null, emailVerified: true } });
  // A reset link opened from the inbox proves ownership of the address as well.
}
