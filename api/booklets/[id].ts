import type { ServerResponse } from 'http';
import {
  extractRequestToken,
  getAuthState,
  getBookletsById,
  sendJson,
  verifySessionToken,
  type VercelReq,
} from '../../lib/vercelAuth.js';

function resolveBookletId(req: VercelReq): string {
  const qId = req.query?.id;
  if (typeof qId === 'string' && qId.trim()) return qId.trim();
  if (Array.isArray(qId) && qId[0]) return qId[0].trim();

  try {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    const prefix = '/api/booklets/';
    if (pathname.startsWith(prefix)) {
      return decodeURIComponent(pathname.slice(prefix.length)).trim();
    }
  } catch {
    // ignore malformed url
  }
  return '';
}

export default function handler(req: VercelReq, res: ServerResponse): void {
  if (req.method && req.method.toUpperCase() !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const authState = getAuthState();
  if (!authState.configured) {
    sendJson(res, 401, { error: 'Access passcode not configured yet.' });
    return;
  }

  const { token } = extractRequestToken(req);
  const session = verifySessionToken(token, authState.fingerprint);
  if (!session) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }

  const id = resolveBookletId(req);
  const json = id ? getBookletsById().get(id) : undefined;
  if (!json) {
    sendJson(res, 404, { error: 'Booklet metadata not found.' });
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.end(json);
}
