/**
 * Minimal in-memory stand-in for the Prisma client, implementing only the
 * query features the services under test use (equality, in/notIn/not, lt/gt/
 * gte, OR, compound unique keys, a few includes, increment). It lets the real
 * service code run so tests exercise behaviour, not mocks of mocks.
 */
import crypto from 'crypto';

type Row = Record<string, any>;
type Where = Record<string, any>;

const MODELS = ['user', 'organization', 'organizationMember', 'plan', 'subscription', 'domain', 'mailbox', 'forwarder', 'dnsRecord', 'provisioningJob', 'auditLog', 'usageSnapshot', 'payment', 'invoice', 'webhookEvent'] as const;

function matchValue(actual: any, cond: any): boolean {
  if (cond !== null && typeof cond === 'object' && !(cond instanceof Date) && !Array.isArray(cond)) {
    if ('in' in cond && !cond.in.includes(actual)) return false;
    if ('notIn' in cond && cond.notIn.includes(actual)) return false;
    if ('not' in cond && (cond.not === null ? actual === null || actual === undefined : actual === cond.not)) return false;
    if ('lt' in cond && !(actual !== null && actual !== undefined && actual < cond.lt)) return false;
    if ('gt' in cond && !(actual !== null && actual !== undefined && actual > cond.gt)) return false;
    if ('gte' in cond && !(actual !== null && actual !== undefined && actual >= cond.gte)) return false;
    if ('some' in cond) return true; // relation filters are not modelled; tests do not rely on them
    return true;
  }
  if (cond === null) return actual === null || actual === undefined;
  return actual === cond;
}

export function matches(row: Row, where: Where = {}): boolean {
  for (const [key, cond] of Object.entries(where)) {
    if (key === 'OR') { if (!(cond as Where[]).some((w) => matches(row, w))) return false; continue; }
    if (key === 'AND') { if (!(cond as Where[]).every((w) => matches(row, w))) return false; continue; }
    if (key.includes('_') && cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date) && Object.keys(cond).every((k) => !['in', 'notIn', 'not', 'lt', 'gt', 'gte', 'some'].includes(k))) {
      // Compound unique key, e.g. organizationId_userId: { organizationId, userId }
      if (!matches(row, cond)) return false;
      continue;
    }
    if (!matchValue(row[key], cond)) return false;
  }
  return true;
}

export class FakePrisma {
  tables: Record<string, Row[]> = Object.fromEntries(MODELS.map((m) => [m, []]));
  [model: string]: any;

  constructor() {
    for (const model of MODELS) this[model] = this.delegate(model);
  }

  reset(): void {
    for (const m of MODELS) this.tables[m] = [];
  }

  private include(model: string, row: Row, include?: Record<string, any>): Row {
    if (!include || !row) return row;
    const out = { ...row };
    if (include.domain && row.domainId) out.domain = this.tables.domain.find((d) => d.id === row.domainId) ?? null;
    if (include.organization && row.organizationId) out.organization = this.tables.organization.find((o) => o.id === row.organizationId) ?? null;
    if (include.plan && row.planId) out.plan = this.tables.plan.find((p) => p.id === row.planId) ?? null;
    if (include._count?.select?.mailboxes && model === 'domain') out._count = { mailboxes: this.tables.mailbox.filter((m) => m.domainId === row.id).length };
    return out;
  }

  private delegate(model: string): Record<string, (...args: any[]) => Promise<any>> {
    const table = (): Row[] => this.tables[model];
    const sort = (rows: Row[], orderBy?: Record<string, 'asc' | 'desc'>): Row[] => {
      if (!orderBy) return rows;
      const [[field, dir]] = Object.entries(orderBy);
      return [...rows].sort((a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0) * (dir === 'desc' ? -1 : 1));
    };
    const applyData = (row: Row, data: Row): void => {
      for (const [k, v] of Object.entries(data)) {
        if (v && typeof v === 'object' && 'increment' in v) row[k] = (row[k] ?? 0) + v.increment;
        else if (v !== undefined) row[k] = v;
      }
      row.updatedAt = new Date();
    };
    return {
      findUnique: async ({ where, include }: any) => { const r = table().find((x) => matches(x, where)); return r ? this.include(model, r, include) : null; },
      findUniqueOrThrow: async ({ where, include }: any) => { const r = table().find((x) => matches(x, where)); if (!r) throw new Error(`${model} not found`); return this.include(model, r, include); },
      findFirst: async ({ where, include, orderBy }: any = {}) => { const r = sort(table().filter((x) => matches(x, where)), orderBy)[0]; return r ? this.include(model, r, include) : null; },
      findMany: async ({ where, include, orderBy, take, skip }: any = {}) => {
        let rows = sort(table().filter((x) => matches(x, where)), orderBy);
        if (skip) rows = rows.slice(skip);
        if (take) rows = rows.slice(0, take);
        return rows.map((r) => this.include(model, r, include));
      },
      count: async ({ where }: any = {}) => table().filter((x) => matches(x, where)).length,
      create: async ({ data, include }: any) => {
        const row: Row = { id: data.id ?? crypto.randomUUID().replace(/-/g, ''), createdAt: new Date(), updatedAt: new Date(), ...data };
        for (const [k, v] of Object.entries(row)) if (v === undefined) delete row[k];
        // Unique constraints the services rely on.
        const uniques: Record<string, string[]> = { domain: ['name'], mailbox: ['email'], provisioningJob: ['idempotencyKey'], user: ['email'] };
        for (const field of uniques[model] ?? []) {
          if (table().some((x) => x[field] === row[field])) throw Object.assign(new Error(`Unique constraint failed on ${field}`), { code: 'P2002' });
        }
        table().push(row);
        return this.include(model, row, include);
      },
      update: async ({ where, data, include }: any) => {
        const row = table().find((x) => matches(x, where));
        if (!row) throw new Error(`${model} not found for update`);
        applyData(row, data);
        return this.include(model, row, include);
      },
      updateMany: async ({ where, data }: any) => {
        const rows = table().filter((x) => matches(x, where));
        rows.forEach((r) => applyData(r, data));
        return { count: rows.length };
      },
      upsert: async ({ where, create, update }: any) => {
        const row = table().find((x) => matches(x, where));
        if (row) { applyData(row, update); return row; }
        const created = { id: crypto.randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...create };
        table().push(created);
        return created;
      },
      delete: async ({ where }: any) => {
        const idx = table().findIndex((x) => matches(x, where));
        if (idx < 0) throw new Error(`${model} not found for delete`);
        const [row] = table().splice(idx, 1);
        if (model === 'domain') {
          this.tables.dnsRecord = this.tables.dnsRecord.filter((r) => r.domainId !== row.id);
          this.tables.forwarder = this.tables.forwarder.filter((r) => r.domainId !== row.id);
        }
        return row;
      },
      deleteMany: async ({ where }: any = {}) => {
        const before = table().length;
        this.tables[model] = table().filter((x) => !matches(x, where));
        return { count: before - this.tables[model].length };
      },
    };
  }
}

export const fakePrisma = new FakePrisma();
