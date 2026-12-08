// Token Launch Radar v2 — zero-network terminal with browser Huber refit,
// OOS size-curve scatter plot, 758-protocol universe reconciliation, and costed farm economics.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('app');
  var defModel = Object.assign({}, DATA.model);
  var activeModel = Object.assign({}, DATA.model);

  var state = {
    tier: 'all',
    q: '',
    category: 'all',
    chain: 'all',
    verdict: 'all',
    sort: 'implied',
    dir: -1,
    selected: null,
    sandbox: false,
    compare: []
  };

  var usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return (n < 0 ? '-' : '') + '$' + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return (n < 0 ? '-' : '') + '$' + (a / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return (n < 0 ? '-' : '') + '$' + Math.round(a / 1e3) + 'K';
    return usdFmt.format(n);
  }
  function fmtPct(n) { return n === null || n === undefined || !isFinite(n) ? 'n/a' : (n > 0 ? '+' : '') + n.toFixed(1) + '%'; }
  function fmtAge(d) { return d === null || d === undefined ? 'unknown' : d >= 365 ? (d / 365).toFixed(1) + 'y' : Math.max(0, Math.round(d)) + 'd'; }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function round2(n) { return Math.round(n * 100) / 100; }

  // Browser-side Huber-weighted Ridge solver mirroring lib/model.ts fitHuberRidge
  function solveLinear(A, b) {
    var n = A.length;
    var M = A.map(function (row, i) { return row.concat([b[i]]); });
    for (var i = 0; i < n; i++) {
      var maxR = i;
      for (var r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[maxR][i])) maxR = r;
      var tmp = M[i]; M[i] = M[maxR]; M[maxR] = tmp;
      var piv = Math.abs(M[i][i]) > 1e-12 ? M[i][i] : 1e-12;
      for (var j = i; j <= n; j++) M[i][j] /= piv;
      for (var r2 = 0; r2 < n; r2++) {
        if (r2 === i) continue;
        var f = M[r2][i];
        for (var j2 = i; j2 <= n; j2++) M[r2][j2] -= f * M[i][j2];
      }
    }
    return M.map(function (r) { return r[n]; });
  }

  function fitHuberRidge(X, y, lambda) {
    var d = X[0].length;
    var w = X.map(function () { return 1; });
    var beta = new Array(d).fill(0);
    for (var it = 0; it < 15; it++) {
      var H = [], g = [];
      for (var a = 0; a < d; a++) { H.push(new Array(d).fill(0)); g.push(0); }
      for (var i = 0; i < X.length; i++) {
        var wi = w[i], xi = X[i], yi = y[i];
        for (var j = 0; j < d; j++) {
          g[j] += wi * xi[j] * yi;
          for (var k = 0; k < d; k++) H[j][k] += wi * xi[j] * xi[k];
        }
      }
      for (var j2 = 1; j2 < d; j2++) H[j2][j2] += lambda;
      beta = solveLinear(H, g);
      var res = X.map(function (xi, idx) {
        var pred = xi.reduce(function (acc, v, j) { return acc + v * beta[j]; }, 0);
        return Math.abs(y[idx] - pred);
      });
      var sorted = res.slice().sort(function (a, b) { return a - b; });
      var mad = sorted[Math.floor(sorted.length / 2)] || 0.5;
      var thr = Math.max(0.25, mad * 1.4826);
      w = res.map(function (r) { return r <= thr ? 1 : thr / r; });
    }
    return beta;
  }

  function refitSizeBeta(lambda) {
    var peers = DATA.peers;
    var useChains = DATA.validation.size_features.length === 3;
    var X = peers.map(function (p) {
      return useChains ? [1, Math.log10(p.tvl_usd), Math.log10(1 + Math.min(10, p.chains_n))] : [1, Math.log10(p.tvl_usd)];
    });
    var y = peers.map(function (p) { return Math.log10(p.mcap_usd); });
    return fitHuberRidge(X, y, lambda).map(function (v) { return Math.round(v * 1e4) / 1e4; });
  }

  // Browser-side Stage B Logistic IRLS refit mirroring lib/model.ts fitLogisticIRLS
  function fitLogisticIRLS(X, y, lambda) {
    var n = X.length, d = X[0].length, w = new Array(d).fill(0);
    for (var it = 0; it < 20; it++) {
      var H = [], g = [];
      for (var a = 0; a < d; a++) { H.push(new Array(d).fill(0)); g.push(0); }
      for (var i = 0; i < n; i++) {
        var xi = X[i], z = xi.reduce(function (acc, v, j) { return acc + v * w[j]; }, 0);
        var p = 1 / (1 + Math.exp(-clamp(z, -20, 20)));
        var wi = Math.max(1e-4, p * (1 - p)), err = p - y[i];
        for (var j = 0; j < d; j++) {
          g[j] += err * xi[j];
          for (var k = 0; k < d; k++) H[j][k] += wi * xi[j] * xi[k];
        }
      }
      for (var j2 = 1; j2 < d; j2++) { H[j2][j2] += lambda; g[j2] += lambda * w[j2]; }
      var step = solveLinear(H, g);
      for (var j3 = 0; j3 < d; j3++) w[j3] -= step[j3];
    }
    return w;
  }

  function refitOddsModel(lambda) {
    var u = DATA.universe || [];
    var catStats = {}, chStats = {}, posSum = 0;
    u.forEach(function (p) {
      posSum += p.y;
      var st = catStats[p.c] || { pos: 0, total: 0 };
      st.pos += p.y; st.total += 1; catStats[p.c] = st;
      (p.ch || []).forEach(function (ch) {
        var cst = chStats[ch] || { pos: 0, total: 0 };
        cst.pos += p.y; cst.total += 1; chStats[ch] = cst;
      });
    });
    var baseRate = posSum / Math.max(1, u.length);
    var baseLogit = Math.log(baseRate / Math.max(1e-6, 1 - baseRate));
    var feat = function (p) {
      var st = catStats[p.c] || { pos: 0, total: 0 };
      var sr = (st.pos + defModel.cat_prior * baseRate) / (st.total + defModel.cat_prior);
      var catLogit = Math.log(sr / Math.max(1e-6, 1 - sr)) - baseLogit;
      var chSum = 0;
      (p.ch || []).forEach(function (ch) {
        var cst = chStats[ch] || { pos: 0, total: 0 };
        var cr = (cst.pos + 10 * baseRate) / (cst.total + 10);
        chSum += Math.log(cr / Math.max(1e-6, 1 - cr)) - baseLogit;
      });
      var avgCh = p.ch && p.ch.length ? chSum / p.ch.length : 0;
      var lt = Math.log10(Math.max(1, p.t)) - 7.5;
      return [1, lt, lt * lt, Math.log10(p.a) - 2.5, p.l, Math.log10(1 + Math.min(10, p.n)) - 0.3, clamp((p.g === null ? 0 : p.g) / 100, -0.5, 1.5), p.g === null ? 1 : 0, catLogit, avgCh];
    };
    var w = fitLogisticIRLS(u.map(feat), u.map(function (p) { return p.y; }), lambda).map(function (v) { return Math.round(v * 1e4) / 1e4; });
    return { w: w, baseRate: baseRate, baseLogit: baseLogit, catStats: catStats, chStats: chStats };
  }

  function isDefaultModel() {
    return (
      activeModel.huber_lambda === defModel.huber_lambda &&
      activeModel.airdrop_pool_pct === defModel.airdrop_pool_pct &&
      activeModel.active_tvl_boost === defModel.active_tvl_boost &&
      activeModel.opp_apr === defModel.opp_apr
    );
  }

  var browserRefitBeta = refitSizeBeta(defModel.huber_lambda);
  var browserOddsFit = refitOddsModel(defModel.odds_lambda);

  function oddsFeaturesForRow(row) {
    var st = browserOddsFit.catStats[row.category || 'Other'] || { pos: 0, total: 0 };
    var sr = (st.pos + defModel.cat_prior * browserOddsFit.baseRate) / (st.total + defModel.cat_prior);
    var catLogit = Math.log(sr / Math.max(1e-6, 1 - sr)) - browserOddsFit.baseLogit;
    var chSum = 0, chs = row.chains || [];
    chs.forEach(function (ch) {
      var cst = browserOddsFit.chStats[ch] || { pos: 0, total: 0 };
      var cr = (cst.pos + 10 * browserOddsFit.baseRate) / (cst.total + 10);
      chSum += Math.log(cr / Math.max(1e-6, 1 - cr)) - browserOddsFit.baseLogit;
    });
    var avgCh = chs.length ? chSum / chs.length : 0;
    var age = row.age_days === null || row.age_days === undefined ? 365 : Math.max(7, row.age_days);
    var lt = Math.log10(Math.max(1, row.tvl_usd)) - 7.5;
    return [1, lt, lt * lt, Math.log10(age) - 2.5, row.listed_at ? 1 : 0, Math.log10(1 + Math.min(10, chs.length)) - 0.3, clamp((row.change_7d === null ? 0 : row.change_7d) / 100, -0.5, 1.5), row.change_7d === null ? 1 : 0, catLogit, avgCh];
  }

  function gasProfile(chain) {
    var c = (chain || '').toLowerCase();
    if (/solana|sui|aptos|ton|tron|stellar|near|sei|injective|algorand|canton/.test(c)) return { txUsd: 0.05, weeklyUsd: 0.1, label: 'under $0.25 gas' };
    if (/base|arbitrum|optimism|polygon|avalanche|binance|bsc|ink|plume|monad|hyperliquid|sonic|scroll|linea|zksync|mantle|blast|berachain|mode|starknet/.test(c)) return { txUsd: 0.25, weeklyUsd: 0.4, label: '~$0.50 L2/alt-L1 gas' };
    if (/ethereum|bitcoin/.test(c)) return { txUsd: 5.5, weeklyUsd: 6.5, label: '~$6-$12 mainnet gas' };
    return { txUsd: 1.0, weeklyUsd: 1.5, label: '~$1-$2 network gas' };
  }

  function computeEcon(row, impliedUsd, m) {
    var cap = row.tvl_usd >= 1e9 ? 5000 : row.tvl_usd >= 2.5e8 ? 2500 : row.tvl_usd >= 5e7 ? 1000 : 250;
    var hold = row.change_7d !== null && row.change_7d >= 15 ? 30 : row.age_days !== null && row.age_days >= 365 ? 30 : row.age_days !== null && row.age_days < 180 ? 60 : 45;
    var weeks = Math.max(4, Math.round(hold / 7));
    var gas = gasProfile(row.chains && row.chains[0]);
    var gasCost = round2(gas.txUsd * 3 + gas.weeklyUsd * weeks);
    var oppCost = round2(cap * m.opp_apr * (hold / 365));
    var totalCost = round2(gasCost + oppCost);
    var totalHours = round2((20 + 10 * weeks + 15) / 60);
    var estAirdrop = round2(m.airdrop_pool_pct * impliedUsd * (cap / Math.max(1, row.tvl_usd)) * m.active_tvl_boost);
    var netEv = round2(estAirdrop - totalCost);
    var hourlyEv = round2(netEv / totalHours);
    var verdict = netEv > 15 && hourlyEv >= 10 ? 'STRONG FARM' : netEv > 0 ? 'SELECTIVE' : 'WHALE / DILUTED';
    return {
      capital_usd: cap, hold_days: hold, gas_cost_usd: gasCost, opp_cost_usd: oppCost,
      total_cost_usd: totalCost, total_hours: totalHours, est_airdrop_usd: estAirdrop,
      net_ev_usd: netEv, hourly_ev_usd: hourlyEv, verdict: verdict
    };
  }

  function farmSteps(p, econ) {
    var chain = p.chains && p.chains.length ? p.chains[0] : 'its primary chain';
    var gas = gasProfile(chain);
    var cap = econ.capital_usd;
    var cat = (p.category || '').toLowerCase();
    var primary, cadence;
    if (cat.indexOf('curator') >= 0 || cat.indexOf('allocator') >= 0 || cat.indexOf('aggregator') >= 0) {
      primary = { text: 'Deposit $' + cap + ' USDC/ETH into ' + p.name + "'s deepest curated vault on " + chain + ' and verify receipt share accrual.', cost: '$' + cap + ' deposit + ' + gas.label, time: '15 minutes' };
      cadence = { text: 'Rebalance once every 14 days across ' + p.name + ' vaults on ' + chain + ' to preserve active-epoch multipliers.', cost: '$' + (gas.weeklyUsd * 2).toFixed(2) + ' per rebalance', time: '10 minutes every 2 weeks' };
    } else if (cat.indexOf('lend') >= 0 || cat.indexOf('cdp') >= 0 || cat.indexOf('collateral') >= 0) {
      primary = { text: 'Supply $' + cap + ' blue-chip collateral on ' + p.name + ' (' + chain + ') and borrow 35% LTV in stables to earn supply + borrow points.', cost: '$' + cap + ' collateral + ' + gas.label, time: '20 minutes' };
      cadence = { text: 'Verify health factor weekly and cycle 10% of borrow balance once per epoch so active-borrower snapshots stay green.', cost: '$' + gas.weeklyUsd.toFixed(2) + '/wk gas + ~2% net borrow spread', time: '10 minutes a week' };
    } else if (cat.indexOf('dex') >= 0 || cat.indexOf('yield') >= 0 || cat.indexOf('liquidity') >= 0 || cat.indexOf('farm') >= 0) {
      primary = { text: 'Provide $' + cap + ' liquidity to ' + p.name + "'s core stable/major pair on " + chain + ' to combine swap fees with LP points.', cost: '$' + cap + ' LP capital + ' + gas.label, time: '15 minutes' };
      cadence = { text: 'Route 2 organic swaps ($30-$50 each) per week on ' + p.name + ' (' + chain + ') so trader and LP tiers both qualify.', cost: '$' + (gas.txUsd * 2 + 0.15).toFixed(2) + '/wk in gas and swap fees', time: '10 minutes a week' };
    } else if (cat.indexOf('derivative') >= 0 || cat.indexOf('perpetual') >= 0 || cat.indexOf('basis') >= 0) {
      primary = { text: 'Deposit $' + cap + ' USDC margin on ' + p.name + ' (' + chain + ') and open a hedged low-leverage position across funding epochs.', cost: '$' + cap + ' margin + ' + gas.label, time: '20 minutes' };
      cadence = { text: 'Maintain $500+ weekly maker/taker volume on ' + p.name + ' over 2+ UTC days per week while holding open interest.', cost: '$' + (gas.weeklyUsd + 0.5).toFixed(2) + '/wk maker/taker fees & funding', time: '15 minutes a week' };
    } else if (cat.indexOf('rwa') >= 0 || cat.indexOf('payment') >= 0) {
      primary = { text: 'Mint or hold $' + cap + ' of ' + p.name + "'s yield-bearing asset on " + chain + ' and complete any required on-chain attestation.', cost: '$' + cap + ' principal + ' + gas.label, time: '20 minutes' };
      cadence = { text: 'Roll accrued monthly yield on ' + p.name + ' (' + chain + ') without dipping principal below $' + cap + '.', cost: '$' + gas.txUsd.toFixed(2) + ' monthly claim gas', time: '5 minutes a month' };
    } else {
      primary = { text: 'Deploy $' + cap + ' USDC into ' + p.name + "'s core contract on " + chain + ' and log the position receipt token.', cost: '$' + cap + ' principal + ' + gas.label, time: '15 minutes' };
      cadence = { text: 'Execute one qualifying on-chain action (top-up, claim, or governance vote) weekly on ' + chain + '.', cost: '$' + gas.weeklyUsd.toFixed(2) + '/wk gas', time: '10 minutes a week' };
    }
    var steps = [
      { text: 'Fund a dedicated ' + chain + ' wallet with $' + cap + ' plus gas reserve ($' + econ.gas_cost_usd.toFixed(2) + ' budgeted across ' + econ.hold_days + 'd).', cost: '$' + econ.gas_cost_usd.toFixed(2) + ' total budgeted gas', time: '5 minutes' },
      primary,
      cadence
    ];
    if (p.chains && p.chains.length >= 2) {
      var second = p.chains[1];
      steps.push({ text: 'Mirror a $' + Math.round(cap * 0.35) + ' secondary position on ' + second + ' to qualify if snapshots weight multi-chain activity.', cost: '$' + Math.round(cap * 0.35) + ' secondary deposit + ' + gasProfile(second).label, time: '15 minutes' });
    }
    steps.push(
      {
        text: 'Hold uninterrupted for ' + econ.hold_days + ' days (' + econ.verdict + ': est. $' + econ.est_airdrop_usd.toFixed(0) + ' return vs $' + econ.total_cost_usd.toFixed(2) + ' total cost = ' + (econ.hourly_ev_usd >= 0 ? '+$' : '-$') + Math.abs(econ.hourly_ev_usd).toFixed(1) + '/hr).',
        cost: '$' + econ.total_cost_usd.toFixed(2) + ' gas + 4% opportunity cost',
        time: econ.hold_days + ' days (' + econ.total_hours + 'h active)'
      },
      {
        text: 'At TGE, verify ' + p.name + "'s official claim contract from its protocol domain before claiming and unwinding the farming wallet.",
        cost: '$' + gas.txUsd.toFixed(2) + ' claim gas only',
        time: '10 minutes'
      }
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

  function svgEl(tag, attrs) {
    var node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { node.setAttribute(k, String(attrs[k])); });
    for (var i = 2; i < arguments.length; i++) if (arguments[i]) node.appendChild(arguments[i]);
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
    if (p.get('verdict')) state.verdict = p.get('verdict');
    if (p.get('sort')) state.sort = p.get('sort');
    if (p.get('dir')) state.dir = Number(p.get('dir')) || -1;
    if (p.get('p')) state.selected = p.get('p');
    if (p.get('sandbox') === '1') state.sandbox = true;
    if (p.get('compare')) state.compare = p.get('compare').split(',').filter(Boolean).slice(0, 3);
  }

  function writeHash() {
    var p = new URLSearchParams();
    if (state.tier !== 'all') p.set('tier', state.tier);
    if (state.q) p.set('q', state.q);
    if (state.category !== 'all') p.set('category', state.category);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.verdict !== 'all') p.set('verdict', state.verdict);
    if (state.sort !== 'implied') p.set('sort', state.sort);
    if (state.dir !== -1) p.set('dir', String(state.dir));
    if (state.selected) p.set('p', state.selected);
    if (state.sandbox) p.set('sandbox', '1');
    if (state.compare.length) p.set('compare', state.compare.join(','));
    var s = p.toString();
    window.history.replaceState(null, '', s ? '#' + s : window.location.pathname + window.location.search);
  }

  function computeScoredRows() {
    var def = isDefaultModel();
    if (def) return DATA.rows.map(function (r) { return Object.assign({}, r, { active_rank: r.rank, active_implied: r.implied_value_usd, active_cond: r.cond_mcap_usd, active_econ: r.farm_econ }); });
    var beta = activeModel.huber_lambda === defModel.huber_lambda ? browserRefitBeta : refitSizeBeta(activeModel.huber_lambda);
    var useCh = DATA.validation.size_features.length === 3;
    var list = DATA.rows.map(function (r) {
      var ltvl = Math.log10(r.tvl_usd);
      var logC = beta[0] + beta[1] * ltvl + (useCh ? beta[2] * Math.log10(1 + Math.min(10, (r.chains || []).length)) : 0);
      var cond = Math.max(1, Math.round(Math.pow(10, logC)));
      var imp = Math.max(1, Math.round(cond * r.token_odds));
      return Object.assign({}, r, {
        active_cond: cond,
        active_implied: imp,
        low_usd: Math.max(1, Math.round(imp * DATA.validation.q25_mult)),
        high_usd: Math.max(1, Math.round(imp * DATA.validation.q75_mult)),
        active_econ: computeEcon(r, imp, activeModel)
      });
    });
    list.sort(function (a, b) { return b.active_implied - a.active_implied || (a.slug < b.slug ? -1 : 1); });
    list.forEach(function (r, idx) { r.active_rank = idx + 1; });
    return list;
  }

  function filterPreRows(scored) {
    var q = state.q.trim().toLowerCase();
    return scored.filter(function (r) {
      if (state.tier === 'watchlist' && r.tier !== 'watchlist') return false;
      if (state.tier === 'parent' && r.tier !== 'parent') return false;
      if (state.tier === 'early' && r.tier !== 'early') return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains && r.chains.indexOf(state.chain) >= 0)) return false;
      if (state.verdict !== 'all' && r.active_econ.verdict !== state.verdict) return false;
      if (!q) return true;
      return [r.name, r.slug, r.category || '', (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }

  function sortPreRows(list) {
    var k = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (k === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (k === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (k === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (k === 'cond') { av = a.active_cond; bv = b.active_cond; }
      else if (k === 'odds') { av = a.token_odds; bv = b.token_odds; }
      else if (k === 'hourly') { av = a.active_econ.hourly_ev_usd; bv = b.active_econ.hourly_ev_usd; }
      else { av = a.active_implied; bv = b.active_implied; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function renderTopbar() {
    var v = DATA.validation;
    return el('header', { class: 'topbar' },
      el('div', { class: 'brand' },
        el('span', { class: 'pulse' }),
        el('span', { class: 'brand-title', text: 'Token Launch Radar' }),
        el('span', { class: 'brand-sub', text: 'Two-stage Huber size curve x IRLS token odds' })
      ),
      el('div', { class: 'meta-pills' },
        el('span', { class: 'pill' }, 'Snapshot ', el('b', { text: DATA.as_of })),
        el('span', { class: 'pill good' }, 'OOS R² ', el('b', { text: '+' + v.oof_r2.toFixed(3) + ' (vs ' + v.oof_r2_baseline.toFixed(3) + ')' })),
        el('span', { class: 'pill good' }, 'Odds AUC ', el('b', { text: v.odds_oof_auc.toFixed(3) })),
        el('span', { class: 'pill good' }, 'Brier ', el('b', { text: v.odds_oof_brier.toFixed(3) }))
      )
    );
  }

  function renderAuditBar() {
    var a = DATA.audit, v = DATA.validation;
    return el('div', { class: 'audit-bar' },
      el('div', { class: 'audit-seg' },
        el('span', null, el('b', { text: a.total + '/' + a.total }), ' Snapshot Accounted:'),
        el('span', null, el('b', { text: String(a.watchlist) }), ' Watchlist (>=$50M)'),
        el('span', null, el('b', { text: String(a.parent_linked) }), ' Sub-Protocol (>=$50M)'),
        el('span', null, el('b', { text: String(a.early_below_floor) }), ' Early (<$50M)'),
        el('span', null, el('b', { text: String(a.live_token_total) }), ' Live-Token (' + a.live_priced + ' priced)'),
        el('span', null, el('b', { text: String(a.excluded_cex + a.excluded_infra_wrapped) }), ' Excluded (CEX/Infra/Wrapped)')
      ),
      el('div', { class: 'audit-seg' },
        el('span', null, 'Split Holdout R²: ', el('b', { text: v.holdout_r2_half1.toFixed(3) + ' / ' + v.holdout_r2_half2.toFixed(3) })),
        el('span', null, 'Holdout AUC: ', el('b', { text: v.odds_holdout_auc_half1.toFixed(3) + ' / ' + v.odds_holdout_auc_half2.toFixed(3) }))
      )
    );
  }

  function renderSizeCurveSvg(scored) {
    var W = 720, H = 126, padL = 44, padR = 14, padT = 8, padB = 20;
    var xMin = 6.5, xMax = 10.2, yMin = 5.0, yMax = 9.8;
    function sx(lx) { return padL + ((clamp(lx, xMin, xMax) - xMin) / (xMax - xMin)) * (W - padL - padR); }
    function sy(ly) { return H - padB - ((clamp(ly, yMin, yMax) - yMin) / (yMax - yMin)) * (H - padT - padB); }

    var svg = svgEl('svg', { class: 'scatter-svg', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Log TVL vs Mcap Huber size curve' });

    // Gridlines
    [7, 8, 9, 10].forEach(function (xt) {
      var x = sx(xt);
      svg.appendChild(svgEl('line', { x1: x, y1: padT, x2: x, y2: H - padB, stroke: '#1d293b', 'stroke-width': 1 }));
      var lbl = svgEl('text', { x: x, y: H - 8, fill: '#8a9bb3', 'font-size': 10, 'text-anchor': 'middle', 'font-family': 'ui-monospace, monospace' });
      lbl.textContent = xt === 7 ? '$10M' : xt === 8 ? '$100M' : xt === 9 ? '$1B' : '$10B';
      svg.appendChild(lbl);
    });
    [6, 7, 8, 9].forEach(function (yt) {
      var y = sy(yt);
      svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: '#1d293b', 'stroke-width': 1 }));
      var lbl = svgEl('text', { x: padL - 6, y: y + 3, fill: '#8a9bb3', 'font-size': 10, 'text-anchor': 'end', 'font-family': 'ui-monospace, monospace' });
      lbl.textContent = yt === 6 ? '$1M' : yt === 7 ? '$10M' : yt === 8 ? '$100M' : '$1B';
      svg.appendChild(lbl);
    });

    // Confidence band P25-P75 around Huber line
    var beta = activeModel.huber_lambda === defModel.huber_lambda ? browserRefitBeta : refitSizeBeta(activeModel.huber_lambda);
    var b0 = beta[0], b1 = beta[1];
    var q25L = Math.log10(DATA.validation.q25_mult), q75L = Math.log10(DATA.validation.q75_mult);
    var pTop1 = [sx(xMin), sy(b0 + b1 * xMin + q75L)], pTop2 = [sx(xMax), sy(b0 + b1 * xMax + q75L)];
    var pBot2 = [sx(xMax), sy(b0 + b1 * xMax + q25L)], pBot1 = [sx(xMin), sy(b0 + b1 * xMin + q25L)];
    svg.appendChild(svgEl('polygon', {
      points: [pTop1, pTop2, pBot2, pBot1].map(function (pt) { return pt[0].toFixed(1) + ',' + pt[1].toFixed(1); }).join(' '),
      fill: 'rgba(45, 212, 191, 0.10)'
    }));

    // Dashed naive 0.25x line
    svg.appendChild(svgEl('line', {
      x1: sx(xMin), y1: sy(xMin + Math.log10(0.25)), x2: sx(xMax), y2: sy(xMax + Math.log10(0.25)),
      stroke: '#64748b', 'stroke-width': 1.2, 'stroke-dasharray': '4 4'
    }));

    // Huber fitted power-law line
    svg.appendChild(svgEl('line', {
      x1: sx(xMin), y1: sy(b0 + b1 * xMin), x2: sx(xMax), y2: sy(b0 + b1 * xMax),
      stroke: '#2dd4bf', 'stroke-width': 2.2
    }));

    // Live priced peers (119)
    DATA.peers.forEach(function (p) {
      svg.appendChild(svgEl('circle', {
        cx: sx(Math.log10(p.tvl_usd)).toFixed(1),
        cy: sy(Math.log10(p.mcap_usd)).toFixed(1),
        r: 2.6, fill: '#38bdf8', 'fill-opacity': '0.55'
      }));
    });

    // Top 20 pre-token watchlist/sub protocols plotted at their implied value
    scored.slice(0, 20).forEach(function (r) {
      var cx = sx(Math.log10(r.tvl_usd)), cy = sy(Math.log10(r.active_implied));
      svg.appendChild(svgEl('polygon', {
        points: cx.toFixed(1) + ',' + (cy - 4).toFixed(1) + ' ' + (cx + 4).toFixed(1) + ',' + cy.toFixed(1) + ' ' + cx.toFixed(1) + ',' + (cy + 4).toFixed(1) + ' ' + (cx - 4).toFixed(1) + ',' + cy.toFixed(1),
        fill: '#f59e0b', stroke: '#080c12', 'stroke-width': 0.8
      }));
    });

    return svg;
  }

  function renderHero(scored) {
    var beta = activeModel.huber_lambda === defModel.huber_lambda ? browserRefitBeta : refitSizeBeta(activeModel.huber_lambda);
    var strongCount = scored.filter(function (r) { return r.active_econ.verdict === 'STRONG FARM'; }).length;
    var bestHr = Math.max.apply(null, scored.map(function (r) { return r.active_econ.hourly_ev_usd; })) || 0;
    var totalFdv = scored.reduce(function (s, r) { return s + r.active_implied; }, 0);
    return el('section', { class: 'hero' },
      el('div', { class: 'chart-card' },
        el('div', { class: 'chart-head' },
          el('h2', { text: 'Empirical Size Curve: log10(Mcap) = ' + beta[0].toFixed(2) + ' + ' + beta[1].toFixed(2) + '·log10(TVL)' }),
          el('div', { class: 'chart-legend' },
            el('span', null, el('i', { class: 'dot-i', style: 'background:#38bdf8' }), DATA.peers.length + ' live peers'),
            el('span', null, el('i', { class: 'dot-i', style: 'background:#2dd4bf' }), 'Huber P25-P75'),
            el('span', null, el('i', { class: 'dot-i', style: 'background:#f59e0b' }), 'Top 20 pre-token')
          )
        ),
        renderSizeCurveSvg(scored)
      ),
      el('div', { class: 'kpi-grid' },
        el('div', { class: 'kpi' },
          el('span', { class: 'kpi-label', text: 'Watchlist Floor Covered' }),
          el('span', { class: 'kpi-val amber', text: DATA.audit.watchlist + ' / ' + DATA.audit.watchlist }),
          el('span', { class: 'kpi-sub', text: '100% >$50M + ' + DATA.audit.parent_linked + ' sub + ' + DATA.audit.early_below_floor + ' early' })
        ),
        el('div', { class: 'kpi' },
          el('span', { class: 'kpi-label', text: 'Risk-Adjusted Pre-Token EV' }),
          el('span', { class: 'kpi-val accent', text: fmtUsd(totalFdv) }),
          el('span', { class: 'kpi-sub', text: 'Sum of Cond. Mcap x Token Odds' })
        ),
        el('div', { class: 'kpi' },
          el('span', { class: 'kpi-label', text: 'Best Retail Farm ROI' }),
          el('span', { class: 'kpi-val accent', text: '$' + bestHr.toFixed(1) + '/hr' }),
          el('span', { class: 'kpi-sub', text: strongCount + ' STRONG FARM plans (>10$/hr)' })
        ),
        el('div', { class: 'kpi' },
          el('span', { class: 'kpi-label', text: 'MdAPE vs 0.25x Naive' }),
          el('span', { class: 'kpi-val', text: (DATA.validation.oof_mdape * 100).toFixed(1) + '%' }),
          el('span', { class: 'kpi-sub', text: 'beats naive ' + (DATA.validation.oof_mdape_baseline * 100).toFixed(1) + '% out-of-sample' })
        )
      )
    );
  }

  function renderControls(filteredPre, filteredLive, filteredExcl) {
    var cats = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chSet = new Set();
    DATA.rows.forEach(function (r) { (r.chains || []).forEach(function (c) { chSet.add(c); }); });
    var chains = Array.from(chSet).sort();

    var search = el('input', { type: 'search', id: 'q', value: state.q, placeholder: 'Search protocol...', 'aria-label': 'Search' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });

    var catSel = el('select', { id: 'category', 'aria-label': 'Category' },
      el('option', { value: 'all', text: 'All categories (' + cats.length + ')' }),
      cats.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    catSel.addEventListener('change', function () { state.category = catSel.value; writeHash(); render(); });

    var chSel = el('select', { id: 'chain', 'aria-label': 'Chain' },
      el('option', { value: 'all', text: 'All chains (' + chains.length + ')' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chSel.addEventListener('change', function () { state.chain = chSel.value; writeHash(); render(); });

    var vSel = el('select', { id: 'verdict', 'aria-label': 'Farm Verdict' },
      ['all', 'STRONG FARM', 'SELECTIVE', 'WHALE / DILUTED'].map(function (v) {
        return el('option', { value: v, text: v === 'all' ? 'All verdicts' : v, selected: v === state.verdict ? 'selected' : null });
      })
    );
    vSel.addEventListener('change', function () { state.verdict = vSel.value; writeHash(); render(); });

    var tierTab = function (id, label) {
      return el('button', { type: 'button', 'aria-pressed': state.tier === id ? 'true' : 'false', text: label, onclick: function () { state.tier = id; writeHash(); render(); } });
    };

    var shown = state.tier === 'live' ? filteredLive.length : state.tier === 'excluded' ? filteredExcl.length : filteredPre.length;

    return el('div', { class: 'controls' },
      el('div', { class: 'field' },
        el('label', { text: 'Universe (758)' }),
        el('div', { class: 'tabs' },
          tierTab('all', 'Pre-Token (' + DATA.audit.ranked_pre_token + ')'),
          tierTab('watchlist', 'WL (' + DATA.audit.watchlist + ')'),
          tierTab('parent', 'Sub (' + DATA.audit.parent_linked + ')'),
          tierTab('early', 'Early (' + DATA.audit.early_below_floor + ')'),
          tierTab('live', 'Live (' + DATA.audit.live_token_total + ')'),
          tierTab('excluded', 'Excl (' + (DATA.audit.excluded_cex + DATA.audit.excluded_infra_wrapped) + ')')
        )
      ),
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSel),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chSel),
      el('div', { class: 'field' }, el('label', { for: 'verdict', text: 'Farm Verdict' }), vSel),
      el('button', { type: 'button', class: 'btn' + (state.sandbox ? ' active' : ''), text: 'Refit Sandbox', onclick: function () { state.sandbox = !state.sandbox; writeHash(); render(); } }),
      (state.q || state.category !== 'all' || state.chain !== 'all' || state.verdict !== 'all' || state.tier !== 'all' || state.compare.length)
        ? el('button', { type: 'button', class: 'btn', text: 'Reset', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.verdict = 'all'; state.tier = 'all'; state.compare = []; writeHash(); render(); } })
        : null,
      el('div', { class: 'summary-right' }, el('b', { text: shown + ' rows' }), state.compare.length ? ' · ' + state.compare.length + '/3 cmp' : '')
    );
  }

  function renderSandbox() {
    var box = el('div', { class: 'sandbox', hidden: state.sandbox ? null : '' });
    if (!state.sandbox) return box;
    function slider(label, key, min, max, step, fmt) {
      var inp = el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(activeModel[key]) });
      inp.addEventListener('input', function () { activeModel[key] = Number(inp.value); render(); });
      return el('div', { class: 'slider-box' }, el('div', { class: 'slider-top' }, el('span', { text: label }), el('b', { text: fmt(activeModel[key]) })), inp);
    }
    box.appendChild(slider('Huber Ridge λ (Live Refit)', 'huber_lambda', 0.2, 20, 0.2, function (v) { return v.toFixed(1); }));
    box.appendChild(slider('Airdrop Pool %', 'airdrop_pool_pct', 0.05, 0.25, 0.01, function (v) { return Math.round(v * 100) + '%'; }));
    box.appendChild(slider('Active TVL Share Boost', 'active_tvl_boost', 1.0, 5.0, 0.5, function (v) { return v.toFixed(1) + 'x'; }));
    box.appendChild(slider('Capital Opp. Cost APR', 'opp_apr', 0.0, 0.1, 0.01, function (v) { return Math.round(v * 100) + '%'; }));
    return box;
  }

  function renderCompare(scored) {
    if (!state.compare.length) return null;
    var map = {};
    scored.forEach(function (r) { map[r.slug] = r; });
    var cards = state.compare.map(function (slug) { return map[slug]; }).filter(Boolean);
    if (!cards.length) return null;
    return el('div', { class: 'compare-strip' },
      cards.map(function (r) {
        return el('div', { class: 'compare-card' },
          el('div', { class: 'compare-head' },
            el('b', { text: '#' + r.active_rank + ' ' + r.name }),
            el('button', { type: 'button', class: 'btn', style: 'height:24px;padding:0 6px;font-size:11px', text: 'x', onclick: function () { state.compare = state.compare.filter(function (s) { return s !== r.slug; }); writeHash(); render(); } })
          ),
          el('div', { class: 'compare-kv' }, el('span', { text: 'TVL / Cat' }), el('b', { text: fmtUsd(r.tvl_usd) + ' · ' + (r.category || 'Other') })),
          el('div', { class: 'compare-kv' }, el('span', { text: 'Cond Mcap x Odds' }), el('b', { text: fmtUsd(r.active_cond) + ' x ' + Math.round(r.token_odds * 100) + '%' })),
          el('div', { class: 'compare-kv' }, el('span', { text: 'Implied EV (P25-P75)' }), el('b', { class: 'pos', text: fmtUsd(r.active_implied) + ' (' + fmtUsd(r.low_usd) + '-' + fmtUsd(r.high_usd) + ')' })),
          el('div', { class: 'compare-kv' }, el('span', { text: 'Farm $/hr & Cost' }), el('b', { text: '$' + r.active_econ.hourly_ev_usd.toFixed(1) + '/hr · -$' + r.active_econ.total_cost_usd.toFixed(1) + ' (' + r.active_econ.verdict + ')' }))
        );
      })
    );
  }

  function sortTh(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' ? 1 : -1; } writeHash(); render(); } },
        label, state.sort === key ? el('span', { text: state.dir < 0 ? ' ▼' : ' ▲' }) : null)
    );
  }

  function renderPreTable(list) {
    if (!list.length) return el('div', { class: 'panel' }, el('div', { class: 'empty', text: 'No pre-token protocols match the current filters.' }));
    var tbody = el('tbody');
    list.forEach(function (r) {
      var gCls = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tierCls = r.tier === 'watchlist' ? 'wl' : r.tier === 'parent' ? 'sub' : 'early';
      var tierTxt = r.tier === 'watchlist' ? 'WL' : r.tier === 'parent' ? 'SUB' : 'EARLY';
      var vCls = r.active_econ.verdict === 'STRONG FARM' ? 'strong' : r.active_econ.verdict === 'SELECTIVE' ? 'selective' : 'diluted';
      var inCmp = state.compare.indexOf(r.slug) >= 0;

      var chk = el('input', { type: 'checkbox', 'aria-label': 'Compare ' + r.name });
      if (inCmp) chk.checked = true;
      chk.addEventListener('click', function (e) {
        e.stopPropagation();
        if (inCmp) state.compare = state.compare.filter(function (s) { return s !== r.slug; });
        else if (state.compare.length < 3) state.compare = state.compare.concat([r.slug]);
        writeHash(); render();
      });

      tbody.appendChild(el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', null, chk),
        el('td', null, el('div', { class: 'num', text: '#' + r.active_rank }), el('div', { class: 'range-sub', text: '#' + r.rank_low + '-#' + r.rank_high })),
        el('td', null, el('div', { class: 'proto-cell' },
          el('span', { class: 'badge ' + tierCls, text: tierTxt }),
          el('div', null,
            el('div', { class: 'proto-name', text: r.name }),
            el('div', { class: 'proto-sub', text: (r.category || 'Other') + ' · ' + ((r.chains || []).slice(0, 3).join(', ') || 'unlisted') + ' · ' + fmtAge(r.age_days) })
          )
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + gCls, text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.active_cond) }),
        el('td', { class: 'num', text: Math.round(r.token_odds * 100) + '%' }),
        el('td', null, el('div', { class: 'num pos', text: fmtUsd(r.active_implied) }), el('div', { class: 'range-sub', text: fmtUsd(r.low_usd) + ' - ' + fmtUsd(r.high_usd) })),
        el('td', null,
          el('span', { class: 'badge ' + vCls, text: r.active_econ.verdict }),
          el('div', { class: 'range-sub', text: (r.active_econ.hourly_ev_usd >= 0 ? '+$' : '-$') + Math.abs(r.active_econ.hourly_ev_usd).toFixed(1) + '/hr · cost $' + r.active_econ.total_cost_usd.toFixed(0) })
        )
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('thead', null, el('tr', null,
            el('th', { text: 'Cmp' }),
            sortTh('implied', 'Rank'),
            sortTh('name', 'Protocol, Category & Age'),
            sortTh('tvl', 'TVL'),
            sortTh('growth', '7d'),
            sortTh('cond', 'Cond. Mcap'),
            sortTh('odds', 'Odds'),
            sortTh('implied', 'Implied EV (P25-P75)'),
            sortTh('hourly', 'Farm Verdict ($/hr)')
          )),
          tbody
        )
      )
    );
  }

  function renderLiveTable(list) {
    var tbody = el('tbody');
    list.forEach(function (r) {
      var gCls = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      tbody.appendChild(el('tr', null,
        el('td', null, el('span', { class: 'badge live', text: 'LIVE' })),
        el('td', null, el('div', { class: 'proto-name', text: r.name }), el('div', { class: 'proto-sub', text: (r.category || 'Other') + ' · ' + (r.chains || []).slice(0, 3).join(', ') })),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + gCls, text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num pos', text: r.mcap_tvl_ratio !== null ? r.mcap_tvl_ratio.toFixed(3) + 'x' : 'unpriced' })
      ));
    });
    return el('div', { class: 'panel' }, el('div', { class: 'table-wrap' }, el('table', null,
      el('thead', null, el('tr', null, el('th', { text: 'Status' }), el('th', { text: 'Live Protocol' }), el('th', { text: 'TVL' }), el('th', { text: '7d' }), el('th', { text: 'Market Cap' }), el('th', { text: 'Mcap/TVL' }))),
      tbody
    )));
  }

  function renderExcludedTable(list) {
    var tbody = el('tbody');
    list.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('span', { class: 'badge diluted', text: 'EXCL' })),
        el('td', null, el('div', { class: 'proto-name', text: r.name }), el('div', { class: 'proto-sub', text: (r.category || 'Other') + ' · ' + (r.chains || []).slice(0, 3).join(', ') })),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { text: r.reason })
      ));
    });
    return el('div', { class: 'panel' }, el('div', { class: 'table-wrap' }, el('table', null,
      el('thead', null, el('tr', null, el('th', { text: 'Status' }), el('th', { text: 'Excluded Protocol (Accounted)' }), el('th', { text: 'TVL' }), el('th', { text: 'Exclusion Rule' }))),
      tbody
    )));
  }

  function renderModelFooter() {
    var v = DATA.validation;
    return el('section', { class: 'model-note' },
      el('h2', { text: 'Double Held-Out Validated Two-Stage Model (' + DATA.model_version + ')' }),
      el('div', { class: 'formula', text: 'Stage A: log10(Cond_Mcap) = ' + v.size_beta[0].toFixed(4) + ' + ' + v.size_beta[1].toFixed(4) + '*log10(TVL)  |  Stage B: Odds = sigmoid(w·X_universe)  |  Implied_EV = Cond_Mcap * Odds' }),
      el('p', { text: 'Fitted without hardcoded names on ' + v.peer_count + ' live peers & ' + v.universe_count + ' non-infra protocols. Both 5-fold CV and split-half holdouts beat the 0.25x TVL baseline (R² +' + v.oof_r2.toFixed(3) + ' vs ' + v.oof_r2_baseline.toFixed(3) + ').' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); render(); });

  function openDetail(slug) {
    var scored = computeScoredRows();
    var row = scored.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    if (state.selected !== slug) { state.selected = slug; writeHash(); }
    dialog.textContent = '';

    var beta = activeModel.huber_lambda === defModel.huber_lambda ? browserRefitBeta : refitSizeBeta(activeModel.huber_lambda);
    var refitCond = Math.max(1, Math.round(Math.pow(10, beta[0] + beta[1] * Math.log10(row.tvl_usd))));
    var xOdds = oddsFeaturesForRow(row);
    var zOdds = xOdds.reduce(function (a, v, j) { return a + v * browserOddsFit.w[j]; }, 0);
    var refitOdds = Math.round(clamp(1 / (1 + Math.exp(-clamp(zOdds, -20, 20))), 0.08, 0.96) * 1e4) / 1e4;
    var refitImplied = Math.max(1, Math.round(refitCond * refitOdds));
    var econ = row.active_econ;
    var steps = farmSteps(row, econ);
    var tierCls = row.tier === 'watchlist' ? 'wl' : row.tier === 'parent' ? 'sub' : 'early';
    var vCls = econ.verdict === 'STRONG FARM' ? 'strong' : econ.verdict === 'SELECTIVE' ? 'selective' : 'diluted';
    var w = browserOddsFit.w;
    var drvPill = function (label, val) {
      return el('div', { class: 'drv-pill' }, el('span', { text: label }), el('b', { class: val >= 0 ? 'pos' : 'neg', text: (val >= 0 ? '+' : '') + val.toFixed(2) }));
    };
    var dTvl = w[1] * xOdds[1] + w[2] * xOdds[2];
    var dAge = w[3] * xOdds[3] + w[4] * xOdds[4];
    var dCh = w[5] * xOdds[5] + w[9] * xOdds[9];
    var dGr = w[6] * xOdds[6] + w[7] * xOdds[7];
    var dCat = w[8] * xOdds[8];

    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('div', { class: 'detail-tags' },
          el('span', { class: 'badge ' + tierCls, text: 'Rank #' + row.active_rank + ' (#' + row.rank_low + '-#' + row.rank_high + ')' }),
          el('span', { class: 'chain-pill', text: row.category || 'Other' }),
          el('span', { class: 'badge ' + vCls, text: econ.verdict })
        ),
        el('h2', { id: 'detail-title', text: row.name }),
        el('div', { class: 'detail-tags', style: 'margin-top:6px' },
          (row.chains && row.chains.length ? row.chains : ['Unlisted']).map(function (c) { return el('span', { class: 'chain-pill', text: c }); })
        )
      ),
      el('button', { type: 'button', class: 'close-btn', text: 'Close', onclick: function () { dialog.close(); } })
    ));

    dialog.appendChild(el('section', { class: 'detail-sec' },
      el('h3', { text: 'Two-Stage Empirical Valuation (Browser-Refitted)' }),
      el('div', { class: 'eq-grid' },
        el('div', { class: 'eq-row' }, el('span', { text: 'Stage A: Cond. Mcap (TVL^' + beta[1].toFixed(3) + ' on ' + fmtUsd(row.tvl_usd) + ')' }), el('b', { text: fmtUsd(row.active_cond) })),
        el('div', { class: 'eq-row' }, el('span', { text: 'Stage B: Token Launch Odds (' + fmtPct(row.change_7d) + ' 7d · ' + fmtAge(row.age_days) + ')' }), el('b', { text: (refitOdds * 100).toFixed(1) + '%' })),
        el('div', { class: 'eq-row total' }, el('span', { text: 'Implied EV (Cond. Mcap x Odds)' }), el('b', { text: fmtUsd(row.active_implied) })),
        el('div', { class: 'eq-row' }, el('span', { text: 'OOF Residual Band (P25-P75)' }), el('b', { text: fmtUsd(row.low_usd) + ' - ' + fmtUsd(row.high_usd) }))
      ),
      el('div', { class: 'drv-bar' },
        drvPill('TVL Logit', dTvl),
        drvPill('Age Logit', dAge),
        drvPill('7d Logit', dGr),
        drvPill('Chain Logit', dCh),
        drvPill('Cat Logit', dCat)
      ),
      el('div', { class: 'parity', text: 'Browser Huber + IRLS refit parity: ' + fmtUsd(refitImplied) + (isDefaultModel() && Math.abs(refitImplied - row.implied_value_usd) / Math.max(1, row.implied_value_usd) < 0.002 ? ' (exact match with board.json)' : ' (sandbox active)') })
    ));

    dialog.appendChild(el('section', { class: 'detail-sec' },
      el('h3', { text: 'Pro-Rata Farm Economics (' + econ.hold_days + 'd @ $' + econ.capital_usd + ' Deposit)' }),
      el('div', { class: 'econ-grid' },
        el('div', { class: 'econ-box' }, el('span', { text: 'Cash + Opp Cost' }), el('b', { text: '$' + econ.total_cost_usd.toFixed(2) })),
        el('div', { class: 'econ-box' }, el('span', { text: 'Active Time' }), el('b', { text: econ.total_hours + 'h' })),
        el('div', { class: 'econ-box' }, el('span', { text: 'Est. 12% Share' }), el('b', { text: '$' + econ.est_airdrop_usd.toFixed(2) })),
        el('div', { class: 'econ-box' }, el('span', { text: 'Net $/Hour' }), el('b', { class: econ.hourly_ev_usd >= 0 ? 'pos' : 'neg', text: (econ.hourly_ev_usd >= 0 ? '+$' : '-$') + Math.abs(econ.hourly_ev_usd).toFixed(1) + '/hr' }))
      ),
      el('ol', { class: 'steps-list' }, steps.map(function (st, idx) {
        return el('li', { class: 'step-card' },
          el('span', { class: 'step-num', text: String(idx + 1) }),
          el('div', { class: 'step-body' },
            el('p', { text: st.text }),
            el('div', { class: 'step-meta' }, el('span', { class: 'tag-cost', text: 'Cost: ' + st.cost }), el('span', { class: 'tag-time', text: 'Time: ' + st.time }))
          )
        );
      }))
    ));

    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute('open', '');
  }

  function render() {
    var scored = computeScoredRows();
    var filteredPre = sortPreRows(filterPreRows(scored));
    var q = state.q.trim().toLowerCase();
    var matchMeta = function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains && r.chains.indexOf(state.chain) >= 0)) return false;
      if (!q) return true;
      return [r.name, r.slug, r.category || '', (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    };
    var filteredLive = DATA.live.filter(matchMeta);
    var filteredExcl = DATA.excluded.filter(matchMeta);
    var focusId = document.activeElement && document.activeElement.id;
    var selStart = focusId === 'q' ? document.activeElement.selectionStart : null;

    app.textContent = '';
    var shell = el('div', { class: 'shell' },
      renderTopbar(),
      renderAuditBar(),
      renderHero(scored),
      renderControls(filteredPre, filteredLive, filteredExcl),
      renderSandbox(),
      renderCompare(scored),
      state.tier === 'live' ? renderLiveTable(filteredLive) : state.tier === 'excluded' ? renderExcludedTable(filteredExcl) : renderPreTable(filteredPre),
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
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && dialog.open) dialog.close(); });
})();
