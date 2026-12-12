import type { ServerResponse } from 'http';
import {
  REMEMBER_MAX_AGE_SEC,
  checkLoginRateLimit,
  clearSessionCookie,
  getAuthState,
  getClientIp,
  readJsonBody,
  sendJson,
  setSessionCookie,
  signSessionToken,
  verifyMutationCsrf,
  verifyPasscode,
  type VercelReq,
} from '../../lib/vercelAuth.js';

export default async function handler(req: VercelReq, res: ServerResponse): Promise<void> {
  if (req.method?.toUpperCase() !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  if (!verifyMutationCsrf(req)) {
    sendJson(res, 403, { error: 'Invalid request origin.' });
    return;
  }

  const ip = getClientIp(req);
  if (!checkLoginRateLimit(ip)) {
    sendJson(res, 429, { error: 'Too many attempts. Please wait a few minutes.' });
    return;
  }

  const authState = getAuthState();
  if (!authState.configured) {
    sendJson(res, 400, { error: 'Access passcode is not configured yet.' });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 413, { error: 'Request body too large.' });
    return;
  }

  const passcode = typeof body.passcode === 'string' ? body.passcode.trim() : '';
  const rememberMe = Boolean(body.rememberMe);

  if (!passcode || passcode.length > 128 || !verifyPasscode(passcode)) {
    sendJson(res, 401, { error: 'Incorrect passcode. Please try again.' });
    return;
  }

  const token = signSessionToken(rememberMe, authState.fingerprint);
  if (rememberMe) {
    setSessionCookie(req, res, token, REMEMBER_MAX_AGE_SEC);
  } else {
    clearSessionCookie(req, res);
  }
  res.setHeader('Cache-Control', 'no-store');
  sendJson(res, 200, { ok: true, token, remembered: rememberMe });
}
