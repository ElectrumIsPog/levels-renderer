'use strict';

const axios = require('axios');
const GIFEncoder = require('gifencoder');
let CanvasLib;
try { CanvasLib = require('canvas'); } catch { CanvasLib = null; }
let Gifwrap;
try { Gifwrap = require('gifwrap'); } catch { Gifwrap = null; }

const HTTP_TIMEOUT_MS = Number(process.env.HTTP_TIMEOUT_MS || 7000);
const MAX_W = Number(process.env.MAX_CANVAS_W || 900);
const MAX_H = Number(process.env.MAX_CANVAS_H || 300);

// Validation helpers
const isHex6 = (s) => typeof s === 'string' && /^#?[0-9a-fA-F]{6}$/.test(s);
const normHex = (s, fallback) => (isHex6(s) ? `#${s.replace('#','').toLowerCase()}` : fallback);

function bufferMagic(buf) {
  if (!buf || buf.length < 8) return '';
  return buf.slice(0, 8).toString('hex');
}

function seemsGif(url, buf) {
  try {
    const u = new URL(url);
    if ((u.pathname || '').toLowerCase().endsWith('.gif')) return true;
  } catch {}
  if (buf && buf.length >= 6) {
    const sig = buf.slice(0, 6).toString('ascii');
    if (sig === 'GIF87a' || sig === 'GIF89a') return true;
  }
  return false;
}

async function decodeGifFirstFrameToCanvas(buf) {
  if (!CanvasLib) return null;
  const { createCanvas } = CanvasLib;
  if (!Gifwrap) return null;
  try {
    const { GifCodec } = Gifwrap;
    const codec = new GifCodec();
    const gif = await codec.decodeGif(buf);
    const frame = gif && gif.frames && gif.frames[0];
    if (!frame) return null;
    const width = frame.bitmap.width;
    const height = frame.bitmap.height;
    const canvas = createCanvas(width, height);
    const g = canvas.getContext('2d');
    const imageData = g.createImageData(width, height);
    // gifwrap provides RGBA in a Uint8Array/Buffer
    const src = frame.bitmap.data; // expected length = width*height*4
    imageData.data.set(src);
    g.putImageData(imageData, 0, 0);
    return canvas;
  } catch {
    return null;
  }
}

async function loadCanvasImage(url) {
  const { loadImage } = CanvasLib || {};
  if (!loadImage) return null;
  let resp;
  try {
    resp = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: HTTP_TIMEOUT_MS,
      headers: { 'User-Agent': 'plex-levels-renderer/1.1', 'Accept': 'image/*' }
    });
  } catch (e) {
    const status = e?.response?.status;
    const finalUrl = e?.response?.request?.res?.responseUrl || url;
    const ct = e?.response?.headers?.['content-type'];
    const len = e?.response?.data ? Buffer.byteLength(e.response.data) : 0;
    console.warn('bg_fetch_error', { status, contentType: ct, bytes: len, url: finalUrl, err: String(e?.message || e) });
    return null;
  }
  const buf = Buffer.from(resp.data);
  const finalUrl = resp?.request?.res?.responseUrl || url;
  const ct = resp?.headers?.['content-type'] || '';
  // Try robust GIF handling
  if (seemsGif(finalUrl, buf)) {
    const canvas = await decodeGifFirstFrameToCanvas(buf);
    if (canvas) return canvas;
    // Fallback to loadImage on the buffer (node-canvas may decode first frame)
    try { return await loadImage(buf); } catch {}
  }
  try {
    return await loadImage(buf);
  } catch (e) {
    console.warn('bg_decode_error', {
      status: resp?.status,
      contentType: ct,
      bytes: buf.length,
      url: finalUrl,
      magic: bufferMagic(buf)
    });
    return null;
  }
}

function roundedRect(g, x, y, w, h, r, fillStyle) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
  if (fillStyle) { g.fillStyle = fillStyle; g.fill(); }
}

function setFont(g, size, family) {
  const normalizedFamily =
    typeof family === 'string' && family && family.toLowerCase() !== 'default'
      ? family
      : 'sans-serif';
  g.font = `${size}px ${normalizedFamily}`;
}

async function drawBaseFrame(g, width, height, ctx) {
  // Background
  g.fillStyle = '#1f1f1f';
  g.fillRect(0, 0, width, height);

  const bgUrl = typeof ctx?.prefs?.background === 'string' && /^https?:\/\//i.test(ctx.prefs.background) ? ctx.prefs.background : null;
  if (bgUrl) {
    try {
      const img = await loadCanvasImage(bgUrl);
      if (img) {
        g.drawImage(img, 0, 0, width, height);
        const blur = Math.max(0, Math.min(20, Number(ctx?.prefs?.blur || 0)));
        if (blur > 0 && g.filter != null) {
          g.filter = `blur(${blur}px)`; g.drawImage(g.canvas, 0, 0); g.filter = 'none';
        }
      }
    } catch {}
  }

  // Card
  const pad = 20;
  const cardW = width - pad * 2;
  const cardH = height - pad * 2;
  roundedRect(g, pad, pad, cardW, cardH, 16, 'rgba(0,0,0,0.45)');

  const nameColor = normHex(ctx?.prefs?.nameColor, '#ffffff');
  const statColor = normHex(ctx?.prefs?.statColor, '#cccccc');

  const ax = pad + 24 + 128 + 24;
  const ay = pad + 24;

  setFont(g, 36, ctx?.prefs?.font);
  g.fillStyle = nameColor;
  g.fillText(ctx?.display || ctx?.userTag || 'User', ax, ay + 44);

  setFont(g, 20, ctx?.prefs?.font);
  g.fillStyle = statColor;
  const lineY = ay + 80;
  g.fillText(`Prestige: ${ctx?.totals?.prestige ?? 0}`, ax, lineY);
  g.fillText(`Level: ${ctx?.totals?.level ?? 0}`, ax + 180, lineY);
  g.fillText(`XP: ${ctx?.totals?.xp ?? 0}`, ax + 320, lineY);

  return { ax, ay, lineY, pad };
}

async function renderPNG(ctx) {
  if (!CanvasLib) return null;
  const { createCanvas } = CanvasLib;

  const width = Math.min(MAX_W, 900);
  const height = Math.min(MAX_H, 300);
  const canvas = createCanvas(width, height);
  const g = canvas.getContext('2d');

  const { ax, lineY } = await drawBaseFrame(g, width, height, ctx);

  // Progress bar
  const barColor = normHex(ctx?.prefs?.barColor, '#57f287');
  const barX = ax;
  const barY = lineY + 20;
  const barW = Math.min(500, width - barX - 40);
  const barH = 18;
  roundedRect(g, barX, barY, barW, barH, 9, 'rgba(255,255,255,0.15)');
  const p = Math.max(0, Math.min(1, Number(ctx?.progress?.progress || 0)));
  if (p > 0) roundedRect(g, barX, barY, Math.floor(barW * p), barH, 9, barColor);

  // Footer
  setFont(g, 18, ctx?.prefs?.font);
  g.fillStyle = normHex(ctx?.prefs?.statColor, '#cccccc');
  const footerY = barY + 44;
  g.fillText(`Chat XP: ${ctx?.totals?.chatXP ?? 0}`, ax, footerY);
  g.fillText(`Voice XP: ${ctx?.totals?.voiceXP ?? 0}`, ax + 200, footerY);
  g.fillText(`Stars: ${ctx?.totals?.stars ?? 0}`, ax + 420, footerY);

  return { bytes: canvas.toBuffer('image/png'), contentType: 'image/png' };
}

// Minimal animated GIF: shimmer over the progress bar
async function renderGIF(ctx) {
  if (!CanvasLib) return null;
  const { createCanvas } = CanvasLib;

  const width = Math.min(MAX_W, 900);
  const height = Math.min(MAX_H, 300);

  const encoder = new GIFEncoder(width, height);
  encoder.setRepeat(0);
  encoder.setDelay(40);  // 25 fps
  encoder.setQuality(10);
  encoder.start();

  const canvas = createCanvas(width, height);
  const g = canvas.getContext('2d');
  const { ax, lineY } = await drawBaseFrame(g, width, height, ctx);

  const barColor = normHex(ctx?.prefs?.barColor, '#57f287');
  const barX = ax;
  const barY = lineY + 20;
  const barW = Math.min(500, width - barX - 40);
  const barH = 18;
  const progress = Math.max(0, Math.min(1, Number(ctx?.progress?.progress || 0)));
  const fillW = Math.floor(barW * progress);

  const frames = 32;
  for (let i = 0; i < frames; i += 1) {
    // clear and redraw base
    g.clearRect(0, 0, width, height);
    await drawBaseFrame(g, width, height, ctx);

    // base bar bg
    roundedRect(g, barX, barY, barW, barH, 9, 'rgba(255,255,255,0.15)');

    // filled progress
    if (fillW > 0) roundedRect(g, barX, barY, fillW, barH, 9, barColor);

    // shimmer overlay moving across the filled area
    const shimmerW = Math.max(24, Math.floor(barW * 0.08));
    const t = (i / frames);
    const sx = barX + Math.max(0, Math.min(fillW - shimmerW, Math.floor(fillW * t)));
    const gradient = g.createLinearGradient(sx, barY, sx + shimmerW, barY + barH);
    gradient.addColorStop(0, 'rgba(255,255,255,0.0)');
    gradient.addColorStop(0.5, 'rgba(255,255,255,0.35)');
    gradient.addColorStop(1, 'rgba(255,255,255,0.0)');
    roundedRect(g, sx, barY, Math.min(shimmerW, fillW), barH, 9, gradient);

    // footer
    setFont(g, 18, ctx?.prefs?.font);
    g.fillStyle = normHex(ctx?.prefs?.statColor, '#cccccc');
    const footerY = barY + 44;
    g.fillText(`Chat XP: ${ctx?.totals?.chatXP ?? 0}`, ax, footerY);
    g.fillText(`Voice XP: ${ctx?.totals?.voiceXP ?? 0}`, ax + 200, footerY);
    g.fillText(`Stars: ${ctx?.totals?.stars ?? 0}`, ax + 420, footerY);

    encoder.addFrame(g);
  }

  encoder.finish();
  const bytes = Buffer.from(encoder.out.getData());
  return { bytes, contentType: 'image/gif' };
}

async function renderProfile(ctx, { gif = true } = {}) {
  if (!CanvasLib) return { bytes: null, contentType: 'application/octet-stream' };
  if (gif && ctx?.prefs?.renderGIFs) {
    const g = await renderGIF(ctx);
    if (g) return g;
  }
  const p = await renderPNG(ctx);
  return p || { bytes: null, contentType: 'application/octet-stream' };
}

module.exports = { renderProfile };


