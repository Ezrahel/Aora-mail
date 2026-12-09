import { createApp } from './app';
import { env } from './config/env';
import { logger } from './common/logging/logger';
import { prisma } from './lib/prisma';
import { syncAllUsage } from './modules/usage/usage.service';
import { runLifecycle } from './modules/subscriptions/lifecycle.service';

/** Runs `task` on an interval, never overlapping with itself. */
function every(minutes: number, name: string, task: () => Promise<unknown>): NodeJS.Timeout {
  let running = false;
  const tick = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      const result = await task();
      logger.info({ task: name, result }, 'Scheduled task finished');
    } catch (err) {
      logger.warn({ task: name, err: (err as Error).message }, 'Scheduled task failed');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), minutes * 60 * 1000);
  timer.unref();
  // First run shortly after boot, once the server is accepting traffic.
  setTimeout(() => void tick(), 30_000).unref();
  return timer;
}

async function main(): Promise<void> {
  const app = createApp();

  try {
    await prisma.$connect();
    logger.info('Database connected');
  } catch (err) {
    if (env.isProduction) throw err;
    logger.warn({ err }, 'Database connection failed — readiness will report 503');
  }

  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV, platform: env.DEPLOYMENT_PLATFORM }, 'Aora API listening');
  });

  // This process is long-lived on the VPS, so it owns the schedules that the
  // Vercel deployment could not run (see DEPLOYMENT.md).
  const timers = [
    every(env.LIFECYCLE_INTERVAL_MINUTES, 'subscription-lifecycle', () => runLifecycle()),
    every(env.USAGE_SYNC_INTERVAL_MINUTES, 'usage-sync', () => syncAllUsage()),
  ];

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'Shutting down');
    timers.forEach(clearInterval);
    server.close(async () => {
      try { await prisma.$disconnect(); } catch { /* ignore */ }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error({ err }, 'Failed to start server');
  process.exit(1);
});
