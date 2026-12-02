// "Por que se mexeu?": notícias do dia sobre um indicador, só de veículos reconhecidos.
// Fonte: busca do Google Notícias (RSS público), filtrada por uma lista fechada de veículos.

const Q = {
  '^BVSP': 'Ibovespa', 'BRL=X': 'dólar real câmbio', 'EURBRL=X': 'euro real câmbio', 'GBPBRL=X': 'libra esterlina real',
  '^GSPC': 'S&P 500 Wall Street', '^IXIC': 'Nasdaq', '^DJI': 'Dow Jones', '^FTSE': 'FTSE 100 Londres', '^GDAXI': 'DAX Frankfurt bolsa', '^N225': 'Nikkei Tóquio bolsa',
  'BTC-USD': 'bitcoin', 'GC=F': 'ouro preço', 'BZ=F': 'petróleo Brent', '^TNX': 'Treasuries juros EUA', '^VIX': 'VIX volatilidade', 'DX-Y.NYB': 'dólar global DXY',
  'IFIX.SA': 'IFIX fundos imobiliários', 'SELIC': 'Selic Copom', 'CDI': 'CDI juros', 'IPCA12': 'IPCA inflação', 'IGPM12': 'IGP-M', 'INCC12': 'INCC construção', 'REAL': 'juro real Brasil',
  'ZS=F': 'soja preço', 'ZC=F': 'milho preço', 'ZW=F': 'trigo preço', 'ZR=F': 'arroz preço', 'KC=F': 'café preço', 'SB=F': 'açúcar preço', 'CT=F': 'algodão preço',
  'LE=F': 'boi gordo pecuária', 'GF=F': 'bezerro pecuária', 'HE=F': 'suínos preço', 'B3:BGI': 'boi gordo arroba', 'B3:CCM': 'milho preço', 'B3:SJC': 'soja preço', 'B3:ICF': 'café arábica preço', 'B3:ETH': 'etanol preço'
};
// Veículos aceitos (nome como aparece no Google Notícias)
const OK = /^(InfoMoney|Valor Econ[oô]mico|Valor Investe|g1|O Globo|Estad[aã]o|Folha de S\.Paulo|Folha|CNN Brasil|Exame|Money Times|Reuters|Bloomberg L[ií]nea|Bloomberg|Ag[eê]ncia Brasil|Poder360|BBC|BBC News Brasil|Investing\.com.*|E-Investidor|Seu Dinheiro|Globo Rural|Canal Rural|CNBC|MarketWatch|Financial Times|The Wall Street Journal|Associated Press|AP News|Broadcast|Valor|Not[ií]cias Agr[ií]colas|Agrolink|Correio Braziliense|UOL Economia|UOL|Metr[oó]poles|Jornal do Com[eé]rcio|Gazeta do Povo|NeoFeed|Brazil Journal|Pipeline)$/i;

const clean = s => (s || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#039;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const tag = (x, t) => { const m = x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')); return m ? clean(m[1]) : ''; };

module.exports = async (req, res) => {
  const s = String(req.query.s || ''), q = Q[s];
  if (!q) return res.status(400).json({ error: 'pedido inválido' });
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q + ' when:2d')}&hl=pt-BR&gl=BR&ceid=BR:pt-419`;
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 7000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TernusInvestimentos/1.0)', 'Accept': 'application/rss+xml, application/xml' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const xml = await r.text(), seen = new Set();
    const items = xml.split(/<item>/i).slice(1).map(x => {
      const full = tag(x, 'source'); let title = tag(x, 'title');
      if (full && title.endsWith(' - ' + full)) title = title.slice(0, -(full.length + 3));
      const source = full.split(' - ')[0].trim();
      return { title, source, link: tag(x, 'link'), date: Date.parse(tag(x, 'pubDate')) || null };
    }).filter(i => i.title && i.link && OK.test(i.source) && (!i.date || i.date > Date.now() - 2 * 864e5))
      .filter(i => { const k = i.title.toLowerCase().slice(0, 50); if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => (b.date || 0) - (a.date || 0)).slice(0, 8);
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=1800');
    res.status(200).json({ s, query: q, items });
  } catch (e) { res.status(502).json({ error: 'fonte indisponível' }); } finally { clearTimeout(timer); }
};
