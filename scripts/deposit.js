#!/usr/bin/env node
/*
 * Direct deposit, step by step. What it is and why: lib/deposit.js and the README («Depósito directo»).
 *
 *   node scripts/deposit.js make --en EN.md --es ES.md --slug <slug> --date <ISO> --cover <S3 url> --alt "<alt text>"
 *                                [--note "…"] [--no-body-image] [--straight] [--out inbox/<slug>.json]
 *       builds inbox/<slug>.json from the package's two .md files
 *   node scripts/deposit.js snippet <slug>
 *       prints the code to run in a browser on the Substack publication; it returns the published post's fingerprint
 *   node scripts/deposit.js check <slug> '<json>' | @file [--adopt]
 *       compares the deposit with what the snippet returned; marks the deposit as verified when they match
 *       (--adopt takes the exact publication time from Substack)
 *   node scripts/deposit.js show <slug>
 *       the deposit's blocks, one per line
 */
'use strict';
const fs = require('fs');
const path = require('path');
const D = require('../lib/deposit.js');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const cmd = args.shift();
const flags = {}, pos = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (!a.startsWith('--')) { pos.push(a); continue; }
  const k = a.slice(2);
  if (['no-body-image', 'straight', 'adopt'].includes(k)) flags[k] = true; else flags[k] = args[++i];
}
const die = m => { console.error(m); process.exit(1); };
const fileOf = slug => path.join(ROOT, 'inbox', slug + '.json');
const load = slug => { const f = fileOf(slug); if (!fs.existsSync(f)) die('No hay depósito ' + path.relative(ROOT, f)); return JSON.parse(fs.readFileSync(f, 'utf8')); };
const save = (f, post) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(post, null, 2) + '\n'); };
const count = (s, re) => (s.match(re) || []).length;

try {
  if (cmd === 'make') {
    for (const k of ['en', 'es', 'slug', 'date']) if (!flags[k]) die(`Falta --${k}`);
    const r = D.buildPost({
      en: fs.readFileSync(flags.en, 'utf8'), es: fs.readFileSync(flags.es, 'utf8'), slug: flags.slug, date: flags.date,
      cover: flags.cover, alt: flags.alt, note: flags.note, bodyImage: !flags['no-body-image'], straight: !!flags.straight,
    });
    const out = flags.out ? path.resolve(flags.out) : fileOf(flags.slug);
    save(out, r.post);
    const b = r.post.body_html;
    console.log(`Depósito: ${path.relative(ROOT, out)}`);
    console.log(`  EN  «${r.en.title}» — «${r.en.subtitle}» · ${r.en.paras.length} párrafos`);
    console.log(`  ES  «${r.es.title}» — «${r.es.subtitle}» · ${r.es.paras.length} párrafos`);
    console.log(`  Fecha ${r.post.post_date} · portada ${D.s3name(r.post.cover_image) || '(sin imagen)'}`);
    console.log(`  ${r.fingerprint.n} bloques · ${count(b, /<em>/g)} cursivas · ${count(b, /<strong>/g)} negritas · ${count(b, /<a /g)} enlaces`);
    console.log(`  Huella: ${r.fingerprint.sha}`);
    const straight = count(b.replace(/<[^>]+>/g, ''), /['"]/g);
    if (straight) console.log(`  Aviso: quedan ${straight} comillas o apóstrofos rectos en el texto; la comprobación dirá si Substack los publicó así.`);
    console.log(`Siguiente paso: node scripts/deposit.js snippet ${flags.slug}`);
  } else if (cmd === 'snippet') {
    if (!pos[0]) die('Falta el slug');
    console.log(D.browserSnippet(pos[0]));
  } else if (cmd === 'check') {
    if (!pos[0] || !pos[1]) die('Uso: check <slug> <json | @archivo> [--adopt]');
    const post = load(pos[0]);
    const pub = JSON.parse(pos[1].startsWith('@') ? fs.readFileSync(pos[1].slice(1), 'utf8') : pos[1]);
    const r = D.compare(post, pub);
    r.lines.forEach(l => console.log(l));
    let ok = r.ok;
    if (flags.adopt && r.text && Object.keys(r.adopt).length) { Object.assign(post, r.adopt); console.log('  adoptado de Substack: ' + Object.keys(r.adopt).join(', ')); }
    else if (Object.keys(r.adopt).length) ok = false;
    if (ok) {
      post._deposit = { ...(post._deposit || {}), fingerprint: r.fingerprint.sha, blocks: r.fingerprint.n, verified: { at: new Date().toISOString(), against: 'substack', published_fingerprint: pub.sha } };
      save(fileOf(pos[0]), post);
      console.log('VERIFICADO: el depósito dice lo mismo que el post publicado.');
    } else { console.log('NO COINCIDE: no publiques este depósito hasta resolverlo.'); process.exit(1); }
  } else if (cmd === 'show') {
    if (!pos[0]) die('Falta el slug');
    D.fingerprint(load(pos[0]).body_html).blocks.forEach((b, i) => console.log(String(i + 1).padStart(3) + '  ' + b));
  } else die('Uso: deposit.js make | snippet | check | show   (ver la cabecera del archivo)');
} catch (e) { die('Error: ' + e.message); }
