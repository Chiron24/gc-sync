// An essay with no cover image and no image in its text still publishes: indexes, home cards and link previews use the site's share image.
const fs = require('fs'); const assert = require('assert'); const { parseHTML } = require('linkedom'); const G = require('../lib/generator.js');
const { document } = parseHTML('<!doctype html><html><body></body></html>');
const L = require('path').join(__dirname, 'fixtures') + '/';
const live = { '/index.html': fs.readFileSync(L + 'home.html', 'utf8'), '/en/essays/index.html': fs.readFileSync(L + 'en_index.html', 'utf8'), '/es/ensayos/index.html': fs.readFileSync(L + 'es_index.html', 'utf8'), templateEn: fs.readFileSync(L + 'sample_en.html', 'utf8'), templateEs: fs.readFileSync(L + 'sample_es.html', 'utf8'), sitemap: '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>' };
const body = '<p>Para español, scroll hacia abajo.</p><p>' + 'English text of the essay. '.repeat(40) + '</p><div><hr></div><p>El dios sin imagen</p><p>' + 'Texto en español del ensayo. '.repeat(40) + '</p>';
const post = { slug: 'no-cover', title: 'No Cover Here | El dios sin imagen', subtitle: 'Sub | Subtítulo', post_date: '2026-12-20T10:00:00.000Z', canonical_url: 'https://gilcarrasquero.substack.com/p/no-cover', cover_image: null, body_html: body };
const r = G.build({ posts: [post], live, doc: document, today: '2026-12-21' });
assert.strictEqual(r.report.skipped.length, 0, JSON.stringify(r.report.skipped));
const en = r.files['/en/essays/no-cover-here/index.html'], es = r.files['/es/ensayos/el-dios-sin-imagen/index.html'];
assert.ok(en && es, Object.keys(r.files).join('\n'));
assert.ok(!en.includes('<figure class="cover">'), 'no empty cover figure');
assert.ok(en.includes('<meta property="og:image" content="https://gilcarrasquero.com/images/og/home.jpg">'));
assert.ok(r.files['/en/essays/index.html'].includes('<a href="/en/essays/no-cover-here/"><img src="/images/og/home.jpg"'));
assert.ok(r.files['/index.html'].includes('href="/en/essays/no-cover-here/"><img src="/images/og/home.jpg"'));
assert.ok(!en.includes('src="null"') && !r.files['/index.html'].includes('src="null"') && !r.files['/index.html'].includes('src="undefined"'));
assert.strictEqual(r.images.length, 0, 'nothing to fetch');
assert.ok(r.report.added[0].notes.some(n => n.startsWith('no cover image')));
console.log('nocover ok');
