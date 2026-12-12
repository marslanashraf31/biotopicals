import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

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

  app.get('/api/booklets/:id', (req, res) => {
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

  // Serve bundled O Level Biology 5090 booklet PDFs directly from data/biology
  const biologyPdfDir = path.resolve(__dirname, 'data/biology');
  fs.mkdirSync(biologyPdfDir, { recursive: true });
  app.use(
    '/assets/biology',
    express.static(biologyPdfDir, {
      dotfiles: 'deny',
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'public, max-age=3600, no-transform');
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
