// MORPH Watch updater (runs on GitHub Actions about every 8 hours).
// Writes docs/data/latest.json and appends to docs/data/history.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect } from '../docs/lib/core.mjs';
// ---------- CLI ----------
{
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'data');
  fs.mkdirSync(dir, { recursive: true });
  const data = await collect();
  const lp = path.join(dir, 'latest.json');
  const prev = fs.existsSync(lp) ? JSON.parse(fs.readFileSync(lp, 'utf8')) : null;
  data.asOf = {};
  for (const k of ['candles', 'holders', 'chain', 'hey', 'changelog', 'certik', 'dex', 'brain']) {
    if (data[k] == null && prev && prev[k] != null) { data[k] = prev[k]; data.asOf[k] = (prev.asOf && prev.asOf[k]) || prev.generatedAt; }
    else data.asOf[k] = data[k] == null ? null : data.generatedAt;
  }
  // brain alerts: changes worth a ping (read by Chad's daily scheduled check)
  const alerts = (prev && prev.brainAlerts) || [];
  const pb = prev && prev.brain, nb = data.brain, now = data.generatedAt;
  const add = (kind, text) => alerts.push({ t: now, kind, text });
  if (nb && pb) {
    if (nb.live && !pb.live) add('LIVE_ON', 'Brain Lab live feed switched ON');
    if ((nb.realTrades || 0) > (pb.realTrades || 0)) add('REAL_TRADES', `Real executed trades: ${pb.realTrades || 0} -> ${nb.realTrades}`);
    if (pb.integrity && pb.integrity.match && !(nb.integrity && nb.integrity.match)) add('INTEGRITY', 'Decision record hash replay no longer matches');
    const pa = new Set((pb.alive || []).map((x) => x.id)), na = new Set((nb.alive || []).map((x) => x.id));
    const born = [...na].filter((x) => !pa.has(x)), gone = [...pa].filter((x) => !na.has(x));
    if (born.length) add('NEW_VARIANTS', `New live variants: ${born.join(', ')}`);
    if (gone.length) add('RETIRED', `Variants retired: ${gone.join(', ')}`);
    if (nb.dataAsOf !== pb.dataAsOf) add('DATA_REFRESH', `Brain data refreshed to ${nb.dataAsOf}`);
    if ((nb.refresh && nb.refresh.consecutive_failures >= 2) && !(pb.refresh && pb.refresh.consecutive_failures >= 2)) add('STALE', `Brain Lab refresh failing (${nb.refresh.consecutive_failures} in a row)`);
  }
  data.brainAlerts = alerts.slice(-40);
  // daily brain history (one row per UTC day, latest value wins) for long-run tracking
  if (nb) {
    const hp = path.join(path.dirname(lp), 'brain-history.json');
    let hist = []; try { hist = JSON.parse(fs.readFileSync(hp, 'utf8')); } catch (e) {}
    const day = now.slice(0, 10);
    const row = { day, dataAsOf: nb.dataAsOf, decisions: nb.decisions, entered: nb.entered, vetoed: nb.vetoed, alive: (nb.alive || []).map((x) => x.id), variants: nb.variants, integrity: nb.integrity && nb.integrity.match, live: nb.live, realTrades: nb.realTrades, refreshFailures: nb.refresh && nb.refresh.consecutive_failures, paperBrain: nb.paper && nb.paper.brain, paperBaseline: nb.paper && nb.paper.baseline };
    hist = hist.filter((r) => r.day !== day); hist.push(row);
    fs.writeFileSync(hp, JSON.stringify(hist, null, 1));
  }
  fs.writeFileSync(lp, JSON.stringify(data));
  const hp = path.join(dir, 'history.json');
  const hist = fs.existsSync(hp) ? JSON.parse(fs.readFileSync(hp, 'utf8')) : [];
  if (data.holders && data.asOf.holders === data.generatedAt) {
    hist.push({
      t: data.generatedAt, mcap: Math.round(data.market.mcap), liq: Math.round(data.market.liq), vol24: Math.round(data.market.vol24),
      holders: data.holders.holders, people: data.holders.people, real: data.holders.real,
    });
  }
  fs.writeFileSync(hp, JSON.stringify(hist.slice(-3000)));
  console.log(`ok · mcap ${Math.round(data.market.mcap)} · holders ${data.holders?.holders} · errors ${data.errors.length}`);
  for (const e of data.errors) console.log('warn:', e);
}
