import { canCreateMailbox, canCreateDomain, calculateQuotaBytes, domainLimitsFor } from '../../src/modules/plans/plans.service';
import type { PlanEntitlements } from '../../src/modules/plans/plans.service';

describe('entitlements', () => {
  const starter: PlanEntitlements = { maxMailboxes: 1, maxDomains: 1, mailboxQuotaGb: 5, aliasesAllowed: false, forwardingAllowed: false, migrationIncluded: false, sendLimitPerHour: 100 };
  const business: PlanEntitlements = { maxMailboxes: 5, maxDomains: 2, mailboxQuotaGb: 10, aliasesAllowed: true, forwardingAllowed: true, migrationIncluded: false, sendLimitPerHour: 200 };

  it('enforces mailbox limits', () => {
    expect(canCreateMailbox(starter, 0)).toBe(true);
    expect(canCreateMailbox(starter, 1)).toBe(false);
    expect(canCreateMailbox(business, 4)).toBe(true);
    expect(canCreateMailbox(business, 5)).toBe(false);
  });

  it('enforces domain limits', () => {
    expect(canCreateDomain(starter, 0)).toBe(true);
    expect(canCreateDomain(starter, 1)).toBe(false);
    expect(canCreateDomain(business, 1)).toBe(true);
    expect(canCreateDomain(business, 2)).toBe(false);
  });

  it('calculates quota bytes correctly', () => {
    expect(calculateQuotaBytes(starter)).toBe(5 * 1024 * 1024 * 1024);
    expect(calculateQuotaBytes(business)).toBe(10 * 1024 * 1024 * 1024);
  });

  it('derives Mailcow domain limits from the plan only', () => {
    expect(domainLimitsFor(starter, 100)).toEqual({ maxMailboxes: 1, maxMailboxQuotaBytes: 5 * 1024 ** 3, totalQuotaBytes: 5 * 1024 ** 3, maxAliases: 0, sendLimitPerHour: 100 });
    expect(domainLimitsFor(business, 100).sendLimitPerHour).toBe(1000);
  });
});
