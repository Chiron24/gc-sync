#!/usr/bin/env node
// Solo lectura: lista los últimos deploys de Netlify de las dos webs. No cambia nada.
'use strict';
const API = 'https://api.netlify.com/api/v1';
const TOKEN = process.env.NETLIFY_AUTH_TOKEN;
const DOMAINS = ['gilcarrasquero.com', 'thereligionofgenius.com'];
async function get(p) {
  const r = await fetch(API + p, { headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'gc-sync-deploys' } });
  if (!r.ok) throw new Error(`GET ${p} -> ${r.status}`);
  return r.json();
}
(async () => {
  const sites = await get('/sites?filter=all&per_page=100');
  for (const dom of DOMAINS) {
    const s = sites.find(s => s.custom_domain === dom || (s.domain_aliases || []).some(d => d === dom || d === 'www.' + dom));
    if (!s) { console.log(`\n### ${dom}: NO está en esta cuenta de Netlify`); continue; }
    console.log(`\n### ${dom} (sitio ${s.name}) · publicado ahora: ${s.published_deploy && s.published_deploy.id} · repo enlazado: ${(s.build_settings && s.build_settings.repo_url) || 'ninguno'}`);
    const ds = await get(`/sites/${s.id}/deploys?per_page=12`);
    for (const d of ds) console.log([d.created_at, d.published_at || '-', d.state, d.id, d.context || '', d.branch || '', (d.title || '').slice(0, 120)].join(' | '));
  }
})().catch(e => { console.error('FALLÓ:', e.message); process.exit(1); });
