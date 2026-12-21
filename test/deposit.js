// Direct deposits (lib/deposit.js): building one from the package's .md files; the fingerprint that
// compares it with the published post; and scripts/sync.js publishing from the inbox when Substack
// cannot be read at all — with the deposit's own subtitle, not the relay's social description.
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const { spawn } = require('child_process');
const D = require('../lib/deposit.js');

const NAME = 'bbbbbbbb-1111-2222-3333-444444444444_1734x907.png';
const COVER = 'https://substack-post-media.s3.amazonaws.com/public/images/' + NAME;
const EN = `# The Deposit Test

*A Subtitle for the Test*

Gil Carrasquero

The Greeks called this *pathos*: another person's pain. See **this** and [a link](https://example.com/a?b=1&c=2).

${'English text of the essay, long enough to be an essay. '.repeat(20).trim()}

May yours never stop trembling.
`;
const ES = `# El depósito de prueba

*Un subtítulo para la prueba*

Gilberto Carrasquero Naranjo

Los griegos lo llamaban *pathos*, lo que a uno le pasa.

${'Texto en español del ensayo, lo bastante largo para serlo. '.repeat(20).trim()}

Que no deje de temblarte la tuya.
`;
const make = (o = {}) => D.buildPost({ en: EN, es: ES, slug: 'gc-sync-deposit-test', date: '2026-12-19T08:00:00Z', cover: COVER, alt: 'Alt "text"', ...o });

function unit() {
  const r = make(), b = r.post.body_html;
  assert.strictEqual(r.post.title, 'The Deposit Test');
  assert.strictEqual(r.post.subtitle, 'A Subtitle for the Test');
  assert.strictEqual(r.post.canonical_url, 'https://gilcarrasquero.substack.com/p/gc-sync-deposit-test');
  assert.strictEqual(r.post.post_date, '2026-12-19T08:00:00.000Z');
  assert.ok(b.startsWith(`<p><em>Para español, scroll hacia abajo.</em></p><div class="captioned-image-container"><figure><img src="${COVER}" alt="Alt &quot;text&quot;"></figure></div><p>The Greeks`), b.slice(0, 300));
  assert.ok(b.includes('<em>pathos</em>: another person\u2019s pain. See <strong>this</strong> and <a href="https://example.com/a?b=1&amp;c=2">a link</a>.</p>'), 'inline marks and typographic apostrophe');
  assert.ok(b.includes('<p>May yours never stop trembling.</p><div><hr></div><p><strong>El depósito de prueba</strong></p><p><em>Un subtítulo para la prueba</em></p><p>Los griegos'), 'language break');
  assert.ok(b.endsWith('<p>Que no deje de temblarte la tuya.</p>'));
  assert.strictEqual(r.fingerprint.n, 1 + 1 + 3 + 1 + 2 + 3);
  assert.strictEqual(r.post._deposit.fingerprint, r.fingerprint.sha);
  assert.ok(make({ straight: true }).post.body_html.includes("person's pain"), 'apostrophes left as typed on request');
  assert.ok(!make({ bodyImage: false }).post.body_html.includes('<img'), 'header image kept out of the text on request');
  assert.throws(() => D.buildPost({ en: EN.replace('*pathos*', '*pathos'), es: ES, slug: 'x', date: '2026-12-19T08:00:00Z' }), /asterisco suelto/);
  assert.throws(() => D.buildPost({ en: EN.replace('Gil Carrasquero\n\n', ''), es: ES, slug: 'x', date: '2026-12-19T08:00:00Z' }), /firma/);
  assert.throws(() => D.buildPost({ en: EN.replace('May yours', '## May yours'), es: ES, slug: 'x', date: '2026-12-19T08:00:00Z' }), /encabezados/);
  assert.throws(() => make({ cover: 'https://example.com/a.png' }), /cover/);
  assert.throws(() => make({ date: 'mañana' }), /date/);

  // the same essay as Substack serves it (spans, entities, its own image markup) has the same fingerprint
  const mine = `<p><em>Para español, scroll hacia abajo.</em></p><div class="captioned-image-container"><figure><img src="${COVER}" alt="Alt text"></figure></div><p>One <em>two</em> three\u2019s.</p><div><hr></div><p><strong>Título</strong></p>`;
  const cdn = 'https://substackcdn.com/image/fetch/$s_!x!,w_5760,c_limit,f_auto,q_auto:good,fl_progressive:steep/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2F' + NAME;
  const theirs = `<p><em>Para espa&#241;ol, scroll hacia abajo.</em></p><div class="captioned-image-container"><figure><a class="image-link image2 is-viewable-img" target="_blank" href="${cdn}" data-component-name="Image2ToDOM"><div class="image2-inset image2-full-screen"><picture><source type="image/webp" srcset="${cdn} 424w" sizes="100vw"><img src="${cdn}" data-attrs="{&quot;src&quot;:&quot;${COVER}&quot;,&quot;alt&quot;:&quot;Alt text&quot;,&quot;imageSize&quot;:&quot;full&quot;}" class="sizing-fullscreen" alt="Alt text" title="Alt text"></picture><div class="image-link-expand"><button type="button"><svg></svg></button></div></div></a></figure></div><p><span>One </span><em>two</em><span> three&#8217;s.</span></p><div><hr></div><p><strong>T&#237;tulo</strong></p>`;
  const a = D.fingerprint(mine), t = D.fingerprint(theirs);
  assert.deepStrictEqual(a.blocks, t.blocks);
  assert.strictEqual(a.sha, t.sha);
  assert.strictEqual(a.blocks[1], `[img ${NAME} | Alt text]`);
  assert.notStrictEqual(D.fingerprint(mine.replace('two', 'too')).sha, t.sha, 'one word changes the fingerprint');
  assert.notStrictEqual(D.fingerprint(mine.replace('<em>two</em>', 'two')).sha, t.sha, 'so does a lost italic');
  assert.notStrictEqual(D.fingerprint(mine.replace('three\u2019s', "three's")).sha, t.sha, 'and a straight apostrophe');

  // compare(): verdict, the block that differs, the publication time taken from Substack
  const pub = { title: r.post.title, subtitle: r.post.subtitle, canonical_url: r.post.canonical_url + '/', post_date: r.post.post_date, cover_image: cdn, audience: 'everyone', type: 'newsletter', n: r.fingerprint.n, sha: r.fingerprint.sha, hashes: r.fingerprint.hashes.join(' ') };
  assert.strictEqual(D.compare(r.post, pub).ok, true);
  const edited = D.fingerprint(b.replace('never stop trembling', 'never stop shaking'));
  const c2 = D.compare(r.post, { ...pub, sha: edited.sha, hashes: edited.hashes.join(' ') });
  assert.strictEqual(c2.ok, false); assert.ok(c2.lines.some(l => /bloque 5: «p: May yours/.test(l)), c2.lines.join('\n'));
  const c3 = D.compare(r.post, { ...pub, post_date: '2026-12-19T08:01:29.556Z' });
  assert.strictEqual(c3.text, true); assert.deepStrictEqual(c3.adopt, { post_date: '2026-12-19T08:01:29.556Z' });
  assert.strictEqual(D.compare(r.post, { ...pub, subtitle: 'Another subtitle' }).ok, false);
  assert.strictEqual(D.compare(r.post, { ...pub, audience: 'only_paid' }).ok, false);

  // readInbox(): good deposits are listed; a deposit edited after its fingerprint, or missing a field, is set aside
  const dir = path.join(__dirname, 'run-deposit-inbox'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a-good.json'), JSON.stringify(r.post));
  fs.writeFileSync(path.join(dir, 'b-edited.json'), JSON.stringify({ ...r.post, body_html: b.replace('trembling', 'shaking') }));
  fs.writeFileSync(path.join(dir, 'c-short.json'), JSON.stringify({ slug: 'x', title: 'X' }));
  fs.writeFileSync(path.join(dir, 'd-broken.json'), '{ not json');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignored');
  const box = D.readInbox(dir);
  assert.deepStrictEqual(box.list.map(p => p._file), ['a-good.json']);
  assert.deepStrictEqual(box.bad.map(x => x.file), ['b-edited.json', 'c-short.json', 'd-broken.json']);
  assert.ok(/huella/.test(box.bad[0].why) && /body_html|post_date/.test(box.bad[1].why));
  assert.deepStrictEqual(D.readInbox(path.join(dir, 'nowhere')), { list: [], bad: [] });
  assert.deepStrictEqual(D.readInbox(null), { list: [], bad: [] });
}

// One run of scripts/sync.js with Substack refusing everything (as it does from GitHub) and the relay
// behaving as the scenario says. The live site is real; Netlify must never be called (dry run).
function scenario(name) {
  const RUN = path.join(__dirname, 'run-deposit-' + name);
  fs.rmSync(RUN, { recursive: true, force: true }); fs.mkdirSync(path.join(RUN, 'inbox'), { recursive: true });
  let post = make(name === 'future' ? { date: '2099-01-01T08:00:00Z' } : name === 'onsite' ? { slug: 'sicily-and-us-nosotros-y-sicilia' } : {}).post;
  if (name === 'bad') post = { ...post, body_html: post.body_html.replace('trembling', 'shaking') };
  fs.writeFileSync(path.join(RUN, 'inbox', post.slug + '.json'), JSON.stringify(post));
  const realFetch = global.fetch;
  const json = o => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
  const calls = [];   // every request the run makes, and the name it gives
  global.fetch = async (url, opts = {}) => {
    url = String(url);
    calls.push({ url, ua: (opts.headers && opts.headers['User-Agent']) || '' });
    if (url.startsWith('https://gilcarrasquero.substack.com')) return new Response('blocked', { status: 403 });
    if (url.startsWith('https://api.rss2json.com')) {
      // "wins": the relay knows the post too, but only its social description, never its subtitle
      if (name === 'wins') return json({ status: 'ok', items: [{ title: post.title, link: post.canonical_url, pubDate: '2026-12-19 08:00:00', description: 'A social description that is not the subtitle.', content: post.body_html, enclosure: { link: COVER } }] });
      if (name === 'bad') return json({ status: 'ok', items: [] });
      return new Response('down', { status: 404 });
    }
    if (url.startsWith('https://api.netlify.com')) throw new Error('a dry run must not call Netlify: ' + url);
    return realFetch(url, opts);
  };
  process.env.MODE = 'dry-run'; process.env.INBOX = path.join(RUN, 'inbox'); delete process.env.REFRESH;
  process.chdir(RUN);
  require('../scripts/sync.js');
  process.on('exit', code => {
    try {
      assert.strictEqual(code, 0, 'the run must end well');
      // one identity, our own, on every request; and a refusal from Substack is not asked again
      assert.ok(calls.length > 2 && calls.every(c => /^Mozilla\/5\.0 \(compatible; gc-sync\/[\d.]+; \+https:\/\/gilcarrasquero\.com\)$/.test(c.ua)), 'every request goes out under gc-sync\u2019s own name: ' + JSON.stringify(calls.find(c => !/gc-sync/.test(c.ua))));
      const toSubstack = calls.filter(c => c.url.startsWith('https://gilcarrasquero.substack.com')).map(c => c.url.replace('https://gilcarrasquero.substack.com', ''));
      assert.deepStrictEqual(toSubstack, ['/api/v1/archive?sort=new&limit=12', '/feed'], 'each Substack route is asked once');
      const r = JSON.parse(fs.readFileSync(path.join(RUN, 'report.json'), 'utf8'));
      const added = (r.added || []).map(a => a.path);
      const page = p => fs.readFileSync(path.join(RUN, 'out', p, 'index.html'), 'utf8');
      if (name === 'alone' || name === 'wins') {
        assert.strictEqual(r.source, name === 'alone' ? 'deposit+none' : 'deposit+rss-relay');
        assert.deepStrictEqual(added, ['/en/essays/the-deposit-test/', '/es/ensayos/el-deposito-de-prueba/']);
        assert.ok(r.added.every(a => a.deposit === true));
        const en = page('/en/essays/the-deposit-test/'), es = page('/es/ensayos/el-deposito-de-prueba/');
        assert.ok(en.includes('<h1>The Deposit Test</h1>') && en.includes('<p class="dek">A Subtitle for the Test</p>'), 'English title and the deposit\u2019s own subtitle');
        assert.ok(!en.includes('A social description'), 'never the relay\u2019s description');
        assert.ok(es.includes('<h1>El depósito de prueba</h1>') && es.includes('<p class="dek">Un subtítulo para la prueba</p>'));
        assert.ok(en.includes('another person\u2019s pain') && en.includes('<em>pathos</em>') && !en.includes('scroll hacia abajo'));
        assert.ok(es.includes('Que no deje de temblarte la tuya.') && !es.includes('<strong>El depósito de prueba</strong>'));
        assert.ok(en.includes(`<meta name="gc:source" content="${post.canonical_url}">`));
        assert.ok(page('/en/essays').includes('href="/en/essays/the-deposit-test/"') && page('/es/ensayos').includes('href="/es/ensayos/el-deposito-de-prueba/"'));
      } else {
        assert.deepStrictEqual(added, [], name + ': nothing to publish');
        if (name === 'bad') { assert.strictEqual(r.skipped.length, 1); assert.ok(/depósito gc-sync-deposit-test\.json/.test(r.skipped[0].post) && /huella/.test(r.skipped[0].why)); }
        else assert.deepStrictEqual(r.skipped, []);
      }
    } catch (e) { console.error(`deposit scenario «${name}» FAILED: ${e.message}`); process.exitCode = 1; }
  });
}

if (process.argv[2]) scenario(process.argv[2]);
else {
  unit();
  const names = ['alone', 'wins', 'future', 'onsite', 'bad'];
  Promise.all(names.map(n => new Promise(done => {
    let out = ''; const c = spawn(process.execPath, [__filename, n]);
    c.stdout.on('data', d => out += d); c.stderr.on('data', d => out += d);
    c.on('close', code => done({ n, code, out }));
  }))).then(rs => {
    const failed = rs.filter(r => r.code !== 0);
    for (const f of failed) console.error(`--- ${f.n}\n${f.out}`);
    if (failed.length) process.exit(1);
    console.log('deposit ok');
  });
}
