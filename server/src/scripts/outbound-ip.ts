/**
 * Prints the outbound-IP / Mailcow-access diagnostic from inside the running
 * backend container — the same report as GET /api/admin/network/outbound-ip,
 * but usable before any admin account exists:
 *
 *   docker compose exec api node dist/scripts/outbound-ip.js
 */
import { detectOutboundIp } from '../modules/network/outbound-ip.service';

detectOutboundIp()
  .then((report) => {
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.success ? 0 : 1);
  })
  .catch((err) => {
    console.error('Diagnostic failed:', (err as Error).message);
    process.exit(1);
  });
