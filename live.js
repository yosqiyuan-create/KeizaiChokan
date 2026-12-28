'use strict';
/* その場で取り直す部分。記事を集め直すGitHubの動きを待たず、iPhoneから直接、
   外から読んでよい形で公開されている所へ取りに行く。 */
const LIVE = [
  // Blueskyの公開APIに流れる記事の見出し。リンク先が媒体の正規の場所の物だけを使う
  { id: 'l-nhk', name: 'NHK', media: 'NHK', actor: 'nhknewsunofficial.bsky.social', host: 'news.web.nhk', free: 1, rank: 1, pick: 0 },
  { id: 'l-47', name: '共同通信（47NEWS）', media: '共同通信', actor: '47news.jp', host: 'www.47news.jp', free: 1, rank: 2, pick: 0 },
  { id: 'l-yahoo', name: 'Yahoo!ニュース トピックス', media: 'Yahoo!ニュース', actor: 'yahoonewsbot.fedibird.com.ap.brid.gy', host: 'news.yahoo.co.jp', free: 1, rank: 3, pick: 1 },
  { id: 'l-sankei', name: '産経ニュース', media: '産経ニュース', actor: 'sankei.com', host: 'www.sankei.com', free: 0, rank: 5, pick: 0 },
  // RSSをアプリで読める形に直す無料の窓口（1時間ほど前の内容になることがある）
  { id: 'l-toyo', name: '東洋経済オンライン', media: '東洋経済', rss: 'https://toyokeizai.net/list/feed/rss', host: 'toyokeizai.net', free: 1, rank: 4, sec: 'kigyo', bias: 1, econ: 1, extra: 1 },
  { id: 'l-nb', name: '日経ビジネス電子版', media: '日経ビジネス', rss: 'https://business.nikkei.com/rss/sns/nb.rdf', host: 'business.nikkei.com', free: 0, rank: 5, sec: 'kigyo', bias: 4, extra: 1 },
  { id: 'l-itm', name: 'ITmedia ビジネスオンライン', media: 'ITmedia', rss: 'https://rss.itmedia.co.jp/rss/2.0/business.xml', host: 'www.itmedia.co.jp', free: 1, rank: 4, sec: 'kigyo', bias: 3, econ: 1, extra: 1 },
];
const LIVE_QUOTES = [
  { id: 'n225', name: '日経平均', unit: '円', dg: 2, sym: 'TVC:NI225' },
  { id: 'usdjpy', name: 'ドル円', unit: '円', dg: 2, sym: 'FX_IDC:USDJPY' },
  { id: 'dow', name: 'NYダウ', unit: 'ドル', dg: 2, sym: 'DJ:DJI' },
  { id: 'nasdaq', name: 'ナスダック', unit: '', dg: 2, sym: 'NASDAQ:IXIC' },
  { id: 'gold', name: '金', unit: 'ドル', dg: 1, sym: 'COMEX:GC1!' },
  { id: 'oil', name: '原油 WTI', unit: 'ドル', dg: 2, sym: 'NYMEX:CL1!' },
];

async function getText(url, ms, headers) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { cache: 'no-store', headers: headers || {}, signal: ctl.signal });
    const body = await r.text();
    if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText}\n${body.slice(0, 400)}`);
    return body;
  } catch (e) {
    const why = e.name === 'AbortError' ? `${ms / 1000}秒待っても返事がありません` : `${e.name}: ${e.message}`;
    throw new Error(`取りに行った先：${url}\n理由：${why}`);
  } finally { clearTimeout(timer); }
}

const photo = u => (/^https:\/\//.test(u || '') && !u.includes('/default.') ? u : '');
const bare = u => u.replace(/[?#].*/, '');
async function articleId(u) {   // collect.py の aid() と同じ番号になる
  const h = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(bare(u)));
  return [...new Uint8Array(h)].slice(0, 5).map(b => b.toString(16).padStart(2, '0')).join('');
}
function tidy(s) { return (s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
function brief(s) {
  s = tidy(s).replace(/^【NHK】/, '');
  if (s.length <= 110) return s.replace(/\s*(\.\.\.|…)$/, '…');
  const cut = s.slice(0, 110), p = cut.lastIndexOf('。');
  return p > 48 ? cut.slice(0, p + 1) : cut.replace(/[、。 ]+$/, '') + '…';
}

async function getLiveNews(src) {
  const now = Date.now() / 1000, raw = [];
  if (src.actor) {
    const j = JSON.parse(await getText(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?limit=100&filter=posts_no_replies&actor=${src.actor}`, 5000));
    for (const { post, reason } of j.feed || []) {
      const x = post && post.embed && post.embed.external;
      if (x && !reason) raw.push({ t: x.title, d: x.description, u: x.uri, i: x.thumb, ts: Date.parse(post.record.createdAt) / 1000 });
    }
  } else {
    const j = JSON.parse(await getText(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(src.rss)}`, 5000));
    for (const x of j.items || []) raw.push({ t: x.title, d: x.description, u: x.link, i: x.thumbnail || (x.enclosure || {}).link, ts: Date.parse(x.pubDate.replace(' ', 'T') + 'Z') / 1000 });
  }
  const seen = new Set(), out = [];
  for (const x of raw) {
    let host = ''; try { const p = new URL(x.u); if (p.protocol === 'https:') host = p.hostname; } catch { /* 使わない */ }
    const t = tidy(x.t).replace(/\s*[|\-｜]\s*(NHKニュース|Yahoo!ニュース|東洋経済オンライン)$/, '').replace(/\s*\|[^|]*$/, src.id === 'l-toyo' ? '' : '$&');
    if (host !== src.host || !t || !(x.ts > now - 36 * 3600) || x.ts > now + 600) continue;
    const u = src.actor ? bare(x.u) : x.u, id = await articleId(u);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, t, d: brief(x.d) === t ? '' : brief(x.d), u, ts: Math.floor(x.ts), src: src.id, i: photo(x.i) });
  }
  if (!raw.length) throw new Error(`取りに行った先：${src.name}\n理由：返事に記事が入っていません`);
  return out;
}

async function getLiveQuote(q) {
  const url = `https://scanner.tradingview.com/symbol?symbol=${encodeURIComponent(q.sym)}&fields=close,change_abs,time%7C1,last_bar_update_time`;
  const j = JSON.parse(await getText(url, 5000)), ts = j['time|1'] || j.last_bar_update_time;
  if (!(j.close > 0) || !ts) throw new Error(`取りに行った先：${url}\n理由：値か時刻が入っていません\n${JSON.stringify(j).slice(0, 300)}`);
  return { id: q.id, name: q.name, unit: q.unit, dg: q.dg, ok: true, price: j.close,
    prev: j.change_abs == null ? null : j.close - j.change_abs, ts, got: Math.floor(Date.now() / 1000) };
}

/* ---------- 面の振り分けと、同じ出来事のまとめ（collect.py と同じ考え方） ---------- */
let R = null;
function setRules(j) {
  R = { ...j, soft: new RegExp(j.soft), words: {} };
  for (const [s, d] of Object.entries(j.words)) R.words[s] = Object.entries(d).flatMap(([p, ws]) => ws.split(' ').map(w => [w, +p]));
  R.econ = ['keizai', 'kigyo', 'shijo'].flatMap(s => R.words[s].map(x => x[0])).concat('関税', '貿易', 'FRB', '輸出', '投資');
}
const nfkc = s => s.normalize('NFKC');
const asciiRe = {};
function has(w, text) {
  if (!/^[\x00-\x7f]+$/.test(w)) return text.includes(w);
  const re = asciiRe[w] || (asciiRe[w] = new RegExp(`(^|[^A-Za-z])${w.replace(/[.*+?^${}()|[\]\\&]/g, '\\$&')}(?![A-Za-z])`));
  return re.test(text);
}
function sectionOf(it, src) {
  const t = nfkc(it.t), d = nfkc(it.d), sc = {};
  for (const [s, ws] of Object.entries(R.words)) for (const [w, p] of ws) {
    if (has(w, t)) sc[s] = (sc[s] || 0) + p * 2; else if (has(w, d)) sc[s] = (sc[s] || 0) + p * 0.5;
  }
  if (src.sec) sc[src.sec] = (sc[src.sec] || 0) + src.bias;
  const e = Object.entries(sc).sort((a, b) => b[1] - a[1]);
  // 説明の中の1語だけでは、面を決めない
  return e.length && e[0][1] >= 2 ? e[0][0] : null;
}
const isEcon = it => { const t = nfkc(it.t), d = nfkc(it.d); return R.econ.reduce((n, w) => n + (has(w, t) ? 2 : has(w, d) ? 1 : 0), 0) >= 2; };

function tokens(s) {
  const out = new Set();
  for (const w of nfkc(s).match(/\d[\d,.]*(?:兆|億|万|%|円|ドル|人|社|倍)?|[ァ-ヴー]{2,}|[A-Za-z][A-Za-z&]+|[一-龥々]{2,}/g) || []) {
    if (/^[一-龥々]/.test(w) && w.length > 2) for (let i = 0; i < w.length - 1; i++) out.add(w.slice(i, i + 2));
    else out.add(w.toLowerCase());
  }
  return out;
}
const DECAY = s => (s === 'shijo' ? 0.5 : 0.22);

/* 集めてある記事（base）に、いま取れた記事（live）を足して、1つの紙面にする */
function mergeNews(base, live) {
  const now = Date.now() / 1000, byId = new Map(), arts = [];
  const gone = (now - base.generated) / 3600;
  for (const a of base.articles) {
    if (a.ts < now - 48 * 3600) continue;
    const c = { ...a, p: a.p - gone * DECAY(a.s), main: a.main || a.front ? 1 : 0, also: (a.also || []).slice() };
    delete c.front; arts.push(c);
    for (const i of [c.id, ...c.also.map(x => x.id)]) byId.set(i, c);
  }
  const srcs = Object.fromEntries(LIVE.map(s => [s.id, s]));
  const add = [];
  for (const it of live) {
    const src = srcs[it.src];
    const have = byId.get(it.id);
    if (have && !have.i && it.i && have.m === (src && src.media)) have.i = it.i;
    if (!src || have || R.soft.test(nfkc(it.t)) || (src.econ && !isEcon(it))) continue;
    add.push({ id: it.id, t: it.t, d: it.d, u: it.u, i: it.i, m: src.media, ts: it.ts, free: src.free, rank: src.rank, pick: src.pick || 0, src, also: [], live: 1 });
  }
  add.sort((a, b) => a.rank - b.rank || b.ts - a.ts);
  const all = arts.concat(add), df = new Map();
  const vec = all.map(x => {
    const v = new Map(); for (const w of tokens(x.d.slice(0, 90))) v.set(w, 0.45); for (const w of tokens(x.t)) v.set(w, 1);
    for (const w of v.keys()) df.set(w, (df.get(w) || 0) + 1);
    return v;
  });
  const index = new Map(), owner = [];
  all.forEach((x, i) => {
    const v = vec[i]; let n = 0;
    for (const [w, p] of v) { const q = p * Math.log(1 + all.length / df.get(w)); v.set(w, q); n += q * q; }
    n = Math.sqrt(n) || 1;
    const sim = new Map(), shared = new Map();
    for (const [w, p] of v) {
      const q = p / n, l = index.get(w);
      if (x.live && l) for (const [j, r] of l) { sim.set(j, (sim.get(j) || 0) + q * r); shared.set(j, (shared.get(j) || 0) + 1); }
      if (l) l.push([i, q]); else index.set(w, [[i, q]]);
    }
    let best = null, bs = 0;
    for (const [j, s] of sim) {
      if (shared.get(j) < 3 || Math.abs(all[j].ts - x.ts) > 30 * 3600) continue;
      if (s >= (all[j].m === x.m ? R.same : R.other) && s > bs) { best = owner[j]; bs = s; }
    }
    owner[i] = best || x;
    if (!best) { if (x.live) { x.group = [x]; arts.push(x); } return; }
    (best.group = best.group || []).push(x);
  });
  const out = [];
  for (const a of arts) {
    const add2 = (a.group || []).filter(x => x !== a);
    if (a.live) {
      a.s = sectionOf(a, a.src); if (!a.s) continue;
    }
    let top = a;
    for (const x of add2) {
      const known = [top.m, ...a.also.map(y => y.m)].includes(x.m);
      if (!known) { a.also.push({ id: x.id, m: x.m, u: x.u }); if (a.also.filter(y => !y.dup).length <= 4) a.p = (a.p || 0) + 3; a.main = 1; }
      else a.also.push({ id: x.id, m: x.m, u: x.u, dup: 1 });
      // 同じ出来事の新しい続報が無料で読める時は、そちらを表に出す
      if (x.ts > top.ts && x.free) top = x;
    }
    if (top !== a) {
      if (!a.also.some(y => y.id === a.id)) a.also.push({ id: a.id, m: a.m, u: a.u, dup: a.m === top.m ? 1 : 0 });
      a.also = a.also.filter(y => y.id !== top.id);
      Object.assign(a, { id: top.id, t: top.t, d: top.d || a.d, u: top.u, i: top.i || (top.m === a.m ? a.i : ''), m: top.m, free: top.free, ts: top.ts });
      a.p = (a.p || 0) + 1;
    }
    const text = nfkc(a.t), big = R.big.some(w => text.includes(w));
    if (a.live) {
      let p = a.p || 0;
      for (const s of ['keizai', 'shijo']) for (const [w, q] of R.words[s]) if (has(w, text)) p += q;
      p = Math.min(p, 6 + (a.p || 0)) + a.pick + (a.free ? 1.5 : 0) + (a.d ? 1 : 0) - (now - a.ts) / 3600 * DECAY(a.s);
      if (/【速報/.test(a.t)) { p += 3; a.main = 1; }
      if (a.pick) a.main = 1;
      if (a.s === 'kokusai' && R.japan.some(w => text.includes(w))) p += 3;
      if (a.s === 'shakai') { if (!big && !a.also.some(y => !y.dup)) continue; p += big ? 2 : 0; }
      a.p = p;
    }
    out.push({ id: a.id, t: a.t, d: a.d, u: a.u, m: a.m, ts: a.ts, s: a.s, free: a.free, p: Math.round(a.p * 10) / 10,
      ...(a.i ? { i: a.i } : {}),      ...(a.main ? { main: 1 } : {}), ...(a.also.length ? { also: a.also } : {}) });
  }
  out.sort((a, b) => b.p - a.p);
  const count = {}, per = {}, limit = { keizai: 4, kigyo: 3, shijo: 2, seiji: 2, kokusai: 3, shakai: 1 };
  let front = 0;
  const keep = out.filter(a => (count[a.s] = (count[a.s] || 0) + 1) <= (a.s === 'shakai' ? 12 : 60));
  // 経済の新聞なので、社会の記事は1面の頭に来ないよう順番を下げる
  const forFront = a => a.p - (a.s === 'shakai' ? 8 : 0) + (a.i ? 1.5 : 0);   // 写真のある記事を少し前に
  for (const a of [...keep].sort((x, y) => forFront(y) - forFront(x))) if (a.main && front < 10 && (per[a.s] || 0) < limit[a.s] && now - a.ts < 26 * 3600) { per[a.s] = (per[a.s] || 0) + 1; a.front = ++front; }
  return keep;
}
