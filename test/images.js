// New essays must reach the site with light images and inside the sitemap.
const fs = require('fs'); const assert = require('assert'); const { parseHTML } = require('linkedom'); const G = require('../lib/generator.js');
const { document } = parseHTML('<!doctype html><html><body></body></html>');
const L = require('path').join(__dirname, 'fixtures') + '/';
const live = { '/index.html': fs.readFileSync(L + 'home.html', 'utf8'), '/en/essays/index.html': fs.readFileSync(L + 'en_index.html', 'utf8'), '/es/ensayos/index.html': fs.readFileSync(L + 'es_index.html', 'utf8'), templateEn: fs.readFileSync(L + 'sample_en.html', 'utf8'), templateEs: fs.readFileSync(L + 'sample_es.html', 'utf8') };
const S3 = 'https://substack-post-media.s3.amazonaws.com/public/images/';
const cover = S3 + 'aaaaaaaa-1111-2222-3333-444444444444_1672x941.png';
const inner = S3 + 'bbbbbbbb-1111-2222-3333-444444444444_800x600.jpeg';
const gif = S3 + 'cccccccc-1111-2222-3333-444444444444_400x300.gif';
const fig = u => `<div class="captioned-image-container"><figure><img src="${u}" data-attrs='{"src":"${u}","alt":"x"}'></figure></div>`;
const body = fig(cover) + '<p>Para español, scroll hacia abajo.</p><p>' + 'English text of the essay. '.repeat(40) + '</p>' + fig(inner) + fig(gif) + '<div><hr></div><p>Una prueba nueva</p><p>' + 'Texto en español del ensayo. '.repeat(40) + '</p>';
const post = { slug: 'a-new-test', title: 'A New Test | Una prueba nueva', subtitle: 'Sub | Subtítulo', post_date: '2026-12-20T10:00:00.000Z', canonical_url: 'https://gilcarrasquero.substack.com/p/a-new-test', cover_image: cover, body_html: body };

const sitemapNow = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://gilcarrasquero.com/</loc><lastmod>2026-12-01</lastmod></url>
  <url><loc>https://gilcarrasquero.com/en/about/</loc><lastmod>2026-12-02</lastmod></url>
  <url><loc>https://gilcarrasquero.com/en/essays/an-essay-no-longer-listed/</loc><lastmod>2026-01-01</lastmod></url>
</urlset>`;
const r = G.build({ posts: [post], live: { ...live, sitemap: sitemapNow }, doc: document, today: '2026-12-21' });
assert.strictEqual(r.report.skipped.length, 0, JSON.stringify(r.report.skipped));
const id = 'aaaaaaaa-1111-2222-3333-444444444444_1672x941';
const full = `/images/ensayos/${id}.webp`, thumb = `/images/ensayos/thumb/${id}.webp`, og = `/images/og/${id}.jpg`;

// the essay page: full-size WebP inside, light JPG for link previews, no PNG anywhere
for (const p of ['/en/essays/a-new-test/index.html', '/es/ensayos/una-prueba-nueva/index.html']) {
  const html = r.files[p]; assert.ok(html, 'page built: ' + p);
  assert.ok(html.includes(`<meta property="og:image" content="https://gilcarrasquero.com${og}">`), 'share image is the light JPG');
  assert.ok(!/images\/ensayos\/[^"]+\.png/.test(html.slice(html.indexOf('<article'), html.indexOf('</article>'))), 'no PNG in the essay');
}
const en = r.files['/en/essays/a-new-test/index.html'];
assert.ok(en.includes(`src="${full}"`), 'cover inside the essay is the full-size WebP');
assert.ok(en.includes('src="/images/ensayos/bbbbbbbb-1111-2222-3333-444444444444_800x600.webp"'), 'other images are WebP too');
assert.ok(en.includes('src="/images/ensayos/cccccccc-1111-2222-3333-444444444444_400x300.gif"'), 'a GIF keeps its own file');

// indexes and home cards: the thumbnail, with the original proportions
for (const p of ['/en/essays/index.html', '/es/ensayos/index.html', '/index.html']) {
  assert.ok(r.files[p].includes(`<img src="${thumb}" width="1672" height="941"`), 'thumbnail in ' + p);
  assert.ok(!r.files[p].includes(`/images/ensayos/${id}.`), 'no full-size cover in ' + p);
}

// what the sync must fetch and convert
const want = [[full, 'full'], [thumb, 'thumb'], [og, 'og'], ['/images/ensayos/bbbbbbbb-1111-2222-3333-444444444444_800x600.webp', 'full'], ['/images/ensayos/cccccccc-1111-2222-3333-444444444444_400x300.gif', 'raw']];
for (const [path, kind] of want) assert.ok(r.images.some(i => i.path === path && i.kind === kind), `image list has ${path} as ${kind}: ` + JSON.stringify(r.images));
assert.strictEqual(r.images.length, want.length, 'nothing else to fetch');

// sitemap: the new essay in both languages, every essay of the indexes, hand-made pages kept, stale essay entries dropped
const sm = r.files['/sitemap.xml'];
const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
assert.strictEqual(new Set(locs).size, locs.length, 'no duplicates');
for (const u of ['/', '/en/essays/', '/es/ensayos/', '/en/about/', '/en/essays/a-new-test/', '/es/ensayos/una-prueba-nueva/']) assert.ok(locs.includes('https://gilcarrasquero.com' + u), 'sitemap lists ' + u);
assert.ok(!locs.some(u => u.includes('an-essay-no-longer-listed')), 'essay entries come from the indexes only');
const listed = l => [...r.files[l].matchAll(/<h2><a href="([^"]+)"/g)].map(m => 'https://gilcarrasquero.com' + m[1]);
for (const u of [...listed('/en/essays/index.html'), ...listed('/es/ensayos/index.html')]) assert.ok(locs.includes(u), 'sitemap lists ' + u);
assert.ok(sm.includes('<loc>https://gilcarrasquero.com/</loc><lastmod>2026-12-21</lastmod>'), 'home dated today');
assert.ok(sm.includes('<loc>https://gilcarrasquero.com/en/about/</loc><lastmod>2026-12-02</lastmod>'), 'hand-made page keeps its date');
assert.ok(sm.includes('<loc>https://gilcarrasquero.com/en/essays/a-new-test/</loc><lastmod>2026-12-20</lastmod>'), 'essay dated by publication');
// with no sitemap on the site yet, one is built from scratch
const scratch = G.build({ posts: [post], live, doc: document, today: '2026-12-21' }).files['/sitemap.xml'];
assert.ok(scratch.includes('/en/essays/a-new-test/') && scratch.startsWith('<?xml'), 'sitemap from scratch');
console.log('images + sitemap: ok');
