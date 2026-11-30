#!/usr/bin/env node
/*
 * gc-sync / rebuild-images — recreate essay images the site links to but does not serve.
 *
 * Reads the essay indexes, the home page and every essay page; collects each
 * /images/ensayos/... file they reference; for every one that answers 404, downloads the
 * original from Substack's image store (same id and size, trying the usual extensions),
 * converts it (thumbnails under /thumb/ at 900 px wide, the rest at full size) and deploys
 * ONLY those files on top of the current production deploy.
 *
 * Environment: NETLIFY_AUTH_TOKEN, NETLIFY_SITE_ID (optional), MODE = production | dry-run (default dry-run)
 */
'use strict';
const crypto = require('crypto');
const sharp = require('sharp');
const allFiles = require('../lib/netlify-files.js');

const SITE = 'https://gilcarrasquero.com';
const DOMAIN = 'gilcarrasquero.com';
const API = 'https://api.netlify.com/api/v1';
const STORE = 'https://substack-post-media.s3.amazonaws.com/public/images/';
const MODE = (process.env.MODE || 'dry-run').trim();
const TOKEN = process.env.NETLIFY_AUTH_TOKEN;
const UA = 'Mozilla/5.0 (compatible; gc-sync/1.2; +https://gilcarrasquero.com)';
const log = (...a) => console.log('[gc-images]', ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha1 = buf => crypto.createHash('sha1').update(buf).digest('hex');

async function netlify(p, opts = {}) {
  const r = await fetch(API + p, { ...opts, headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'gc-sync', ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(`Netlify ${opts.method || 'GET'} ${p} -> ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r.status === 204 ? null : r.json();
}
const text = async u => { const r = await fetch(u + (u.includes('?') ? '&' : '?') + 'gcimg=' + Date.now(), { headers: { 'User-Agent': UA } }); if (!r.ok) throw new Error(u + ' -> ' + r.status); return r.text(); };
const head = async u => { try { return (await fetch(u, { headers: { 'User-Agent': UA } })).status; } catch (e) { return 0; } };
const srcs = html => [...html.matchAll(/(?:src|href)="(\/images\/ensayos\/[^"?#]+)"/g)].map(m => m[1]);

async function original(base) {
  for (const ext of ['png', 'jpeg', 'jpg', 'webp', 'gif', 'heic']) {
    const r = await fetch(STORE + base + '.' + ext, { headers: { 'User-Agent': UA } });
    if (r.ok) return { url: STORE + base + '.' + ext, buf: Buffer.from(await r.arrayBuffer()) };
  }
  const cdn = 'https://substackcdn.com/image/fetch/f_png/' + encodeURIComponent(STORE + base + '.png');
  const r = await fetch(cdn, { headers: { 'User-Agent': UA } });
  if (r.ok) return { url: cdn, buf: Buffer.from(await r.arrayBuffer()) };
  return null;
}

(async () => {
  log('mode', MODE);
  const pages = ['/', '/en/essays/', '/es/ensayos/'];
  const idx = (await text(SITE + '/en/essays/')) + (await text(SITE + '/es/ensayos/'));
  for (const m of idx.matchAll(/href="(\/(?:en\/essays|es\/ensayos)\/[^"?#]+\/)"/g)) if (!pages.includes(m[1])) pages.push(m[1]);
  const refs = new Set();
  for (const p of pages) { try { srcs(await text(SITE + p)).forEach(s => refs.add(s)); } catch (e) { log('could not read', p, e.message); } }
  log(`${pages.length} pages, ${refs.size} essay images referenced`);

  const missing = [];
  for (const s of [...refs].sort()) if ((await head(SITE + s)) === 404) missing.push(s);
  log(`${missing.length} missing on the site`);
  if (!missing.length) return;

  const out = {}; const notFound = [];
  const cache = {};
  for (const s of missing) {
    const file = s.split('/').pop();
    const base = file.replace(/\.[a-z0-9]+$/i, '');
    const thumb = s.includes('/thumb/');
    cache[base] = cache[base] || await original(base);
    const src = cache[base];
    if (!src) { notFound.push(s); log('   ? no original for', s); continue; }
    let img = sharp(src.buf, { failOn: 'none' }).rotate();
    if (thumb) img = img.resize({ width: 900, withoutEnlargement: true });
    const fmt = file.split('.').pop().toLowerCase();
    const buf = fmt === 'webp' ? await img.webp({ quality: thumb ? 80 : 85 }).toBuffer()
      : fmt === 'png' ? await img.png().toBuffer() : await img.jpeg({ quality: 88 }).toBuffer();
    out[s] = buf;
    log(`   + ${s} (${Math.round(buf.length / 1024)} KB from ${src.url.split('/').pop()})`);
  }
  if (MODE === 'dry-run') { log(`dry run — ${Object.keys(out).length} would be rebuilt, ${notFound.length} without original`); return; }
  if (!TOKEN) throw new Error('NETLIFY_AUTH_TOKEN is not set');
  if (!Object.keys(out).length) throw new Error('no originals found — nothing to deploy');

  let siteId = process.env.NETLIFY_SITE_ID;
  if (!siteId) {
    const sites = await netlify('/sites?filter=all&per_page=100');
    const s = sites.find(s => s.custom_domain === DOMAIN || (s.domain_aliases || []).some(d => d === DOMAIN || d === 'www.' + DOMAIN));
    if (!s) throw new Error('Netlify site for ' + DOMAIN + ' not found');
    siteId = s.id;
  }
  const site = await netlify(`/sites/${siteId}`);
  const pub = site.published_deploy;
  const current = await allFiles(netlify, pub.id);
  log(`production deploy ${pub.id}: ${current.length} files`);
  const manifest = Object.fromEntries(current.map(f => [f.id, f.sha]));
  const uploads = {};
  for (const [p, buf] of Object.entries(out)) { const h = sha1(buf); manifest[p] = h; uploads[h] = { path: p, buf }; }
  const deploy = await netlify(`/sites/${siteId}/deploys`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ files: manifest, title: `gc-images: rebuild ${Object.keys(out).length} essay images` }),
  });
  log(`deploy ${deploy.id}: ${deploy.required.length} files to upload`);
  for (const h of deploy.required) {
    const u = uploads[h];
    if (!u) throw new Error('Netlify asked for an unknown file ' + h);
    await netlify(`/deploys/${deploy.id}/files${encodeURI(u.path)}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: u.buf });
  }
  let d;
  for (let i = 0; i < 60; i++) { d = await netlify(`/deploys/${deploy.id}`); if (['ready', 'error'].includes(d.state)) break; await sleep(3000); }
  if (d.state !== 'ready') throw new Error(`deploy ${deploy.id} ended in state ${d.state}: ${d.error_message || ''}`);
  log(`published (previous deploy ${pub.id} kept for rollback)`);
  await sleep(5000);
  let bad = 0;
  for (const p of Object.keys(out)) { const c = await head(SITE + p + '?v=' + Date.now()); if (c !== 200) { bad++; log('   still', c, p); } }
  log(bad ? `${bad} images still not served` : `all ${Object.keys(out).length} rebuilt images are served`);
  if (notFound.length) log(`${notFound.length} without an original on Substack: ${notFound.join(', ')}`);
  if (bad) process.exit(1);
})().catch(e => { console.error('[gc-images] FAILED:', e.stack || e.message); process.exit(1); });
