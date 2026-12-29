// Free public lookups for any product: Wikipedia for what it is, iFixit for real teardown guides
// of the exact model. Both are free APIs that browsers can call directly. If either is unreachable,
// the user still gets plain links to search them.

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function getJSON(url, ms = 8000) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try { const r = await fetch(url, { signal: ac.signal }); if (!r.ok) throw new Error(r.status); return await r.json(); }
  finally { clearTimeout(t); }
}

export async function lookup(q) {
  const enc = encodeURIComponent(q.trim());
  const out = { q, wiki: null, guides: [], links: { ifixit: `https://www.ifixit.com/Search?query=${enc}`, wiki: `https://en.wikipedia.org/w/index.php?search=${enc}` }, failed: 0 };
  await Promise.allSettled([
    (async () => {
      const s = await getJSON(`https://en.wikipedia.org/w/rest.php/v1/search/page?q=${enc}&limit=1`);
      const key = s.pages?.[0]?.key;
      if (!key) return;
      const p = await getJSON(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(key)}`);
      out.wiki = { title: p.title, text: p.extract, url: p.content_urls?.mobile?.page || p.content_urls?.desktop?.page };
    })().catch(() => out.failed++),
    (async () => {
      const j = await getJSON(`https://www.ifixit.com/api/2.0/search/${enc}?filter=guide&limit=6`);
      out.guides = (j.results || []).filter(g => g.url).map(g => ({ title: g.title, url: g.url, img: g.image?.thumbnail || g.image?.mini || '' }));
    })().catch(() => out.failed++),
  ]);
  return out;
}

export function render(r) {
  const httpsOnly = u => /^https:\/\//.test(u || '') ? u : '';
  const guides = r.guides.map(g => `<a class="guide" href="${esc(httpsOnly(g.url))}" target="_blank" rel="noopener">${g.img ? `<img src="${esc(httpsOnly(g.img))}" alt="" loading="lazy">` : ''}<span>${esc(g.title)}</span></a>`).join('');
  return `${r.wiki ? `<p><b>${esc(r.wiki.title)}</b> ${esc(r.wiki.text)}</p>` : ''}
    ${guides ? `<b>Real teardowns of this exact product</b><div class="guides">${guides}</div>` : ''}
    ${!r.wiki && !r.guides.length ? `<p>${r.failed ? 'The lookup could not reach the internet.' : 'Nothing found for that name.'}</p>` : ''}
    <p class="links"><a href="${esc(r.links.ifixit)}" target="_blank" rel="noopener">Search iFixit teardowns</a> · <a href="${esc(r.links.wiki)}" target="_blank" rel="noopener">Search Wikipedia</a></p>`;
}
