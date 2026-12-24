-- Prorated upgrades, scheduled downgrades (cancellable, refunded as account
-- credit) and the extra-domain add-on.
--
-- Additive only and safe to run more than once. Statements run one at a time
-- (see prisma/run-sql-file.js):
--
--   npm run db:migrate:plan-changes

ALTER TABLE "Subscription" SET (schema_locked = false);
ALTER TABLE "Subscription" ADD COLUMN IF NOT EXISTS "extraDomains" INT4 NOT NULL DEFAULT 0;
ALTER TABLE "Subscription" ADD COLUMN IF NOT EXISTS "pendingPlanId" STRING;
ALTER TABLE "Subscription" ADD COLUMN IF NOT EXISTS "pendingBillingInterval" STRING;
ALTER TABLE "Subscription" ADD COLUMN IF NOT EXISTS "pendingChangeAt" TIMESTAMP(3);
ALTER TABLE "Subscription" ADD COLUMN IF NOT EXISTS "pendingAmountCents" INT4 NOT NULL DEFAULT 0;
ALTER TABLE "Subscription" SET (schema_locked = true);
CREATE INDEX IF NOT EXISTS "Subscription_pendingChangeAt_idx" ON "Subscription" ("pendingChangeAt");

-- Account credit, spent automatically on the next purchase.
ALTER TABLE "Organization" SET (schema_locked = false);
ALTER TABLE "Organization" ADD COLUMN IF NOT EXISTS "billingCreditCents" INT4 NOT NULL DEFAULT 0;
ALTER TABLE "Organization" SET (schema_locked = true);
