/**
 * Grants or revokes platform-administrator rights. Run on the server:
 *
 *   docker compose exec api node dist/scripts/grant-admin.js you@joinaoramail.com
 *   docker compose exec api node dist/scripts/grant-admin.js you@joinaoramail.com --revoke
 *
 * There is intentionally no API for this: admin rights are granted only by
 * someone with shell access to the production host.
 */
import { prisma } from '../lib/prisma';
import { createAuditLog } from '../modules/audit/audit.service';

async function main(): Promise<void> {
  const email = process.argv[2]?.toLowerCase().trim();
  const revoke = process.argv.includes('--revoke');
  if (!email) {
    console.error('Usage: grant-admin <email> [--revoke]');
    process.exit(2);
  }
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    console.error(`No user with email ${email}. Register the account first.`);
    process.exit(1);
  }
  await prisma.user.update({ where: { id: user.id }, data: { isPlatformAdmin: !revoke } });
  await createAuditLog({ action: 'ADMIN_ACTION', actorId: user.id, resourceType: 'User', resourceId: user.id, metadata: { op: revoke ? 'revoke-platform-admin' : 'grant-platform-admin', via: 'cli' } });
  console.log(`${revoke ? 'Revoked' : 'Granted'} platform admin for ${email}.`);
}

main().finally(() => prisma.$disconnect());
