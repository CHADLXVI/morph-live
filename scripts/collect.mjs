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
  for (const k of ['candles', 'holders', 'chain', 'hey', 'changelog', 'certik', 'dex']) {
    if (data[k] == null && prev && prev[k] != null) { data[k] = prev[k]; data.asOf[k] = (prev.asOf && prev.asOf[k]) || prev.generatedAt; }
    else data.asOf[k] = data[k] == null ? null : data.generatedAt;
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
