'use strict';

const express = require('express');
const Renderer = require('./src/renderer');
const { makeCache } = require('./src/cache');

const PORT = Number(process.env.PORT || 3000);
const API_TOKEN = process.env.API_TOKEN || '';
const CACHE_SECONDS = Number(process.env.CACHE_SECONDS || 300);

const app = express();
app.use(express.json({ limit: '512kb' }));

function auth(req, res, next) {
  if (!API_TOKEN) return next();
  const hdr = req.headers.authorization || '';
  if (hdr.startsWith('Bearer ') && hdr.slice(7) === API_TOKEN) return next();
  return res.status(401).json({ error: 'unauthorized' });
}

const cache = makeCache(CACHE_SECONDS);


const isHex6 = (s) => typeof s === 'string' && /^#?[0-9a-fA-F]{6}$/.test(s);
const isHttpUrl = (s) => typeof s === 'string' && /^https?:\/\//i.test(s);
function validatePayload(ctx) {
  if (!ctx || typeof ctx !== 'object') return 'invalid_payload';
  if (!ctx.guildId || !ctx.userId) return 'missing_ids';
  if (!ctx.totals || !ctx.progress || !ctx.prefs) return 'missing_sections';
  const { prefs, progress } = ctx;
  if (prefs.nameColor && !isHex6(prefs.nameColor)) return 'invalid_nameColor';
  if (prefs.statColor && !isHex6(prefs.statColor)) return 'invalid_statColor';
  if (prefs.barColor && !isHex6(prefs.barColor)) return 'invalid_barColor';
  if (prefs.blur != null) {
    const b = Number(prefs.blur);
    if (!Number.isFinite(b) || b < 0 || b > 20) return 'invalid_blur';
  }
  if (prefs.background && !isHttpUrl(prefs.background)) return 'invalid_background_url';
  if (progress && progress.progress != null) {
    const p = Number(progress.progress);
    if (!Number.isFinite(p) || p < 0 || p > 1) return 'invalid_progress_value';
  }
  return null;
}

app.get('/health', (req, res) => res.json({ status: 'ok' }));

app.post('/render/profile', auth, async (req, res) => {
  try {
    const ctx = req.body || {};
    const vErr = validatePayload(ctx);
    if (vErr) return res.status(400).json({ error: vErr });

    // Prefer GIF when client requests it and user prefs allow animations
    const wantsGif =
      (req.header('X-Render-Format') || '').toLowerCase() === 'gif' ||
      (req.header('accept') || '').toLowerCase().includes('image/gif');
    const allowGif = wantsGif && Boolean(ctx?.prefs?.renderGIFs);

    const key = `${ctx.guildId}:${ctx.userId}:${allowGif ? 'gif' : 'png'}`;
    const cached = cache.get(key);
    if (cached) {
      res.set('Content-Type', cached.contentType);
      return res.status(200).send(cached.bytes);
    }

    const { bytes, contentType } = await Renderer.renderProfile(ctx, { gif: allowGif });
    if (!bytes || !Buffer.isBuffer(bytes)) return res.status(503).json({ error: 'render_unavailable' });

    cache.set(key, { bytes, contentType });
    res.set('Content-Type', contentType);
    return res.status(200).send(bytes);
  } catch (err) {
    console.error('render error:', err?.message || err);
    return res.status(500).json({ error: 'internal_error' });
  }
});

app.listen(PORT, () => console.log(`[renderer] listening on ${PORT}`));


