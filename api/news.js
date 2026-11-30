// Notícias de mercado só de veículos com redação profissional e política editorial pública.
// Nada é reescrito: título, fonte, horário e link vêm do próprio veículo.
const FEEDS = [
  ['BBC News', 'world', 'https://feeds.bbci.co.uk/news/business/rss.xml'],
  ['The New York Times', 'world', 'https://rss.nytimes.com/services/xml/rss/nyt/Business.xml'],
  ['The Guardian', 'world', 'https://www.theguardian.com/uk/business/rss'],
  ['CNBC', 'world', 'https://www.cnbc.com/id/100003114/device/rss/rss.html'],
  ['MarketWatch', 'world', 'https://feeds.content.dowjones.io/public/rss/mw_topstories'],
  ['Agência Brasil', 'brasil', 'https://agenciabrasil.ebc.com.br/rss/economia/feed.xml'],
  ['g1', 'brasil', 'https://g1.globo.com/rss/g1/economia/'],
  ['InfoMoney', 'brasil', 'https://www.infomoney.com.br/feed/']
];
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const clean = s => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&(\w+);/g, (m, n) => ENT[n] ?? m).replace(/\s+/g, ' ').trim();
const tag = (xml, t) => { const m = xml.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')); return m ? m[1] : ''; };
async function feed([source, region, url]) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), 6000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TernusInvestimentos/1.0)' }, signal: c.signal });
    if (!r.ok) return [];
    const xml = await r.text();
    return (xml.match(/<item[\s\S]*?<\/item>/gi) || []).slice(0, 12).map(it => {
      const link = clean(tag(it, 'link')) || (it.match(/<link[^>]*href="([^"]+)"/i) || [])[1] || '';
      const when = Date.parse(clean(tag(it, 'pubDate')) || clean(tag(it, 'dc:date')) || '') || null;
      return { title: clean(tag(it, 'title')), link, time: when, source, region };
    }).filter(n => n.title && /^https:\/\//.test(n.link));
  } catch (e) { return []; } finally { clearTimeout(t); }
}
// Só entram notícias de mercado e economia (as "principais"), não variedades.
const KEEP = /\b(mercad|bolsa|ibovespa|b3\b|d[oó]lar|c[aâ]mbio|juro|selic|copom|infla[cç]|ipca|igp|pib|economi|banco central|bc\b|fed\b|federal reserve|a[cç][oõ]es|petr[oó]leo|opep|opec|commodit|tesouro|fiscal|super[aá]vit|d[eé]ficit|d[ií]vida|investi|lucro|balan[cç]o|receita|empresa|fus[aã]o|aquisi|ipo\b|stock|stocks|market|markets|s&p|nasdaq|dow\b|wall street|shares|equit|bond|yield|treasur|rate|rates|inflation|econom|gdp|central bank|ecb\b|boe\b|dollar|euro\b|sterling|pound|yen|oil\b|brent|crude|gold\b|earnings|profit|revenue|merger|acquisition|tariff|trade\b|bank|banks|investor|recession|jobs report|payroll|imobili|real estate|housing market|cr[eé]dito|credit|ouro|min[eé]rio|soja|agroneg)/i;
const DROP = /\b(celebrit|wedding|casament|novela|bbb\b|futebol|football|horoscop|receita de|recipe|my husband|my wife|dear |recall)/i;
module.exports = async (req, res) => {
  const lists = await Promise.all(FEEDS.map(feed));
  const seen = new Set(); const out = [];
  const week = Date.now() - 7 * 864e5;
  for (const l of lists) for (const n of l.slice(0, 8)) {
    const k = n.title.toLowerCase().replace(/[^a-z0-9à-ú]/g, '').slice(0, 60);
    if (seen.has(k) || (n.time && n.time < week) || DROP.test(n.title) || !KEEP.test(n.title)) continue; seen.add(k); out.push(n);
  }
  out.sort((a, b) => (b.time || 0) - (a.time || 0));
  const sources = FEEDS.map(f => ({ name: f[0], ok: lists[FEEDS.indexOf(f)].length > 0 }));
  res.setHeader('Cache-Control', out.length ? 's-maxage=600, stale-while-revalidate=1800' : 'no-store');
  res.status(out.length ? 200 : 502).json({ updated: Date.now(), items: out.slice(0, 40), sources });
};
