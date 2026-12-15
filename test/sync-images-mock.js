// End-to-end test of scripts/sync.js rebuilding an essay that is already on the site (REFRESH),
// with Substack and Netlify mocked; the live site is real. Checks the image conversion and the
// safety stop when Netlify's file list comes back incomplete.
//   node test/sync-images-mock.js            runs both scenarios
//   SCENARIO=ok|truncated node test/sync-images-mock.js   runs one (used internally)
const path = require('path'); const fs = require('fs'); const assert = require('assert');
if (!process.env.SCENARIO) {
  const { spawnSync } = require('child_process');
  const run = s => spawnSync(process.execPath, [__filename], { env: { ...process.env, SCENARIO: s }, encoding: 'utf8' });
  const ok = run('ok'); assert.strictEqual(ok.status, 0, 'ok scenario failed:\n' + ok.stdout + ok.stderr);
  const cut = run('truncated');
  assert.notStrictEqual(cut.status, 0, 'a truncated file list must stop the sync');
  assert.ok(/file list looks incomplete/.test(cut.stderr), 'and say why:\n' + cut.stderr);
  assert.ok(!/POST \/sites\/SITE\/deploys/.test(cut.stdout), 'without creating any deploy');
  console.log('sync images mock: ok');
  return;
}
const SCENARIO = process.env.SCENARIO;
const sharp = require('sharp');
const realFetch = global.fetch; const calls = []; const put = {};
const id = '1d001b70-05f8-4738-a2fa-5e11c5bc434c_1672x941';
const img = `https://substack-post-media.s3.amazonaws.com/public/images/${id}.png`;
const body = `<div class="captioned-image-container"><figure><img src="${img}" data-attrs='{"src":"${img}","alt":"cover"}'></figure></div><p>Para español, scroll hacia abajo.</p>` + '<p>' + 'English text of the essay. '.repeat(40) + '</p><div><hr></div><p>La última guerra</p><p>El individuo fuerte contra el hombre fuerte</p><p>' + 'Texto en español del ensayo. '.repeat(40) + '</p>';
const post = { slug: 'the-ultimate-war', title: 'The Ultimate War', subtitle: 'The Strong Individual vs. The Strong Man', post_date: '2026-10-04T10:17:36.526Z', canonical_url: 'https://gilcarrasquero.substack.com/p/the-ultimate-war', cover_image: img, audience: 'everyone', type: 'newsletter' };
const json = o => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
let png, current;
global.fetch = async (url, opts = {}) => {
  url = String(url); const m = (opts.method || 'GET');
  if (url.includes('substack.com/api/v1/archive')) return json({ posts: [post] });
  if (url.includes('substack.com/api/v1/posts/the-ultimate-war')) return json({ ...post, body_html: body });
  if (url.startsWith('https://substack-post-media')) { png = png || await sharp({ create: { width: 1672, height: 941, channels: 4, background: { r: 120, g: 80, b: 40, alpha: 1 } } }).png().toBuffer(); return new Response(png, { status: 200 }); }
  if (url.startsWith('https://api.netlify.com')) {
    calls.push(m + ' ' + url.replace('https://api.netlify.com/api/v1', '').replace(/\?.*$/, '') + (opts.body && m === 'POST' ? ' files=' + Object.keys(JSON.parse(opts.body).files).length + ' draft=' + JSON.parse(opts.body).draft : ''));
    if (url.endsWith('/sites/SITE')) return json({ id: 'SITE', published_deploy: { id: 'PUB' } });
    if (url.includes('/deploys/PUB/files')) {
      if (!current) {
        // the current site = every essay page its real indexes link to, plus a few fixed files
        const idx = await (await realFetch('https://gilcarrasquero.com/en/essays/')).text() + await (await realFetch('https://gilcarrasquero.com/es/ensayos/')).text();
        const pages = [...new Set([...idx.matchAll(/<h2><a href="([^"]+)"/g)].map(x => x[1] + 'index.html'))];
        current = ['/index.html', '/en/essays/index.html', '/es/ensayos/index.html', '/sitemap.xml', ...pages].map((p, i) => ({ id: p, sha: 'old' + i }));
        if (SCENARIO === 'truncated') current = current.slice(0, 20);
      }
      const page = +(url.match(/[?&]page=(\d+)/) || [, 1])[1];
      return json(current.slice((page - 1) * 100, page * 100));
    }
    if (url.endsWith('/sites/SITE/deploys') && m === 'POST') { const f = JSON.parse(opts.body).files; global.__manifest = f; return json({ id: 'NEW', required: [...new Set(Object.values(f).filter(s => !/^old\d+$/.test(s)))] }); }
    if (url.includes('/deploys/NEW/files/')) { put[decodeURI(url.split('/deploys/NEW/files')[1])] = Buffer.from(opts.body); return new Response(null, { status: 204 }); }
    if (url.endsWith('/deploys/NEW')) return json({ id: 'NEW', state: 'ready', deploy_ssl_url: 'https://new--site.netlify.app' });
  }
  return realFetch(url, opts);
};
process.env.NETLIFY_AUTH_TOKEN = 'test'; process.env.NETLIFY_SITE_ID = 'SITE'; process.env.MODE = 'draft'; process.env.REFRESH = 'the-ultimate-war';
const RUN = path.join(__dirname, 'run-images-' + SCENARIO); fs.mkdirSync(RUN, { recursive: true }); process.chdir(RUN);
require('../scripts/sync.js');
process.on('exit', code => {
  console.log('NETLIFY CALLS:\n  ' + calls.join('\n  '));
  if (SCENARIO !== 'ok' || code !== 0) return;
  const r = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'report.json'), 'utf8'));
  assert.strictEqual(r.added.length, 2, 'both languages rebuilt: ' + JSON.stringify(r));
  assert.ok(r.deploy && r.deploy.draft === true, 'as a draft');
  const f = global.__manifest;
  assert.ok(Object.keys(f).length >= current.length, 'no current file dropped');
  for (const c of current) assert.ok(f[c.id], 'kept ' + c.id);
  for (const p of [`/images/ensayos/${id}.webp`, `/images/ensayos/thumb/${id}.webp`, `/images/og/${id}.jpg`, '/sitemap.xml']) assert.ok(put[p], 'uploaded ' + p + ' — got ' + Object.keys(put));
  assert.ok(!Object.keys(put).some(p => p.endsWith('.png')), 'no PNG uploaded');
  const magic = b => b.slice(0, 4).toString('latin1') + '|' + b.slice(8, 12).toString('latin1');
  assert.ok(magic(put[`/images/ensayos/${id}.webp`]).includes('RIFF|WEBP'), 'full is WebP');
  assert.ok(magic(put[`/images/ensayos/thumb/${id}.webp`]).includes('RIFF|WEBP'), 'thumb is WebP');
  assert.ok(put[`/images/og/${id}.jpg`][0] === 0xff && put[`/images/og/${id}.jpg`][1] === 0xd8, 'share image is JPEG');
  console.log('SIZES', Object.fromEntries(Object.entries(put).filter(([p]) => p.startsWith('/images/')).map(([p, b]) => [p.split('/').slice(-2).join('/'), b.length])));
});
