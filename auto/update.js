// 自动更新：公开大数据有新一天 / 新版本，就重算每个英雄 × 每张海克斯的胜率、选取率、评级底数和英雄强弱，检查通过才写出新数据。
// 只动数字；出装、流派、说明文字不碰。GitHub Actions 定时跑，也可以在电脑上 node auto/update.js [--dry] [--force]
// 来源：DeepARAM（github.com/nicothomas02/DeepARAM，MIT）每天更新；AramHex（github.com/czgreat/aramhex-data，CC BY-NC 4.0）用来核对
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..'), DRY = process.argv.includes('--dry'), FORCE = process.argv.includes('--force');
const OFF = process.env.HX_AUTO_DIR; // 测试用：从本机文件夹读，不联网
const DA = 'nicothomas02/DeepARAM', AH = 'czgreat/aramhex-data', RAW = 'https://raw.githubusercontent.com/';
const OPEN = new Set([3170, 3171, 3172, 3173]); // 五杀摇滚四张按等级陆续拿，胜率是假象，不统计
const FULLGAMES = 30e6; // 这一版攒够这么多局，就完全用这一版自己的
const LF = path.join(__dirname, '更新记录.md'), SF = path.join(__dirname, 'state.json');
let st = {}, now = null; // now：正在处理的版本和日期
const note = l => { const old = fs.existsSync(LF) ? fs.readFileSync(LF, 'utf8').split('\n').filter(x => x.startsWith('- ')) : []; fs.writeFileSync(LF, '# 自动更新记录\n\n' + [l, ...old].slice(0, 200).join('\n') + '\n'); };
const save = o => fs.writeFileSync(SF, JSON.stringify(o) + '\n');
const die = m => { console.error('不发布：' + m); if (now && !DRY) { note(`- 没发布（${now.v} 到 ${now.date}）：${m}`); save({ ...st, bad: now.v + ' ' + now.date }); } process.exit(DRY ? 1 : 0); };
const say = m => console.log(m);

async function get(repo, p, must = true) {
  if (OFF) { const f = path.join(OFF, repo.split('/')[1], p); if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8')); if (must) throw Error('本机没有 ' + f); return null; }
  for (let t = 0; ; t++) {
    try {
      const r = await fetch(RAW + repo + '/main/' + p, { headers: { 'User-Agent': 'HexHelper' }, signal: AbortSignal.timeout(40000) });
      if (r.status === 404 && !must) return null;
      if (!r.ok) throw Error('http ' + r.status);
      const s = await r.text(); if (s.length > 20e6) throw Error('太大');
      return JSON.parse(s);
    } catch (e) { if (t >= 2) { if (must) throw Error(p + ' ' + e.message); return null; } await new Promise(r => setTimeout(r, 3000 * (t + 1))); }
  }
}
async function versions() {
  let l;
  if (OFF) l = fs.readdirSync(path.join(OFF, 'DeepARAM/data/cn/augment_perf'));
  else {
    const h = { 'User-Agent': 'HexHelper', Accept: 'application/vnd.github+json' }; if (process.env.GITHUB_TOKEN) h.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
    const r = await fetch(`https://api.github.com/repos/${DA}/contents/data/cn/augment_perf`, { headers: h, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw Error('列目录 http ' + r.status); l = (await r.json()).map(x => x.name);
  }
  const k = v => v.split('.').reduce((a, x) => a * 1000 + +x, 0);
  return l.map(f => (/^(\d+\.\d+)\.json$/.exec(f) || [])[1]).filter(Boolean).sort((a, b) => k(b) - k(a));
}
// { 英雄: { g 总局数, w 胜率%, a: { 牌: [局数, 比该英雄平均高多少] } } }
function perf(P) {
  const o = {}; let tot = 0;
  for (const [h, c] of Object.entries(P.champions || {})) {
    const g = +c.games, w = 100 * c.win_rate; if (!(g > 0) || !(w > 25 && w < 75)) die('英雄 ' + h + ' 的数不对'); tot += g;
    const a = {}; for (const [id, n, l] of c.augments) { const L = 100 * l; if (!Number.isInteger(id) || !(n > 0) || !(Math.abs(L) < 40)) die('英雄 ' + h + ' 海克斯 ' + id + ' 的数不对'); if (!OPEN.has(id)) a[id] = [n, L]; }
    o[h] = { g, w, a };
  }
  return { h: o, tot: tot / 10, v: P.version, date: String(P.date) };
}
const med = a => { a = [...a].sort((x, y) => x - y); return a.length ? a[a.length >> 1] : 0; };
const grade = l => l >= 3.25 ? 3 : l >= .95 ? 2 : l > -.95 ? 1 : 0;

// 新的和上一版合起来：上一版先加上这张牌的整体变化，再按“单格一般会变多少”折成局数；这一版攒得越多，上一版越不算数
function blend(N, O) {
  if (!O) return { val: (h, a) => (N.h[h].a[a] || [0, 0])[1], k: 0, d: {} };
  const dr = {}, each = f => { for (const h in N.h) if (O.h[h]) for (const a in N.h[h].a) if (O.h[h].a[a]) f(N.h[h].a[a], O.h[h].a[a], a); };
  each((e, o, a) => { const w = 1 / (2500 / e[0] + 2500 / o[0] + .5), d = dr[a] = dr[a] || [0, 0]; d[0] += w * (e[1] - o[1]); d[1] += w; });
  const D = a => dr[a] ? dr[a][0] / (dr[a][1] + 1) : 0;
  let v = 0, n = 0; each((e, o, a) => { if (e[0] < 2000 || o[0] < 5000) return; v += (e[1] - o[1] - D(a)) ** 2 - 2500 / e[0] - 2500 / o[0]; n++; });
  const s2 = Math.max(.05, n > 200 ? v / n : .5), left = Math.max(0, 1 - N.tot / FULLGAMES);
  return {
    k: 2500 / s2, left, d: dr, val: (h, a) => {
      const e = N.h[h].a[a], o = O.h[h] && O.h[h].a[a]; if (!o) return e ? e[0] * e[1] / (e[0] + 120) : 0;
      const p = o[1] + D(a), z = e ? (e[1] - p) ** 2 / (2500 / e[0] + 2500 / o[0] + s2) : 0; // 差得离谱的格子多半是真改了，少信上一版
      const few = Math.max(left, e ? 1 - e[0] / 10000 : 1), k = few * (1 / (s2 / 2500 + 1 / o[0])) * (z > 9 ? .1 : 1);
      return e ? (e[0] * e[1] + k * p) / (e[0] + k) : p;
    }
  };
}
// 出装只查不改：普通流派里国服明显差的件、整个国服都没人买了的件
async function items(D, N) {
  const UP = { 3042: 3004, 3040: 3003, 3121: 3119, 2530: 2526 }, u = i => UP[+i] || +i, T = {}, all = {}, q = [...D.H]; let miss = 0;
  await Promise.all(Array.from({ length: 8 }, async () => { for (let h; h = q.shift();) { const b = await get(DA, `data/cn/builds/${h.id}.json`, false), l = b && b.items && b.items.other; if (!l) { miss++; continue; } const C = T[h.id] = { c: {}, av: 0 }; let g = 0, w = 0; for (const x of l) { const i = u(x.items[0]); C.c[i] = x; all[i] = (all[i] || 0) + x.games; g += x.games; w += x.games * x.win_rate; } C.av = w / g; } }));
  if (miss > 10) { say('装备表拿不全（少 ' + miss + ' 个），这次不查出装'); return null; }
  const out = [], none = new Set(), nm = i => D.IN[i] || i, tot = Object.values(all).reduce((a, b) => a + b, 0);
  for (const h of D.H) { const C = T[h.id]; if (!C) continue; h.st.forEach((s, k) => { if (s.a || s.w <= -40) return; [...s.it, s.z].forEach((i, p) => { if (!i) return; const x = C.c[u(i)]; if (!all[u(i)] && tot > 1e7) none.add(i); if (x && x.games >= 3e4 && x.win_rate - C.av <= -.025) out.push([x.win_rate - C.av, `- ${h.n} ${s.n}${k ? '' : '（默认）'} 第 ${p + 1} 件 ${nm(i)}：比平均低 ${(100 * (C.av - x.win_rate)).toFixed(1)} 点，${(x.games / 1e4).toFixed(0)} 万局`]); }); }); }
  return [...[...none].map(i => `- 全国服没人买了：${nm(i)}`), ...out.sort((a, b) => a[0] - b[0]).map(x => x[1])];
}
const clean = s => String(s || '').replace(/[\u0000-\u001f<>|]/g, '').trim().slice(0, 24);

(async () => {
  const head = JSON.parse(fs.readFileSync(path.join(ROOT, 'hx.json'), 'utf8')); if (fs.existsSync(SF)) st = JSON.parse(fs.readFileSync(SF, 'utf8')); const vs = await versions(); if (!vs.length) die('没有版本');
  const N = perf(await get(DA, `data/cn/augment_perf/${vs[0]}.json`));
  if (N.v !== vs[0] || !/^20\d{6}$/.test(N.date)) die('版本或日期不对');
  if (!FORCE && (st.patch === N.v && st.date >= N.date || st.bad === N.v + ' ' + N.date)) return say(`没有新数据（${N.v}，${N.date}）`);
  now = N;
  const O = vs[1] ? perf(await get(DA, `data/cn/augment_perf/${vs[1]}.json`)) : null, fresh = st.patch && st.patch !== N.v;
  const CH = await get(DA, 'data/cn/champions.json'), AG = await get(DA, 'data/cn/augments.json');
  const D = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', head.V + '.json'), 'utf8')), before = JSON.stringify(D).length;
  say(`${N.v} 到 ${N.date}，${(N.tot / 1e4).toFixed(0)} 万局；上一版 ${O ? O.v : '无'}；现在用的是 ${head.V}`);

  // ---- 来的数据够不够完整 ----
  const lost = D.H.filter(h => !N.h[h.id]); if (lost.length > 1) die('少了 ' + lost.length + ' 个英雄');
  if (N.tot < 5e5) return say('这一版才 ' + (N.tot / 1e4).toFixed(0) + ' 万局，再等等');
  const thin = D.H.filter(h => N.h[h.id] && Object.keys(N.h[h.id].a).length < (N.tot > 5e6 ? 90 : 40)); if (thin.length > 3) die(thin.length + ' 个英雄的海克斯太少');
  const newHero = Object.keys(N.h).filter(id => !D.H.some(h => h.id == id));

  // ---- 新出的牌、改名的牌 ----
  const R = { Silver: 's', Gold: 'g', Prismatic: 'p' }, seen = {}; for (const h in N.h) for (const a in N.h[h].a) seen[a] = (seen[a] || 0) + N.h[h].a[a][0];
  const add = [], ren = [];
  for (const x of AG.augments || []) {
    const id = +x.augment_id, n = clean(x.name_cn), r = R[x.tier]; if (!Number.isInteger(id) || !n || !r || OPEN.has(id)) continue;
    const a = D.A[id]; if (a) { if (a.n !== n && !/^[\x00-\x7f]*$/.test(n)) { ren.push(a.n + '→' + n); if (![...n].some(c => /[\u4e00-\u9fff]/.test(c) && a.n.includes(c))) { for (const k of ['c', 'z', 'rd', 'it']) delete a[k]; a.e = '这张牌换过了，效果看游戏里的说明'; a.h = ''; a.k = []; a.g = 0; } a.n = n; } if (a.r !== r) { ren.push(n + ' 颜色 ' + a.r + '→' + r); a.r = r; } continue; }
    if (seen[id] && !/^[\x00-\x7f]*$/.test(n)) { D.A[id] = { n, r, e: '新出的牌，效果看游戏里的说明', h: '', k: [], g: 0 }; add.push(+id); }
  }
  if (add.length > 40 || ren.length > 40) die('牌一下变了 ' + (add.length + ren.length) + ' 张，不像真的');
  if (add.length) { // 所有按牌排的表都插进新位置，新牌和别的牌先当没有联动
    const old = D.WL, WL = Object.keys(D.A).map(Number).sort((a, b) => a - b).filter(a => old.includes(a) || add.includes(a)), at = new Map(old.map((a, i) => [a, i])), n = WL.length, m = old.length;
    if (D.LM && D.LM.b && D.LM.b.length === m * (m - 1) / 2) { const b = []; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const x = at.get(WL[i]), y = at.get(WL[j]); b.push(x == null || y == null ? 0 : D.LM.b[x * m - x * (x + 1) / 2 + y - x - 1]); } D.LM.b = b; }
    for (const h of D.H) { const mv = (l, z) => WL.map(a => at.has(a) && l ? l[at.get(a) + z] || 0 : 0), wd = []; for (let s = 0; s < 4; s++) wd.push(...mv(h.wd, s * m)); h.wd = wd; h.wr = mv(h.wr, 0); h.pr = mv(h.pr, 0); if (h.np) h.np = h.np.map(i => WL.indexOf(old[i])); }
    D.WL = WL;
  }

  // ---- 重算 ----
  // 牌上的胜率 = 英雄胜率 + 固定差 + 这张牌的差值。固定差各英雄不同（最多 0.7 点），换版本基本不变；第二家有同一版的数据时用它重新推一次
  const la = await get(AH, 'latest.json', false), AQ = la && la.path === 'patches/' + N.v + '/normal' ? await get(AH, la.path + '/hero_augments.json', false) : null;
  const off = { ...(st.off || {}) }, redo = AQ && st.offv !== N.v;
  for (const h of D.H) {
    const x = N.h[h.id], t = AQ && AQ[h.id]; if (!x) continue;
    if (redo && t) { const d = []; for (const a in x.a) if (x.a[a][0] >= 10000 && t[a] && t[a].games >= 10000) d.push(100 * t[a].wins / t[a].games - x.a[a][1] - x.w); if (d.length >= 40) { const m = med(d); if (Math.abs(m) < 2) off[h.id] = Math.round(1000 * (off[h.id] == null ? m : (m + off[h.id]) / 2)) / 1000; } }
    if (off[h.id] == null) off[h.id] = 0;
  }
  const B = blend(N, O), diff = [], gone = new Set(D.WL.filter(a => !seen[a] && N.tot > 5e6)), left = O ? Math.max(0, 1 - N.tot / FULLGAMES) : 0;
  let chg = 0, cnt = 0, max = 0, two = 0; const top = [], cw = {}; for (const c of CH.champions || []) cw[c.champion_id] = 100 * c.win_rate;
  for (const h of D.H) {
    const x = N.h[h.id]; if (!x) continue; const o = O && O.h[h.id], b0 = h.wb[0], b1 = Math.round(10 * (x.w + off[h.id])), owr = h.wr, onp = new Set(h.np || []);
    h.wb = h.wb.map(v => v + b1 - b0); const wr = [], pr = [], np = [];
    D.WL.forEach((a, i) => {
      const e = x.a[a], q = o && o.a[a], n = e ? e[0] : 0, was = owr[i], prior = q && q[0] >= 1000;
      if (OPEN.has(a) || gone.has(a) || !(n >= 100 || prior && (seen[a] || left > 0))) { wr.push(0); pr.push(0); return; }
      const L = B.val(h.id, a), v = Math.max(200, Math.min(850, b1 + Math.round(10 * L))), few = n < 1000 && !prior;
      wr.push(few ? -v : v);
      const K2 = 5e4 * left, p = q ? q[0] / o.g : 0;
      if (n < 1000 && !(left > .3 && prior)) { pr.push(0); np.push(i); } else pr.push(Math.round(1000 * (n + K2 * p) / (x.g + K2)));
      if (was && !few && was > 0) {
        const l0 = (was - b0) / 10, l1 = (v - b1) / 10; diff.push(Math.abs(l1 - l0)); cnt++; const g0 = grade(l0), g1 = grade(l1);
        if (g0 !== g1) chg++; if (Math.abs(g0 - g1) > 1) two++; if (Math.abs(l1 - l0) > max) max = Math.abs(l1 - l0); top.push([Math.abs(l1 - l0), `${h.n} ${D.A[a].n} ${(was / 10).toFixed(1)}→${(v / 10).toFixed(1)}`]);
        if (h.ag[a] != null && !onp.has(i)) h.ag[a] += Math.round(10 * (l1 - l0));
      }
      if (add.includes(a) && n >= 1000) h.ag[a] = Math.round(10 * L);
    });
    h.wr = wr; h.pr = pr; if (np.length) h.np = np; else delete h.np;
    h.w = Math.round(10 * (cw[h.id] > 25 && cw[h.id] < 75 ? cw[h.id] : x.w)) / 10;
  }
  [...D.H].sort((a, b) => b.w - a.w || a.id - b.id).forEach((h, i) => { h.rk = i + 1; h.T = h.w >= 53 ? 1 : h.w >= 51.5 ? 2 : h.w >= 50 ? 3 : h.w >= 48 ? 4 : 5; });
  { // 英雄列表按强弱排；两两搭档的表是按列表顺序存的，跟着换
    const n = D.H.length, t = D.TM && D.TM.s, at = new Map(D.H.map((h, i) => [h, i])), q = (i, j) => i < j ? j * (j - 1) / 2 + i : i * (i - 1) / 2 + j;
    if (t && t.length !== n * (n - 1) / 2) die('搭档表长度不对');
    D.H.sort((a, b) => a.rk - b.rk);
    if (t) { let s = ''; for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) s += t[q(at.get(D.H[i]), at.get(D.H[j]))]; D.TM.s = s; }
  }

  // ---- 检查：变得离谱就不发 ----
  const m = med(diff), pc = 100 * chg / Math.max(1, cnt); top.sort((a, b) => b[0] - a[0]);
  say(`对得上的 ${cnt} 格：变动中位 ${m.toFixed(2)} 点，最大 ${max.toFixed(1)}，换评级 ${chg}（${pc.toFixed(1)}%），差两级 ${two}；上一版还算 ${(100 * left).toFixed(0)}%`);
  say('变得最多：' + top.slice(0, 6).map(x => x[1]).join('，'));
  if (add.length) say('新牌：' + add.map(a => D.A[a].n).join('、')); if (ren.length) say('改名：' + ren.join('、')); if ([...gone].some(a => !OPEN.has(a))) say('没人拿了：' + [...gone].filter(a => !OPEN.has(a)).map(a => D.A[a].n).join('、')); if (newHero.length) say('有新英雄，助手还不认识：' + newHero.join(' '));
  if (cnt < 18000) die('能对上的格子只有 ' + cnt);
  if (m > (fresh ? 1.2 : .6) || pc > (fresh ? 35 : 12) || two > (fresh ? 600 : 60)) die('变动太大');
  if (AQ) { // 第二家：同一个版本就拿来对，对不上就停
    const q = AQ, d = [];
    for (const h of D.H) { const t = q[h.id]; if (!t) continue; let g = 0, w = 0; for (const a in t) if (!OPEN.has(+a)) { g += t[a].games; w += t[a].wins; } D.WL.forEach((a, i) => { if (h.wr[i] > 0 && t[a] && t[a].games >= 5000) d.push(Math.abs((h.wr[i] - h.wb[0]) / 10 - (100 * t[a].wins / t[a].games - 100 * w / g))); }); }
    if (d.length > 5000) { say(`和 AramHex 对了 ${d.length} 格，差距中位 ${med(d).toFixed(2)} 点`); if (med(d) > 1) die('和 AramHex 对不上'); }
  } else say('AramHex 还没有 ' + N.v + ' 的数据，这次没有第二家可对');
  const V = (() => { const t = new Date(Date.now() + 8 * 36e5).toISOString(); return Math.max(head.V + 1, +(t.slice(2, 4) + t.slice(5, 7) + t.slice(8, 10) + t.slice(11, 13) + t.slice(14, 16))); })(); // 北京时间
  D.V = V; const s = JSON.stringify(D); if (!s.startsWith(`{"V":${V},"NA":${head.NA},`)) die('开头不对'); if (Math.abs(s.length / before - 1) > .15) die('大小变了太多');
  if (D.H.some(h => h.wr.length !== D.WL.length || h.pr.length !== D.WL.length || h.wd.length !== 4 * D.WL.length || h.wr.some(v => !Number.isInteger(v)) || h.wb.some(v => !Number.isInteger(v)) || Object.values(h.ag).some(v => !Number.isInteger(v)))) die('表的长度或数字不对');
  const day = d => Date.parse(String(d).replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3')) / 864e5, gap = st.pub ? day(N.date) - day(st.pub) : 99;
  const worth = FORCE || fresh || add.length > 0 || ren.length > 0 || (chg > 0 || max >= .3) && gap >= (left > 0 ? 1 : 3); // 新版本头些天天天发，稳了以后三天一次
  if (!worth) return say('离上次发布才 ' + gap + ' 天，变化也小，先不发');
  const bad = await items(D, N);
  if (DRY) { if (process.env.HX_AUTO_OUT) fs.writeFileSync(process.env.HX_AUTO_OUT, s); if (bad) say('出装待看 ' + bad.length + ' 条：' + bad.slice(0, 5).join(' ')); return say('试跑，不写文件（' + V + '）'); }
  {
    const dir = path.join(ROOT, 'data'), buf = Buffer.from(s); fs.writeFileSync(path.join(dir, V + '.json'), buf);
    fs.readdirSync(dir).filter(f => /^\d+\.json$/.test(f)).sort((a, b) => parseInt(b) - parseInt(a)).slice(3).forEach(f => fs.unlinkSync(path.join(dir, f)));
    fs.writeFileSync(path.join(ROOT, 'hx.json'), JSON.stringify({ V, NA: head.NA, sha: crypto.createHash('sha256').update(buf).digest('hex'), n: buf.length }) + '\n');
    note(`- ${V}：${N.v} 到 ${N.date}，${(N.tot / 1e4).toFixed(0)} 万局，换评级 ${chg} 个，变动中位 ${m.toFixed(2)} 点${add.length ? '，新牌 ' + add.map(a => D.A[a].n).join('、') : ''}${newHero.length ? '，有新英雄 ' + newHero.join(' ') : ''}${bad ? '，出装待看 ' + bad.length + ' 条' : ''}`);
    if (bad) fs.writeFileSync(path.join(__dirname, '出装待看.md'), `# 出装待看（${N.v} 到 ${N.date}）\n\n国服数据里明显低于这个英雄平均的件，或者已经没人买的件。只列出来，不自动改；改之前还要拿外服数据对一遍。\n\n` + bad.join('\n') + '\n');
    say('已写出 ' + V);
  }
  save({ patch: N.v, date: N.date, pub: N.date, offv: redo ? N.v : st.offv, off });
})().catch(e => { console.error('没跑完：' + e.message); process.exit(DRY ? 1 : 0); }); // 网络问题下次再来
