import type { ServerResponse } from 'http';
import {
  extractRequestToken,
  getAuthState,
  sendJson,
  verifySessionToken,
  type VercelReq,
} from '../../lib/vercelAuth.js';

export default function handler(req: VercelReq, res: ServerResponse): void {
  if (req.method && req.method.toUpperCase() !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const authState = getAuthState();
  res.setHeader('Cache-Control', 'no-store');

  if (!authState.configured) {
    sendJson(res, 200, { configured: false, authenticated: false, remembered: false });
    return;
  }

  const { token } = extractRequestToken(req);
  const session = verifySessionToken(token, authState.fingerprint);
  if (!session) {
    sendJson(res, 200, { configured: true, authenticated: false, remembered: false });
    return;
  }

  sendJson(res, 200, {
    configured: true,
    authenticated: true,
    remembered: session.remember,
  });
}
