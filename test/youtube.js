// YouTube embeds come from Substack at a fixed 728x409: the page must get a 16:9 box that fits any screen.
const fs = require('fs'); const assert = require('assert'); const { parseHTML } = require('linkedom'); const G = require('../lib/generator.js');
const { document } = parseHTML('<!doctype html><html><body></body></html>');
const L = require('path').join(__dirname, 'fixtures') + '/';
const live = { '/index.html': fs.readFileSync(L + 'home.html', 'utf8'), '/en/essays/index.html': fs.readFileSync(L + 'en_index.html', 'utf8'), '/es/ensayos/index.html': fs.readFileSync(L + 'es_index.html', 'utf8'), templateEn: fs.readFileSync(L + 'sample_en.html', 'utf8'), templateEs: fs.readFileSync(L + 'sample_es.html', 'utf8'), sitemap: '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>' };
const yt = '<div id="youtube2-heOltGAuTbY" class="youtube-wrap" data-attrs="{&quot;videoId&quot;:&quot;heOltGAuTbY&quot;}" data-component-name="Youtube2ToDOM"><div class="youtube-inner"><iframe src="https://www.youtube-nocookie.com/embed/heOltGAuTbY?rel=0&amp;autoplay=0" frameborder="0" loading="lazy" allowfullscreen="true" width="728" height="409"></iframe></div></div>';
const body = '<p>Para español, scroll hacia abajo.</p><p>' + 'English text of the essay. '.repeat(40) + '</p>' + yt + '<p>After the video.</p><div><hr></div><p>El ensayo con vídeo</p><p>' + 'Texto en español del ensayo. '.repeat(40) + '</p>';
const post = { slug: 'video', title: 'An Essay With Video | El ensayo con vídeo', subtitle: 'Sub | Subtítulo', post_date: '2026-12-20T10:00:00.000Z', canonical_url: 'https://gilcarrasquero.substack.com/p/video', cover_image: null, body_html: body };
const r = G.build({ posts: [post], live, doc: document, today: '2026-12-21' });
const en = r.files['/en/essays/an-essay-with-video/index.html'];
assert.ok(en, Object.keys(r.files).join('\n'));
const { document: d } = parseHTML(en);
const w = d.querySelector('.essay-body .youtube-wrap'), f = w && w.querySelector('iframe');
assert.ok(w && f, 'video kept');
assert.ok(/aspect-ratio:16\/9/.test(w.getAttribute('style')) && /width:100%/.test(w.getAttribute('style')));
assert.ok(/position:absolute/.test(f.getAttribute('style')) && /width:100%/.test(f.getAttribute('style')));
assert.strictEqual(f.getAttribute('width'), null); assert.strictEqual(f.getAttribute('height'), null);
assert.ok(f.getAttribute('src').includes('heOltGAuTbY') && f.getAttribute('title'));
// A video that opens the English half or closes the Spanish half must survive the trimming of empty blocks.
const edge = '<p>Para español, scroll hacia abajo.</p>' + yt + '<p>' + 'English text of the essay. '.repeat(40) + '</p><div><hr></div><p>El vídeo en los bordes</p><p>' + 'Texto en español del ensayo. '.repeat(40) + '</p>' + yt;
const r2 = G.build({ posts: [{ ...post, slug: 'edge', title: 'Video at the Edges | El vídeo en los bordes', canonical_url: 'https://gilcarrasquero.substack.com/p/edge', body_html: edge }], live, doc: document, today: '2026-12-21' });
for (const p of ['/en/essays/video-at-the-edges/index.html', '/es/ensayos/el-video-en-los-bordes/index.html']) {
  const h = r2.files[p]; assert.ok(h, 'page built: ' + p);
  const b = h.slice(h.indexOf('<div class="essay-body">'), h.indexOf('<div class="origin">'));
  assert.strictEqual((b.match(/<iframe/g) || []).length, 1, 'video kept at the edge: ' + p);
  assert.ok(/aspect-ratio:16\/9/.test(b), '16:9 box at the edge: ' + p);
}
console.log('youtube ok');
