// Cotações da Ternus Investimentos. Fontes: Yahoo Finance (moedas, bolsas, Bitcoin, ouro, Brent),
// AwesomeAPI como reserva para moedas, e Banco Central do Brasil (Selic e IPCA 12 meses, séries do SGS).
// Cache de 60 s na Vercel: os visitantes recebem dados recentes sem sobrecarregar as fontes.
const LIST = [
  ['BRL=X', 'USD', 'fx'], ['EURBRL=X', 'EUR', 'fx'], ['GBPBRL=X', 'GBP', 'fx'],
  ['^BVSP', 'Ibovespa', 'index'], ['^GSPC', 'S&P 500', 'index'], ['^IXIC', 'Nasdaq', 'index'], ['^DJI', 'Dow Jones', 'index'],
  ['^FTSE', 'FTSE 100', 'index'], ['^GDAXI', 'DAX', 'index'], ['^N225', 'Nikkei 225', 'index'],
  ['BTC-USD', 'Bitcoin', 'crypto'], ['GC=F', 'Ouro', 'commodity'], ['BZ=F', 'Brent', 'commodity']
];
// Séries do Banco Central: 432 = meta Selic (% a.a.); 13522 = IPCA acumulado em 12 meses (%).
const BCB = [['SELIC', 432], ['IPCA12', 13522]];
async function bcb([id, serie]) {
  try {
    // A série da Selic traz datas futuras (a meta vale até a próxima reunião): usamos só até hoje.
    const j = (await getJSON(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.${serie}/dados/ultimos/20?formato=json`, 7000))
      .filter(d => { const [dd, mm, yy] = d.data.split('/'); return new Date(`${yy}-${mm}-${dd}T00:00:00-03:00`) <= new Date(); });
    if (!j.length) return null;
    const last = j[j.length - 1], prev = j.length > 1 ? j[j.length - 2] : null;
    const v = Number(String(last.valor).replace(',', '.')), pv = prev ? Number(String(prev.valor).replace(',', '.')) : null;
    if (!isFinite(v)) return null;
    return { id, name: id, kind: 'macro', price: v, prev: pv, delta: pv != null ? +(v - pv).toFixed(2) : null, date: last.data, spark: [] };
  } catch (e) { return null; }
}
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; TernusInvestimentos/1.0)', 'Accept': 'application/json' };
async function getJSON(url, ms = 6000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { headers: UA, signal: c.signal }); if (!r.ok) throw new Error(String(r.status)); return await r.json(); }
  finally { clearTimeout(t); }
}
async function yahoo([sym, name, kind]) {
  for (const host of ['query1', 'query2']) {
    try {
      const j = await getJSON(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=5m`);
      const r = j.chart.result[0], m = r.meta;
      const price = m.regularMarketPrice, prev = m.chartPreviousClose ?? m.previousClose;
      if (typeof price !== 'number') throw new Error('sem preço');
      // Pontos do dia com horário: [tempo em ms, valor]. No máximo 90 pontos.
      const ts = r.timestamp || [], cl = r.indicators?.quote?.[0]?.close || [];
      let pts = ts.map((t, i) => [t * 1000, cl[i]]).filter(p => typeof p[1] === 'number');
      if (pts.length > 90) { const step = pts.length / 90; pts = Array.from({ length: 90 }, (_, i) => pts[Math.floor(i * step)]).concat([pts[pts.length - 1]]); }
      const now = Date.now() / 1000, reg = m.currentTradingPeriod?.regular;
      return { id: sym, name, kind, price, prev, change: prev ? (price / prev - 1) * 100 : null, time: m.regularMarketTime * 1000,
        state: reg ? (now >= reg.start && now <= reg.end ? 'open' : 'closed') : null,
        high: m.regularMarketDayHigh ?? null, low: m.regularMarketDayLow ?? null,
        spark: pts.map(p => [p[0], +p[1].toFixed(4)]) };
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
  const [got, macro] = await Promise.all([Promise.all(LIST.map(yahoo)), Promise.all(BCB.map(bcb))]);
  const missingFx = LIST.some((l, i) => l[2] === 'fx' && !got[i]);
  const backup = missingFx ? await awesome() : {};
  const items = LIST.map((l, i) => got[i] || (backup[l[1]] ? { id: l[0], name: l[1], kind: 'fx', ...backup[l[1]], spark: [] } : null)).filter(Boolean).concat(macro.filter(Boolean));
  res.setHeader('Cache-Control', items.length ? 's-maxage=60, stale-while-revalidate=300' : 'no-store');
  res.status(items.length ? 200 : 502).json({ updated: Date.now(), items });
};
