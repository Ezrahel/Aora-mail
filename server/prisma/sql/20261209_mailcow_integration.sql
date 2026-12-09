-- AlterEnum
ALTER TYPE "ProvisioningJobType" ADD VALUE 'suspend_domain';
ALTER TYPE "ProvisioningJobType" ADD VALUE 'unsuspend_domain';
ALTER TYPE "ProvisioningJobType" ADD VALUE 'delete_domain';
ALTER TYPE "ProvisioningJobType" ADD VALUE 'update_mailbox';
ALTER TYPE "ProvisioningJobType" ADD VALUE 'delete_forwarder';
ALTER TYPE "ProvisioningJobType" ADD VALUE 'apply_plan';

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'DOMAIN_OWNERSHIP_VERIFIED';
ALTER TYPE "AuditAction" ADD VALUE 'DOMAIN_PROVISIONED';
ALTER TYPE "AuditAction" ADD VALUE 'DOMAIN_SUSPENDED';
ALTER TYPE "AuditAction" ADD VALUE 'DOMAIN_UNSUSPENDED';
ALTER TYPE "AuditAction" ADD VALUE 'MAILBOX_UPDATED';
ALTER TYPE "AuditAction" ADD VALUE 'MAILBOX_PASSWORD_RESET';
ALTER TYPE "AuditAction" ADD VALUE 'SUBSCRIPTION_SUSPENDED';
ALTER TYPE "AuditAction" ADD VALUE 'SUBSCRIPTION_REACTIVATED';
ALTER TYPE "AuditAction" ADD VALUE 'RETENTION_EXPIRED';
ALTER TYPE "AuditAction" ADD VALUE 'PROVISIONING_RETRIED';
ALTER TYPE "AuditAction" ADD VALUE 'ADMIN_ACTION';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isPlatformAdmin" BOOL NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Plan" ADD COLUMN     "sendLimitPerHour" INT4 NOT NULL DEFAULT 100;

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN     "retentionEndsAt" TIMESTAMP(3);
ALTER TABLE "Subscription" ADD COLUMN     "retentionProcessedAt" TIMESTAMP(3);
ALTER TABLE "Subscription" ADD COLUMN     "suspendedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Domain" ADD COLUMN     "lastDnsCheckAt" TIMESTAMP(3);
ALTER TABLE "Domain" ADD COLUMN     "lastError" STRING;
ALTER TABLE "Domain" ADD COLUMN     "ownershipToken" STRING;
ALTER TABLE "Domain" ADD COLUMN     "ownershipVerifiedAt" TIMESTAMP(3);
ALTER TABLE "Domain" ADD COLUMN     "suspendedAt" TIMESTAMP(3);
ALTER TABLE "Domain" ADD COLUMN     "suspensionReason" STRING;

-- AlterTable
ALTER TABLE "Mailbox" ADD COLUMN     "displayName" STRING;
ALTER TABLE "Mailbox" ADD COLUMN     "lastError" STRING;
ALTER TABLE "Mailbox" ADD COLUMN     "lastUsageSyncAt" TIMESTAMP(3);
ALTER TABLE "Mailbox" ADD COLUMN     "sendLimitPerHour" INT4;
ALTER TABLE "Mailbox" ADD COLUMN     "suspendedAt" TIMESTAMP(3);
ALTER TABLE "Mailbox" ADD COLUMN     "suspensionReason" STRING;

-- AlterTable
ALTER TABLE "Forwarder" ADD COLUMN     "kind" STRING NOT NULL DEFAULT 'forward';

-- AlterTable
ALTER TABLE "DnsRecord" ADD COLUMN     "lastCheckedAt" TIMESTAMP(3);
ALTER TABLE "DnsRecord" ADD COLUMN     "observedValue" STRING;
ALTER TABLE "DnsRecord" ADD COLUMN     "required" BOOL NOT NULL DEFAULT true;

