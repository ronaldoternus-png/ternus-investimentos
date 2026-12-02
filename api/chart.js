// Histórico para o gráfico detalhado da página de indicadores.
// Só aceita os indicadores do painel. Fontes: Yahoo Finance e Banco Central do Brasil (Selic, IPCA, CDI, IGP-M, INCC).
const YAHOO = new Set(['BRL=X', 'EURBRL=X', 'GBPBRL=X', '^BVSP', '^GSPC', '^IXIC', '^DJI', '^FTSE', '^GDAXI', '^N225', 'BTC-USD', 'GC=F', 'BZ=F', '^TNX', '^VIX', 'DX-Y.NYB', 'IFIX.SA', 'ZS=F', 'ZC=F', 'ZW=F', 'KC=F', 'SB=F', 'CT=F', 'LE=F', 'ZR=F', 'GF=F', 'HE=F']);
const BCB = { SELIC: 432, IPCA12: 13522, CDI: 4389, IGPM12: 189, INCC12: 192 };
const ROLL = new Set(['IGPM12', 'INCC12']); // séries mensais: mostramos o acumulado de 12 meses
const RANGES = { '1d': ['1d', '5m', 60], '5d': ['5d', '30m', 300], '1mo': ['1mo', '1d', 900], '6mo': ['6mo', '1d', 1800], '1y': ['1y', '1d', 3600], '5y': ['5y', '1wk', 3600] };
const DAYS = { '1d': 30, '5d': 30, '1mo': 62, '6mo': 190, '1y': 370, '5y': 1830 };
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; TernusInvestimentos/1.0)', 'Accept': 'application/json' };
async function getJSON(url, ms = 8000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { headers: UA, signal: c.signal }); if (!r.ok) throw new Error(String(r.status)); return await r.json(); }
  finally { clearTimeout(t); }
}
// Junta velas quando há pontos demais, sem perder máxima e mínima de cada grupo.
const thin = (pts, max = 240) => {
  if (pts.length <= max) return pts;
  const size = Math.ceil(pts.length / max), out = [];
  for (let i = 0; i < pts.length; i += size) {
    const g = pts.slice(i, i + size);
    out.push([g[0][0], g[0][1], Math.max(...g.map(p => p[2])), Math.min(...g.map(p => p[3])), g[g.length - 1][4], g.some(p => p[5] != null) ? g.reduce((a, p) => a + (p[5] || 0), 0) : null]);
  }
  return out;
};
const br = d => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
const B3CODES = new Set(['BGI', 'CCM', 'SJC', 'ICF', 'ETH']);
const BLOB_BASE = 'https://d8nupqpd8ixmz8af.public.blob.vercel-storage.com/agro-hist/';
const bcbSeries = async (code, from) => {
  const j = await getJSON(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.${code}/dados?formato=json&dataInicial=${br(from)}&dataFinal=${br(new Date())}`);
  return j.map(d => { const [dd, mm, yy] = d.data.split('/'); return [Date.UTC(+yy, +mm - 1, +dd, 12), Number(String(d.valor).replace(',', '.'))]; }).filter(p => isFinite(p[1]) && p[0] <= Date.now());
};
module.exports = async (req, res) => {
  const s = String(req.query.s || ''), r = String(req.query.r || '1d'), b3 = s.startsWith('B3:') && B3CODES.has(s.slice(3));
  if (!RANGES[r] || (!YAHOO.has(s) && !BCB[s] && s !== 'REAL' && !b3)) return res.status(400).json({ error: 'pedido inválido' });
  try {
    let out;
    if (s === 'REAL') {
      // Juro real realizado: Selic do dia dividida pela inflação acumulada em 12 meses (IPCA), mês a mês.
      const from = new Date(Date.now() - DAYS[r] * 864e5), [selic, ipca] = await Promise.all([bcbSeries(432, new Date(from.getTime() - 40 * 864e5)), bcbSeries(13522, from)]);
      const pts = ipca.map(([t, i]) => { let sv = null; for (const [ts, v] of selic) { if (ts <= t + 31 * 864e5) sv = v; else break; } return sv == null ? null : [t, +(((1 + sv / 100) / (1 + i / 100) - 1) * 100).toFixed(2)]; })
        .filter(Boolean).map(([t, v]) => [t, v, v, v, v, null]);
      out = { s, r, prev: null, points: thin(pts), monthly: true };
    } else if (b3) {
      const code = s.slice(3);
      if (r === '1d') {
        // Pregão do dia, minuto a minuto, do contrato de referência (vencimento mais próximo com posições em aberto)
        const q = await getJSON(`https://cotacao.b3.com.br/mds/api/v1/DerivativeQuotation/${code}`), today = new Date().toISOString().slice(0, 10);
        const f = (q.Scty || []).filter(x => x.mkt?.cd === 'FUT' && x.asset?.AsstSummry?.mtrtyCode >= today).sort((a, b) => a.asset.AsstSummry.mtrtyCode.localeCompare(b.asset.AsstSummry.mtrtyCode));
        const c = f.find(x => (x.asset.AsstSummry.opnCtrcts || 0) > 0) || f[0];
        if (!c) throw new Error('sem contrato');
        const h = await getJSON(`https://cotacao.b3.com.br/mds/api/v1/DailyFluctuationHistory/${c.symb}`), d = h.TradgFlr?.date;
        const pts = (h.TradgFlr?.scty?.lstQtn || []).map(p => { const t = Date.parse(`${d}T${p.dtTm}-03:00`); return [t, p.closPric, p.closPric, p.closPric, p.closPric, null]; }).filter(p => isFinite(p[0]) && typeof p[4] === 'number');
        out = { s, r, prev: c.SctyQtn?.prvsDayAdjstmntPric ?? null, contract: c.symb, points: thin(pts) };
      } else {
        // Fechamentos diários gravados pelo próprio site a partir de dez/2026
        const hr = await fetch(BLOB_BASE + code + '.json?t=' + Math.floor(Date.now() / 3e5)), days = hr.ok ? ((await hr.json()).days || {}) : {};
        const from = Date.now() - ({ '5d': 7, '1mo': 31, '6mo': 183, '1y': 366, '5y': 1830 }[r]) * 864e5;
        const pts = Object.entries(days).map(([d, [v]]) => [Date.parse(d + 'T21:00:00Z'), v, v, v, v, null]).filter(p => p[0] >= from).sort((a, b) => a[0] - b[0]);
        out = { s, r, prev: null, points: pts, building: Object.keys(days).sort()[0] || null };
      }
    } else if (BCB[s]) {
      const from = new Date(Date.now() - DAYS[r] * 864e5), start = ROLL.has(s) ? new Date(from.getTime() - 400 * 864e5) : from;
      const j = await getJSON(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.${BCB[s]}/dados?formato=json&dataInicial=${br(start)}&dataFinal=${br(new Date())}`);
      let raw = j.map(d => { const [dd, mm, yy] = d.data.split('/'); return [Date.UTC(+yy, +mm - 1, +dd, 12), Number(String(d.valor).replace(',', '.'))]; }).filter(p => isFinite(p[1]) && p[0] <= Date.now());
      if (ROLL.has(s)) raw = raw.map((p, i) => i < 11 ? null : [p[0], +((raw.slice(i - 11, i + 1).reduce((a, q) => a * (1 + q[1] / 100), 1) - 1) * 100).toFixed(2)]).filter(p => p && p[0] >= from.getTime());
      const pts = raw.map(([t, v]) => [t, v, v, v, v, null]);
      out = { s, r, prev: null, points: thin(pts), monthly: s === 'IPCA12' || ROLL.has(s) };
    } else {
      const load = async (range, interval) => {
        let j;
        for (const host of ['query1', 'query2']) { try { j = await getJSON(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?range=${range}&interval=${interval}`); break; } catch (e) {} }
        const x = j.chart.result[0], m = x.meta, ts = x.timestamp || [], q = x.indicators?.quote?.[0] || {};
        const f = v => typeof v === 'number' ? +v.toFixed(4) : null;
        // Cada vela: [tempo ms, abertura, máxima, mínima, fechamento, volume]
        const pts = ts.map((t, i) => [t * 1000, f(q.open?.[i]), f(q.high?.[i]), f(q.low?.[i]), f(q.close?.[i]), q.volume?.[i] || null])
          .filter(p => p[4] != null).map(p => [p[0], p[1] ?? p[4], p[2] ?? Math.max(p[1] ?? p[4], p[4]), p[3] ?? Math.min(p[1] ?? p[4], p[4]), p[4], p[5]]);
        return { m, pts };
      };
      const [range, interval] = RANGES[r];
      let { m, pts } = await load(range, interval), session = 'today', prev = r === '1d' ? (m.chartPreviousClose ?? m.previousClose ?? null) : null;
      // Mercado ainda sem negócios hoje: mostra o último pregão completo, em vez de erro.
      if (r === '1d' && pts.length < 2) {
        const alt = await load('5d', '15m'), off = (alt.m.gmtoffset || 0) * 1000, day = p => Math.floor((p[0] + off) / 864e5);
        if (alt.pts.length) {
          const last = day(alt.pts[alt.pts.length - 1]), before = alt.pts.filter(p => day(p) < last);
          pts = alt.pts.filter(p => day(p) === last); prev = before.length ? before[before.length - 1][4] : null; m = alt.m; session = 'last';
        }
      }
      out = { s, r, prev, session, last: m.regularMarketPrice ?? null, points: thin(pts), volume: pts.some(p => p[5]) };
    }
    if (!out.points.length && !out.building && !b3) throw new Error('sem dados');
    res.setHeader('Cache-Control', `s-maxage=${RANGES[r][2]}, stale-while-revalidate=${RANGES[r][2] * 4}`);
    res.status(200).json(out);
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: 'fonte indisponível' });
  }
};
