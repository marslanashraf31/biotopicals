import crypto from 'crypto';
import fs from 'fs';
import type { IncomingMessage, ServerResponse } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const AUTH_HASH_PATH = '/tmp/biology_studio_access_hash.json';
export const SESSION_COOKIE_NAME = 'biology_studio_session';
export const REMEMBER_MAX_AGE_SEC = 30 * 24 * 60 * 60;
export const MEMORY_SESSION_MAX_AGE_SEC = 24 * 60 * 60;

const EPHEMERAL_RANDOM_KEY = crypto.randomBytes(32).toString('hex');

export function getSessionSigningKey(): string {
  const secret = (process.env.SESSION_SECRET || '').trim();
  if (secret) return secret;
  const envPass = (process.env.ACCESS_PASSCODE || '').trim();
  if (envPass) {
    return crypto
      .createHash('sha256')
      .update(`biology-studio-key:${envPass}`, 'utf8')
      .digest('hex');
  }
  return EPHEMERAL_RANDOM_KEY;
}

export interface StoredPasscodeHash {
  salt: string;
  hash: string;
  claimedAt: number;
}

export interface SessionPayload {
  iat: number;
  exp: number;
  remember: boolean;
  fp: string;
}

export type VercelReq = IncomingMessage & {
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
};

const loginAttemptsByIp = new Map<string, { count: number; resetAt: number }>();

export function getClientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  if (Array.isArray(fwd) && fwd[0]) {
    return fwd[0].split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function checkLoginRateLimit(ip: string): boolean {
  const now = Date.now();
  if (loginAttemptsByIp.size > 500) {
    for (const [k, v] of loginAttemptsByIp.entries()) {
      if (now > v.resetAt) loginAttemptsByIp.delete(k);
    }
  }
  const entry = loginAttemptsByIp.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttemptsByIp.set(ip, { count: 1, resetAt: now + 5 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 20) return false;
  entry.count += 1;
  return true;
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function timingSafeStrEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hb = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function readClaimedPasscodeHash(): StoredPasscodeHash | null {
  try {
    if (!fs.existsSync(AUTH_HASH_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(AUTH_HASH_PATH, 'utf8')) as Partial<StoredPasscodeHash>;
    if (typeof raw.salt === 'string' && typeof raw.hash === 'string' && raw.salt && raw.hash) {
      return {
        salt: raw.salt,
        hash: raw.hash,
        claimedAt: typeof raw.claimedAt === 'number' ? raw.claimedAt : 0,
      };
    }
  } catch {
    // ignore corrupt hash store
  }
  return null;
}

export function getAuthState(): {
  configured: boolean;
  source: 'env' | 'claimed' | 'none';
  fingerprint: string;
} {
  const envPass = (process.env.ACCESS_PASSCODE || '').trim();
  if (envPass.length > 0) {
    return {
      configured: true,
      source: 'env',
      fingerprint: sha256Hex(`env:${envPass}`).slice(0, 16),
    };
  }
  const claimed = readClaimedPasscodeHash();
  if (claimed) {
    return {
      configured: true,
      source: 'claimed',
      fingerprint: sha256Hex(`claimed:${claimed.salt}:${claimed.hash}`).slice(0, 16),
    };
  }
  return { configured: false, source: 'none', fingerprint: '' };
}

export function verifyPasscode(candidate: string): boolean {
  const envPass = (process.env.ACCESS_PASSCODE || '').trim();
  if (envPass.length > 0) {
    return timingSafeStrEqual(candidate, envPass);
  }
  const claimed = readClaimedPasscodeHash();
  if (!claimed) return false;
  const derived = crypto.scryptSync(candidate, claimed.salt, 64);
  const expected = Buffer.from(claimed.hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function signSessionToken(remember: boolean, fingerprint: string): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const maxAge = remember ? REMEMBER_MAX_AGE_SEC : MEMORY_SESSION_MAX_AGE_SEC;
  const payload: SessionPayload = {
    iat: nowSec,
    exp: nowSec + maxAge,
    remember,
    fp: fingerprint,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string, expectedFingerprint: string): SessionPayload | null {
  if (!token || !expectedFingerprint) return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Partial<SessionPayload>;
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      typeof parsed.exp !== 'number' ||
      parsed.exp <= nowSec ||
      typeof parsed.fp !== 'string' ||
      !timingSafeStrEqual(parsed.fp, expectedFingerprint)
    ) {
      return null;
    }
    return {
      iat: typeof parsed.iat === 'number' ? parsed.iat : 0,
      exp: parsed.exp,
      remember: Boolean(parsed.remember),
      fp: parsed.fp,
    };
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function extractRequestToken(req: IncomingMessage): {
  token: string;
  source: 'bearer' | 'cookie' | 'none';
} {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return { token: bearer, source: 'bearer' };
  }
  const cookieHeader = typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined;
  const cookies = parseCookies(cookieHeader);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) return { token: cookieToken, source: 'cookie' };
  return { token: '', source: 'none' };
}

function isHttpsRequest(req: IncomingMessage): boolean {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  return Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted);
}

export function setSessionCookie(
  req: IncomingMessage,
  res: ServerResponse,
  token: string,
  maxAgeSec: number
): void {
  const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly${secureFlag}; SameSite=Lax`
  );
}

export function clearSessionCookie(req: IncomingMessage, res: ServerResponse): void {
  const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly${secureFlag}; SameSite=Lax`
  );
}

export function verifyMutationCsrf(req: IncomingMessage): boolean {
  const fwdHost = req.headers['x-forwarded-host'];
  const expectedHost =
    (typeof fwdHost === 'string' && fwdHost.split(',')[0].trim()) ||
    (typeof req.headers.host === 'string' && req.headers.host.trim()) ||
    '';

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (origin && expectedHost) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === expectedHost) return true;
    } catch {
      return false;
    }
  }

  const requestedWith =
    typeof req.headers['x-requested-with'] === 'string'
      ? req.headers['x-requested-with'].trim()
      : '';
  return requestedWith.length > 0;
}

export async function readJsonBody(req: VercelReq): Promise<Record<string, unknown>> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      return req.body as Record<string, unknown>;
    }
    const str = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body);
    try {
      const parsed = JSON.parse(str);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 16 * 1024) {
      throw new Error('Request body too large');
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(payload);
}

let cachedBookletsById: Map<string, string> | null = null;

export function getBookletsById(): Map<string, string> {
  if (cachedBookletsById) return cachedBookletsById;
  const map = new Map<string, string>();
  const candidates = [
    path.resolve(process.cwd(), 'data/bundledBooklets.json'),
    path.resolve(__dirname, '../data/bundledBooklets.json'),
  ];
  const filePath = candidates.find((p) => fs.existsSync(p));
  if (filePath) {
    try {
      const list = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Array<{ id?: string }>;
      for (const item of list) {
        if (item && typeof item.id === 'string' && item.id) {
          map.set(item.id, JSON.stringify(item));
        }
      }
    } catch (err) {
      console.error('Failed to load bundledBooklets.json:', err);
    }
  }
  cachedBookletsById = map;
  return map;
}
