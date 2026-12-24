// Writes the latest snapshot numbers straight into docs/index.html, so the clock,
// the big three and the team check are readable even where JavaScript doesn't run
// (link readers, AI tools, slow phones). The page's own script replaces them with live values.
import { readFileSync, writeFileSync } from 'node:fs';
const page = new URL('../docs/index.html', import.meta.url);
const d = JSON.parse(readFileSync(new URL('../docs/data/latest.json', import.meta.url), 'utf8'));
const K = (v) => v >= 1e6 ? '$' + (v / 1e6).toFixed(2) + 'M' : '$' + (v / 1e3).toFixed(1) + 'K';
const pt = (t) => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
const day = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).toUpperCase();
const m = d.market, ch = m.change?.h24 ?? 0;
const band = (v, r, g) => v < r ? 'tR' : v < g ? 'tA' : 'tG';
const cs = d.candles || [], cnow = cs.length ? cs[cs.length - 1][0] : 0, wk = cs.filter(c => c[0] > cnow - 7 * 86400 && c[0] <= cnow - 12 * 3600);
const floor = wk.length ? Math.min(...wk.map(c => c[3])) * 1e3 : 0;
const tMc = (m.mcap < floor || ch <= -20) ? 'tR' : 'tG', tLiq = band(m.liq / m.mcap * 100, 5, 10), tVol = band(m.vol24 / m.mcap * 100, 2, 5);
const gen = Date.parse(d.generatedAt);
const clock = `<span class="ago">UPDATED ${pt(d.generatedAt).toUpperCase()}</span><span>snapshot · live numbers load when the page opens</span>`;
const ticker = `<div class="${tMc}"><span>MARKET CAP</span><b>${K(m.mcap)}</b><span class="${ch >= 0 ? 'up' : 'dn'}">${ch >= 0 ? '+' : ''}${ch.toFixed(1)}% 24H</span></div>`
  + `<div class="${tLiq}"><span>LIQUIDITY</span><b>${K(m.liq)}</b><span>${(m.liq / m.mcap * 100).toFixed(1)}% OF CAP</span></div>`
  + `<div class="${tVol}"><span>24H VOLUME</span><b>${K(m.vol24)}</b><span>${m.txns24?.buys || 0} B · ${m.txns24?.sells || 0} S</span></div>`;
let team = '';
if (d.chain && d.holders && d.config) {
  const B = d.config.baseline, sold = Math.max(0, (B.launcherMorph + B.fundedMorph) - (d.holders.balances.launcher + d.holders.balances.funded));
  team = `<div class="${d.chain.treasury.total < 20000 ? 'tR' : 'tG'}"><b>${K(d.chain.treasury.total)}</b><span>STABLES IN TREASURY</span></div><div class="tN"><b>${day(d.chain.fees.lastClaim)}</b><span>LAST FEE CLAIM</span></div><div class="${sold >= 1 ? 'tR' : 'tG'}"><b class="${sold < 1 ? 'y' : ''}">${sold < 1 ? '0' : (sold / 1e6).toFixed(2) + 'M'}</b><span>TEAM MORPH SOLD</span></div>`;
}
const g = Date.parse(d.generatedAt);
const names = { candles: 'chart', holders: 'holders', chain: 'treasury', hey: 'builder rank', changelog: 'changelog', certik: 'CertiK', dex: 'DEX share', brain: 'Brain Lab' };
const stale = Object.entries(d.asOf || {}).filter(([k, v]) => v && Math.abs(Date.parse(v) - g) > 5 * 60e3).map(([k, v]) => `${names[k] || k} from ${day(v)}`);
const snap = `<div class="sl">SERVER SNAPSHOT · EVERY SECTION</div><div class="sb ${stale.length ? 'part' : ''}">${stale.length ? 'PARTIAL' : 'COMPLETE'}</div><div class="ss">${pt(d.generatedAt)}${stale.length ? ' · <b>' + stale.join(' · ') + '</b>' : ''}</div>`;
let s = readFileSync(page, 'utf8');
const put = (tag, html) => { s = s.replace(new RegExp(`<!--SNAP-${tag}-->[\\s\\S]*?<!--/SNAP-${tag}-->`), `<!--SNAP-${tag}-->${html}<!--/SNAP-${tag}-->`); };
put('CLOCK', clock); put('PANEL', snap); put('TICKER', ticker); if (team) put('TEAM', team);
// keep the link-preview text true: the sold figure follows the chain
if (d.chain && d.holders && d.config) {
  const B = d.config.baseline, sold = Math.max(0, (B.launcherMorph + B.fundedMorph) - (d.holders.balances.launcher + d.holders.balances.funded));
  s = s.replace(/(description" content="Team MORPH sold: )[^ ]+(?=\. Live)/g, (_, x) => x + (sold < 1 ? '0' : (sold / 1e6).toFixed(2) + 'M'));
}
writeFileSync(page, s);
console.log('stamped', pt(d.generatedAt), K(m.mcap), K(m.liq), K(m.vol24));
