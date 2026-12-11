import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import type { Role } from '@prisma/client';
import { env } from '../../config/env';
import { AppError, forbidden, unauthorized } from '../errors/app-error';
import { prisma } from '../../lib/prisma';

export interface AuthPayload {
  userId: string;
  organizationId: string;
  email: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: { id: string; email: string; name: string; emailVerified: boolean; isPlatformAdmin: boolean };
      organizationId?: string;
      orgRole?: Role;
      requestId?: string;
    }
  }
}

export function authMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const token = extractToken(req);
  if (!token) {
    return next(unauthorized());
  }
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] }) as AuthPayload;
    (req as unknown as { authPayload: AuthPayload }).authPayload = payload;
    next();
  } catch {
    next(unauthorized('Session expired. Please sign in again.'));
  }
}

/**
 * Loads the user AND re-checks organization membership on every request, so
 * a removed member's still-valid JWT cannot keep acting on the organization.
 */
export async function loadUserMiddleware(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const payload = (req as unknown as { authPayload?: AuthPayload }).authPayload;
    if (!payload) return next(unauthorized());
    const user = await prisma.user.findUnique({ where: { id: payload.userId } });
    if (!user) return next(unauthorized());
    // Sessions are only issued after the sign-up code is entered; this also
    // closes sessions created before confirmation became mandatory.
    if (!user.emailVerified) return next(new AppError(403, 'EMAIL_NOT_VERIFIED', 'Confirm your email address to continue.'));
    const membership = await prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: payload.organizationId, userId: user.id } },
    });
    req.user = { id: user.id, email: user.email, name: user.name, emailVerified: user.emailVerified, isPlatformAdmin: user.isPlatformAdmin };
    if (membership) {
      req.organizationId = payload.organizationId;
      req.orgRole = membership.role;
    }
    next();
  } catch (err) {
    next(err);
  }
}

function extractToken(req: Request): string | null {
  const cookieToken = (req.cookies as Record<string, string> | undefined)?.['aora_session'];
  if (cookieToken) return cookieToken;
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7);
  return null;
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user || !req.organizationId) return next(unauthorized());
  next();
}

/** Restricts state-changing customer operations to organization owners/admins. */
export function requireOrgRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user || !req.organizationId) return next(unauthorized());
    if (!req.orgRole || !roles.includes(req.orgRole)) {
      return next(forbidden('Only an account owner or administrator can do this.'));
    }
    next();
  };
}

/** Writes need owner/admin; reads are open to any member. */
export function writesRequireManager(req: Request, res: Response, next: NextFunction): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  return requireOrgRole('owner', 'admin')(req, res, next);
}

/** Aora staff only. The flag is set out-of-band (scripts/grant-admin), never via the API. */
export function requirePlatformAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) return next(unauthorized());
  if (!req.user.isPlatformAdmin) return next(forbidden('Administrator access required.'));
  next();
}
