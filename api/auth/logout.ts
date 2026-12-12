import type { ServerResponse } from 'http';
import {
  clearSessionCookie,
  sendJson,
  verifyMutationCsrf,
  type VercelReq,
} from '../../lib/vercelAuth.js';

export default function handler(req: VercelReq, res: ServerResponse): void {
  if (req.method?.toUpperCase() !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  if (!verifyMutationCsrf(req)) {
    sendJson(res, 403, { error: 'Invalid request origin.' });
    return;
  }

  clearSessionCookie(req, res);
  res.setHeader('Cache-Control', 'no-store');
  sendJson(res, 200, { ok: true });
}
