// ALL-CAPS Substack titles become ordinary headings; every new essay page gets exactly one canonical tag.
const fs = require('fs'); const assert = require('assert'); const { parseHTML } = require('linkedom'); const G = require('../lib/generator.js');
assert.strictEqual(G.displayTitle('THE MORTAL GOD', 'en'), 'The Mortal God');
assert.strictEqual(G.displayTitle('THE FAILURE THAT CALLS YOU HOME', 'en'), 'The Failure That Calls You Home');
assert.strictEqual(G.displayTitle('THE END OF THE ROAD', 'en'), 'The End of the Road');
assert.strictEqual(G.displayTitle('EL FRACASO QUE TE LLAMA A CASA', 'es'), 'El fracaso que te llama a casa');
assert.strictEqual(G.displayTitle('The Book that cost a life', 'en'), 'The Book that cost a life'); // mixed case: untouched
assert.strictEqual(G.displayTitle('Duende: The Dark Sounds of Genius', 'en'), 'Duende: The Dark Sounds of Genius');
assert.strictEqual(G.displayTitle('A', 'en'), 'A');
assert.strictEqual(G.displayTitle('', 'en'), '');

const { document } = parseHTML('<!doctype html><html><body></body></html>');
const L = require('path').join(__dirname, 'fixtures') + '/';
const live = { '/index.html': fs.readFileSync(L + 'home.html', 'utf8'), '/en/essays/index.html': fs.readFileSync(L + 'en_index.html', 'utf8'), '/es/ensayos/index.html': fs.readFileSync(L + 'es_index.html', 'utf8'), templateEn: fs.readFileSync(L + 'sample_en.html', 'utf8'), templateEs: fs.readFileSync(L + 'sample_es.html', 'utf8'), sitemap: '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>' };
const S3 = 'https://substack-post-media.s3.amazonaws.com/public/images/';
const cover = S3 + 'aaaaaaaa-1111-2222-3333-444444444444_1672x941.png';
const fig = `<div class="captioned-image-container"><figure><img src="${cover}" data-attrs='{"src":"${cover}","alt":"x"}'></figure></div>`;
const body = fig + '<p>Para español, scroll hacia abajo.</p><p>' + 'English text of the essay. '.repeat(40) + '</p><div><hr></div><p>EL DIOS DE PRUEBA</p><p>' + 'Texto en español del ensayo. '.repeat(40) + '</p>';
const post = { slug: 'caps-test', title: 'THE CAPS TEST | EL DIOS DE PRUEBA', subtitle: 'Sub | Subtítulo', post_date: '2026-12-20T10:00:00.000Z', canonical_url: 'https://gilcarrasquero.substack.com/p/caps-test', cover_image: cover, body_html: body };
const r = G.build({ posts: [post], live, doc: document, today: '2026-12-21' });
assert.strictEqual(r.report.skipped.length, 0, JSON.stringify(r.report.skipped));
const en = r.files['/en/essays/the-caps-test/index.html'], es = r.files['/es/ensayos/el-dios-de-prueba/index.html'];
assert.ok(en && es, Object.keys(r.files).join('\n'));
assert.ok(en.includes('<h1>The Caps Test</h1>') && en.includes('<title>The Caps Test — Gil Carrasquero</title>'));
assert.ok(es.includes('<h1>El dios de prueba</h1>'));
assert.strictEqual((en.match(/rel="canonical"/g) || []).length, 1);
assert.ok(en.includes('<link rel="canonical" href="https://gilcarrasquero.com/en/essays/the-caps-test/">'));
assert.strictEqual((es.match(/rel="canonical"/g) || []).length, 1);
assert.ok(r.files['/en/essays/index.html'].includes('>The Caps Test</a>'));
console.log('titles ok');
