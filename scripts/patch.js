#!/usr/bin/env node
/*
 * gc-sync / patch — small, exact edits to pages of gilcarrasquero.com that are not
 * generated from Substack (e.g. the home page sections).
 *
 * Each file in patches/*.json names one page and a list of exact { find, replace } edits.
 * The script reads the LIVE page, applies the edits, and deploys ONLY that page on top of
 * the current production deploy (same method as scripts/sync.js), so nothing else changes
 * and the previous deploy stays in Netlify for a one-click rollback.
 *
 * Safe to run again: an edit whose `replace` text is already on the page and whose `find`
 * text is gone counts as already applied. Any other mismatch stops everything for that
 * page — nothing is published half-done.
 *
 * Environment: NETLIFY_AUTH_TOKEN, NETLIFY_SITE_ID (optional), MODE = production | draft | dry-run
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const allFiles = require('../lib/netlify-files.js');

// Which site and which patch folder: gilcarrasquero.com + patches/ by default;
// thereligionofgenius.com uses SITE_DOMAIN=thereligionofgenius.com and PATCH_DIR=patches-rog.
const DOMAIN = (process.env.SITE_DOMAIN || 'gilcarrasquero.com').trim();
const SITE = 'https://' + DOMAIN;
const API = 'https://api.netlify.com/api/v1';
const MODE = (process.env.MODE || 'production').trim();
const TOKEN = process.env.NETLIFY_AUTH_TOKEN;
const UA = 'Mozilla/5.0 (compatible; gc-sync-patch/1.0; +https://gilcarrasquero.com)';
const log = (...a) => console.log('[gc-patch]', ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha1 = buf => crypto.createHash('sha1').update(buf).digest('hex');
const count = (s, sub) => s.split(sub).length - 1;

async function get(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Cache-Control': 'no-cache' } });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  return r.text();
}
async function netlify(p, opts = {}) {
  const r = await fetch(API + p, { ...opts, headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'gc-sync', ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(`Netlify ${opts.method || 'GET'} ${p} -> ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r.status === 204 ? null : r.json();
}
const urlFor = file => SITE + file.replace(/index\.html$/, '');

function apply(html, patch) {
  let out = html, applied = 0, already = 0;
  for (const [i, e] of patch.edits.entries()) {
    const n = count(out, e.find);
    // already applied: the new text is there and the old one is gone — or, when the new text
    // simply extends the old one, the new text is there in full
    if (out.includes(e.replace) && (n === 0 || e.replace.includes(e.find))) { already++; continue; }
    if (n === 1) { out = out.replace(e.find, () => e.replace); applied++; continue; }
    throw new Error(`${patch.name}: edit #${i + 1} — text to replace found ${n} times (expected exactly 1)`);
  }
  for (const s of patch.expect_absent || []) if (out.includes(s)) throw new Error(`${patch.name}: after the edits the page still contains «${s}»`);
  return { out, applied, already };
}

(async () => {
  log('mode', MODE);
  if (MODE !== 'dry-run' && !TOKEN) throw new Error('NETLIFY_AUTH_TOKEN is not set');
  const dir = path.join(__dirname, '..', (process.env.PATCH_DIR || 'patches').trim());
  const patches = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()
    .map(f => ({ name: f, ...JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) })) : [];
  const pages = {};   // file -> current html (after earlier patches)
  const report = { date: new Date().toISOString(), mode: MODE, patches: [], deploy: null };

  for (const p of patches) {
    if (!pages[p.file]) pages[p.file] = { orig: await get(urlFor(p.file) + '?gcpatch=' + Date.now()) };
    const pg = pages[p.file];
    const r = apply(pg.html || pg.orig, p);
    pg.html = r.out;
    report.patches.push({ patch: p.name, title: p.title, file: p.file, applied: r.applied, already: r.already });
    log(`${p.name}: ${r.applied} applied, ${r.already} already on the site`);
  }
  const changed = Object.entries(pages).filter(([, pg]) => pg.html !== pg.orig);
  fs.mkdirSync('out', { recursive: true });
  for (const [f, pg] of changed) { const o = 'out' + f; fs.mkdirSync(path.dirname(o), { recursive: true }); fs.writeFileSync(o, pg.html); }

  if (!changed.length || MODE === 'dry-run') {
    log(!changed.length ? 'nothing to change — the site already has every patch' : 'dry run — nothing deployed (pages in ./out)');
    fs.writeFileSync('report-patch.json', JSON.stringify(report, null, 2));
    return;
  }

  let siteId = process.env.NETLIFY_SITE_ID;
  if (!siteId) {
    const sites = await netlify('/sites?filter=all&per_page=100');
    const s = sites.find(s => s.custom_domain === DOMAIN || (s.domain_aliases || []).some(d => d === DOMAIN || d === 'www.' + DOMAIN));
    if (!s) throw new Error('Netlify site for ' + DOMAIN + ' not found');
    siteId = s.id;
  }
  const site = await netlify(`/sites/${siteId}`);
  const pub = site.published_deploy;
  if (!pub) throw new Error('site has no published deploy');
  const current = await allFiles(netlify, pub.id);
  log(`current production deploy ${pub.id}: ${current.length} files`);

  const manifest = Object.fromEntries(current.map(f => [f.id, f.sha]));
  const uploads = {};
  for (const [f, pg] of changed) { const buf = Buffer.from(pg.html, 'utf8'); const h = sha1(buf); manifest[f] = h; uploads[h] = { path: f, buf }; }
  const title = 'gc-patch: ' + patches.map(p => p.title).join(' / ');
  const deploy = await netlify(`/sites/${siteId}/deploys`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ files: manifest, draft: MODE === 'draft', title: title.slice(0, 250) }),
  });
  for (const h of deploy.required) {
    const u = uploads[h];
    if (!u) throw new Error('Netlify asked for an unknown file ' + h);
    await netlify(`/deploys/${deploy.id}/files${encodeURI(u.path)}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: u.buf });
  }
  let d;
  for (let i = 0; i < 60; i++) { d = await netlify(`/deploys/${deploy.id}`); if (['ready', 'error'].includes(d.state)) break; await sleep(3000); }
  if (d.state !== 'ready') throw new Error(`deploy ${deploy.id} ended in state ${d.state}: ${d.error_message || ''}`);
  report.deploy = { id: d.id, draft: MODE === 'draft', preview: d.deploy_ssl_url, previous: pub.id };
  log(MODE === 'draft' ? `draft ready: ${d.deploy_ssl_url}` : `published (previous deploy ${pub.id} kept for rollback)`);

  if (MODE === 'production') {
    await sleep(5000);
    for (const [f, pg] of changed) {
      const live = await get(urlFor(f) + '?gcpatch=' + Date.now());
      const ok = live === pg.html;
      report.patches.filter(p => p.file === f).forEach(p => { p.verified = ok; });
      log(`${f}: ${ok ? 'verified on the live site' : 'NOT yet identical on the live site'}`);
    }
  }
  fs.writeFileSync('report-patch.json', JSON.stringify(report, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Cambios manuales en la web (${MODE})\n\n` +
      report.patches.map(p => `- **${p.title}** (${p.file}): ${p.applied} cambios aplicados, ${p.already} ya estaban${p.verified === undefined ? '' : p.verified ? ' · comprobado en la web' : ' · sin comprobar'}`).join('\n') +
      `\n\nDeploy: ${d.id}${MODE === 'draft' ? ' (borrador: ' + d.deploy_ssl_url + ')' : ' · anterior: ' + pub.id}\n`);
  }
})().catch(e => {
  console.error('[gc-patch] FAILED:', e.stack || e.message);
  process.exit(1);
});
