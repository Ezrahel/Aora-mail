-- Sign-up confirmation codes, USD pricing, and monthly / 6-month / yearly billing.
--
-- Additive only: adds columns and changes two column defaults. It never drops,
-- renames or rewrites anything, so changes made by hand on the database are
-- left alone. Safe to run more than once.
--
-- CockroachDB (v25.x+) creates tables with schema_locked = true, which blocks
-- schema changes. Each table is unlocked, changed, then locked again.
-- Statements run one at a time (see prisma/run-sql-file.js):
--
--   npm run db:migrate:billing-signup

-- Sign-up confirmation codes (only a keyed hash of the code is stored).
ALTER TABLE "User" SET (schema_locked = false);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "emailVerifyCodeHash" STRING;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "emailVerifyCodeExpiresAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "emailVerifyCodeSentAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "emailVerifyCodeAttempts" INT4 NOT NULL DEFAULT 0;
ALTER TABLE "User" SET (schema_locked = true);

-- 6-month price, in US cents (null = not offered).
ALTER TABLE "Plan" SET (schema_locked = false);
ALTER TABLE "Plan" ADD COLUMN IF NOT EXISTS "semiannualPrice" INT4;
ALTER TABLE "Plan" SET (schema_locked = true);

-- Billing period of the current subscription. Existing subscriptions were yearly.
ALTER TABLE "Subscription" SET (schema_locked = false);
ALTER TABLE "Subscription" ADD COLUMN IF NOT EXISTS "billingInterval" STRING NOT NULL DEFAULT 'yearly';
ALTER TABLE "Subscription" SET (schema_locked = true);

-- New payments and invoices default to US dollars. Existing rows keep their currency.
ALTER TABLE "Payment" SET (schema_locked = false);
ALTER TABLE "Payment" ALTER COLUMN "currency" SET DEFAULT 'USD';
ALTER TABLE "Payment" SET (schema_locked = true);

ALTER TABLE "Invoice" SET (schema_locked = false);
ALTER TABLE "Invoice" ALTER COLUMN "currency" SET DEFAULT 'USD';
ALTER TABLE "Invoice" SET (schema_locked = true);
