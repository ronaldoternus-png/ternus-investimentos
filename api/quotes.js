// Cotações da Ternus Investimentos. Fonte: Yahoo Finance (moedas e bolsas), com a AwesomeAPI como reserva para moedas.
// Cache de 60 s na Vercel: os visitantes recebem dados recentes sem sobrecarregar as fontes.
const LIST = [
  ['BRL=X', 'USD', 'fx'], ['EURBRL=X', 'EUR', 'fx'], ['GBPBRL=X', 'GBP', 'fx'],
  ['^BVSP', 'Ibovespa', 'index'], ['^GSPC', 'S&P 500', 'index'], ['^IXIC', 'Nasdaq', 'index'], ['^DJI', 'Dow Jones', 'index'],
  ['^FTSE', 'FTSE 100', 'index'], ['^GDAXI', 'DAX', 'index'], ['^N225', 'Nikkei 225', 'index']
];
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; TernusInvestimentos/1.0)', 'Accept': 'application/json' };
async function getJSON(url, ms = 6000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { headers: UA, signal: c.signal }); if (!r.ok) throw new Error(String(r.status)); return await r.json(); }
  finally { clearTimeout(t); }
}
async function yahoo([sym, name, kind]) {
  for (const host of ['query1', 'query2']) {
    try {
      const j = await getJSON(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=15m`);
      const r = j.chart.result[0], m = r.meta;
      const price = m.regularMarketPrice, prev = m.chartPreviousClose ?? m.previousClose;
      if (typeof price !== 'number') throw new Error('sem preço');
      const closes = (r.indicators?.quote?.[0]?.close || []).filter(v => typeof v === 'number');
      const step = Math.max(1, Math.ceil(closes.length / 40));
      return { id: sym, name, kind, price, prev, change: prev ? (price / prev - 1) * 100 : null, time: m.regularMarketTime * 1000,
        state: m.currentTradingPeriod ? (Date.now() / 1000 >= m.currentTradingPeriod.regular.start && Date.now() / 1000 <= m.currentTradingPeriod.regular.end ? 'open' : 'closed') : null,
        spark: closes.filter((_, i) => i % step === 0 || i === closes.length - 1).map(v => +v.toFixed(4)) };
    } catch (e) { /* tenta o outro servidor */ }
  }
  return null;
}
async function awesome() {
  try {
    const j = await getJSON('https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL,GBP-BRL');
    return Object.fromEntries(['USD', 'EUR', 'GBP'].filter(k => j[k + 'BRL']).map(k => [k, { price: Number(j[k + 'BRL'].bid), change: Number(j[k + 'BRL'].pctChange), time: Number(j[k + 'BRL'].timestamp) * 1000 }]));
  } catch (e) { return {}; }
}
module.exports = async (req, res) => {
  const got = await Promise.all(LIST.map(yahoo));
  const missingFx = LIST.some((l, i) => l[2] === 'fx' && !got[i]);
  const backup = missingFx ? await awesome() : {};
  const items = LIST.map((l, i) => got[i] || (backup[l[1]] ? { id: l[0], name: l[1], kind: 'fx', ...backup[l[1]], spark: [] } : null)).filter(Boolean);
  res.setHeader('Cache-Control', items.length ? 's-maxage=60, stale-while-revalidate=300' : 'no-store');
  res.status(items.length ? 200 : 502).json({ updated: Date.now(), items });
};
