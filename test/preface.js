// A bilingual post whose two halves open with a preliminary note before the essay's own title line.
const fs = require('fs'); const assert = require('assert'); const { parseHTML } = require('linkedom'); const G = require('../lib/generator.js');
const { document } = parseHTML('<!doctype html><html><body></body></html>');
const L = require('path').join(__dirname, 'fixtures') + '/';
const live = { '/index.html': fs.readFileSync(L + 'home.html', 'utf8'), '/en/essays/index.html': fs.readFileSync(L + 'en_index.html', 'utf8'), '/es/ensayos/index.html': fs.readFileSync(L + 'es_index.html', 'utf8'), templateEn: fs.readFileSync(L + 'sample_en.html', 'utf8'), templateEs: fs.readFileSync(L + 'sample_es.html', 'utf8') };
const img = 'https://substack-post-media.s3.amazonaws.com/public/images/1d001b70-05f8-4738-a2fa-5e11c5bc434c_1672x941.png';
const fig = `<div class="captioned-image-container"><figure><img src="${img}" data-attrs='{"src":"${img}","alt":"cover"}'></figure></div>`;
const en = '<p><strong>A preliminary note: the story of a text</strong></p><p>' + 'Note in English. '.repeat(20) + '</p><p>Second note paragraph.</p><p><strong>Against All Odds</strong></p><p><em>An English subtitle</em></p><p>' + 'English text of the essay. '.repeat(40) + '</p><p><em>Cheers.</em></p>';
const es = '<p><strong>Nota previa: la historia de un texto</strong></p><p>' + 'Nota en español. '.repeat(20) + '</p><p>Segundo párrafo de la nota.</p><p><strong>Contra todo pronóstico</strong></p><p><em>Un subtítulo en español</em></p><p>' + 'Texto en español del ensayo. '.repeat(40) + '</p><p>Salud.</p>';
const post = (over = {}) => ({ slug: 'against-all-odds', title: 'Against All Odds | Contra todo pronóstico', subtitle: 'An English subtitle | Un subtítulo en español', post_date: '2026-12-06T10:00:00.000Z', canonical_url: 'https://gilcarrasquero.substack.com/p/against-all-odds', cover_image: img, body_html: fig + '<p><em>Para español, scroll hacia abajo.</em></p>' + en + '<div><hr></div>' + es, ...over });

const r = G.build({ posts: [post()], live, doc: document, today: '2026-12-14' });
assert.strictEqual(r.report.skipped.length, 0, 'prefaced post must not be skipped: ' + JSON.stringify(r.report.skipped));
const pEn = r.files['/en/essays/against-all-odds/'] || r.files['/en/essays/against-all-odds/index.html'];
const pEs = r.files['/es/ensayos/contra-todo-pronostico/'] || r.files['/es/ensayos/contra-todo-pronostico/index.html'];
assert.ok(pEn && pEs, 'both pages built: ' + Object.keys(r.files));
for (const [html, t] of [[pEn, { title: 'Against All Odds', sub: 'An English subtitle', note: 'A preliminary note: the story of a text', last: 'Cheers.', second: 'Second note paragraph.' }], [pEs, { title: 'Contra todo pronóstico', sub: 'Un subtítulo en español', note: 'Nota previa: la historia de un texto', last: 'Salud.', second: 'Segundo párrafo de la nota.' }]]) {
  const body = html.slice(html.indexOf('<div class="essay-body">'), html.indexOf('<div class="origin">'));
  assert.ok(html.includes(`<h1>${t.title}</h1>`), 'page title');
  assert.ok(html.includes(`<p class="dek">${t.sub}</p>`), 'page subtitle');
  assert.ok(body.includes(t.note) && body.includes(t.second), 'note kept in the body');
  assert.ok(!body.includes(`<strong>${t.title}</strong>`), 'title line not repeated in the body');
  assert.ok(!body.includes(`<em>${t.sub}</em>`), 'subtitle line not repeated in the body');
  assert.strictEqual((body.match(/<hr/g) || []).length, 1, 'one rule where the essay begins');
  assert.ok(body.indexOf(t.second) < body.indexOf('<hr') && body.indexOf('<hr') < body.indexOf(t.last), 'rule sits between note and essay');
  assert.ok(!/scroll hacia abajo/i.test(body), 'navigation note removed');
}
// No title line anywhere in the Spanish part: still reported and skipped, never published half-done.
const bad = G.build({ posts: [post({ body_html: fig + '<p>Para español, scroll hacia abajo.</p>' + en + '<div><hr></div>' + es.replace('<p><strong>Contra todo pronóstico</strong></p>', '') })], live, doc: document, today: '2026-12-14' });
assert.strictEqual(bad.report.skipped.length, 1, 'missing title must still be skipped');
assert.strictEqual(Object.keys(bad.files).length, 0, 'nothing built for a skipped post');
// The post's subtitle field may carry only the English half: the Spanish subtitle is then the italic line under its title.
const half = G.build({ posts: [post({ subtitle: 'An English subtitle' })], live, doc: document, today: '2026-12-14' });
assert.strictEqual(half.report.skipped.length, 0);
const hEs = half.files['/es/ensayos/contra-todo-pronostico/'] || half.files['/es/ensayos/contra-todo-pronostico/index.html'];
const hBody = hEs.slice(hEs.indexOf('<div class="essay-body">'), hEs.indexOf('<div class="origin">'));
assert.ok(hEs.includes('<p class="dek">Un subtítulo en español</p>'), 'Spanish subtitle taken from the italic line');
assert.ok(!hBody.includes('<em>Un subtítulo en español</em>'), 'and not repeated in the body');
console.log('preface: ok');
