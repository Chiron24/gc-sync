// Substack refuses every direct request (as it does from GitHub's servers) and the RSS relay
// answers with an old cached copy for the plain feed address. The sync must ask the relay for
// a fresh copy, find the new essay, and say so when only the cached copy could be read.
// Run twice: SCENARIO=fresh (relay can fetch again) and SCENARIO=cache (fresh fetch fails).
const realFetch = global.fetch;
const scenario = process.env.SCENARIO || 'fresh';
const img = 'https://substack-post-media.s3.amazonaws.com/public/images/12afa374-15ae-48eb-815c-b5677db4ca64_1734x907.png';
const body = `<p><em>Para español, scroll hacia abajo.</em></p><div class="captioned-image-container"><figure><img src="${img}" alt="cover"></figure></div>` +
  '<p>' + 'English text of the essay. '.repeat(40) + '</p><hr><p><strong>Un dios, un alma y una máquina</strong></p><p><em>Seguir siendo humanos en la era del erudito sin alma</em></p><p>' + 'Texto en español del ensayo. '.repeat(40) + '</p>';
const fresh = { title: 'A God, a Soul, and a Machine', link: 'https://gilcarrasquero.substack.com/p/a-god-a-soul-and-a-machine', pubDate: '2026-12-20 07:01:29', description: 'Staying Human in the Age of the Soulless Erudite', content: body, enclosure: { link: img } };
const older = { title: 'The Genius of the Place | El genio del lugar', link: 'https://gilcarrasquero.substack.com/p/the-genius-of-the-place-el-genio', pubDate: '2026-12-13 07:00:00', description: 'x', content: '<p>x</p>' };
const json = o => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
const relayCalls = [];
global.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url.startsWith('https://gilcarrasquero.substack.com')) return new Response('blocked', { status: 403 });
  if (url.startsWith('https://api.rss2json.com')) {
    const freshAsked = decodeURIComponent(url).includes('/feed?gcsync=');
    relayCalls.push(freshAsked ? 'fresh' : 'cached');
    if (freshAsked && scenario === 'fresh') return json({ status: 'ok', items: [fresh, older] });
    if (freshAsked) return new Response('rate limited', { status: 429 });
    return json({ status: 'ok', items: [older] });
  }
  if (url.startsWith('https://substack-post-media') || url.startsWith('https://substackcdn.com')) return new Response(Buffer.from('PNGDATA'), { status: 200 });
  if (url.startsWith('https://api.netlify.com')) throw new Error('dry run must not call Netlify: ' + url);
  return realFetch(url, opts);
};
process.env.MODE = 'dry-run';
const path = require('path'), fs = require('fs');
const RUN = path.join(__dirname, 'run-relay-' + scenario); fs.mkdirSync(RUN, { recursive: true }); process.chdir(RUN);
require('../scripts/sync.js');
process.on('exit', () => {
  const r = JSON.parse(fs.readFileSync(path.join(RUN, 'report.json'), 'utf8'));
  const added = (r.added || []).map(a => a.path);
  console.log('RELAY CALLS:', relayCalls.join(', '));
  console.log('REPORT:', JSON.stringify({ source: r.source, stale: r.stale, newestSeen: r.newestSeen, added, skipped: r.skipped, error: r.error }));
  const ok = scenario === 'fresh'
    ? r.source === 'rss-relay' && !r.stale && added.includes('/en/essays/a-god-a-soul-and-a-machine/') && added.includes('/es/ensayos/un-dios-un-alma-y-una-maquina/')
    : r.source === 'rss-relay-cache' && r.stale === true && added.length === 0;
  if (!ok) { console.error('FAIL relay test (' + scenario + ')'); process.exitCode = 1; } else console.log('PASS relay test (' + scenario + ')');
});
