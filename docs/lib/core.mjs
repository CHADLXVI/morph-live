// MORPH Watch data core: shared by the 8-hour updater (Node) and the live page (browser).
// Pulls public data for $MORPH (Robinhood Chain) and writes docs/data/latest.json
// plus a running docs/data/history.json. Runs on GitHub Actions every 8 hours.
// No dependencies: Node 20+ (global fetch).

export const CFG = {
  token: '0x6dbe95076584f869dd09a44131e9a3c13f34d7d6',
  imorph: '0x38a8f1627d6c3779ddfa88871a465431045393fb',
  earn: '0x40451981e9ff52799db95afe269527384849940c',
  launcher: '0x4fb8922d7e276d144128cf89b7d65f0718eeb0e4',
  funded: '0x15e4163445bd70f8d34b7a9f71a94b3dfded0591',
  safe: '0xc138b86c8178928914a6fd342d764000827268d7',
  usdg: '0x5fc5360d0400a0fd4f2af552add042d716f1d168',
  ethUsdc: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
  pool: '0x7b0387269da3492dd2e0d66a0af8fc0ff1b3c01f4a938ddc2f43b02a22d184be',
  blockscout: 'https://robinhoodchain.blockscout.com/api/v2',
  ethBlockscout: 'https://eth.blockscout.com/api/v2',
  launchTs: Date.parse('2026-11-13T02:01:00Z'),
  realLine: 311000, // MORPH; about $100 at the Nov 25 price
  baseline: { launcherMorph: 2100, fundedMorph: 10882707 },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const IS_NODE = typeof process !== 'undefined' && !!(process.versions && process.versions.node);
const HEADERS = IS_NODE ? { accept: 'application/json', 'user-agent': 'morph-watch-collector (+https://github.com/CHADLXVI/morph-live)' } : {};
const BS_KEY = (IS_NODE && process.env.BLOCKSCOUT_API_KEY) || '';
// With a key, server-side calls go through Blockscout's keyed API host (the public explorer host
// sits behind a bot check that blocks GitHub's servers). Browsers keep using the public host.
const PRO = { 'robinhoodchain.blockscout.com/api/v2': 'api.blockscout.com/4663/api/v2', 'eth.blockscout.com/api/v2': 'api.blockscout.com/1/api/v2' };
const withKey = (url) => {
  if (!BS_KEY || !url.includes('blockscout.com')) return url;
  for (const [a, b] of Object.entries(PRO)) if (url.includes(a)) url = url.replace(a, b);
  return url + (url.includes('?') ? '&' : '?') + 'apikey=' + encodeURIComponent(BS_KEY);
};

async function getJson(url, tries = 6) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(withKey(url), { headers: HEADERS });
      if (r.status === 429 || r.status >= 500) { last = `HTTP ${r.status}`; await sleep(1500 * (i + 1)); continue; }
      const body = await r.text();
      let j;
      try { j = JSON.parse(body); } catch (e) { last = `HTTP ${r.status} non-JSON: ${body.replace(/\s+/g, ' ').slice(0, 160)}`; await sleep(2000 * (i + 1)); continue; }
      if (j && j.message && !j.items && !j.pairs && !j.data) { last = j.message; await sleep(1500 * (i + 1)); continue; }
      return j;
    } catch (e) { last = String(e); await sleep(1500 * (i + 1)); }
  }
  throw new Error(`fetch failed ${url}: ${last}`);
}
async function getText(url) {
  for (let i = 0; i < 4; i++) {
    try { const r = await fetch(url, { headers: HEADERS }); if (r.ok) return await r.text(); } catch (e) { /* retry */ }
    await sleep(1500 * (i + 1));
  }
  throw new Error(`fetch failed ${url}`);
}
async function pages(base, { maxPages = 60, stop } = {}) {
  const out = [];
  let url = base, n = 0;
  while (url && n < maxPages) {
    const j = await getJson(url);
    const items = j.items || [];
    out.push(...items);
    n++;
    if (stop && items.length && stop(items[items.length - 1])) break;
    if (!j.next_page_params) break;
    const sep = base.includes('?') ? '&' : '?';
    url = base + sep + new URLSearchParams(j.next_page_params).toString();
    await sleep(250);
  }
  return out;
}

const lc = (s) => (s || '').toLowerCase();
const isPerson = (a) => a && (!a.is_contract || a.proxy_type === 'eip7702' || (a.proxy_type === 'erc7760' && !a.name)) && !/^0x0{30,}/i.test(a.hash);
const E18 = 10n ** 18n;
const toNum = (big, dec = 18) => Number(big / 10n ** BigInt(Math.max(dec - 6, 0))) / 1e6;

// ---------- market ----------
export async function market() {
  const j = await getJson(`https://api.dexscreener.com/latest/dex/tokens/${CFG.token}`);
  const p = (j.pairs || []).sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0];
  return {
    price: Number(p.priceUsd), mcap: p.marketCap ?? p.fdv, liq: p.liquidity?.usd, vol24: p.volume?.h24, vol6: p.volume?.h6,
    change: p.priceChange || {}, txns24: p.txns?.h24 || {}, txns6: p.txns?.h6 || {}, pairUrl: p.url,
  };
}

export function health(m) {
  const lm = (m.liq / m.mcap) * 100, vm = (m.vol24 / m.mcap) * 100, vl = m.vol24 / m.liq;
  const zLm = lm < 5 ? ['FRAGILE', 'red'] : lm < 10 ? ['THIN', 'amber'] : lm < 20 ? ['HEALTHY', 'green'] : ['DEEP', 'green'];
  const zVm = vm < 2 ? ['DEAD', 'red'] : vm < 5 ? ['QUIET', 'amber'] : vm < 30 ? ['ACTIVE', 'green'] : vm < 60 ? ['HOT', 'amber'] : ['CHURN', 'red'];
  const zVl = vl < 0.3 ? ['STALE', 'amber'] : vl < 3 ? ['HEALTHY', 'green'] : vl < 6 ? ['HOT', 'amber'] : ['OVERHEATED', 'red'];
  const all = [zLm[1], zVm[1], zVl[1]];
  const verdict = all.includes('red') ? 'STRESSED' : all.includes('amber') ? 'WATCH' : 'HEALTHY';
  return { liqMcap: { v: lm, zone: zLm[0], tone: zLm[1] }, volMcap: { v: vm, zone: zVm[0], tone: zVm[1] }, volLiq: { v: vl, zone: zVl[0], tone: zVl[1] }, verdict };
}

// ---------- buy/sell pressure: 4h / 12h / 24h from the pool's trade feed ----------
export async function pressure(m) {
  const gt = `https://api.geckoterminal.com/api/v2/networks/robinhood/pools/${CFG.pool}`;
  const tj = await getJson(`${gt}/trades`);
  const trades = (tj.data || []).map((x) => x.attributes).map((a) => ({ t: Date.parse(a.block_timestamp), kind: a.kind, usd: Number(a.volume_in_usd) || 0 }));
  const oj = await getJson(`${gt}/ohlcv/hour?aggregate=1&limit=30&currency=usd`);
  const hrs = (oj.data?.attributes?.ohlcv_list || []).slice().sort((a, b) => a[0] - b[0]);
  const now = Date.now(), oldest = trades.length ? Math.min(...trades.map((x) => x.t)) : now;
  const capped = trades.length >= 300 && oldest > now - 24 * 3600e3;
  const win = (h) => {
    const since = now - h * 3600e3, w = trades.filter((x) => x.t >= since);
    const b = w.filter((x) => x.kind === 'buy'), s = w.filter((x) => x.kind === 'sell');
    const ref = hrs.filter((c) => c[0] * 1000 <= since).pop();
    const chg = ref && m && m.price ? (m.price / ref[1] - 1) * 100 : null;
    return { h, buys: b.length, sells: s.length, buyUsd: b.reduce((t, x) => t + x.usd, 0), sellUsd: s.reduce((t, x) => t + x.usd, 0), change: chg, complete: !(capped && oldest > since) };
  };
  return { at: new Date(now).toISOString(), windows: [win(4), win(12), win(24)], change1h: m?.change?.h1 ?? null, change24h: m?.change?.h24 ?? null };
}

// ---------- candles (4h, UTC aligned) ----------
export async function candles() {
  const hours = [];
  let before = Math.floor(Date.now() / 1000) + 3600;
  for (let i = 0; i < 6; i++) {
    const j = await getJson(`https://api.geckoterminal.com/api/v2/networks/robinhood/pools/${CFG.pool}/ohlcv/hour?aggregate=1&limit=1000&currency=usd&before_timestamp=${before}`);
    const l = j.data?.attributes?.ohlcv_list || [];
    if (!l.length) break;
    hours.push(...l);
    const oldest = Math.min(...l.map((c) => c[0]));
    if (oldest * 1000 <= CFG.launchTs || l.length < 1000) break;
    before = oldest;
    await sleep(1200);
  }
  const seen = new Set();
  const hs = hours.filter((c) => !seen.has(c[0]) && seen.add(c[0])).sort((a, b) => a[0] - b[0]);
  const G = new Map();
  for (const [t, o, h, l, c, v] of hs) {
    const k = Math.floor(t / 14400) * 14400;
    const g = G.get(k);
    if (!g) G.set(k, [k, o, h, l, c, v]);
    else { g[2] = Math.max(g[2], h); g[3] = Math.min(g[3], l); g[4] = c; g[5] += v; }
  }
  // market cap in $K (1B supply): price * 1e6
  return [...G.values()].map(([t, o, h, l, c, v]) => [t, +(o * 1e6).toFixed(1), +(h * 1e6).toFixed(1), +(l * 1e6).toFixed(1), +(c * 1e6).toFixed(1), Math.round(v)]);
}

// ---------- holders + 24h flows ----------
export async function holdersAndFlows(price) {
  const bs = CFG.blockscout;
  const since = Date.now() - 24 * 3600e3;
  // holders and the last 24h of transfers are independent, so page through both at once
  const [hs, trAll] = await Promise.all([
    pages(`${bs}/tokens/${CFG.token}/holders`, { maxPages: 80 }),
    pages(`${bs}/tokens/${CFG.token}/transfers`, { maxPages: 60, stop: (t) => Date.parse(t.timestamp) < since }),
  ]);
  const tr = trAll.filter((t) => Date.parse(t.timestamp) >= since);

  const info = {}, now = {};
  for (const h of hs) { const a = lc(h.address.hash); now[a] = BigInt(h.value); info[a] = h.address; }
  const ref = { ...now };
  let poolIn = 0n, poolOut = 0n;
  for (const t of tr) {
    const f = lc(t.from.hash), to = lc(t.to.hash), v = BigInt(t.total.value);
    info[f] = info[f] || t.from; info[to] = info[to] || t.to;
    ref[to] = (ref[to] || 0n) - v; ref[f] = (ref[f] || 0n) + v;
    if (t.to.name === 'PoolManager') poolIn += v;
    if (t.from.name === 'PoolManager') poolOut += v;
  }
  const P = (a) => isPerson(info[a]);
  const L = BigInt(CFG.realLine) * E18;
  const cnt = (b, f) => Object.keys(b).filter((a) => b[a] > 0n && f(a, b[a])).length;
  const tiers = (b) => [10000n, 100000n, 1000000n, 10000000n].map((x) => cnt(b, (a, v) => P(a) && v >= x * E18));

  const groups = [['≥10M', 10000000n], ['1–10M', 1000000n], ['311K–1M', BigInt(CFG.realLine)], ['<311K', 1n]];
  const grp = (a) => { const r = ref[a] || 0n; if (r <= 0n) return 'New'; for (const [k, x] of groups) if (r >= x * E18) return k; return '<311K'; };
  const co = {};
  for (const k of [...groups.map((g) => g[0]), 'New']) co[k] = { net: 0, wallets: 0, exited: 0, size: 0 };
  for (const a of Object.keys(ref)) if (P(a) && ref[a] > 0n) co[grp(a)].size++;
  for (const a of new Set([...Object.keys(now), ...Object.keys(ref)])) {
    if (!P(a)) continue;
    const d = (now[a] || 0n) - (ref[a] || 0n);
    if (d === 0n) continue;
    const k = grp(a);
    co[k].net += toNum(d); co[k].wallets++;
    if ((now[a] || 0n) <= 0n && (ref[a] || 0n) > 0n) co[k].exited++;
  }
  // concentration among people
  const pBal = Object.keys(now).filter((a) => P(a) && now[a] > 0n).map((a) => now[a]).sort((x, y) => (y > x ? 1 : -1));
  const top10 = pBal.slice(0, 10).reduce((s, v) => s + v, 0n);
  const L100 = BigInt(Math.round(100 / price)) * E18;
  // top 3 personal wallets by balance, with their latest MORPH move
  const topA = Object.keys(now).filter((a) => P(a) && now[a] > 0n).sort((x, y) => (now[y] > now[x] ? 1 : -1)).slice(0, 3);
  const top3 = await Promise.all(topA.map(async (a) => {
    const row = { addr: a.slice(0, 6) + '…' + a.slice(-4), morph: toNum(now[a]), pct: toNum(now[a]) / 1e9 * 100, team: a === CFG.funded, last: null };
    try {
      const j = await getJson(`${bs}/addresses/${a}/token-transfers?type=ERC-20&token=${CFG.token}`);
      const t = (j.items || [])[0];
      if (t) {
        const inbound = lc(t.to.hash) === a, other = inbound ? t.from : t.to;
        const viaPool = other && other.name === 'PoolManager';
        row.last = { ts: t.timestamp, amount: toNum(BigInt(t.total.value)), kind: inbound ? (viaPool ? 'bought' : 'received') : (viaPool ? 'sold' : 'sent') };
      }
    } catch (e) { /* leave last move empty */ }
    return row;
  }));
  return {
    top3,
    holders: cnt(now, () => true), holders24hAgo: cnt(ref, () => true),
    people: cnt(now, P), real: cnt(now, (a, v) => P(a) && v >= L), real24hAgo: cnt(ref, (a, v) => P(a) && v >= L),
    real100Live: cnt(now, (a, v) => P(a) && v >= L100),
    tiers: tiers(now), top10Pct: toNum(top10) / 1e9 * 100,
    flows24h: { poolSold: toNum(poolIn), poolBought: toNum(poolOut), cohorts: co, transfers: tr.length },
    balances: { launcher: toNum(now[CFG.launcher] || 0n), funded: toNum(now[CFG.funded] || 0n) },
  };
}

// ---------- team, treasury, staking ----------
export async function teamTreasuryStaking() {
  const bs = CFG.blockscout;
  const internal = await pages(`${bs}/addresses/${CFG.launcher}/internal-transactions`, { maxPages: 20 });
  const claims = internal.filter((x) => x.from?.name === 'PonsV2FeeEscrow' && lc(x.to?.hash) === CFG.launcher);
  const feesEth = claims.reduce((s, x) => s + Number(x.value) / 1e18, 0);
  const lastClaim = claims.map((x) => x.timestamp).sort().pop() || null;

  const tb = await getJson(`${bs}/addresses/${CFG.safe}/token-balances`);
  const safeUsdg = (Array.isArray(tb) ? tb : []).filter((x) => lc(x.token?.address_hash || x.token?.address) === CFG.usdg).reduce((s, x) => s + Number(x.value) / 1e6, 0);
  let safeUsdc = null;
  try {
    const eb = await getJson(`${CFG.ethBlockscout}/addresses/${CFG.safe}/token-balances`);
    safeUsdc = (Array.isArray(eb) ? eb : []).filter((x) => lc(x.token?.address_hash || x.token?.address) === CFG.ethUsdc).reduce((s, x) => s + Number(x.value) / 1e6, 0);
  } catch (e) { safeUsdc = null; }

  // treasury outflows: real USDG (Robinhood) and real USDC (Ethereum) leaving the Safe
  const outs = [];
  const grabOut = async (base, token, asset, chain) => {
    try {
      const r = await getJson(`${base}/addresses/${CFG.safe}/token-transfers?token=${token}`);
      for (const t of (r.items || [])) {
        if (lc(t.from?.hash) !== CFG.safe || lc(t.token?.address_hash || t.token?.address) !== token) continue;
        outs.push({ ts: t.timestamp, amount: Number(t.total?.value || 0) / 1e6, asset, chain, to: t.to?.hash || '' });
      }
    } catch (e) { /* keep going */ }
  };
  await grabOut(bs, CFG.usdg, 'USDG', 'Robinhood Chain');
  await grabOut(CFG.ethBlockscout, CFG.ethUsdc, 'USDC', 'Ethereum');
  outs.sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
  const wk = Date.now() - 7 * 864e5;
  const outflows = { last: outs[0] || null, out7d: outs.filter((o) => Date.parse(o.ts) >= wk).reduce((s, o) => s + o.amount, 0), count: outs.length };

  const lt = await getJson(`${bs}/addresses/${CFG.launcher}/transactions`);
  const lastTeamTx = (lt.items || [])[0]?.timestamp || null;

  // staking: net iMORPH into Earn per address
  const itr = await pages(`${bs}/tokens/${CFG.imorph}/transfers`, { maxPages: 30 });
  const net = {};
  for (const t of itr) {
    const v = Number(BigInt(t.total.value) / 10n ** 12n) / 1e6;
    if (lc(t.to.hash) === CFG.earn) net[lc(t.from.hash)] = (net[lc(t.from.hash)] || 0) + v;
    if (lc(t.from.hash) === CFG.earn) net[lc(t.to.hash)] = (net[lc(t.to.hash)] || 0) - v;
  }
  const stakers = Object.values(net).filter((v) => v > 1).length;
  const staked = Object.values(net).filter((v) => v > 1).reduce((s, v) => s + v, 0);

  const et = await pages(`${bs}/addresses/${CFG.earn}/token-transfers`, { maxPages: 20 });
  const payouts = et.filter((t) => lc(t.token?.address_hash || t.token?.address) === CFG.token && lc(t.to.hash) === CFG.earn && t.from?.name === 'IMorphRevenueCollector');
  const payoutTotal = payouts.reduce((s, t) => s + Number(BigInt(t.total.value) / 10n ** 12n) / 1e6, 0);
  const lastPayout = payouts.map((t) => t.timestamp).sort().pop() || null;

  return {
    fees: { claimedEth: feesEth, claims: claims.length, lastClaim },
    treasury: { usdgRobinhood: safeUsdg, usdcEthereum: safeUsdc, total: safeUsdg + (safeUsdc || 0), outflows },
    team: { lastLauncherTx: lastTeamTx },
    staking: { stakers, staked, payoutTotal, payouts: payouts.length, lastPayout },
  };
}

// ---------- HEY Research + changelog ----------
export async function hey() {
  try {
    const d = await getJson('https://heyresearch.xyz/api/builders');
    const am = (d.items || []).find((x) => x.slug === 'alphamorph');
    if (!am) return { ranked: d.ranked, rank: null };
    return { ranked: d.ranked, day: d.day, rank: am.rank, rank7d: am.rank7d, scores: am.scores, lastShippedAt: am.lastShippedAt };
  } catch (e) { return null; }
}

function decode(s) {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim();
}
export async function changelog() {
  try {
    const x = await getText('https://alphamorph.si/changelog.xml');
    const items = [...x.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
      const g = (tag) => { const r = m[1].match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`)); return r ? decode(r[1]) : ''; };
      return { title: g('title'), date: g('pubDate'), category: g('category'), link: g('link') };
    });
    const releases = new Set(items.map((i) => (i.title.match(/Research Release (\d+)/) || [])[1]).filter(Boolean));
    return { items: items.slice(0, 8), researchReleases: releases.size };
  } catch (e) { return null; }
}

// ---------- CertiK Skynet score (read from the public project page; server-side only) ----------
export async function certik() {
  const html = await getText('https://skynet.certik.com/projects/alphamorph');
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const m = text.match(/CertiK Skynet Score\s+(Partial Rating\s+)?(\d{1,3}\.\d{1,2})\s+([A-C]{1,3})\b/);
  if (!m) throw new Error('score not found on page');
  return { score: Number(m[2]), grade: m[3], partial: !!m[1], at: new Date().toISOString() };
}


// DEX volume by chain (DefiLlama, browser-friendly). Robinhood Chain vs the other big DEX chains.
export const DEX_CHAINS = [['Robinhood Chain','robinhood%20chain'],['Ethereum','ethereum'],['Solana','solana'],['Base','base'],['BSC','bsc']];
export async function dexChains() {
  const rows = [];
  for (const [name, slug] of DEX_CHAINS) {
    const j = await getJson(`https://api.llama.fi/overview/dexs/${slug}?excludeTotalDataChart=false&excludeTotalDataChartBreakdown=true`);
    const ch = (j.totalDataChart || []).slice(-15);
    rows.push({ name, v24: j.total24h, v7: j.total7d, ch1d: j.change_1d, ch7d: j.change_7d, daily: ch });
  }
  // daily share of the five, using days every chain has (last 14 complete days)
  const days = rows[0].daily.map(d => d[0]).filter(t => rows.every(r => r.daily.some(d => d[0] === t))).slice(-15, -1);
  const series = days.map(t => {
    const v = Object.fromEntries(rows.map(r => [r.name, r.daily.find(d => d[0] === t)[1]]));
    const tot = Object.values(v).reduce((a, b) => a + b, 0);
    return { t, v, tot, rhShare: v['Robinhood Chain'] / tot };
  });
  const tot7 = rows.reduce((a, r) => a + (r.v7 || 0), 0);
  const rh = rows[0];
  const last7 = series.slice(-7), prev7 = series.slice(-14, -7);
  const avg = a => a.reduce((x, y) => x + y.rhShare, 0) / Math.max(1, a.length);
  // week-over-week change from the same 14 complete days, so every number on the panel uses one window
  const sumW = (nm, a) => a.reduce((x, y) => x + y.v[nm], 0);
  for (const r of rows) { const a = sumW(r.name, last7), b = sumW(r.name, prev7); r.wk = a; r.wkPrev = b; r.ch7d = b ? (a / b - 1) * 100 : null; }
  const allA = rows.reduce((x, r) => x + r.wk, 0), allB = rows.reduce((x, r) => x + r.wkPrev, 0);
  return {
    at: new Date().toISOString(),
    allCh7d: (allA / allB - 1) * 100,
    chains: rows.map(({ daily, ...r }) => r),
    series,
    rh: { v24: rh.v24, v7: rh.v7, ch7d: rh.ch7d, share7: rh.wk / allA, shareLast7: avg(last7), sharePrev7: avg(prev7),
          rank24: 1 + rows.filter(r => r.v24 > rh.v24).length },
  };
}


// ---------- AlphaMorph Brain Lab (free public research API, CORS-open) ----------
const BRAIN = 'https://lab.alphamorph.si/api/v1';
const REASON_TXT = {
  go: 'all gates passed: GO beat NO-GO', sensory_only: 'entered on market signals alone',
  threshold: 'signal too weak to act', nogo: 'NO-GO beat GO', no_plan: 'no plan strong enough',
  threat_veto: 'threat alarm vetoed it', risk_veto: 'risk check vetoed it', acc_conflict: 'specialists disagreed, so it braked',
  attention_floor: 'not enough attention on the token',
};
export const brainReason = (r) => { const b = String(r || '').replace(/^sensory_only:/, ''); return REASON_TXT[b] || b.replace(/_/g, ' '); };
async function brainPages(kind, max = 12) {
  const out = []; let cur = null;
  for (let i = 0; i < max; i++) {
    const j = await getJson(`${BRAIN}/events?kind=${kind}&limit=100` + (cur ? `&cursor=${cur}` : ''));
    const d = j.data || {}; out.push(...(d.items || [])); cur = d.next_cursor;
    if (!cur || !(d.items || []).length) break;
    await sleep(1100);
  }
  return out;
}
// light = status + candidates + latest decisions (safe to call from a visitor's browser)
export async function brain({ light = false } = {}) {
  const st = (await getJson(`${BRAIN}/status`)).data;
  const cands = ((await getJson(`${BRAIN}/candidates`)).data || {}).items || [];
  const enters = ((await getJson(`${BRAIN}/decisions?action=enter&limit=5`)).data || {}).items || [];
  const sits = ((await getJson(`${BRAIN}/decisions?action=abstain&limit=5`)).data || {}).items || [];
  const c = st.counts || {}, dec = c.decisions || {};
  const alive = cands.filter((x) => x.status === 'shadow').map((x) => ({ id: x.id, family: (x.mutation && (x.mutation.family || x.mutation.kind)) || 'root', parent: x.parent_id, decisions: x.decisions, entered: x.entered, closed: x.closed_shadow }));
  const fam = {};
  for (const x of cands) { const f = (x.mutation && (x.mutation.family || x.mutation.kind)) || 'root'; fam[f] = fam[f] || { born: 0, alive: 0 }; fam[f].born++; if (x.status === 'shadow') fam[f].alive++; }
  const asOfTs = (st.dataset && st.dataset.as_of && st.dataset.as_of.ts) || null;
  const out = {
    fetchedAt: new Date().toISOString(),
    dataAsOf: asOfTs ? new Date(asOfTs * 1000).toISOString() : null,
    datasetId: st.dataset && st.dataset.dataset_id,
    integrity: { match: !!(st.chain && st.chain.matches), records: st.chain && st.chain.replayed_length },
    refresh: st.refresh || null,
    live: !!(st.live && st.live.enabled),
    realTrades: st.real_executed_trades || 0,
    decisions: (dec.by_action ? (dec.by_action.enter || 0) + (dec.by_action.abstain || 0) : 0),
    entered: (dec.by_action && dec.by_action.enter) || 0,
    vetoed: (dec.by_stage && dec.by_stage.veto) || 0,
    observations: st.dataset && st.dataset.observations && st.dataset.observations.count,
    variants: { total: cands.length, alive: alive.length, retired: cands.filter((x) => x.status === 'retired').length },
    alive, families: fam,
    latest: [...enters.slice(0, 2), ...sits.slice(0, 3)].sort((a, b) => b.t - a.t).map((x) => ({ t: x.t, seq: x.seq, cand: x.candidate, action: x.action, reason: x.reason, why: brainReason(x.reason), token: x.token, regime: x.regime })),
  };
  if (light) return out;
  // paper scoreboard (PAPER = closed shadow positions, modelled fees+gas; never real trades)
  const L = await brainPages('learning', 20);
  const B = await brainPages('baseline_close', 20);
  const sum = (arr) => { const n = arr.length, w = arr.filter((v) => v > 0).length, avg = n ? arr.reduce((a, b) => a + b, 0) / n : 0; return { n, wins: w, avgPct: +(avg * 100).toFixed(2) }; };
  const by = {};
  for (const e of L) { const k = e.candidate || '?'; (by[k] = by[k] || []).push((e.body.memory_insert ? e.body.memory_insert.ret_ppm : e.body.ret_ppm) / 1e6); }
  out.paper = {
    brain: sum(L.map((e) => (e.body.memory_insert ? e.body.memory_insert.ret_ppm : e.body.ret_ppm) / 1e6)),
    baseline: sum(B.map((e) => e.body.ret_ppm / 1e6)),
    alive: Object.fromEntries(alive.map((a) => [a.id, sum(by[a.id] || [])])),
    exits: L.reduce((m, e) => { const r = e.body.reason || 'other'; m[r] = (m[r] || 0) + 1; return m; }, {}),
  };
  return out;
}

export async function collect() {
  const errors = [];
  const safe = async (name, fn) => { try { return await fn(); } catch (e) { errors.push(`${name}: ${e.message}`); return null; } };
  const m = await market();
  const out = {
    generatedAt: new Date().toISOString(),
    market: m, health: health(m),
    pressure: await safe('pressure', () => pressure(m)),
    candles: await safe('candles', candles),
    holders: await safe('holders', () => holdersAndFlows(m.price)),
    chain: await safe('team/treasury/staking', teamTreasuryStaking),
    hey: await safe('hey', hey),
    changelog: await safe('changelog', changelog),
    certik: await safe('certik', certik),
    dex: await safe('dex', dexChains),
    brain: await safe('brain', () => brain()),
    config: { realLine: CFG.realLine, baseline: CFG.baseline, launchTs: CFG.launchTs },
    errors,
  };
  return out;
}

