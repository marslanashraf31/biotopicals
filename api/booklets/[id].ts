import fs from 'fs';
import type { IncomingMessage, ServerResponse } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type VercelReq = IncomingMessage & {
  query?: Record<string, string | string[] | undefined>;
};

let cachedBookletsById: Map<string, string> | null = null;

function getBookletsById(): Map<string, string> {
  if (cachedBookletsById) return cachedBookletsById;
  const map = new Map<string, string>();
  const candidates = [
    path.resolve(process.cwd(), 'data/bundledBooklets.json'),
    path.resolve(__dirname, '../../data/bundledBooklets.json'),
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

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

export default function handler(req: VercelReq, res: ServerResponse): void {
  if (req.method && req.method.toUpperCase() !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed.' });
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
  res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  res.end(json);
}
