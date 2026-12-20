#!/usr/bin/env node
/*
 * gc-sync — keeps gilcarrasquero.com in step with Gil's Substack.
 *
 *   1. Reads the essays deposited in inbox/ (lib/deposit.js) and the newest posts on Substack
 *      (API, with RSS and an RSS relay as fallbacks). A deposit wins over Substack's copy of the
 *      same post, and the run goes ahead on deposits alone when Substack cannot be read.
 *   2. Reads the live essay indexes on gilcarrasquero.com to see what is already there.
 *   3. For each post that is missing, builds the English and Spanish pages
 *      (lib/generator.js — the same code used for the manual catch-up of Nov 2026),
 *      and brings the sitemap up to date.
 *   4. Converts each new image into its light versions (full-size WebP for the essay,
 *      900 px WebP thumbnail for the indexes, 1200 px JPG for link previews).
 *   5. Creates a Netlify deploy = the CURRENT production files + the new/updated ones.
 *      Nothing else on the site is touched; every deploy can be rolled back in Netlify.
 *      It refuses to deploy if Netlify's list of current files looks incomplete.
 *   6. Writes a report (report.json + the Actions run summary).
 *
 * Environment:
 *   NETLIFY_AUTH_TOKEN   Netlify personal access token (GitHub secret)       — required unless MODE=dry-run
 *   NETLIFY_SITE_ID      Netlify site id (optional; found by domain otherwise)
 *   MODE                 production (default) | draft | dry-run
 *   REFRESH              optional: Substack slugs or URLs to rebuild even if already on the site
 *   SINCE                optional: ignore posts published before this date (YYYY-MM-DD). Default 2026-05-01.
 *   INBOX                optional: folder with the deposits (default ./inbox); "off" ignores them.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseHTML, DOMParser } = require('linkedom');
const G = require('../lib/generator.js');
const D = require('../lib/deposit.js');
const allFiles = require('../lib/netlify-files.js');

const SUBSTACK = 'https://gilcarrasquero.substack.com';
const SITE = 'https://gilcarrasquero.com';
const DOMAIN = 'gilcarrasquero.com';
const API = 'https://api.netlify.com/api/v1';
const MODE = (process.env.MODE || 'production').trim();
const REFRESH = (process.env.REFRESH || '').split(/[\s,]+/).filter(Boolean);
const SINCE = process.env.SINCE || '2026-05-01';
const TOKEN = process.env.NETLIFY_AUTH_TOKEN;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const TEMPLATE = { en: '/en/essays/sicily-and-us/', es: '/es/ensayos/nosotros-y-sicilia/' };
// Direct deposits: essays handed over as files (see lib/deposit.js). INBOX=off ignores them.
const INBOX = process.env.INBOX === 'off' ? null : (process.env.INBOX || path.join(__dirname, '..', 'inbox'));

const log = (...a) => console.log('[gc-sync]', ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha1 = buf => crypto.createHash('sha1').update(buf).digest('hex');
const madridToday = () => G.ymd(new Date().toISOString());

async function get(url, { as = 'text', tries = 4, headers = {} } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers } });
      if (r.ok) return as === 'json' ? r.json() : as === 'buffer' ? Buffer.from(await r.arrayBuffer()) : r.text();
      last = new Error(`${url} -> HTTP ${r.status}`);
      if (r.status === 404) break;
    } catch (e) { last = e; }
    await sleep(1500 * (i + 1));
  }
  throw last;
}

// One original from Substack -> the file the site serves. Same settings as scripts/rebuild-images.js.
async function convert(buf, kind) {
  if (kind === 'raw') return buf;
  const sharp = require('sharp');
  const img = sharp(buf, { failOn: 'none' }).rotate();
  if (kind === 'thumb') return img.resize({ width: 900, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  if (kind === 'og') return img.resize({ width: 1200, withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 84, progressive: true }).toBuffer();
  return img.webp({ quality: 85 }).toBuffer();
}

async function netlify(path, opts = {}) {
  const r = await fetch(API + path, { ...opts, headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'gc-sync', ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(`Netlify ${opts.method || 'GET'} ${path} -> ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r.status === 204 ? null : r.json();
}

// ------------------------------------------------------------------ Substack
// Substack sits behind Cloudflare, which sometimes refuses requests from cloud servers
// (GitHub's included). We try several polite identities on three routes — the API, the
// RSS feed, and an RSS relay — and record which one worked in the run log.
const IDENTITIES = [
  { 'User-Agent': 'gc-sync/1.1 (+https://gilcarrasquero.com)' },
  { 'User-Agent': 'Mozilla/5.0 (compatible; gc-sync/1.1; +https://gilcarrasquero.com)' },
  { 'User-Agent': 'Feedly/1.0 (+http://www.feedly.com/fetcher.html; like FeedFetcher-Google)' },
  { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9,es;q=0.8' },
];
const attempts = [];
async function fromSubstack(url, as) {
  const mine = [];
  for (const h of IDENTITIES) {
    try {
      const r = await fetch(url, { headers: { Accept: as === 'json' ? 'application/json' : 'application/rss+xml, application/xml;q=0.9, */*;q=0.8', ...h } });
      mine.push(r.status);
      attempts.push(`${r.status} ${url.replace(SUBSTACK, '')} [${h['User-Agent'].slice(0, 30)}]`);
      if (r.ok) return as === 'json' ? r.json() : r.text();
    } catch (e) { mine.push('ERR'); attempts.push(`ERR ${url} ${e.message}`); }
    await sleep(800);
  }
  throw new Error(`${url.replace(SUBSTACK, 'substack')} refused (${mine.join('/')})`);
}
const stripTags = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
function rssItems(xml) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  return [...doc.querySelectorAll('item')].map(it => {
    const pick = sel => { const n = it.querySelector(sel); return n ? n.textContent.trim() : ''; };
    const link = pick('link');
    const enc = it.querySelector('enclosure');
    const body = [...it.childNodes].find(n => n.nodeName === 'content:encoded');
    return { slug: (link.split('/p/')[1] || '').split(/[?#]/)[0], title: pick('title'), subtitle: stripTags(pick('description')), post_date: new Date(pick('pubDate')).toISOString(), canonical_url: link, cover_image: enc ? enc.getAttribute('url') : null, audience: 'everyone', type: 'newsletter', body_html: body ? body.textContent : null };
  });
}
async function rssRelay() {
  const j = await get('https://api.rss2json.com/v1/api.json?rss_url=' + encodeURIComponent(SUBSTACK + '/feed'), { as: 'json', headers: { 'User-Agent': IDENTITIES[0]['User-Agent'] } });
  if (j.status !== 'ok' || !Array.isArray(j.items)) throw new Error('rss relay: ' + (j.message || j.status));
  return j.items.map(it => {
    const sub = stripTags(it.description);
    return { slug: (String(it.link || '').split('/p/')[1] || '').split(/[?#]/)[0], title: it.title, subtitle: sub.length <= 300 && sub !== stripTags(it.content).slice(0, sub.length) ? sub : '', post_date: new Date(String(it.pubDate).replace(' ', 'T') + 'Z').toISOString(), canonical_url: it.link, cover_image: (it.enclosure && it.enclosure.link) || it.thumbnail || null, audience: 'everyone', type: 'newsletter', body_html: it.content || null };
  });
}
let rssCache = null;
async function rssAny() {
  if (rssCache) return rssCache;
  try { rssCache = { source: 'rss', list: rssItems(await fromSubstack(`${SUBSTACK}/feed`, 'text')) }; }
  catch (e) { log('RSS failed (' + e.message + '), trying the RSS relay'); rssCache = { source: 'rss-relay', list: await rssRelay() }; }
  return rssCache;
}
async function substackPosts() {
  try {
    const j = await fromSubstack(`${SUBSTACK}/api/v1/archive?sort=new&limit=12`, 'json');
    const list = Array.isArray(j) ? j : j.posts;
    if (!Array.isArray(list)) throw new Error('unexpected archive shape');
    return { source: 'api', list: list.map(p => ({ slug: p.slug, title: p.title, subtitle: p.subtitle, post_date: p.post_date, canonical_url: p.canonical_url, cover_image: p.cover_image, audience: p.audience, type: p.type })) };
  } catch (e) {
    log('archive API failed (' + e.message + '), falling back to RSS');
    return rssAny();
  }
}
async function substackBody(p) {
  if (p.body_html) return p.body_html;
  try {
    const j = await fromSubstack(`${SUBSTACK}/api/v1/posts/${p.slug}`, 'json');
    if (j.audience && j.audience !== 'everyone') throw new Error('post is not public: ' + p.slug);
    if (j.body_html) return j.body_html;
  } catch (e) {
    if (/not public/.test(e.message)) throw e;
    log('post API failed (' + e.message + '), taking the text from RSS');
  }
  const { list } = await rssAny();
  const it = list.find(x => x.slug === p.slug);
  if (!it || !it.body_html) throw new Error('no body for ' + p.slug + ' in the API or the RSS feed');
  return it.body_html;
}

// ------------------------------------------------------------------ main
(async () => {
  const today = madridToday();
  log('mode', MODE, 'today', today, REFRESH.length ? 'refresh ' + REFRESH.join(',') : '');
  if (MODE !== 'dry-run' && !TOKEN) throw new Error('NETLIFY_AUTH_TOKEN is not set');

  // live site state (cache-busted)
  const bust = '?gcsync=' + Date.now();
  const live = {
    '/index.html': await get(SITE + '/' + bust),
    '/en/essays/index.html': await get(SITE + '/en/essays/' + bust),
    '/es/ensayos/index.html': await get(SITE + '/es/ensayos/' + bust),
    templateEn: await get(SITE + TEMPLATE.en + bust),
    templateEs: await get(SITE + TEMPLATE.es + bust),
    sitemap: await get(SITE + '/sitemap.xml' + bust).catch(() => ''),
  };
  const onSite = new Set([...(live['/en/essays/index.html'] + live['/es/ensayos/index.html']).matchAll(/class="isrc" href="([^"]+)"/g)].map(m => m[1].replace(/[?#].*$/, '').replace(/\/$/, '')));

  // Deposits come first: an essay handed over as a file is read as if Substack had answered, wins
  // over Substack's own copy of the same post, and is enough when Substack cannot be read at all.
  const inbox = D.readInbox(INBOX);
  if (inbox.list.length || inbox.bad.length) log(`inbox: ${inbox.list.length} deposit(s)${inbox.bad.length ? `, ${inbox.bad.length} unreadable` : ''}`);
  let remote = { source: 'none', list: [] };
  try { remote = await substackPosts(); }
  catch (e) {
    if (!inbox.list.length) throw e;
    log('Substack could not be read (' + e.message + ') — going ahead with the deposits alone');
  }
  const canon = p => String(p.canonical_url || `${SUBSTACK}/p/${p.slug}`).replace(/[?#].*$/, '').replace(/\/$/, '');
  const deposited = new Set(inbox.list.map(canon));
  const list = [...inbox.list, ...remote.list.filter(p => !deposited.has(canon(p)))];
  const source = (inbox.list.length ? 'deposit+' : '') + remote.source;
  const newestSeen = remote.list.map(p => p.post_date).filter(Boolean).sort().pop() || null;
  log(`substack (${remote.source}): ${remote.list.length} recent posts${newestSeen ? ', newest ' + newestSeen.slice(0, 10) : ''}`);
  const wanted = list.filter(p =>
    p.audience === 'everyone' && (!p.type || p.type === 'newsletter') && p.post_date && p.post_date.slice(0, 10) >= SINCE &&
    new Date(p.post_date) <= new Date() &&
    (!onSite.has(canon(p)) || REFRESH.some(r => r === p.slug || canon({ canonical_url: r }) === canon(p))));
  const report = {
    date: new Date().toISOString(), mode: MODE, source, newestSeen, deposits: inbox.list.map(p => p.slug), attempts, added: [],
    skipped: inbox.bad.map(b => ({ post: 'depósito ' + b.file, url: 'inbox/' + b.file, why: b.why })), deploy: null,
  };

  if (!wanted.length) {
    log('nothing new — the site is up to date');
    fs.writeFileSync('report.json', JSON.stringify(report, null, 2));
    return;
  }
  log('to publish:', wanted.map(p => p.title).join(' / '));
  for (const p of wanted) {
    try { p.body_html = await substackBody(p); }
    catch (e) { report.skipped.push({ post: p.title, url: canon(p), why: e.message }); p.bad = true; }
  }

  const { document } = parseHTML('<!doctype html><html><body></body></html>');
  const out = G.build({ posts: wanted.filter(p => !p.bad), live, doc: document, today, force: REFRESH });
  report.added = out.report.added;
  for (const a of report.added) a.deposit = deposited.has(a.source);
  report.skipped.push(...out.report.skipped);
  const pages = Object.keys(out.files);
  log(`built ${report.added.length} pages, ${pages.length} files, ${out.images.length} images; skipped ${report.skipped.length}`);

  fs.mkdirSync('out', { recursive: true });
  for (const [p, html] of Object.entries(out.files)) {
    const f = 'out' + p; fs.mkdirSync(require('path').dirname(f), { recursive: true }); fs.writeFileSync(f, html);
  }

  if (!report.added.length || MODE === 'dry-run') {
    fs.writeFileSync('report.json', JSON.stringify(report, null, 2));
    log(MODE === 'dry-run' ? 'dry run — nothing deployed (pages in ./out)' : 'nothing publishable');
    return;
  }

  // ---------------------------------------------------------------- Netlify deploy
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
  // Safety: the new deploy is built on Netlify's list of current files. If that list comes back
  // incomplete, every file it leaves out would vanish from the site. Every essay the live indexes
  // link to must be in it; otherwise stop here, before creating anything.
  const linked = [...new Set([...(live['/en/essays/index.html'] + live['/es/ensayos/index.html']).matchAll(/<h2><a href="(\/(?:en\/essays|es\/ensayos)\/[^"?#]+\/)"/g)].map(m => m[1] + 'index.html'))];
  const absent = linked.filter(p => !manifest[p]);
  if (absent.length) throw new Error(`Netlify's file list looks incomplete: ${absent.length} of ${linked.length} essay pages linked from the site are not in it (${current.length} files listed; e.g. ${absent[0]}). Nothing was deployed.`);
  const uploads = {}; // sha -> {path, buf}
  const originals = {}; // Substack URL -> buffer
  for (const [p, html] of Object.entries(out.files)) {
    const buf = Buffer.from(html, 'utf8'); const h = sha1(buf);
    manifest[p] = h; uploads[h] = { path: p, buf };
  }
  for (const im of out.images) {
    if (manifest[im.path]) continue;           // already on the site
    originals[im.url] = originals[im.url] || await get(im.url, { as: 'buffer' });
    let buf;
    try { buf = await convert(originals[im.url], im.kind); }
    catch (e) { throw new Error(`could not convert image ${im.url} (${im.kind}): ${e.message}`); }
    const h = sha1(buf); manifest[im.path] = h; uploads[h] = { path: im.path, buf };
    log(`   image ${im.path} (${Math.round(buf.length / 1024)} KB)`);
  }
  if (Object.keys(manifest).length < current.length) throw new Error('the new deploy would have fewer files than the site has now — nothing was deployed');
  const titles = [...new Set(report.added.map(a => a.title))].join(' / ');
  const deploy = await netlify(`/sites/${siteId}/deploys`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ files: manifest, draft: MODE === 'draft', title: `gc-sync: ${titles}`.slice(0, 250) }),
  });
  log(`deploy ${deploy.id} created, ${deploy.required.length} files to upload`);
  for (const h of deploy.required) {
    const u = uploads[h];
    if (!u) throw new Error('Netlify asked for an unknown file ' + h);
    await netlify(`/deploys/${deploy.id}/files${encodeURI(u.path)}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: u.buf });
  }
  let d;
  for (let i = 0; i < 60; i++) { d = await netlify(`/deploys/${deploy.id}`); if (['ready', 'error'].includes(d.state)) break; await sleep(3000); }
  if (d.state !== 'ready') throw new Error(`deploy ${deploy.id} ended in state ${d.state}: ${d.error_message || ''}`);
  report.deploy = { id: d.id, state: d.state, draft: MODE === 'draft', preview: d.deploy_ssl_url, previous: pub.id };
  log(MODE === 'draft' ? `draft ready: ${d.deploy_ssl_url}` : `published to production (previous deploy ${pub.id} kept for rollback)`);

  if (MODE === 'production') {
    // verify on the real site
    await sleep(5000);
    for (const a of report.added) {
      try { const h = await get(SITE + a.path + '?gcsync=' + Date.now()); a.verified = h.includes(`<meta name="gc:source" content="${a.source}">`); }
      catch (e) { a.verified = false; }
    }
  }
  fs.writeFileSync('report.json', JSON.stringify(report, null, 2));
})().catch(e => {
  console.error('[gc-sync] FAILED:', e.stack || e.message);
  if (attempts.length) console.error('[gc-sync] Substack attempts:\n  ' + attempts.join('\n  '));
  try { fs.writeFileSync('report.json', JSON.stringify({ error: e.message, date: new Date().toISOString(), mode: MODE }, null, 2)); } catch (_) {}
  process.exit(1);
});
