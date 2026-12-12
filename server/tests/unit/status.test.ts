import { collectStatus, tcpProbe, type StatusCheck } from '../../src/modules/status/status.service';

const check = (id: string, ok: boolean): StatusCheck => ({ id, name: id, description: '', critical: true, probe: async () => ok });

describe('service status', () => {
  it('is operational when every check passes', async () => {
    const status = await collectStatus([check('a', true), check('b', true)]);
    expect(status.status).toBe('operational');
    expect(status.components.map((c) => c.status)).toEqual(['operational', 'operational']);
  });

  it('is degraded when some checks fail and an outage when all do', async () => {
    expect((await collectStatus([check('a', true), check('b', false)])).status).toBe('degraded');
    expect((await collectStatus([check('a', false), check('b', false)])).status).toBe('outage');
  });

  it('treats a probe that throws as down and reveals no details', async () => {
    const status = await collectStatus([{ ...check('a', true), probe: async () => { throw new Error('secret host 10.0.0.1'); } }]);
    expect(status.components[0].status).toBe('outage');
    expect(JSON.stringify(status)).not.toContain('10.0.0.1');
  });

  it('reports a closed port as down', async () => {
    expect(await tcpProbe(1, '127.0.0.1', 1000)()).toBe(false);
  });
});
