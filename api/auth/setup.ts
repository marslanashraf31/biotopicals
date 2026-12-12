import crypto from 'crypto';
import fs from 'fs';
import type { ServerResponse } from 'http';
import {
  AUTH_HASH_PATH,
  REMEMBER_MAX_AGE_SEC,
  clearSessionCookie,
  getAuthState,
  readJsonBody,
  sendJson,
  setSessionCookie,
  signSessionToken,
  verifyMutationCsrf,
  type StoredPasscodeHash,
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

  const authState = getAuthState();
  if (authState.configured) {
    sendJson(res, 409, { error: 'Access passcode is already configured.' });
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

  if (passcode.length < 4 || passcode.length > 128) {
    sendJson(res, 400, { error: 'Passcode must be between 4 and 128 characters.' });
    return;
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(passcode, salt, 64).toString('hex');
  const record: StoredPasscodeHash = { salt, hash, claimedAt: Date.now() };

  try {
    fs.writeFileSync(AUTH_HASH_PATH, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
  } catch {
    sendJson(res, 409, { error: 'Access passcode was already claimed.' });
    return;
  }

  const nextState = getAuthState();
  const token = signSessionToken(rememberMe, nextState.fingerprint);
  if (rememberMe) {
    setSessionCookie(req, res, token, REMEMBER_MAX_AGE_SEC);
  } else {
    clearSessionCookie(req, res);
  }
  res.setHeader('Cache-Control', 'no-store');
  sendJson(res, 200, { ok: true, token, remembered: rememberMe });
}
