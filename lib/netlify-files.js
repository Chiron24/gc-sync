'use strict';
// Every file of a Netlify deploy. The files endpoint returns at most 100 per page, so
// walk the pages until one comes back empty (or repeats itself).
module.exports = async function allFiles(netlify, deployId) {
  const seen = new Map();
  for (let page = 1; page <= 500; page++) {
    const batch = await netlify(`/deploys/${deployId}/files?per_page=100&page=${page}`);
    if (!Array.isArray(batch) || !batch.length) break;
    let fresh = 0;
    for (const f of batch) if (!seen.has(f.id)) { seen.set(f.id, f); fresh++; }
    if (!fresh) break;
  }
  return [...seen.values()];
};
