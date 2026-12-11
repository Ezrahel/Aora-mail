/**
 * Runs a .sql file against DATABASE_URL one statement at a time, stopping at
 * the first error. Unlike `prisma db execute` (one implicit transaction), each
 * statement commits on its own — CockroachDB needs that to unlock a
 * schema-locked table before changing it.
 *
 *   node prisma/run-sql-file.js prisma/sql/<file>.sql
 *
 * Statements are split on semicolons at the end of a line; keep one statement
 * per line (or end multi-line statements with ";" on their last line).
 *
 * Remote clusters can take longer than Prisma's 5-second default to accept a
 * connection, so this waits up to 30 seconds and retries a statement that
 * could not connect. Only use it for files whose statements are safe to repeat.
 */
require('dotenv').config();
const fs = require('fs');
const { PrismaClient } = require('@prisma/client');

const RETRIES = 3;

function withConnectTimeout(url) {
  if (!url) throw new Error('DATABASE_URL is not set');
  return /[?&]connect_timeout=/.test(url) ? url : `${url}${url.includes('?') ? '&' : '?'}connect_timeout=30`;
}

/** P1001 / P1002 / P1017: could not connect, connection timed out, or connection closed. */
function isConnectionError(err) {
  return ['P1001', 'P1002', 'P1017'].includes(err && err.code) || /Can't reach database server|Server has closed the connection/.test(String(err && err.message));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('Usage: node prisma/run-sql-file.js <file.sql>');
  const statements = fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(/;\s*$/m)
    .map((s) => s.trim())
    .filter(Boolean);

  const prisma = new PrismaClient({ datasources: { db: { url: withConnectTimeout(process.env.DATABASE_URL) } } });
  try {
    for (const [i, sql] of statements.entries()) {
      process.stdout.write(`[${i + 1}/${statements.length}] ${sql.replace(/\s+/g, ' ')}\n`);
      for (let attempt = 1; ; attempt++) {
        try {
          await prisma.$executeRawUnsafe(sql);
          break;
        } catch (err) {
          if (!isConnectionError(err) || attempt >= RETRIES) throw err;
          console.log(`  could not connect (attempt ${attempt}/${RETRIES}); retrying in ${attempt * 3}s…`);
          await sleep(attempt * 3000);
        }
      }
    }
    console.log(`Done: ${statements.length} statements applied.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(`\nStopped: ${err.message}`);
  console.error('Statements before this one were applied; the file is safe to run again.');
  process.exit(1);
});
