/*
 * Direct deposit — an essay handed to gc-sync as a file, built from the same package Gil publishes
 * from (his English and Spanish .md files), instead of being read back from Substack.
 *
 * Why it exists: Substack turns away requests that come from servers (GitHub's included). Reading
 * the essay back then depends on an outside relay that can serve an old copy for hours, and that
 * only knows the post's social description, not its subtitle. A deposit depends on nobody.
 *
 * A deposit is inbox/<slug>.json with the fields of a Substack post (slug, title, subtitle,
 * post_date, canonical_url, cover_image, body_html). scripts/sync.js reads it as if Substack had
 * answered, so the pages come out exactly as they always do.
 *
 * The fingerprint is how we know the deposit says what the published post says. canonBlocks()
 * reduces a body to its blocks — text, italics, bold, links, the separator, the images — and the
 * very same function runs here and in a browser on the post as published. Equal fingerprints mean
 * the same words in the same order with the same marks.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseHTML } = require('linkedom');

const SUBSTACK = 'https://gilcarrasquero.substack.com';
const NOTE = 'Para español, scroll hacia abajo.';
const S3 = /^https:\/\/substack-post-media\.s3\.amazonaws\.com\/public\/images\/[A-Za-z0-9_.-]+$/;

// ---------------------------------------------------------------- canonical blocks
// Self-contained on purpose (no outside names, plain DOM calls): browserSnippet() sends this
// function's own source to the browser, so both sides run identical code.
function canonBlocks(root) {
  var I0 = '{i}', I1 = '{/i}', B0 = '{b}', B1 = '{/b}';
  function inline(node) {
    var out = '', c, tag;
    for (c = node.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) { out += c.nodeValue; continue; }
      if (c.nodeType !== 1) continue;
      tag = c.tagName.toUpperCase();
      if (tag === 'EM' || tag === 'I') out += I0 + inline(c) + I1;
      else if (tag === 'STRONG' || tag === 'B') out += B0 + inline(c) + B1;
      else if (tag === 'A') out += '[' + inline(c) + '](' + (c.getAttribute('href') || '') + ')';
      else if (tag === 'BR') out += ' ';
      else if (tag === 'P' || tag === 'LI' || tag === 'DIV') out += inline(c) + ' ';
      else out += inline(c);
    }
    return out;
  }
  function tidy(s) { return s.split(I1 + I0).join('').split(B1 + B0).join('').replace(/\s+/g, ' ').trim(); }
  var blocks = [], el, img, cap, src, m, text;
  for (el = root.firstElementChild; el; el = el.nextElementSibling) {
    img = el.tagName.toUpperCase() === 'IMG' ? el : el.querySelector('img');
    if (img) {
      src = (img.getAttribute('data-attrs') || '') + ' ' + (img.getAttribute('src') || '');
      m = src.match(/substack-post-media\.s3\.amazonaws\.com(?:%2F|\/)public(?:%2F|\/)images(?:%2F|\/)([A-Za-z0-9_.-]+)/i);
      cap = el.querySelector('figcaption');
      text = cap ? tidy(inline(cap)) : '';
      blocks.push('[img ' + (m ? m[1] : '?') + ' | ' + tidy(img.getAttribute('alt') || '') + ']' + (text ? ' ' + text : ''));
      continue;
    }
    text = tidy(inline(el));
    if (!text) { if (el.tagName.toUpperCase() === 'HR' || el.querySelector('hr')) blocks.push('[hr]'); continue; }
    blocks.push(el.tagName.toLowerCase() + ': ' + text);
  }
  return blocks;
}

const sha256 = s => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');

function fingerprint(bodyHtml) {
  const { document } = parseHTML('<!doctype html><html><body><div id="r">' + String(bodyHtml || '') + '</div></body></html>');
  const blocks = canonBlocks(document.getElementById('r'));
  return { n: blocks.length, sha: sha256(blocks.join('\n')), hashes: blocks.map(b => sha256(b).slice(0, 8)), blocks };
}

// Code to run in a browser on gilcarrasquero.substack.com (any page of the publication). It reads
// the published post through the site's own address and returns its fingerprint and header fields.
function browserSnippet(slug) {
  return `(async () => {
  ${canonBlocks.toString()}
  const j = await (await fetch('/api/v1/posts/${slug}')).json();
  const root = new DOMParser().parseFromString('<div id="r">' + (j.body_html || '') + '</div>', 'text/html').getElementById('r');
  const blocks = canonBlocks(root);
  const sha = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
  const hashes = []; for (const b of blocks) hashes.push((await sha(b)).slice(0, 8));
  return JSON.stringify({ slug: j.slug, title: j.title, subtitle: j.subtitle, post_date: j.post_date, canonical_url: j.canonical_url, cover_image: j.cover_image, audience: j.audience, type: j.type, n: blocks.length, sha: await sha(blocks.join('\\n')), hashes: hashes.join(' ') });
})()`;
}

// ---------------------------------------------------------------- from the package to a post
const escT = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escA = s => escT(s).replace(/"/g, '&quot;');

// The package's Markdown is deliberately small: paragraphs, *italics*, **bold**, [links](https://…).
// Anything else stops the deposit instead of being guessed at.
function inlineMd(s, where) {
  let h = escT(s);
  h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, t, u) => `<a href="${u.replace(/"/g, '&quot;')}">${t}</a>`);
  h = h.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>');
  if (h.includes('*')) throw new Error(`${where}: asterisco suelto (¿una cursiva sin cerrar?)`);
  return h;
}

// A package file: «# Title», the subtitle in italics, the byline, then the essay.
function parseMd(md, label) {
  const blocks = String(md || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/).map(b => b.trim()).filter(Boolean);
  const [h, sub, by] = blocks;
  if (!/^#\s+\S/.test(h || '')) throw new Error(`${label}: la primera línea debe ser «# Título»`);
  const mSub = /^\*([^*]+)\*$/.exec(sub || '');
  if (!mSub) throw new Error(`${label}: la segunda línea debe ser el subtítulo en cursiva (*…*)`);
  if (!by || by.length > 80 || /\n/.test(by) || /[.!?…]$/.test(by)) throw new Error(`${label}: la tercera línea debe ser la firma`);
  const paras = blocks.slice(3).map(b => b.replace(/\s*\n\s*/g, ' '));
  if (!paras.length) throw new Error(`${label}: no hay texto después de la firma`);
  return { title: h.replace(/^#\s+/, '').trim(), subtitle: mSub[1].trim(), byline: by, paras };
}

/**
 * Builds the post exactly as Gil publishes it on Substack: the note, the header image, the English
 * essay, one separator, the Spanish title in bold, the Spanish subtitle in italics, the Spanish essay.
 * @param o {en, es: package .md texts; slug; date: publication time (ISO); cover: the header image's
 *           address on substack-post-media.s3.amazonaws.com; alt; note?; bodyImage?: false to keep
 *           the header image out of the text; straight?: true to leave apostrophes as typed}
 */
function buildPost(o) {
  const en = parseMd(o.en, 'EN'), es = parseMd(o.es, 'ES');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(o.slug || '')) throw new Error('slug: debe ser el de la dirección del post en Substack');
  const when = new Date(o.date);
  if (!o.date || isNaN(when)) throw new Error('date: falta la fecha de publicación (ISO, p. ej. 2026-12-20T07:00:00Z)');
  if (o.cover && !S3.test(o.cover)) throw new Error('cover: debe ser la dirección de la imagen en substack-post-media.s3.amazonaws.com');
  // Substack's editor turns the apostrophes of pasted text into typographic ones; so do we, by default.
  const typo = s => o.straight ? s : s.replace(/(?<=[\p{L}\p{N}])'/gu, '\u2019');
  const figure = (url, alt) => `<div class="captioned-image-container"><figure><img src="${url}" alt="${escA(alt || '')}"></figure></div>`;
  const block = (s, where) => {
    if (/^(?:-{3,}|\*{3,})$/.test(s)) return '<div><hr></div>';
    const im = /^!\[([^\]]*)\]\((\S+)\)$/.exec(s);
    if (im) { if (!S3.test(im[2])) throw new Error(`${where}: la imagen debe estar en substack-post-media.s3.amazonaws.com`); return figure(im[2], im[1]); }
    if (/^(?:#|>|[-+*]\s|\d+\.\s)/.test(s)) throw new Error(`${where}: encabezados, citas y listas no están previstos en el depósito («${s.slice(0, 40)}…»)`);
    return '<p>' + inlineMd(typo(s), where) + '</p>';
  };
  const parts = ['<p><em>' + escT(o.note || NOTE) + '</em></p>'];
  if (o.cover && o.bodyImage !== false) parts.push(figure(o.cover, o.alt));
  en.paras.forEach((s, i) => parts.push(block(s, `EN, párrafo ${i + 1}`)));
  parts.push('<div><hr></div>');
  parts.push('<p><strong>' + escT(typo(es.title)) + '</strong></p>');
  parts.push('<p><em>' + escT(typo(es.subtitle)) + '</em></p>');
  es.paras.forEach((s, i) => parts.push(block(s, `ES, párrafo ${i + 1}`)));
  const post = {
    slug: o.slug, title: en.title, subtitle: en.subtitle, post_date: when.toISOString(),
    canonical_url: `${SUBSTACK}/p/${o.slug}`, cover_image: o.cover || null, audience: 'everyone', type: 'newsletter',
    body_html: parts.join(''),
  };
  const fp = fingerprint(post.body_html);
  post._deposit = { made: new Date().toISOString(), fingerprint: fp.sha, blocks: fp.n, verified: null };
  return { post, en, es, fingerprint: fp };
}

// ---------------------------------------------------------------- deposit against the published post
const s3name = u => { const m = String(u || '').match(/substack-post-media\.s3\.amazonaws\.com(?:%2F|\/)public(?:%2F|\/)images(?:%2F|\/)([A-Za-z0-9_.-]+)/i); return m ? m[1] : null; };
const canonUrl = u => String(u || '').replace(/[?#].*$/, '').replace(/\/$/, '');

/** @param pub what browserSnippet() returned. @returns {ok, text, lines, adopt} */
function compare(post, pub) {
  const fp = fingerprint(post.body_html);
  const lines = [], adopt = {};
  const text = fp.sha === pub.sha && fp.n === pub.n;
  if (text) lines.push(`✓ texto: ${fp.n} bloques idénticos a lo publicado (huella ${fp.sha.slice(0, 12)}…)`);
  else {
    lines.push(`✗ texto: el depósito tiene ${fp.n} bloques (huella ${fp.sha.slice(0, 12)}…) y lo publicado ${pub.n} (${String(pub.sha).slice(0, 12)}…)`);
    const theirs = String(pub.hashes || '').split(/\s+/).filter(Boolean);
    if (theirs.length) {
      const max = Math.max(theirs.length, fp.hashes.length); let shown = 0;
      for (let i = 0; i < max && shown < 8; i++) if (theirs[i] !== fp.hashes[i]) { lines.push(`    bloque ${i + 1}: ${fp.blocks[i] === undefined ? '(no está en el depósito)' : '«' + fp.blocks[i].slice(0, 90) + '…»'}`); shown++; }
    }
  }
  let meta = true;
  const field = (name, mine, theirs, same, adoptable) => {
    if (same) return lines.push(`✓ ${name}`);
    if (adoptable) { adopt[adoptable] = theirs; return lines.push(`· ${name}: en el depósito «${mine}», publicado «${theirs}» (se puede adoptar)`); }
    meta = false; lines.push(`✗ ${name}: en el depósito «${mine}», publicado «${theirs}»`);
  };
  field('título', post.title, pub.title, String(post.title).trim() === String(pub.title || '').trim());
  field('subtítulo', post.subtitle, pub.subtitle, String(post.subtitle || '').trim() === String(pub.subtitle || '').trim());
  field('dirección', post.canonical_url, pub.canonical_url, canonUrl(post.canonical_url) === canonUrl(pub.canonical_url));
  field('fecha', post.post_date, pub.post_date, new Date(post.post_date).getTime() === new Date(pub.post_date).getTime(), 'post_date');
  field('imagen de portada', s3name(post.cover_image), s3name(pub.cover_image), s3name(post.cover_image) === s3name(pub.cover_image));
  if (pub.audience && pub.audience !== 'everyone') { meta = false; lines.push(`✗ el post no es público (${pub.audience})`); }
  if (pub.type && pub.type !== 'newsletter') { meta = false; lines.push(`✗ el post no es un ensayo (${pub.type})`); }
  return { ok: text && meta, text, lines, adopt, fingerprint: fp };
}

// ---------------------------------------------------------------- the inbox, as scripts/sync.js reads it
function readInbox(dir) {
  const list = [], bad = [];
  if (!dir || !fs.existsSync(dir)) return { list, bad };
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      for (const k of ['slug', 'title', 'post_date', 'body_html']) if (!p[k] || typeof p[k] !== 'string') throw new Error(`falta «${k}»`);
      if (isNaN(new Date(p.post_date))) throw new Error('post_date no es una fecha');
      const meta = p._deposit || {};
      if (meta.fingerprint && fingerprint(p.body_html).sha !== meta.fingerprint) throw new Error('el texto cambió después de calcular su huella; hay que volver a crear el depósito');
      p.canonical_url = p.canonical_url || `${SUBSTACK}/p/${p.slug}`;
      p.audience = p.audience || 'everyone';
      p.type = p.type || 'newsletter';
      p._file = f;
      list.push(p);
    } catch (e) { bad.push({ file: f, why: e.message }); }
  }
  return { list, bad };
}

module.exports = { canonBlocks, fingerprint, browserSnippet, parseMd, buildPost, compare, readInbox, s3name, NOTE };
