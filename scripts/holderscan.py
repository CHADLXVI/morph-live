#!/usr/bin/env python3
"""Personal HolderScan for $MORPH (Robinhood Chain).

Replays every MORPH and iMORPH Transfer since launch over public RPC, adds staked
iMORPH back to its owner, and writes one JSON file with the six HolderScan sections.
Usage: python3 holderscan.py out.json [--public]
--public leaves out the per-wallet top-holders list and the embedded source (for the MORPH Watch site).
"""
import json, subprocess, sys, time, calendar, statistics, datetime as dt

RPC = 'https://rpc.mainnet.chain.robinhood.com'
MORPH = '0x6dbe95076584f869dd09a44131e9a3c13f34d7d6'
IMORPH = '0x38a8f1627d6c3779ddfa88871a465431045393fb'
EARN = '0x40451981e9ff52799db95afe269527384849940c'
POOL = '0x8366a39cc670b4001a1121b8f6a443a643e40951'
LOCKER = '0x267444d099b10fb5ed7c3cc7b7c767adca574952'
LAUNCHER = '0x4fb8922d7e276d144128cf89b7d65f0718eeb0e4'
FUNDED = '0x15e4163445bd70f8d34b7a9f71a94b3dfded0591'
TREASURY = '0xc138b86c8178928914a6fd342d764000827268d7'
ZERO = '0x' + '0' * 40
TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
GT_POOL = '0x7b0387269da3492dd2e0d66a0af8fc0ff1b3c01f4a938ddc2f43b02a22d184be'
FIRST_BLOCK = 112990000  # a little before MORPH's first transfer
SUPPLY = 1e9
LABELS = {LOCKER: 'Pons launch locker (locked)', POOL: 'Uniswap v4 pool', IMORPH: 'iMORPH wrapper',
          EARN: 'Earn staking', LAUNCHER: 'Team launcher', FUNDED: 'Team funded wallet',
          TREASURY: 'Team treasury', ZERO: 'Zero address'}
NAMES = {'0x8f14…1224': 'Prisms', '0xe641…f749': 'BeLikeWater00', '0x34de…d33a': 'sKyy8'}
INFRA = {LOCKER, POOL, IMORPH, EARN, ZERO}


def curl(args, data=None, tries=6):
    for a in range(tries):
        cmd = ['curl', '-s', '-m', '60'] + args
        if data is not None:
            cmd += ['-H', 'Content-Type: application/json', '-d', json.dumps(data)]
        out = subprocess.run(cmd, capture_output=True, text=True).stdout
        try:
            return json.loads(out)
        except Exception:
            time.sleep(1.5 * (a + 1))
    raise RuntimeError('fetch failed: ' + ' '.join(args))


def rpc(method, params):
    for a in range(6):
        r = curl(['-H', 'User-Agent: curl/8.5.0', RPC], {'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params})
        if 'result' in r:
            return r['result']
        time.sleep(1.5 * (a + 1))
    raise RuntimeError('rpc ' + method)


def rpc_batch(calls, size=10):
    out = []
    for i in range(0, len(calls), size):
        part = calls[i:i + size]
        body = [{'jsonrpc': '2.0', 'id': j, 'method': m, 'params': p} for j, (m, p) in enumerate(part)]
        res = [None] * len(part)
        for a in range(6):
            r = curl(['-H', 'User-Agent: curl/8.5.0', RPC], body)
            if isinstance(r, list) and all(isinstance(x, dict) and 'result' in x for x in r):
                for x in r:
                    res[x['id']] = x['result']
                break
            time.sleep(1.5 * (a + 1))
        else:  # fall back to one call at a time
            res = [rpc(m, p) for m, p in part]
        out += res
    return out


def logs(addr, start, end):
    res, s, w = [], start, 1_000_000
    while s <= end:
        e = min(s + w - 1, end)
        try:
            res += rpc('eth_getLogs', [{'address': addr, 'topics': [TOPIC], 'fromBlock': hex(s), 'toBlock': hex(e)}])
            s = e + 1
        except RuntimeError:
            w = max(w // 2, 20_000)
    return res


def short(a):
    return a[:6] + '…' + a[-4:]


def main(out):
    latest = int(rpc('eth_blockNumber', []), 16)
    # block -> time from anchor blocks, interpolated
    step = max((latest - FIRST_BLOCK) // 40, 1)
    anchors = list(range(FIRST_BLOCK, latest, step)) + [latest]
    ts = rpc_batch([('eth_getBlockByNumber', [hex(b), False]) for b in anchors])
    anc = [(b, int(t['timestamp'], 16)) for b, t in zip(anchors, ts)]

    def btime(b):
        for (b0, t0), (b1, t1) in zip(anc, anc[1:]):
            if b0 <= b <= b1:
                return t0 + (t1 - t0) * (b - b0) / max(b1 - b0, 1)
        return anc[-1][1]

    now = anc[-1][1]
    ev = []
    for tok in (MORPH, IMORPH):
        for l in logs(tok, FIRST_BLOCK, latest):
            ev.append((int(l['blockNumber'], 16), int(l['logIndex'], 16), tok,
                       '0x' + l['topics'][1][-40:], '0x' + l['topics'][2][-40:], int(l['data'], 16)))
    ev.sort()

    # prices: GeckoTerminal hourly candles (oldest first) + DexScreener now
    gt = curl([f'https://api.geckoterminal.com/api/v2/networks/robinhood/pools/{GT_POOL}/ohlcv/hour?aggregate=1&limit=1000&currency=usd'])
    candles = sorted(gt['data']['attributes']['ohlcv_list'])
    hour_px = {int(c[0]) // 3600 * 3600: c[4] for c in candles}
    ath = max(c[2] for c in candles) * SUPPLY
    ds = curl(['https://api.dexscreener.com/latest/dex/tokens/' + MORPH])
    pair = max(ds['pairs'], key=lambda p: (p.get('liquidity') or {}).get('usd') or 0)
    price = float(pair['priceUsd'])
    mcap = price * SUPPLY

    raw, eff, started, first_seen = {}, {}, {}, {}
    series, hour = [], None
    seen_addrs = set()

    def add(d, a, v):
        d[a] = d.get(a, 0) + v

    def snapshot(t_hour):
        px = hour_px.get(t_hour)
        holders = sum(1 for a, v in raw.items() if v > 0 and a != ZERO)
        series.append({'t': t_hour, 'holders': holders, 'eff': {a: v / 1e18 for a, v in eff.items() if v > 0}, 'px': px})

    for blk, li, tok, f, t, v in ev:
        tsec = btime(blk)
        h = int(tsec) // 3600 * 3600
        if hour is None:
            hour = h
        while hour < h:
            snapshot(hour)
            hour += 3600
        before = {a: eff.get(a, 0) for a in (f, t)}
        if tok == MORPH:
            add(raw, f, -v); add(raw, t, v)
            add(eff, f, -v); add(eff, t, v)
        else:  # iMORPH: staking moves (to/from Earn) don't change the owner's holding
            if t != EARN and f != EARN:
                add(eff, f, -v); add(eff, t, v)
        for a in (f, t):
            seen_addrs.add(a)
            if before[a] <= 0 < eff.get(a, 0):
                started[a] = tsec
                first_seen.setdefault(a, tsec)
            if eff.get(a, 0) <= 0:
                started.pop(a, None)
    while hour <= now // 3600 * 3600:
        snapshot(hour)
        hour += 3600

    # who is a person: no contract code, or an EIP-7702 delegated account
    addrs = sorted(a for a in seen_addrs if a != ZERO)
    code = {}
    for a, c in zip(addrs, rpc_batch([('eth_getCode', [a, 'latest']) for a in addrs])):
        code[a] = c or '0x'
    person = {a for a in addrs if a not in INFRA and (code[a] in ('0x', '') or code[a].startswith('0xef0100'))}

    hold = {a: v / 1e18 for a, v in eff.items() if v > 0 and a not in INFRA}
    ppl = {a: v for a, v in hold.items() if a in person}
    vals = sorted(ppl.values(), reverse=True)
    raw_hold = {a: v / 1e18 for a, v in raw.items() if v > 0 and a != ZERO}
    raw_sorted = sorted(raw_hold.values(), reverse=True)
    usd = lambda v: v * price

    # 1. holder counts
    tiers = [10, 50, 100, 250, 500, 1000, 10000, 100000, 1000000]
    counts = [{'metric': 'All holders (HolderScan method)', 'value': len(raw_hold), 'note': 'every address holding MORPH, contracts included; staked MORPH sits in the staking contract'},
              {'metric': 'Holders incl. staked', 'value': len(hold), 'note': 'staked MORPH credited back to its owner; pool, locker and staking contracts left out'},
              {'metric': 'People (non-contract wallets)', 'value': len(ppl), 'note': 'holders above that are personal wallets'}]
    tier_rows = [{'tier': f'${t:,}+', 'min_usd': t, 'people': sum(1 for v in vals if usd(v) >= t),
                  'all_holders': sum(1 for v in raw_sorted if usd(v) >= t)} for t in tiers]

    # 2. market cap statistics
    liq = (pair.get('liquidity') or {}).get('usd') or 0
    vol = (pair.get('volume') or {}).get('h24') or 0
    mstats = [
        {'metric': 'Market cap', 'value': mcap, 'unit': 'usd'},
        {'metric': 'Price', 'value': price, 'unit': 'usd_price'},
        {'metric': 'All-time high market cap', 'value': ath, 'unit': 'usd'},
        {'metric': 'Down from ATH', 'value': (mcap / ath - 1) * 100, 'unit': 'pct'},
        {'metric': 'Liquidity', 'value': liq, 'unit': 'usd'},
        {'metric': 'Liquidity / market cap', 'value': liq / mcap * 100, 'unit': 'pct'},
        {'metric': '24h volume', 'value': vol, 'unit': 'usd'},
        {'metric': 'Market cap per holder', 'value': mcap / len(hold), 'unit': 'usd'},
        {'metric': 'Market cap per $100+ holder', 'value': mcap / max(sum(1 for v in vals if usd(v) >= 100), 1), 'unit': 'usd'},
        {'metric': 'Average person holding', 'value': usd(sum(vals) / len(vals)), 'unit': 'usd'},
        {'metric': 'Median person holding', 'value': usd(statistics.median(vals)), 'unit': 'usd'},
    ]

    # 3. holder breakdown: by size and by time held
    size_bins = [('Whale · 10M+ (1%+)', 1e7, 1e12), ('Large · 1M–10M', 1e6, 1e7), ('Mid · 311K–1M', 3.11e5, 1e6),
                 ('Small · 10K–311K', 1e4, 3.11e5), ('Dust · under 10K', 0, 1e4)]
    by_size = [{'group': n, 'wallets': sum(1 for v in vals if lo <= v < hi),
                'pct_supply': sum(v for v in vals if lo <= v < hi) / SUPPLY * 100} for n, lo, hi in size_bins]
    age_bins = [('Diamond · 21d+', 21, 1e9), ('Gold · 14–21d', 14, 21), ('Silver · 7–14d', 7, 14),
                ('Bronze · 1–7d', 1, 7), ('New · under 1d', 0, 1)]
    days = {a: (now - started.get(a, now)) / 86400 for a in ppl}
    by_age = [{'group': n, 'wallets': sum(1 for a in ppl if lo <= days[a] < hi),
               'pct_supply': sum(ppl[a] for a in ppl if lo <= days[a] < hi) / SUPPLY * 100} for n, lo, hi in age_bins]

    # 4. holder trends (+ hourly series)
    def snap_counts(s):
        e = s['eff']; px = s['px']
        ppl_s = {a: v for a, v in e.items() if a in person}
        return {'holders': s['holders'], 'people': len(ppl_s),
                'real': sum(1 for v in ppl_s.values() if px and v * px >= 100) if px else None,
                'mcap': px * SUPPLY if px else None}
    hourly = []
    for s in series:
        c = snap_counts(s)
        hourly.append({'time': dt.datetime.fromtimestamp(s['t'], dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:00Z'), **c})
    cur = {'holders': len(raw_hold), 'people': len(ppl), 'real': sum(1 for v in vals if usd(v) >= 100)}
    trends = []
    for label, hrs in [('1 hour', 1), ('4 hours', 4), ('12 hours', 12), ('24 hours', 24), ('3 days', 72), ('7 days', 168), ('14 days', 336), ('Since launch', len(hourly) - 1)]:
        if hrs >= len(hourly):
            continue
        p = hourly[-1 - hrs]
        row = {'window': label}
        for k in ('holders', 'people', 'real'):
            if p[k] is None:
                row[k + '_change'] = None; row[k + '_pct'] = None
            else:
                row[k + '_change'] = cur[k] - p[k]
                row[k + '_pct'] = (cur[k] - p[k]) / p[k] * 100 if p[k] else None
        old = series[-1 - hrs]['eff']
        row['new_wallets'] = sum(1 for a in ppl if old.get(a, 0) <= 0)
        row['exited_wallets'] = sum(1 for a, v in old.items() if a in person and v > 0 and a not in ppl)
        trends.append(row)

    # 5. holder distribution
    def top_share(sorted_vals, n):
        return sum(sorted_vals[:n]) / SUPPLY * 100
    dist = [{'top': f'Top {n}' if n > 1 else 'Top holder', 'n': n, 'people_pct': top_share(vals, n), 'all_pct': top_share(raw_sorted, n)}
            for n in (1, 10, 25, 50, 100, 250, 500)]

    # 6. distribution statistics
    def gini(xs):
        xs = sorted(xs); n = len(xs); s = sum(xs)
        return sum((2 * i - n + 1) * x for i, x in enumerate(xs)) / (n * s) if s else 0
    ppl_total = sum(vals)
    nak, acc = 0, 0
    for v in vals:
        acc += v; nak += 1
        if acc >= ppl_total * 0.51:
            break
    hhi = sum((v / ppl_total) ** 2 for v in vals) * 10000
    top250 = sorted(ppl, key=ppl.get, reverse=True)[:250]
    week = series[-1 - 168]['eff'] if len(series) > 168 else series[0]['eff']
    top250_week = sorted((a for a in week if a in person), key=lambda a: week[a], reverse=True)[:250]
    infra_hold = {LABELS[a]: raw.get(a, 0) / 1e18 for a in (LOCKER, POOL, IMORPH, EARN)}
    team = sum(eff.get(a, 0) for a in (LAUNCHER, FUNDED, TREASURY)) / 1e18
    dstats = [
        {'metric': 'Gini coefficient (people)', 'value': gini(vals), 'unit': 'ratio', 'note': '0 = perfectly even, 1 = one wallet holds all'},
        {'metric': 'Nakamoto coefficient', 'value': nak, 'unit': 'count', 'note': 'fewest people wallets holding 51% of people-held MORPH'},
        {'metric': 'HHI concentration', 'value': hhi, 'unit': 'index', 'note': 'under 1,500 = unconcentrated, over 2,500 = highly concentrated'},
        {'metric': 'Wallets with 1%+ of supply', 'value': sum(1 for v in vals if v >= 1e7), 'unit': 'count'},
        {'metric': 'Average time held, top 250', 'value': statistics.mean(days[a] for a in top250), 'unit': 'days'},
        {'metric': 'Median time held, all people', 'value': statistics.median(days.values()), 'unit': 'days'},
        {'metric': 'Top 250 retention, 7 days', 'value': sum(1 for a in top250_week if a in ppl) / max(len(top250_week), 1) * 100, 'unit': 'pct', 'note': 'share of last week\'s top 250 still holding'},
        {'metric': 'Held by people', 'value': ppl_total / SUPPLY * 100, 'unit': 'pct'},
        {'metric': 'Locked in the launch locker', 'value': infra_hold[LABELS[LOCKER]] / SUPPLY * 100, 'unit': 'pct'},
        {'metric': 'In the trading pool', 'value': infra_hold[LABELS[POOL]] / SUPPLY * 100, 'unit': 'pct'},
        {'metric': 'Wrapped or staked (iMORPH)', 'value': infra_hold[LABELS[IMORPH]] / SUPPLY * 100, 'unit': 'pct'},
        {'metric': 'Team wallets', 'value': team / SUPPLY * 100, 'unit': 'pct'},
    ]

    # top holders (people + labelled)
    top = []
    for a in sorted(hold, key=hold.get, reverse=True)[:50]:
        s = short(a)
        top.append({'rank': len(top) + 1, 'wallet': s, 'name': LABELS.get(a) or NAMES.get(s.lower(), ''),
                    'morph': hold[a], 'pct': hold[a] / SUPPLY * 100, 'usd': usd(hold[a]),
                    'staked_or_wrapped': max(hold[a] - raw.get(a, 0) / 1e18, 0), 'days_held': round(days.get(a, (now - started.get(a, now)) / 86400), 1),
                    'change_24h': hold[a] - series[-25]['eff'].get(a, 0) if len(series) > 24 else None})

    meta = {'generated_at': dt.datetime.fromtimestamp(now, dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'block': latest,
            'transfers_replayed': len(ev), 'price_usd': price, 'mcap_usd': mcap,
            'method': 'Every MORPH and iMORPH Transfer since launch replayed from Robinhood Chain RPC. Staked and wrapped MORPH is credited to its owner. People = wallets with no contract code (or EIP-7702 accounts). Pool, launch locker, iMORPH and Earn contracts are excluded from people. Prices: DexScreener now, GeckoTerminal hourly candles for history.'}
    meta_list = [{'label': 'holderscan.py', 'value': open(__file__).read(), 'type': 'code', 'lang': 'python'},
                 {'label': 'Input', 'value': f"Robinhood Chain RPC, block {latest}; DexScreener; GeckoTerminal"},
                 {'label': 'Generated', 'value': meta['generated_at']}]
    public = '--public' in sys.argv
    if public:
        top, meta_list = [], []
    json.dump({'meta': meta, 'meta_list': meta_list, 'holder_counts': counts, 'holder_tiers': tier_rows, 'market_stats': mstats,
               'by_size': by_size, 'by_age': by_age, 'trends': trends, 'hourly': hourly,
               'distribution': dist, 'dist_stats': dstats, 'top_holders': top}, open(out, 'w'))
    print('ok', meta['generated_at'], 'transfers', len(ev), 'holders', len(raw_hold), 'people', len(ppl))


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    main(args[0] if args else 'holderscan.json')
