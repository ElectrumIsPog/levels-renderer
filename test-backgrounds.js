'use strict';

const http = require('http');

function postJson(url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const opts = {
      method: 'POST',
      hostname: u.hostname,
      port: u.port || 80,
      path: u.pathname,
      headers: Object.assign({ 'Content-Type': 'application/json', 'Accept': 'image/gif, image/png;q=0.8', 'X-Render-Format': 'gif' }, headers)
    };
    const req = http.request(opts, (res) => {
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.write(JSON.stringify(body));
    req.end();
  });
}

async function run() {
  const base = process.env.TEST_URL || 'http://localhost:3000/render/profile';
  const token = process.env.API_TOKEN || '';
  const payloadBase = {
    guildId: '1', userId: '2', userTag: 'User#0001', display: 'User',
    totals: { level: 5, prestige: 0, xp: 850, chatXP: 700, voiceXP: 150, stars: 3 },
    progress: { level: 5, currLevelXP: 700, nextLevelXP: 1100, intoLevel: 150, toNext: 400, progress: 0.375 },
    prefs: { showNick: true, style: 'default', nameColor: '#ffffff', statColor: '#cccccc', barColor: '#57f287', font: 'default', blur: 2, renderGIFs: true },
    settings: { embedsOnly: false, algorithm: { base: 100, exp: 2 } }
  };

  const urls = [
    'https://picsum.photos/1200/800',
    'https://media.tenor.com/2roX3uxz_68AAAAC/cat-space.gif',
    'https://media4.giphy.com/media/v1.Y2lkPTc5MGI3NjExMWxrenNscXBqNjJwbTlxeDVuMjZxejdqc295YWM5emsyenc2Y3NzYSZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/HLCz7hVIfSww200udO/giphy.gif'
  ];

  for (const u of urls) {
    const payload = JSON.parse(JSON.stringify(payloadBase));
    payload.prefs.background = u;
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await postJson(base, payload, headers);
    console.log('Test', u, '→', res.status, res.headers['content-type'], res.body.length, 'bytes');
  }
}

run().catch((e) => { console.error(e); process.exit(1); });


