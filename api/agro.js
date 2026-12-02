// Painel do agro da Ternus Investimentos.
// Fontes: B3 (mercado futuro brasileiro, atraso de 15 min), Yahoo Finance (Chicago e Nova York),
// CPTEC/INPE via BrasilAPI (previsão do tempo) e notícias de veículos reconhecidos.

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
async function get(url, ms = 8000, type = 'json') {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': UA, 'Accept': type === 'json' ? 'application/json' : 'application/rss+xml, application/xml, text/xml, */*' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return type === 'json' ? await r.json() : await r.text();
  } finally { clearTimeout(t); }
}

/* ---------- B3: contrato futuro mais próximo ---------- */
const B3 = [
  ['BGI', 'boi', 'R$/@'], ['CCM', 'milho', 'R$/sc'], ['SJC', 'soja', 'US$/sc'], ['ICF', 'cafe', 'US$/sc'], ['ETH', 'etanol', 'R$/m³']
];
async function b3([code, key, unit]) {
  try {
    const j = await get(`https://cotacao.b3.com.br/mds/api/v1/DerivativeQuotation/${code}`);
    const today = new Date().toISOString().slice(0, 10);
    const f = (j.Scty || []).filter(s => s.mkt?.cd === 'FUT' && s.asset?.AsstSummry?.mtrtyCode >= today)
      .sort((a, b) => a.asset.AsstSummry.mtrtyCode.localeCompare(b.asset.AsstSummry.mtrtyCode));
    // o primeiro vencimento com contratos em aberto é o de referência
    const s = f.find(x => (x.asset.AsstSummry.opnCtrcts || 0) > 0) || f[0];
    if (!s) return null;
    const q = s.SctyQtn || {}, prev = q.prvsDayAdjstmntPric ?? null, price = q.curPrc ?? prev;
    if (price == null) return null;
    return { id: 'B3:' + code, key, unit, src: 'B3', contract: s.symb, maturity: s.asset.AsstSummry.mtrtyCode, price, prev,
      change: prev && q.curPrc != null ? +((q.curPrc / prev - 1) * 100).toFixed(2) : null, traded: q.curPrc != null,
      high: q.maxPric ?? null, low: q.minPric ?? null };
  } catch (e) { return null; }
}

/* ---------- Chicago e Nova York (Yahoo), convertidos para R$ ---------- */
// fator: quantas unidades de cotação cabem na unidade brasileira (saca/arroba)
const INTL = [
  ['ZS=F', 'sojaCbot', '¢/bu', 60 / 27.2155, 'sc'], ['ZC=F', 'milhoCbot', '¢/bu', 60 / 25.4012, 'sc'], ['ZW=F', 'trigoCbot', '¢/bu', 60 / 27.2155, 'sc'],
  ['ZR=F', 'arrozCbot', 'US$/cwt', 100 * 50 / 45.3592, 'sc50'], ['KC=F', 'cafeNy', '¢/lb', 132.277, 'sc'], ['SB=F', 'acucarNy', '¢/lb', 110.231, 'sc50'],
  ['CT=F', 'algodaoNy', '¢/lb', 33.0693, '@'], ['LE=F', 'boiCme', '¢/lb', 33.0693, '@'], ['GF=F', 'bezerroCme', '¢/lb', 33.0693, '@'], ['HE=F', 'suinoCme', '¢/lb', 2.20462, 'kg']
];
const YH = { 'User-Agent': 'Mozilla/5.0 (compatible; TernusInvestimentos/1.0)', 'Accept': 'application/json' };
async function yget(url) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
  try { const r = await fetch(url, { signal: ctl.signal, headers: YH }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); } finally { clearTimeout(t); }
}
async function yahoo(sym) {
  let j, err;
  for (const host of ['query1', 'query2']) { try { j = await yget(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=15m`); break; } catch (e) { err = e; } }
  if (!j) throw err;
  const x = j.chart.result[0], m = x.meta, ts = x.timestamp || [], c = x.indicators?.quote?.[0]?.close || [];
  const spark = ts.map((t, i) => [t * 1000, c[i]]).filter(p => typeof p[1] === 'number').map(p => [p[0], +p[1].toFixed(4)]);
  const prev = m.chartPreviousClose ?? m.previousClose ?? null, price = m.regularMarketPrice;
  const now = Date.now() / 1000, per = m.currentTradingPeriod?.regular;
  return { price, prev, change: prev ? +((price / prev - 1) * 100).toFixed(2) : null, spark, time: m.regularMarketTime * 1000, state: per && now >= per.start && now <= per.end ? 'open' : 'closed' };
}
async function intl([sym, key, unit, factor, per], usd) {
  try {
    const y = await yahoo(sym);
    const brl = usd ? (y.price / 100) * factor * usd : null;
    return { id: sym, key, unit, per, src: ['LE=F', 'GF=F', 'HE=F'].includes(sym) ? 'CME' : sym.startsWith('Z') ? 'CBOT' : 'ICE', ...y, brl: brl ? +brl.toFixed(2) : null };
  } catch (e) { return null; }
}

/* ---------- Previsão do tempo: CPTEC/INPE (via BrasilAPI) ---------- */
// Códigos de cidade do CPTEC, buscados por nome na primeira chamada e guardados em memória.
const CITIES = [
  ['Sorriso', 'MT', 5251], ['Rio Verde', 'GO', 4420], ['Dourados', 'MS', 1840], ['Barreiras', 'BA', 781], ['Uberaba', 'MG', 5516], ['Cascavel', 'PR', 1387], ['Passo Fundo', 'RS', 3825], ['Turvo', 'SC', 5502]
];
async function weather([name, uf, id]) {
  try {
    const j = await get(`https://brasilapi.com.br/api/cptec/v1/clima/previsao/${id}/6`, 7000);
    return { city: name, uf, days: (j.clima || []).map(d => ({ date: d.data, cond: d.condicao, desc: d.condicao_desc, min: d.min, max: d.max })) };
  } catch (e) { return { city: name, uf, days: [] }; }
}

/* ---------- Notícias do agro ---------- */
const FEEDS = [
  ['Globo Rural', 'https://globorural.globo.com/rss/globorural'],
  ['g1 Agro', 'https://g1.globo.com/rss/g1/economia/agronegocios/'],
  ['Canal Rural', 'https://www.canalrural.com.br/feed/'],
  ['Agência Brasil', 'https://agenciabrasil.ebc.com.br/rss/economia/feed.xml']
];
const AGRO = /\b(agro|safra|soja|milho|trigo|caf[eé]|boi|arroba|pecu[aá]ri|gado|frigor|carne|leite|a[cç][uú]car|etanol|algod[aã]o|fertiliz|lavoura|plantio|colheit|conab|embrapa|cepea|exporta[cç][aã]o de|chuva|seca|clima|el ni[nñ]o|la ni[nñ]a|rural|produtor|agric|agropecu|fazend|gr[aã]os?|frango|su[ií]n|cana|cooperativ|commodit)/i;
const clean = s => (s || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#039;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const tag = (x, t) => { const m = x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')); return m ? clean(m[1]) : ''; };
async function feed([source, url]) {
  try {
    const xml = await get(url, 7000, 'xml');
    const items = xml.split(/<item[\s>]/i).slice(1).map(x => ({ source, title: tag(x, 'title'), link: tag(x, 'link') || (x.match(/<guid[^>]*>([^<]+)/i) || [])[1], date: Date.parse(tag(x, 'pubDate') || tag(x, 'dc:date')) || null }))
      .filter(i => i.title && i.link && /^https?:/.test(i.link));
    const generalist = source === 'Agência Brasil';
    return { source, ok: true, items: items.filter(i => !generalist || AGRO.test(i.title)).slice(0, 8) };
  } catch (e) { return { source, ok: false, items: [] }; }
}

/* ---------- histórico próprio dos contratos da B3 (Vercel Blob) ---------- */
const BLOB_BASE = 'https://d8nupqpd8ixmz8af.public.blob.vercel-storage.com/agro-hist/';
const prevBizDay = d => { const x = new Date(d + 'T12:00:00Z'); do { x.setUTCDate(x.getUTCDate() - 1); } while ([0, 6].includes(x.getUTCDay())); return x.toISOString().slice(0, 10); };
async function readHist(code) {
  try { const r = await fetch(BLOB_BASE + code + '.json?t=' + Math.floor(Date.now() / 3e5)); if (!r.ok) return {}; return (await r.json()).days || {}; } catch (e) { return {}; }
}
async function saveHist(b3s) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), day = prevBizDay(today);
  const { put } = await import('@vercel/blob');
  await Promise.all(b3s.filter(x => x && x.prev).map(async x => {
    const code = x.id.slice(3), days = await readHist(code);
    if (days[day]) return; // já gravado: no máximo uma gravação por dia
    days[day] = [x.prev, x.contract];
    await put('agro-hist/' + code + '.json', JSON.stringify({ code, days }), { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 60 }).catch(() => {});
  }));
}

module.exports = async (req, res) => {
  const fx = await yahoo('BRL=X').catch(() => null);
  const usd = fx?.price || null;
  const [b3s, ints, wx, news] = await Promise.all([
    Promise.all(B3.map(b3)), Promise.all(INTL.map(i => intl(i, usd))), Promise.all(CITIES.map(weather)), Promise.all(FEEDS.map(feed))
  ]);
  await saveHist(b3s).catch(() => {});
  const week = Date.now() - 7 * 864e5, seen = new Set();
  const items = news.flatMap(f => f.items).filter(i => !i.date || i.date > week).sort((a, b) => (b.date || 0) - (a.date || 0))
    .filter(i => { const k = i.title.toLowerCase().slice(0, 60); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 30);
  res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=600');
  res.status(200).json({ updated: Date.now(), usd, b3: b3s.filter(Boolean), intl: ints.filter(Boolean), weather: wx, news: items, feeds: news.map(f => ({ source: f.source, ok: f.ok, n: f.items.length })) });
};
