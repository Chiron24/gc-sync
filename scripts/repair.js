#!/usr/bin/env node
/*
 * gc-sync / repair — put back essay files that a deploy dropped.
 *
 * Until 30 Nov 2026 sync.js and patch.js read only the first 100 files of the production
 * deploy, so each deploy they made silently left out every file beyond the first 100.
 * This script rebuilds the file list: the CURRENT production files, plus every file under
 * the essay folders that an earlier deploy had and the current one lacks (newest copy wins).
 * Nothing that is in production now is changed.
 *
 * Environment: NETLIFY_AUTH_TOKEN, NETLIFY_SITE_ID (optional), MODE = production | draft | dry-run (default dry-run)
 */
'use strict';
const allFiles = require('../lib/netlify-files.js');

const SITE = 'https://gilcarrasquero.com';
const DOMAIN = 'gilcarrasquero.com';
const API = 'https://api.netlify.com/api/v1';
const MODE = (process.env.MODE || 'dry-run').trim();
const TOKEN = process.env.NETLIFY_AUTH_TOKEN;
const SCOPE = ['/en/essays/', '/es/ensayos/', '/images/ensayos/'];
const MAX_DEPLOYS = 40;
const log = (...a) => console.log('[gc-repair]', ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function netlify(p, opts = {}) {
  const r = await fetch(API + p, { ...opts, headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'gc-sync', ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(`Netlify ${opts.method || 'GET'} ${p} -> ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r.status === 204 ? null : r.json();
}
const status = async url => { try { return (await fetch(url, { method: 'GET', headers: { 'Cache-Control': 'no-cache' } })).status; } catch (e) { return 'ERR'; } };

(async () => {
  log('mode', MODE);
  if (!TOKEN) throw new Error('NETLIFY_AUTH_TOKEN is not set');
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
  log(`production deploy ${pub.id} (${pub.title || ''}): ${current.length} files`);
  const manifest = Object.fromEntries(current.map(f => [f.id, f.sha]));
  const from = {}; // path -> deploy that supplied it

  let deploys = [];
  for (let page = 1; page <= 3 && deploys.length < MAX_DEPLOYS; page++) {
    const b = await netlify(`/sites/${siteId}/deploys?per_page=50&page=${page}`);
    if (!b.length) break;
    deploys = deploys.concat(b);
  }
  deploys = deploys.filter(d => d.id !== pub.id && d.state === 'ready' && d.context === 'production').slice(0, MAX_DEPLOYS);
  log(`scanning ${deploys.length} earlier production deploys (newest first)`);
  for (const d of deploys) {
    const files = await allFiles(netlify, d.id);
    let added = 0;
    for (const f of files) {
      if (manifest[f.id] || !SCOPE.some(s => f.id.startsWith(s))) continue;
      manifest[f.id] = f.sha; from[f.id] = d; added++;
    }
    log(`  ${d.id} ${d.created_at} ${(d.title || '').slice(0, 60)} — ${files.length} files, ${added} restored from it`);
  }
  const restored = Object.keys(from).sort();
  log(`${restored.length} files to restore:`);
  restored.forEach(p => log('   + ' + p));
  if (!restored.length) { log('nothing missing'); return; }
  if (MODE === 'dry-run') { log('dry run — nothing deployed'); return; }

  const deploy = await netlify(`/sites/${siteId}/deploys`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ files: manifest, draft: MODE === 'draft', title: `gc-repair: restore ${restored.length} essay files` }),
  });
  log(`deploy ${deploy.id} created, ${deploy.required.length} files to upload`);
  for (const h of deploy.required) {
    const p = Object.keys(manifest).find(k => manifest[k] === h && from[k]);
    if (!p) throw new Error('Netlify asked for a file that is not being restored: ' + h);
    const src = from[p].ssl_url || from[p].deploy_ssl_url;
    const r = await fetch(src + encodeURI(p));
    if (!r.ok) throw new Error(`could not download ${p} from ${src}: ${r.status}`);
    await netlify(`/deploys/${deploy.id}/files${encodeURI(p)}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: Buffer.from(await r.arrayBuffer()) });
  }
  let d;
  for (let i = 0; i < 60; i++) { d = await netlify(`/deploys/${deploy.id}`); if (['ready', 'error'].includes(d.state)) break; await sleep(3000); }
  if (d.state !== 'ready') throw new Error(`deploy ${deploy.id} ended in state ${d.state}: ${d.error_message || ''}`);
  log(MODE === 'draft' ? `draft ready: ${d.deploy_ssl_url}` : `published (previous deploy ${pub.id} kept for rollback)`);

  if (MODE === 'production') {
    await sleep(5000);
    let bad = 0;
    for (const p of restored) {
      const url = SITE + p.replace(/index\.html$/, '');
      const c = await status(url);
      if (c !== 200) { bad++; log(`   ${c} ${url}`); }
    }
    log(bad ? `${bad} restored files still not served` : 'all restored files are served by the live site');
    if (bad) process.exit(1);
  }
})().catch(e => { console.error('[gc-repair] FAILED:', e.stack || e.message); process.exit(1); });
