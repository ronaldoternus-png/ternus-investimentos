// Cotações da Ternus Investimentos. Fontes: Yahoo Finance (moedas, bolsas, Bitcoin, ouro, Brent, Treasury, VIX, DXY, IFIX),
// AwesomeAPI como reserva para moedas, e Banco Central do Brasil (Selic e IPCA 12 meses, séries do SGS).
// Cache de 60 s na Vercel: os visitantes recebem dados recentes sem sobrecarregar as fontes.
const LIST = [
  ['BRL=X', 'USD', 'fx'], ['EURBRL=X', 'EUR', 'fx'], ['GBPBRL=X', 'GBP', 'fx'],
  ['^BVSP', 'Ibovespa', 'index'], ['^GSPC', 'S&P 500', 'index'], ['^IXIC', 'Nasdaq', 'index'], ['^DJI', 'Dow Jones', 'index'],
  ['^FTSE', 'FTSE 100', 'index'], ['^GDAXI', 'DAX', 'index'], ['^N225', 'Nikkei 225', 'index'],
  ['BTC-USD', 'Bitcoin', 'crypto'], ['GC=F', 'Ouro', 'commodity'], ['BZ=F', 'Brent', 'commodity'],
  // Termômetros globais e fundos imobiliários
  ['^TNX', 'US 10Y', 'rate'], ['^VIX', 'VIX', 'gauge'], ['DX-Y.NYB', 'DXY', 'gauge'], ['IFIX.SA', 'IFIX', 'gauge']
];
// Séries do Banco Central: 432 = meta Selic (% a.a.); 13522 = IPCA acumulado em 12 meses (%).
// 4389 = CDI anualizado (base 252). 189 = IGP-M mensal; 192 = INCC mensal (somamos 12 meses compostos).
const BCB = [['SELIC', 432], ['IPCA12', 13522], ['CDI', 4389]];
const BCB12 = [['IGPM12', 189], ['INCC12', 192]];
async function bcb12([id, serie]) {
  try {
    const j = await getJSON(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.${serie}/dados/ultimos/13?formato=json`, 7000);
    const v = j.map(d => Number(String(d.valor).replace(',', '.')));
    if (v.length < 13 || v.some(x => !isFinite(x))) return null;
    const acc = a => (a.reduce((p, x) => p * (1 + x / 100), 1) - 1) * 100;
    const now = +acc(v.slice(1)).toFixed(2), before = +acc(v.slice(0, 12)).toFixed(2);
    return { id, name: id, kind: 'macro', price: now, prev: before, delta: +(now - before).toFixed(2), month: v[v.length - 1], date: j[j.length - 1].data, spark: [] };
  } catch (e) { return null; }
}
// Boletim Focus (Banco Central): mediana das projeções para o ano corrente e o seguinte.
async function focus() {
  try {
    const y = new Date().getFullYear(), base = 'https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/';
    const f = encodeURIComponent(`(Indicador eq 'Selic' or Indicador eq 'IPCA' or Indicador eq 'Câmbio') and (DataReferencia eq '${y}' or DataReferencia eq '${y + 1}') and baseCalculo eq 0`);
    const [a, b] = await Promise.all([
      getJSON(`${base}ExpectativasMercadoAnuais?$top=60&$format=json&$orderby=Data%20desc&$select=Indicador,Data,DataReferencia,Mediana&$filter=${f}`, 7000),
      getJSON(`${base}ExpectativasMercadoInflacao12Meses?$top=1&$format=json&$orderby=Data%20desc&$select=Data,Mediana&$filter=${encodeURIComponent("Indicador eq 'IPCA' and Suavizada eq 'S' and baseCalculo eq 0")}`, 7000)
    ]);
    const out = { date: null, years: [y, y + 1], selic: {}, ipca: {}, fx: {}, ipca12: b.value?.[0]?.Mediana ?? null };
    const key = { 'Selic': 'selic', 'IPCA': 'ipca', 'Câmbio': 'fx' };
    for (const r of a.value || []) { const k = key[r.Indicador]; if (k && out[k][r.DataReferencia] == null) { out[k][r.DataReferencia] = r.Mediana; out.date = out.date || r.Data; } }
    return out;
  } catch (e) { return null; }
}
// Calendário oficial do Copom (Banco Central). A decisão sai no 2º dia, após as 18h30.
const COPOM = [['2026-12-08', '2026-12-09'], ['2027-01-26', '2027-01-27'], ['2027-03-16', '2027-03-17'], ['2027-04-27', '2027-04-28'], ['2027-06-15', '2027-06-16'],
  ['2027-08-03', '2027-08-04'], ['2027-09-21', '2027-09-22'], ['2027-10-26', '2027-10-27'], ['2027-12-07', '2027-12-08']];
const nextCopom = () => { const now = Date.now(); const m = COPOM.find(([, d2]) => new Date(d2 + 'T21:30:00-03:00').getTime() > now); return m ? { d1: m[0], d2: m[1] } : null; };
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
  const [got, macro, macro12, fc] = await Promise.all([Promise.all(LIST.map(yahoo)), Promise.all(BCB.map(bcb)), Promise.all(BCB12.map(bcb12)), focus()]);
  const missingFx = LIST.some((l, i) => l[2] === 'fx' && !got[i]);
  const backup = missingFx ? await awesome() : {};
  const items = LIST.map((l, i) => got[i] || (backup[l[1]] ? { id: l[0], name: l[1], kind: 'fx', ...backup[l[1]], spark: [] } : null)).filter(Boolean).concat(macro.filter(Boolean), macro12.filter(Boolean));
  res.setHeader('Cache-Control', items.length ? 's-maxage=60, stale-while-revalidate=300' : 'no-store');
  res.status(items.length ? 200 : 502).json({ updated: Date.now(), items, focus: fc, copom: nextCopom() });
};
