// Token Launch Radar UI — zero-network offline terminal reading window.RADAR.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('app');

  var defaultModel = Object.assign({}, DATA.model);
  var activeModel = Object.assign({}, DATA.model);
  var state = {
    tier: 'all',
    q: '',
    category: 'all',
    chain: 'all',
    sort: 'implied',
    dir: -1,
    selected: null,
    sandbox: false
  };

  var usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usdFmt.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

  // Mirrors lib/model.ts impliedValue() for live parity and interactive sandbox tuning.
  function impliedOf(row, m) {
    var growth = clamp(row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d, m.growth_floor, m.growth_cap);
    var growthMult = 1 + (growth / 100) * m.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? m.unknown_age_days : row.age_days;
    var matMult = m.maturity_floor + (clamp(age, 0, m.maturity_days) / m.maturity_days) * m.maturity_range;
    var extra = Math.min(Math.max((row.chains ? row.chains.length : 0) - 1, 0), m.chain_max_extra);
    var chainMult = 1 + extra * m.chain_step;
    return {
      implied: Math.max(1, Math.round(row.tvl_usd * row.category_multiple * growthMult * matMult * chainMult)),
      growthMult: growthMult,
      matMult: matMult,
      chainMult: chainMult
    };
  }

  function isDefaultModel() {
    return (
      activeModel.growth_weight === defaultModel.growth_weight &&
      activeModel.maturity_range === defaultModel.maturity_range &&
      activeModel.chain_step === defaultModel.chain_step &&
      activeModel.airdrop_share === defaultModel.airdrop_share
    );
  }

  // Mirrors lib/model.ts farmSteps() strictly from snapshot fields.
  function gasProfile(chain) {
    var c = (chain || '').toLowerCase();
    if (/solana|sui|aptos|ton|tron|stellar|near|sei|injective|algorand/.test(c)) {
      return { txUsd: 0.05, weeklyUsd: 0.15, label: 'under $0.25 total gas' };
    }
    if (/base|arbitrum|optimism|polygon|avalanche|binance|bsc|ink|plume|monad|hyperliquid|sonic|scroll|linea|zksync|mantle|blast|berachain|mode|starknet/.test(c)) {
      return { txUsd: 0.25, weeklyUsd: 0.5, label: 'about $0.50 in L2/alt-L1 gas' };
    }
    if (/ethereum|bitcoin/.test(c)) {
      return { txUsd: 6, weeklyUsd: 8, label: 'about $6-$12 in mainnet gas (batch below 15 gwei)' };
    }
    return { txUsd: 1, weeklyUsd: 2, label: 'about $1-$2 in network gas' };
  }
  function capitalFor(p) {
    if (p.tvl_usd >= 1e9) return 500;
    if (p.tvl_usd >= 2e8) return 250;
    if (p.tvl_usd >= 5e7) return 100;
    return 50;
  }
  function holdDaysFor(age, c7d) {
    if (c7d !== null && c7d >= 15) return 30;
    if (age !== null && age >= 365) return 30;
    if (age !== null && age < 180) return 60;
    return 45;
  }
  function farmSteps(p) {
    var chain = p.chains && p.chains.length ? p.chains[0] : 'its primary chain';
    var gas = gasProfile(chain);
    var cap = capitalFor(p);
    var hold = holdDaysFor(p.age_days, p.change_7d);
    var cat = (p.category || '').toLowerCase();
    var primary, cadence;
    if (cat.indexOf('curator') >= 0 || cat.indexOf('allocator') >= 0 || cat.indexOf('aggregator') >= 0) {
      primary = { text: 'Deposit $' + cap + ' USDC or ETH into ' + p.name + "'s top-TVL curated vault on " + chain + ' and verify receipt share minting.', cost: '$' + cap + ' working deposit + ' + gas.label, time: '15 minutes' };
      cadence = { text: 'Rebalance once every 14 days between active ' + p.name + ' vaults on ' + chain + ' to qualify for epoch retention multipliers.', cost: '$' + (gas.weeklyUsd * 2).toFixed(2).replace(/\.00$/, '') + ' per rebalance', time: '10 minutes every 2 weeks' };
    } else if (cat.indexOf('lend') >= 0 || cat.indexOf('cdp') >= 0 || cat.indexOf('collateral') >= 0) {
      primary = { text: 'Supply $' + cap + ' of blue-chip collateral to ' + p.name + ' on ' + chain + ' and borrow 35% LTV in stables to capture dual-side points.', cost: '$' + cap + ' collateral + ' + gas.label, time: '20 minutes' };
      cadence = { text: 'Check health factor weekly and repay/re-borrow 10% of debt once per epoch so active borrower flags stay green.', cost: '$' + gas.weeklyUsd + ' per week in gas plus net borrow spread (~1-3% APR)', time: '10 minutes a week' };
    } else if (cat.indexOf('dex') >= 0 || cat.indexOf('yield') >= 0 || cat.indexOf('liquidity') >= 0 || cat.indexOf('farm') >= 0) {
      primary = { text: 'Seed $' + cap + ' into ' + p.name + "'s deepest stable or major-pair pool on " + chain + ' to earn fee APR alongside LP points.', cost: '$' + cap + ' LP capital + ' + gas.label, time: '15 minutes' };
      cadence = { text: 'Execute 2 organic swaps ($25-$50 size) per week on ' + p.name + ' (' + chain + ') so trader and LP tiers both register.', cost: '$' + (gas.txUsd * 2 + 0.15).toFixed(2) + ' in gas and swap fees weekly', time: '10 minutes a week' };
    } else if (cat.indexOf('derivative') >= 0 || cat.indexOf('perpetual') >= 0 || cat.indexOf('basis') >= 0) {
      primary = { text: 'Deposit $' + cap + ' USDC margin into ' + p.name + ' on ' + chain + ' and hold a delta-neutral or low-leverage hedged position.', cost: '$' + cap + ' margin + ' + gas.label, time: '20 minutes' };
      cadence = { text: 'Generate $500+ weekly maker/taker volume on ' + p.name + ' across separate UTC days while keeping open interest through funding.', cost: '$' + (gas.weeklyUsd + 0.5).toFixed(2) + ' in maker/taker fees and funding weekly', time: '15 minutes a week' };
    } else if (cat.indexOf('rwa') >= 0 || cat.indexOf('payment') >= 0) {
      primary = { text: 'Mint or subscribe $' + cap + ' into ' + p.name + "'s yield-bearing instrument on " + chain + ' and hold the position in your farming wallet.', cost: '$' + cap + ' principal (earns underlying yield) + ' + gas.label, time: '20 minutes' };
      cadence = { text: 'Claim or roll accrued yield distributions monthly on ' + p.name + ' without exiting principal below $' + cap + '.', cost: '$' + gas.txUsd + ' per monthly claim', time: '5 minutes a month' };
    } else if (cat.indexOf('prediction') >= 0) {
      primary = { text: 'Fund $' + cap + ' USDC on ' + p.name + ' (' + chain + ') and place staggered limit orders across 3 high-liquidity markets.', cost: '$' + cap + ' active bankroll + ' + gas.label, time: '20 minutes' };
      cadence = { text: 'Trade and settle at least 2 resolved markets per week on ' + p.name + ' to build realized volume and market-maker score.', cost: '$' + gas.weeklyUsd + ' in gas + ~1-2% bid-ask spread', time: '15 minutes a week' };
    } else {
      primary = { text: 'Deposit $' + cap + ' USDC into ' + p.name + "'s core contract on " + chain + ' and record the receipt token in your farm log.', cost: '$' + cap + ' principal + ' + gas.label, time: '15 minutes' };
      cadence = { text: 'Perform one on-chain interaction (deposit top-up, claim, or governance action) every 7-10 days on ' + chain + '.', cost: '$' + gas.weeklyUsd + ' per interaction', time: '10 minutes a week' };
    }
    var steps = [
      { text: 'Initialize a dedicated wallet on ' + chain + ' funded with $' + cap + ' plus a gas buffer so airdrop history stays isolated.', cost: '$' + Math.max(1, Math.ceil(gas.txUsd * 4)) + ' gas reserve', time: '5 minutes' },
      primary,
      cadence
    ];
    if (p.chains && p.chains.length >= 2) {
      var second = p.chains[1];
      var g2 = gasProfile(second);
      steps.push({ text: 'Mirror a secondary $' + Math.max(25, Math.round(cap * 0.4)) + ' position on ' + second + ' so multi-chain snapshots count both networks.', cost: '$' + Math.max(25, Math.round(cap * 0.4)) + ' capital + ' + g2.label, time: '15 minutes' });
    }
    steps.push(
      { text: 'Maintain the position unbroken for ' + hold + ' days across multiple snapshot windows before rotating capital elsewhere.', cost: '$' + cap + ' stays deployed (recoverable at exit)', time: hold + ' days' },
      { text: 'Monitor ' + p.name + "'s official TGE/points dashboard at claim time and verify contract addresses before signing any claim.", cost: '$0 verification; standard claim gas only', time: '10 minutes' }
    );
    return steps;
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) node.appendChild(x); });
      else if (typeof c === 'string') node.appendChild(document.createTextNode(c));
      else node.appendChild(c);
    }
    return node;
  }

  function readHash() {
    var h = window.location.hash.replace(/^#/, '');
    if (!h) return;
    var p = new URLSearchParams(h);
    if (p.get('tier')) state.tier = p.get('tier');
    if (p.get('q')) state.q = p.get('q');
    if (p.get('category')) state.category = p.get('category');
    if (p.get('chain')) state.chain = p.get('chain');
    if (p.get('sort')) state.sort = p.get('sort');
    if (p.get('dir')) state.dir = Number(p.get('dir')) || -1;
    if (p.get('p')) state.selected = p.get('p');
    if (p.get('sandbox') === '1') state.sandbox = true;
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.tier !== 'all') p.set('tier', state.tier);
    if (state.q) p.set('q', state.q);
    if (state.category !== 'all') p.set('category', state.category);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.sort !== 'implied') p.set('sort', state.sort);
    if (state.dir !== -1) p.set('dir', String(state.dir));
    if (state.selected) p.set('p', state.selected);
    if (state.sandbox) p.set('sandbox', '1');
    var s = p.toString();
    window.history.replaceState(null, '', s ? '#' + s : window.location.pathname + window.location.search);
  }

  function computeScoredRows() {
    var def = isDefaultModel();
    var list = DATA.rows.map(function (r) {
      if (def) {
        return Object.assign({}, r, {
          active_implied: r.implied_value_usd,
          active_rank: r.rank,
          active_airdrop: Math.max(1, Math.round(r.implied_value_usd * activeModel.airdrop_share))
        });
      }
      var calc = impliedOf(r, activeModel);
      return Object.assign({}, r, {
        active_implied: calc.implied,
        growth_multiplier: Math.round(calc.growthMult * 1e4) / 1e4,
        maturity_multiplier: Math.round(calc.matMult * 1e4) / 1e4,
        chain_multiplier: Math.round(calc.chainMult * 1e4) / 1e4,
        active_airdrop: Math.max(1, Math.round(calc.implied * activeModel.airdrop_share))
      });
    });
    if (!def) {
      list.sort(function (a, b) { return b.active_implied - a.active_implied || (a.slug < b.slug ? -1 : 1); });
      list.forEach(function (r, idx) { r.active_rank = idx + 1; });
    }
    return list;
  }

  function filterPreRows(scored) {
    var q = state.q.trim().toLowerCase();
    return scored.filter(function (r) {
      if (state.tier === 'watchlist' && r.tier !== 'watchlist') return false;
      if (state.tier === 'early' && r.tier !== 'early') return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains && r.chains.indexOf(state.chain) >= 0)) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category || '', (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function sortPreRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? -1 : a.age_days; bv = b.age_days === null ? -1 : b.age_days; }
      else if (key === 'mult') { av = a.category_multiple; bv = b.category_multiple; }
      else { av = a.active_implied; bv = b.active_implied; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function filterLiveRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.live.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains && r.chains.indexOf(state.chain) >= 0)) return false;
      if (!q) return true;
      return [r.name, r.slug, r.category || '', (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }

  function renderTopbar() {
    return el('header', { class: 'topbar' },
      el('div', { class: 'brand' },
        el('span', { class: 'pulse' }),
        el('span', { class: 'brand-title', text: 'Token Launch Radar' }),
        el('span', { class: 'brand-sub', text: 'Pre-token valuation & farming intelligence' })
      ),
      el('div', { class: 'meta-pills' },
        el('span', { class: 'pill' }, 'Snapshot ', el('b', { text: DATA.as_of })),
        el('span', { class: 'pill' }, 'Model ', el('b', { text: DATA.model_version })),
        el('span', { class: 'pill' }, 'Calibrated ', el('b', { text: DATA.live_peer_count + ' peers' }))
      )
    );
  }

  function renderHero(scored) {
    var totalFdv = scored.reduce(function (s, r) { return s + r.active_implied; }, 0);
    var totalAir = Math.round(totalFdv * activeModel.airdrop_share);
    return el('section', { class: 'hero' },
      el('div', null,
        el('h1', { text: DATA.board_size + ' pre-token protocols ranked by peer-calibrated FDV' }),
        el('p', { text: 'Covers all ' + DATA.watchlist_size + ' watchlist protocols (>=$' + Math.round(DATA.floor_usd / 1e6) + 'M TVL) plus ' + DATA.early_size + ' early pre-token protocols below the floor. Category Mcap/TVL multiples are calibrated directly from ' + DATA.live_peer_count + ' live-token protocols in the snapshot, with chain- and category-tailored farm steps.' })
      ),
      el('div', { class: 'kpi-grid' },
        el('div', { class: 'kpi' },
          el('span', { class: 'kpi-label', text: 'Watchlist Covered' }),
          el('span', { class: 'kpi-val amber', text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }),
          el('span', { class: 'kpi-sub', text: '100% floor (>=$' + Math.round(DATA.floor_usd / 1e6) + 'M TVL)' })
        ),
        el('div', { class: 'kpi' },
          el('span', { class: 'kpi-label', text: 'Implied Pre-Token FDV' }),
          el('span', { class: 'kpi-val accent', text: fmtUsd(totalFdv) }),
          el('span', { class: 'kpi-sub', text: '~' + fmtUsd(totalAir) + ' est. ' + Math.round(activeModel.airdrop_share * 100) + '% airdrop' })
        ),
        el('div', { class: 'kpi' },
          el('span', { class: 'kpi-label', text: 'Pre-Token Radar' }),
          el('span', { class: 'kpi-val', text: String(DATA.board_size) }),
          el('span', { class: 'kpi-sub', text: DATA.early_size + ' early (<$50M) + ' + DATA.watchlist_size + ' watchlist' })
        ),
        el('div', { class: 'kpi' },
          el('span', { class: 'kpi-label', text: 'Live Peer Benchmark' }),
          el('span', { class: 'kpi-val', text: DATA.global_median_multiple.toFixed(3) + 'x' }),
          el('span', { class: 'kpi-sub', text: 'median Mcap/TVL (' + DATA.live_peer_count + ' priced)' })
        )
      )
    );
  }

  function renderBenchmarks() {
    var preCats = new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }));
    var top8 = DATA.category_benchmarks.filter(function (b) { return preCats.has(b.category); }).slice(0, 8);
    var maxM = Math.max.apply(null, top8.map(function (b) { return b.shrunk_multiple; })) || 0.5;
    return el('section', { class: 'bench-panel' },
      el('div', { class: 'bench-head' },
        el('h2', { text: 'Empirical Category Multiples (Calibrated from Live-Token Peers)' }),
        el('span', { text: 'Click a category card to filter the radar · Prior k=' + activeModel.prior_weight })
      ),
      el('div', { class: 'bench-grid' },
        top8.map(function (b) {
          var active = state.category === b.category;
          return el('button', {
            type: 'button',
            class: 'bench-item',
            'aria-pressed': active ? 'true' : 'false',
            onclick: function () {
              state.category = active ? 'all' : b.category;
              writeHash();
              render();
            }
          },
            el('div', { class: 'bench-top' },
              el('b', { text: b.category }),
              el('span', { text: b.shrunk_multiple.toFixed(3) + 'x' })
            ),
            el('div', { class: 'bench-bar' }, el('i', { style: 'width:' + Math.max(8, Math.round((b.shrunk_multiple / maxM) * 100)) + '%' })),
            el('div', { class: 'bench-foot', text: b.peer_count + ' live peers (raw ' + b.raw_median.toFixed(2) + 'x)' })
          );
        })
      )
    );
  }

  function renderControls(filteredPre, filteredLive) {
    var cats = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chSet = new Set();
    DATA.rows.forEach(function (r) { (r.chains || []).forEach(function (c) { chSet.add(c); }); });
    var chains = Array.from(chSet).sort();

    var search = el('input', { type: 'search', id: 'q', value: state.q, placeholder: 'Search protocol or chain...', 'aria-label': 'Search protocols' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });

    var catSel = el('select', { id: 'category', 'aria-label': 'Category filter' },
      el('option', { value: 'all', text: 'All categories (' + cats.length + ')' }),
      cats.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    catSel.addEventListener('change', function () { state.category = catSel.value; writeHash(); render(); });

    var chSel = el('select', { id: 'chain', 'aria-label': 'Chain filter' },
      el('option', { value: 'all', text: 'All chains (' + chains.length + ')' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chSel.addEventListener('change', function () { state.chain = chSel.value; writeHash(); render(); });

    var tierTab = function (id, label) {
      return el('button', {
        type: 'button',
        'aria-pressed': state.tier === id ? 'true' : 'false',
        text: label,
        onclick: function () { state.tier = id; writeHash(); render(); }
      });
    };

    var shown = state.tier === 'live' ? filteredLive.length : filteredPre.length;
    var filteredFdv = state.tier === 'live'
      ? filteredLive.reduce(function (s, r) { return s + (r.mcap_usd || 0); }, 0)
      : filteredPre.reduce(function (s, r) { return s + r.active_implied; }, 0);

    return el('div', { class: 'controls' },
      el('div', { class: 'field' },
        el('label', { text: 'Universe' }),
        el('div', { class: 'tabs' },
          tierTab('all', 'All Pre-Token (' + DATA.board_size + ')'),
          tierTab('watchlist', 'Watchlist (' + DATA.watchlist_size + ')'),
          tierTab('early', 'Early <$50M (' + DATA.early_size + ')'),
          tierTab('live', 'Token Live (' + DATA.live_size + ')')
        )
      ),
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSel),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chSel),
      el('button', {
        type: 'button',
        class: 'btn' + (state.sandbox ? ' active' : ''),
        text: 'Model Sandbox',
        onclick: function () { state.sandbox = !state.sandbox; writeHash(); render(); }
      }),
      (state.q || state.category !== 'all' || state.chain !== 'all' || state.tier !== 'all') ? el('button', {
        type: 'button',
        class: 'btn',
        text: 'Reset',
        onclick: function () {
          state.q = ''; state.category = 'all'; state.chain = 'all'; state.tier = 'all';
          writeHash(); render();
        }
      }) : null,
      el('div', { class: 'summary-right' },
        el('div', null, el('b', { text: shown + ' rows' }), state.tier === 'live' ? ' · Mcap ' + fmtUsd(filteredFdv) : ' · FDV ' + fmtUsd(filteredFdv))
      )
    );
  }

  function renderSandbox() {
    var box = el('div', { class: 'sandbox', hidden: state.sandbox ? null : '' });
    if (!state.sandbox) return box;
    function slider(label, key, min, max, step, fmt) {
      var inp = el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(activeModel[key]) });
      inp.addEventListener('input', function () {
        activeModel[key] = Number(inp.value);
        render();
      });
      return el('div', { class: 'slider-box' },
        el('div', { class: 'slider-top' }, el('span', { text: label }), el('b', { text: fmt(activeModel[key]) })),
        inp
      );
    }
    box.appendChild(slider('7d Growth Weight', 'growth_weight', 0, 1.5, 0.1, function (v) { return v.toFixed(1) + 'x'; }));
    box.appendChild(slider('Maturity Spread', 'maturity_range', 0, 0.8, 0.05, function (v) { return '+' + v.toFixed(2) + 'x'; }));
    box.appendChild(slider('Chain Breadth Step', 'chain_step', 0, 0.1, 0.01, function (v) { return '+' + Math.round(v * 100) + '%/chain'; }));
    box.appendChild(slider('Airdrop Allocation', 'airdrop_share', 0.05, 0.25, 0.01, function (v) { return Math.round(v * 100) + '%'; }));
    return box;
  }

  function sortTh(key, label) {
    return el('th', { scope: 'col' },
      el('button', {
        type: 'button',
        onclick: function () {
          if (state.sort === key) state.dir = -state.dir;
          else { state.sort = key; state.dir = key === 'name' ? 1 : -1; }
          writeHash(); render();
        }
      }, label, state.sort === key ? el('span', { text: state.dir < 0 ? ' ▼' : ' ▲' }) : null)
    );
  }

  function renderPreTable(list) {
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h3', { text: 'No pre-token protocols match these filters' }),
        el('p', { text: 'Clear search or reset category/chain filters to view all 178 rows.' })
      ));
    }
    var maxVal = Math.max.apply(null, list.map(function (r) { return r.active_implied; })) || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var gCls = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var chainLabel = r.chains && r.chains.length ? r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') : 'unlisted';
      tbody.appendChild(el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: '#' + r.active_rank }),
        el('td', null, el('div', { class: 'proto-cell' },
          el('span', { class: 'badge ' + (r.tier === 'watchlist' ? 'wl' : 'early'), text: r.tier === 'watchlist' ? 'WL' : 'EARLY' }),
          el('div', null,
            el('div', { class: 'proto-name', text: r.name }),
            el('div', { class: 'proto-sub', text: (r.category || 'Other') + ' · ' + chainLabel })
          )
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + gCls, text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: r.category_multiple.toFixed(2) + 'x' }),
        el('td', null, el('div', { class: 'val-cell' },
          el('div', { class: 'val-bar' }, el('i', { style: 'width:' + Math.max(4, Math.round((r.active_implied / maxVal) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.active_implied) })
        )),
        el('td', { class: 'num pos', text: fmtUsd(r.active_airdrop) })
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('thead', null, el('tr', null,
            sortTh('implied', 'Rank'),
            sortTh('name', 'Protocol & Chains'),
            sortTh('tvl', 'TVL'),
            sortTh('growth', '7d'),
            sortTh('age', 'Age'),
            sortTh('mult', 'Peer Mult'),
            sortTh('implied', 'Implied FDV'),
            el('th', { scope: 'col', text: Math.round(activeModel.airdrop_share * 100) + '% Pool' })
          )),
          tbody
        )
      )
    );
  }

  function renderLiveTable(list) {
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h3', { text: 'No live-token peers match these filters' })
      ));
    }
    var tbody = el('tbody');
    list.forEach(function (r) {
      var gCls = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      tbody.appendChild(el('tr', null,
        el('td', null, el('span', { class: 'badge live', text: 'LIVE' })),
        el('td', null, el('div', { class: 'proto-name', text: r.name }), el('div', { class: 'proto-sub', text: (r.category || 'Other') + ' · ' + (r.chains || []).slice(0, 3).join(', ') })),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + gCls, text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num pos', text: r.mcap_tvl_ratio !== null ? r.mcap_tvl_ratio.toFixed(3) + 'x' : 'n/a' })
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('thead', null, el('tr', null,
            el('th', { text: 'Status' }),
            el('th', { text: 'Live Protocol (Reference Peer)' }),
            el('th', { text: 'TVL' }),
            el('th', { text: '7d' }),
            el('th', { text: 'Market Cap' }),
            el('th', { text: 'Mcap / TVL' })
          )),
          tbody
        )
      )
    );
  }

  function renderModelFooter() {
    var m = activeModel;
    return el('section', { class: 'model-note' },
      el('h2', { text: 'Model Specification (' + DATA.model_version + ')' }),
      el('div', {
        class: 'formula',
        text: 'implied_fdv = round( tvl_usd * cat_shrunk_mult * (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ')/100 * ' + m.growth_weight + ') * (' + m.maturity_floor + ' + min(age, ' + m.maturity_days + ')/' + m.maturity_days + ' * ' + m.maturity_range + ') * (1 + min(chains-1, ' + m.chain_max_extra + ') * ' + m.chain_step + ') )'
      }),
      el('p', { text: 'Category multiples are shrunk toward the snapshot median (' + DATA.global_median_multiple.toFixed(3) + 'x across ' + DATA.live_peer_count + ' live tokens) with prior weight k=' + m.prior_weight + '. Implied FDV is a deterministic snapshot estimate, never a token price guarantee.' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); render(); });

  function openDetail(slug) {
    var scored = computeScoredRows();
    var row = scored.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    if (state.selected !== slug) {
      state.selected = slug;
      writeHash();
    }
    dialog.textContent = '';
    var calc = impliedOf(row, activeModel);
    var bench = DATA.category_benchmarks.filter(function (b) { return b.category === (row.category || 'Other'); })[0];
    var steps = farmSteps(row);

    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('div', { class: 'detail-tags' },
          el('span', { class: 'badge ' + (row.tier === 'watchlist' ? 'wl' : 'early'), text: 'Rank #' + row.active_rank + ' · ' + (row.tier === 'watchlist' ? 'Watchlist >=$50M' : 'Early <$50M') }),
          el('span', { class: 'chain-pill', text: row.category || 'Other' })
        ),
        el('h2', { id: 'detail-title', text: row.name }),
        el('div', { class: 'detail-tags', style: 'margin-top:8px' },
          (row.chains && row.chains.length ? row.chains : ['Unlisted']).map(function (c) { return el('span', { class: 'chain-pill', text: c }); })
        )
      ),
      el('button', { type: 'button', class: 'close-btn', text: 'Close', onclick: function () { dialog.close(); } })
    ));

    dialog.appendChild(el('section', { class: 'detail-sec' },
      el('h3', { text: 'Valuation Breakdown' }),
      el('div', { class: 'eq-grid' },
        el('div', { class: 'eq-row' }, el('span', { text: 'Total Value Locked (TVL)' }), el('b', { text: fmtUsd(row.tvl_usd) })),
        el('div', { class: 'eq-row' }, el('span', { text: 'Category Peer Multiple' + (bench ? ' (n=' + bench.peer_count + ')' : ' (global)') }), el('b', { text: row.category_multiple.toFixed(4) + 'x' })),
        el('div', { class: 'eq-row' }, el('span', { text: '7d Growth (' + fmtPct(row.change_7d) + ')' }), el('b', { text: calc.growthMult.toFixed(4) + 'x' })),
        el('div', { class: 'eq-row' }, el('span', { text: 'Pre-Token Age (' + fmtAge(row.age_days) + ')' }), el('b', { text: calc.matMult.toFixed(4) + 'x' })),
        el('div', { class: 'eq-row' }, el('span', { text: 'Multi-Chain Breadth (' + (row.chains ? row.chains.length : 0) + ')' }), el('b', { text: calc.chainMult.toFixed(4) + 'x' })),
        el('div', { class: 'eq-row total' }, el('span', { text: 'Implied FDV' }), el('b', { text: fmtUsd(calc.implied) })),
        el('div', { class: 'eq-row' }, el('span', { text: 'Est. ' + Math.round(activeModel.airdrop_share * 100) + '% Airdrop Pool' }), el('b', { text: fmtUsd(Math.round(calc.implied * activeModel.airdrop_share)) }))
      ),
      el('div', {
        class: 'parity',
        text: isDefaultModel()
          ? 'Browser parity: ' + fmtUsd(calc.implied) + (calc.implied === row.implied_value_usd ? ' (exact match with board.json)' : ' (differs from board.json)')
          : 'Sandbox preview active (board.json baseline: ' + fmtUsd(row.implied_value_usd) + ')'
      })
    ));

    dialog.appendChild(el('section', { class: 'detail-sec' },
      el('h3', { text: 'Actionable Farm Plan (' + steps.length + ' Steps)' }),
      el('ol', { class: 'steps-list' }, steps.map(function (st, idx) {
        return el('li', { class: 'step-card' },
          el('span', { class: 'step-num', text: String(idx + 1) }),
          el('div', { class: 'step-body' },
            el('p', { text: st.text }),
            el('div', { class: 'step-meta' },
              el('span', { class: 'tag-cost', text: 'Cost: ' + st.cost }),
              el('span', { class: 'tag-time', text: 'Time: ' + st.time })
            )
          )
        );
      }))
    ));

    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    var scored = computeScoredRows();
    var filteredPre = sortPreRows(filterPreRows(scored));
    var filteredLive = filterLiveRows();
    var focusId = document.activeElement && document.activeElement.id;
    var selStart = focusId === 'q' ? document.activeElement.selectionStart : null;

    app.textContent = '';
    var shell = el('div', { class: 'shell' },
      renderTopbar(),
      renderHero(scored),
      renderBenchmarks(),
      renderControls(filteredPre, filteredLive),
      renderSandbox(),
      state.tier === 'live' ? renderLiveTable(filteredLive) : renderPreTable(filteredPre),
      renderModelFooter()
    );
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);

    if (focusId === 'q') {
      var qEl = document.getElementById('q');
      if (qEl) { qEl.focus(); if (selStart !== null) qEl.setSelectionRange(selStart, selStart); }
    }
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
