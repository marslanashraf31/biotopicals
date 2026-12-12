import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const AUTH_HASH_PATH = '/tmp/biology_studio_access_hash.json';
const SESSION_COOKIE_NAME = 'biology_studio_session';
const REMEMBER_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days
const MEMORY_SESSION_MAX_AGE_SEC = 24 * 60 * 60; // 24 hours in JS memory

const SESSION_SIGNING_KEY = (() => {
  const secret = (process.env.SESSION_SECRET || '').trim();
  if (secret) return secret;
  const envPass = (process.env.ACCESS_PASSCODE || '').trim();
  if (envPass) {
    return crypto
      .createHash('sha256')
      .update(`biology-studio-key:${envPass}`, 'utf8')
      .digest('hex');
  }
  return crypto.randomBytes(32).toString('hex');
})();

interface StoredPasscodeHash {
  salt: string;
  hash: string;
  claimedAt: number;
}

interface SessionPayload {
  iat: number;
  exp: number;
  remember: boolean;
  fp: string;
}

const loginAttemptsByIp = new Map<string, { count: number; resetAt: number }>();

function checkLoginRateLimit(ip: string): boolean {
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

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function timingSafeStrEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hb = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

function readClaimedPasscodeHash(): StoredPasscodeHash | null {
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

function getAuthState(): {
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

function verifyPasscode(candidate: string): boolean {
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

function signSessionToken(remember: boolean, fingerprint: string): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const maxAge = remember ? REMEMBER_MAX_AGE_SEC : MEMORY_SESSION_MAX_AGE_SEC;
  const payload: SessionPayload = {
    iat: nowSec,
    exp: nowSec + maxAge,
    remember,
    fp: fingerprint,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SIGNING_KEY).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string, expectedFingerprint: string): SessionPayload | null {
  if (!token || !expectedFingerprint) return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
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

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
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

function extractRequestToken(req: express.Request): { token: string; source: 'bearer' | 'cookie' | 'none' } {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return { token: bearer, source: 'bearer' };
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) return { token: cookieToken, source: 'cookie' };
  return { token: '', source: 'none' };
}

function setSessionCookie(res: express.Response, token: string, maxAgeSec: number): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function clearSessionCookie(res: express.Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function verifyMutationCsrf(req: express.Request): boolean {
  const expectedHost =
    (typeof req.headers['x-forwarded-host'] === 'string' && req.headers['x-forwarded-host'].split(',')[0].trim()) ||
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
    typeof req.headers['x-requested-with'] === 'string' ? req.headers['x-requested-with'].trim() : '';
  return requestedWith.length > 0;
}

interface CachedBookletJson {
  raw: Buffer;
  gzip: Buffer;
}

function loadBundledBookletDetails(): Map<string, CachedBookletJson> {
  const map = new Map<string, CachedBookletJson>();
  try {
    const filePath = path.resolve(__dirname, 'data/bundledBooklets.json');
    if (!fs.existsSync(filePath)) return map;
    const list = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Array<{ id?: string }>;
    for (const item of list) {
      if (item && typeof item.id === 'string' && item.id) {
        const raw = Buffer.from(JSON.stringify(item), 'utf8');
        const gzip = zlib.gzipSync(raw, { level: 6 });
        map.set(item.id, { raw, gzip });
      }
    }
  } catch (err) {
    console.error('Failed to load data/bundledBooklets.json:', err);
  }
  return map;
}

const bundledBookletsById = loadBundledBookletDetails();

function acceptsGzip(req: express.Request): boolean {
  const enc = typeof req.headers['accept-encoding'] === 'string' ? req.headers['accept-encoding'] : '';
  return /\bgzip\b/i.test(enc);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '16kb' }));

  const requireAuth: express.RequestHandler = (req, res, next) => {
    const authState = getAuthState();
    if (!authState.configured) {
      res.status(401).json({ error: 'Access passcode not configured yet.' });
      return;
    }
    const { token } = extractRequestToken(req);
    const session = verifySessionToken(token, authState.fingerprint);
    if (!session) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    next();
  };

  app.get('/api/auth/status', (req, res) => {
    const authState = getAuthState();
    res.setHeader('Cache-Control', 'no-store');
    if (!authState.configured) {
      res.json({ configured: false, authenticated: false, remembered: false });
      return;
    }
    const { token } = extractRequestToken(req);
    const session = verifySessionToken(token, authState.fingerprint);
    if (!session) {
      res.json({ configured: true, authenticated: false, remembered: false });
      return;
    }
    res.json({
      configured: true,
      authenticated: true,
      remembered: session.remember,
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    const authState = getAuthState();
    if (authState.configured) {
      res.status(409).json({ error: 'Access passcode is already configured.' });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    const rememberMe = Boolean(req.body?.rememberMe);

    if (passcode.length < 4 || passcode.length > 128) {
      res.status(400).json({ error: 'Passcode must be between 4 and 128 characters.' });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(passcode, salt, 64).toString('hex');
    const record: StoredPasscodeHash = { salt, hash, claimedAt: Date.now() };

    try {
      fs.writeFileSync(AUTH_HASH_PATH, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
    } catch {
      res.status(409).json({ error: 'Access passcode was already claimed.' });
      return;
    }

    const nextState = getAuthState();
    const token = signSessionToken(rememberMe, nextState.fingerprint);
    if (rememberMe) {
      setSessionCookie(res, token, REMEMBER_MAX_AGE_SEC);
    } else {
      clearSessionCookie(res);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, token, remembered: rememberMe });
  });

  app.post('/api/auth/login', (req, res) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    const ip = req.ip || 'unknown';
    if (!checkLoginRateLimit(ip)) {
      res.status(429).json({ error: 'Too many attempts. Please wait a few minutes.' });
      return;
    }

    const authState = getAuthState();
    if (!authState.configured) {
      res.status(400).json({ error: 'Access passcode is not configured yet.' });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    const rememberMe = Boolean(req.body?.rememberMe);

    if (!passcode || passcode.length > 128 || !verifyPasscode(passcode)) {
      res.status(401).json({ error: 'Incorrect passcode. Please try again.' });
      return;
    }

    const token = signSessionToken(rememberMe, authState.fingerprint);
    if (rememberMe) {
      setSessionCookie(res, token, REMEMBER_MAX_AGE_SEC);
    } else {
      clearSessionCookie(res);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, token, remembered: rememberMe });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    clearSessionCookie(res);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  app.get('/api/booklets/:id', requireAuth, (req, res) => {
    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    const entry = bundledBookletsById.get(id);
    if (!entry) {
      res.status(404).json({ error: 'Booklet metadata not found.' });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Vary', 'Accept-Encoding');
    if (acceptsGzip(req)) {
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Length', String(entry.gzip.length));
      res.send(entry.gzip);
    } else {
      res.setHeader('Content-Length', String(entry.raw.length));
      res.send(entry.raw);
    }
  });

  // Serve PDF.js worker as a raw ES module (never Vite-transformed) in both dev and production
  const pdfWorkerFile = [
    path.resolve(__dirname, 'public/pdf.worker.min.mjs'),
    path.resolve(__dirname, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),
  ].find((p) => fs.existsSync(p));

  if (pdfWorkerFile) {
    const rawWorker = fs.readFileSync(pdfWorkerFile);
    const gzipWorker = zlib.gzipSync(rawWorker, { level: 6 });
    app.get('/pdf.worker.min.mjs', (req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=86400, no-transform');
      res.setHeader('Vary', 'Accept-Encoding');
      if (acceptsGzip(req)) {
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Length', String(gzipWorker.length));
        res.send(gzipWorker);
      } else {
        res.setHeader('Content-Length', String(rawWorker.length));
        res.send(rawWorker);
      }
    });
  }

  // Protect bundled O Level Biology 5090 booklet PDFs behind authentication and serve from single data directory
  const biologyPdfDir = path.resolve(__dirname, 'data/biology');
  fs.mkdirSync(biologyPdfDir, { recursive: true });
  app.use(
    '/assets/biology',
    requireAuth,
    express.static(biologyPdfDir, {
      dotfiles: 'deny',
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'private, max-age=3600, no-transform');
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    })
  );

  const serveProductionDist = () => {
    const distDir = path.resolve(__dirname, 'dist');
    const precompressedAssets = new Map<
      string,
      { raw: Buffer; gzip: Buffer; contentType: string; cacheControl: string }
    >();

    const mimeForExt = (ext: string): string | null => {
      switch (ext.toLowerCase()) {
        case '.js':
        case '.mjs':
          return 'application/javascript; charset=utf-8';
        case '.css':
          return 'text/css; charset=utf-8';
        case '.html':
          return 'text/html; charset=utf-8';
        case '.json':
          return 'application/json; charset=utf-8';
        case '.webmanifest':
          return 'application/manifest+json; charset=utf-8';
        case '.svg':
          return 'image/svg+xml';
        default:
          return null;
      }
    };

    const indexAssets = (dir: string, urlPrefix: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          indexAssets(full, `${urlPrefix}/${entry.name}`);
        } else if (entry.isFile()) {
          const contentType = mimeForExt(path.extname(entry.name));
          if (!contentType) continue;
          const raw = fs.readFileSync(full);
          const gzip = zlib.gzipSync(raw, { level: 6 });
          const reqPath = `${urlPrefix}/${entry.name}`;
          const cacheControl = reqPath.startsWith('/assets/')
            ? 'public, max-age=31536000, immutable'
            : 'no-cache';
          precompressedAssets.set(reqPath, { raw, gzip, contentType, cacheControl });
        }
      }
    };

    indexAssets(distDir, '');

    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      const targetPath = req.path === '/' ? '/index.html' : req.path;
      const item = precompressedAssets.get(targetPath);
      if (!item) {
        next();
        return;
      }
      res.setHeader('Content-Type', item.contentType);
      res.setHeader('Cache-Control', item.cacheControl);
      res.setHeader('Vary', 'Accept-Encoding');
      if (acceptsGzip(req)) {
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Length', String(item.gzip.length));
        if (req.method === 'HEAD') res.end();
        else res.send(item.gzip);
      } else {
        res.setHeader('Content-Length', String(item.raw.length));
        if (req.method === 'HEAD') res.end();
        else res.send(item.raw);
      }
    });

    app.use(
      express.static(distDir, {
        maxAge: '7d',
        dotfiles: 'deny',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          } else if (filePath.endsWith('sw.js') || filePath.endsWith('registerSW.js')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Endpoint not found.' });
        return;
      }
      const indexEntry = precompressedAssets.get('/index.html');
      if (indexEntry) {
        res.setHeader('Content-Type', indexEntry.contentType);
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Vary', 'Accept-Encoding');
        if (acceptsGzip(req)) {
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Content-Length', String(indexEntry.gzip.length));
          res.send(indexEntry.gzip);
          return;
        }
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  };

  if (process.env.NODE_ENV === 'production') {
    serveProductionDist();
  } else {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } catch {
      serveProductionDist();
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
