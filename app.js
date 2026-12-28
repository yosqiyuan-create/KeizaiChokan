'use strict';
const VERSION = '1.0.2';
const SECTIONS = [['front', '1面'], ['keizai', '経済'], ['kigyo', '企業'], ['shijo', '市場'],
  ['seiji', '政治'], ['kokusai', '国際'], ['world', '海外'], ['shakai', '社会']];
const K = { news: 'kc.news', read: 'kc.read', base: 'kc.base', live: 'kc.live', raw: 'kc.world', tr: 'kc.tr' };
const STALE_MIN = 20;       // 取ってからこれだけたった相場は、今の値として出さない
const AUTO_MS = 180000;    // 開いている間に、自動で取り直す間隔
const FIRST_MS = 1500;      // 「最新」を押してから、遅い所を待つ時間の上限
const $ = id => document.getElementById(id);

let news = null, tab = 'front', busy = false, appErrors = [], failed = [], pending = false, fresh = new Set();
let runs = 0;
let base = load('kc.base', null), live = load('kc.live', {}), rawWorld = load('kc.world', {}), memo = load('kc.tr', {}), region = 'all';
let read = load(K.read, {});

/* ---------- iPhoneの中の記録 ---------- */
function load(k, d) { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } }
function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { note('iPhoneの中に保存できません', e); } }
function note(what, e) { appErrors.push(`【${what}】\n${new Date().toLocaleString('ja-JP')}\n${e && e.message || e}`); }

/* ---------- 時刻 ---------- */
const fmt = o => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', ...o });
const F = { day: fmt({ year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }),
  md: fmt({ month: 'numeric', day: 'numeric' }), hm: fmt({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) };
const D = ts => new Date(ts * 1000);
const isToday = ts => F.day.format(D(ts)) === F.day.format(new Date());
const when = ts => (isToday(ts) ? '' : F.md.format(D(ts)) + ' ') + F.hm.format(D(ts));
const whenFull = ts => F.md.format(D(ts)) + ' ' + F.hm.format(D(ts));

/* ---------- 記事を取る ---------- */
function places() {
  const bundled = { name: 'アプリ内の記事', url: 'data/news.json' };
  const owner = (location.hostname.match(/^([\w-]+)\.github\.io$/i) || [])[1];
  if (!owner) return [[bundled]];
  const repo = location.pathname.split('/').filter(Boolean)[0] || location.hostname;
  // APIは待ち時間なしで新しい記事が取れる。回数の上限に当たった時は raw に切り替える
  return [
    [{ name: 'GitHub（API）', url: `https://api.github.com/repos/${owner}/${repo}/contents/news.json?ref=data`,
       headers: { Accept: 'application/vnd.github.raw+json' } },
     { name: 'GitHub（raw）', url: `https://raw.githubusercontent.com/${owner}/${repo}/data/news.json` }],
    [bundled]];
}

async function getNews(p) {
  const body = await getText(p.url, 12000, p.headers), j = JSON.parse(body);
  if (!Array.isArray(j.articles) || !j.articles.length || !j.generated) throw new Error(`取りに行った先：${p.url}\n理由：記事の入ったデータではありません\n${body.slice(0, 300)}`);
  return j;
}
async function getBase() {
  const errs = [];
  for (const p of places().flat()) {
    try {
      const j = await getNews(p);
      if (!base || j.generated > base.generated) { base = j; store(K.base, j); }
      return;
    } catch (e) { errs.push(e.message); }
  }
  throw new Error(errs.join('\n'));
}
async function ready() {   // 初めて開いた時は、アプリに入っている記事をまず出す
  if (!R) setRules(JSON.parse(await getText('rules.json', 8000)));
  if (!base) { base = await getNews({ url: 'data/news.json' }); }
}

function build(quotes) {
  const now = Math.floor(Date.now() / 1000), old = news || { markets: [] };
  const b = base || { generated: now, articles: [], sources: [], markets: [] };
  const markets = LIVE_QUOTES.map(q => {
    // いま取れた値 → 前に取れた値 → 集めてある値 の中で、一番新しい時刻の物。古い物は「前回」と出す
    const c = [quotes[q.id], old.markets.find(m => m.id === q.id && m.ok), b.markets.find(m => m.id === q.id && m.ok)].filter(Boolean)
      .map(m => ({ got: b.generated, ...m }));
    if (!c.length) return { ...q, ok: false };
    return quotes[q.id] ? c[0] : c.sort((x, y) => y.ts - x.ts)[0];
  });
  return { generated: now, articles: mergeNews(b, Object.values(live).flat()), sources: b.sources, markets, world: old.world };
}

async function refresh(byButton) {
  if (busy) return;
  const run = ++runs, now = () => run === runs;
  busy = true; pending = false;
  const errs = [], ng = [], quotes = {};
  const btn = $('latestBtn'); btn.classList.remove('has-new'); btn.disabled = true; btn.textContent = '取得中';
  const shown = new Set(news ? allArts().flatMap(ids) : []), first = !news;
  const isNew = a => !first && !ids(a).some(i => shown.has(i));
  let newsOk = 0;
  appErrors = errs; failed = ng;
  const task = (name, p, quiet) => p.catch(e => { if (!quiet) ng.push(name); errs.push(`【${name}】\n${new Date().toLocaleString('ja-JP')}\n${e.message}`); });

  // 全部を同時に取りに行き、届いた物から画面に出す
  const setup = task('アプリの部品', ready()).then(() => { if (first && base && R && now()) { news = build(quotes); render(); } });
  LIVE_QUOTES.map(q => task('相場 ' + q.name, getLiveQuote(q).then(m => {
    quotes[q.id] = m;
    if (news && now()) { news.markets = build(quotes).markets; renderMarkets(); store(K.news, news); }
  })).then(() => { if (now()) renderTrouble(); }));
  const main = LIVE.filter(s => !s.extra).map(s => task(s.name, getLiveNews(s).then(l => { live[s.id] = l; newsOk++; })));
  const rest = [...LIVE.filter(s => s.extra).map(s => task(s.name, getLiveNews(s).then(l => { live[s.id] = l; }), true)),
    task('自動収集の記事', getBase(), true)];
  const world = refreshWorld(task, ng, errs, now, isNew);

  const show = () => {
    if (!R || (!base && !Object.values(live).flat().length)) return;
    news = build(quotes);
    fresh = new Set(allArts().filter(isNew).map(a => a.id));
    store(K.live, live); store(K.news, news);
  };
  const paint = top => {
    // 読んでいる途中で並びが変わらないよう、下まで進んでいる時は「最新」に印だけ付ける
    if (top || first || scrollY < 200) { render(); pending = false; }
    else { pending = fresh.size > 0; btn.classList.toggle('has-new', pending); renderHead(); renderMarkets(); renderTrouble(); }
  };
  await setup;
  await Promise.race([Promise.all(main), wait(FIRST_MS)]);
  show(); if (byButton) scrollTo(0, 0); paint(byButton);
  const n = newsOk;
  btn.disabled = false; btn.textContent = '最新'; busy = false; renderMarkets();
  if (byButton) toast(newsOk ? `${F.hm.format(new Date())}の紙面です（新着${news.articles.filter(isNew).length}本）` : '新しい記事が取れません。前回の記事を出しています');
  // 遅れて届いた分は、あとから足す。その間に「最新」がもう一度押されていたら、そちらに任せる
  const stamp = base && base.generated;
  await Promise.all([...main, ...rest]);
  if (now()) { show(); if (newsOk > n || (base && base.generated) !== stamp) paint(false); else { renderHead(); renderNav(); renderTrouble(); } }
  await world;
}
const wait = ms => new Promise(r => setTimeout(r, ms));

/* 海外の新聞：届いた見出しを地域に分け、訳がある物から出す */
async function refreshWorld(task, ng, errs, now, isNew) {
  const jobs = WORLD.map(s => task('海外 ' + s.m, getWorld(s).then(l => { rawWorld[s.a] = l; })));
  const put = async () => {
    const w = pickWorld(Object.values(rawWorld).flat());
    if (!REGIONS.some(([r]) => w[r].length)) return;
    const tr = await translateWorld(w, memo);
    if (!now()) return;
    if (tr.missing && !ng.includes('翻訳')) ng.push('翻訳');
    if (tr.errs.length) errs.push(`【翻訳】\n${tr.errs.join('\n')}`);
    while (!news) await wait(50);
    news.world = w;
    for (const a of allArts()) if (isNew(a)) fresh.add(a.id);
    renderWorld(); renderNav(); renderHead(); renderTrouble();
    const e = Object.entries(memo); if (e.length > 600) memo = Object.fromEntries(e.sort((x, y) => y[1][2] - x[1][2]).slice(0, 400));
    store(K.tr, memo); store(K.raw, rawWorld); store(K.news, news);
  };
  let done = false;
  const all = Promise.all(jobs).then(() => { done = true; });
  await Promise.race([all, wait(1500)]);
  const early = !done;
  await put();
  if (early) { await all; if (now()) await put(); }
}

/* ---------- 画面 ---------- */
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
const ids = a => [a.id, ...(a.also || []).map(x => x.id)];
const isRead = a => ids(a).some(i => read[i]);
const inSec = s => s === 'front' ? news.articles.filter(a => a.front).sort((a, b) => a.front - b.front)
  : s === 'world' ? REGIONS.flatMap(([r]) => (news.world || {})[r] || []) : news.articles.filter(a => a.s === s);
const allArts = () => news.articles.concat(inSec('world'));

function render() {
  renderHead(); renderMarkets(); renderTrouble(); renderNav(); renderPage();
}

function renderHead() {
  $('ver').textContent = 'v' + VERSION;
  const d = $('date'); d.textContent = '';
  d.append(el('b', '', F.day.format(new Date())));
  if (news) {
    const n = allArts().filter(isRead).length;
    d.append(`${when(news.generated)}更新　読了 ${n}/${allArts().length}`);
  }
}

function renderMarkets() {
  const box = $('markets'); box.textContent = '';
  if (!news) return;
  for (const m of news.markets || []) {
    const q = el('div', 'q'); q.append(el('div', 'n', m.name));
    const num = v => v.toLocaleString('ja-JP', { minimumFractionDigits: m.dg, maximumFractionDigits: m.dg });
    const last = m.ok ? { price: m.price, ts: m.ts } : m.last, stale = Date.now() / 1000 - (m.got || 0) > STALE_MIN * 60;
    if (m.ok && !stale) {
      q.append(el('div', 'v', num(m.price)));
      if (m.prev) {
        const diff = m.price - m.prev, s = diff > 0 ? '+' : diff < 0 ? '−' : '±';
        q.append(el('div', 'c ' + (diff > 0 ? 'up' : diff < 0 ? 'down' : ''), `${s}${num(Math.abs(diff))} ${s}${Math.abs(diff / m.prev * 100).toFixed(2)}%`));
      }
      q.append(el('div', 'w', `${whenFull(m.ts)}${m.unit ? '・' + m.unit : ''}`));
    } else {
      q.classList.add('old');
      q.append(el('div', 'v', busy ? '取得中' : '取得できず'));
      if (last) q.append(el('div', 'w', `前回 ${num(last.price)}`), el('div', 'w', whenFull(last.ts)));
    }
    box.append(q);
  }
}

const colFail = () => (base ? base.sources.filter(s => !s.ok) : []);
function renderTrouble() {
  const names = [...new Set([...failed, ...colFail().map(s => s.name)])];
  $('trouble').hidden = !names.length && news;
  $('troubleText').textContent = names.length ? '取れなかった所：' + names.join('、') : '記事が取れません';
}
function errorText() {
  return [`経済朝刊 v${VERSION}`, `表示中の紙面：${news ? new Date(news.generated * 1000).toLocaleString('ja-JP') : 'なし'}`, ...appErrors,
    ...colFail().map(s => `【${s.name}】\n取りに行った先：${s.url}\n理由：${s.err}\n前回取れた時刻：${s.lastOk ? whenFull(s.lastOk) : 'なし'}`),
    `端末：${navigator.userAgent}`].join('\n\n');
}

function renderNav() {
  const nav = $('nav'); nav.textContent = '';
  for (const [k, name] of SECTIONS) {
    const b = el('button', '', name); b.type = 'button';
    b.setAttribute('aria-pressed', String(k === tab));
    const left = news ? inSec(k).filter(a => !isRead(a)).length : 0;
    b.append(el('small', '', news ? (left ? '未読' + left : '読了') : ''));
    b.onclick = () => go(k);
    nav.append(b);
  }
}
function go(k) {
  tab = k; renderNav(); renderPage();
  const top = $('nav').offsetTop;
  if (scrollY > top) scrollTo(0, $('page').offsetTop - $('nav').offsetHeight);
}

function card(a, lead) {
  const c = el('a', 'art' + (lead ? ' lead' : '') + (isRead(a) ? ' read' : ''));
  c.href = /^https?:/.test(a.u) ? a.u : '#'; c.target = '_blank'; c.rel = 'noopener';
  const world = a.s === 'world', body = world ? (a.j ? a.e : a.d) : a.d;
  const h = el('h3', '', world && a.j ? a.j : a.t);
  if (a.i) {
    const box = el('div', 'pic'), img = el('img');
    img.alt = ''; img.decoding = 'async'; img.loading = lead ? 'eager' : 'lazy';
    img.onerror = () => { box.remove(); c.classList.remove('has-pic'); };   // 写真が消えている時は、見出しだけにする
    img.src = a.i; box.append(img); c.classList.add('has-pic');
    c.append(box);
  }
  c.append(h);
  if (body) c.append(el('p', '', body));
  const m = el('div', 'meta');
  if (fresh.has(a.id)) m.append(el('span', 'new', '新着'));
  m.append(el('span', '', a.m), el('span', '', when(a.ts)));
  if (world) m.append(el('span', '', a.j ? '翻訳' : '原文'));
  if (a.free) m.append(el('span', 'free', '無料で全文'));
  const others = [...new Set((a.also || []).map(x => x.m))].filter(x => x !== a.m);
  if (others.length) m.append(el('span', '', `ほか ${others.slice(0, 3).join('、')}${others.length > 3 ? `など${others.length}媒体` : ''}`));
  c.append(m);
  const mark = () => {
    const now = Date.now(); for (const i of ids(a)) read[i] = now;
    const e = Object.entries(read); if (e.length > 3000) read = Object.fromEntries(e.sort((x, y) => y[1] - x[1]).slice(0, 2000));
    store(K.read, read);
    // 1面と各面の両方に出ている同じ記事も、一緒に色を変える
    document.querySelectorAll(`[data-id="${CSS.escape(a.id)}"]`).forEach(x => x.classList.add('read'));
    renderNav(); renderHead();
  };
  c.dataset.id = a.id;
  c.addEventListener('click', mark);
  c.addEventListener('auxclick', mark);
  return c;
}
function head(name, right) { const h = el('div', 'sec-h'); h.append(el('h2', '', name), el('span', '', right)); return h; }

function worldBox() {
  const box = el('div'); box.id = 'world';
  const regions = REGIONS.map(([r, n]) => [r, n, (news.world || {})[r] || []]).filter(x => x[2].length);
  if (tab === 'front') {
    if (!regions.length) return box;
    const all = regions.flatMap(x => x[2]), more = el('button', 'more', `海外面をぜんぶ見る（${all.length}本）`);
    more.type = 'button'; more.onclick = () => { region = 'all'; go('world'); scrollTo(0, $('nav').offsetTop); };
    box.append(head('海外', `${all.length}本`));
    for (const [, n, l] of regions) box.append(el('div', 'region', n), card(l[0]));
    box.append(more);
    return box;
  }
  const chips = el('div', 'chips');
  for (const [r, n] of [['all', 'すべて'], ...REGIONS]) {
    const b = el('button', '', n); b.type = 'button'; b.setAttribute('aria-pressed', String(r === region));
    b.onclick = () => { region = r; renderWorld(); };
    chips.append(b);
  }
  box.append(chips);
  const show = regions.filter(x => region === 'all' || x[0] === region);
  for (const [, n, l] of show) box.append(head(n, `${l.length}本`), ...l.map((a, i) => card(a, i === 0)));
  if (!show.length) box.append(el('div', 'empty', regions.length || !busy ? 'この地域の記事はまだありません' : '記事を取っています'));
  return box;
}
function renderWorld() { const b = $('world'); if (b) b.replaceWith(worldBox()); }

function renderPage() {
  const page = $('page'); page.textContent = '';
  if (!news) { page.append(el('div', 'empty', busy ? '記事を取っています' : '記事がまだありません。「最新」を押してください')); return; }
  if (tab === 'world') { page.append(worldBox()); return; }
  const name = Object.fromEntries(SECTIONS)[tab], list = inSec(tab);
  if (tab !== 'front') {
    page.append(head(name + '面', `${list.length}本`), ...list.map((a, i) => card(a, i === 0)));
    if (!list.length) page.append(el('div', 'empty', 'この面の記事はまだありません'));
    return;
  }
  page.append(...list.map((a, i) => card(a, i === 0)));
  for (const [k, n] of SECTIONS.slice(1)) {
    if (k === 'world') { page.append(worldBox()); continue; }
    const all = inSec(k), pick = all.filter(a => !a.front).slice(0, 5);
    if (!all.length) continue;
    const more = el('button', 'more', `${n}面をぜんぶ見る（${all.length}本）`); more.type = 'button';
    more.onclick = () => { go(k); scrollTo(0, $('nav').offsetTop); };
    page.append(head(n, `${all.length}本`), ...pick.map(a => card(a)), more);
  }
}

let toastTimer;
function toast(s) { const t = $('toast'); t.textContent = s; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3500); }

/* ---------- 理由の表示とコピー ---------- */
$('troubleBtn').onclick = () => { $('errText').value = errorText(); $('errDlg').showModal(); $('errText').scrollTop = 0; };
$('closeBtn').onclick = () => $('errDlg').close();
$('copyBtn').onclick = async () => {
  const t = $('errText');
  let ok = false;
  try { await navigator.clipboard.writeText(t.value); ok = true; }
  catch { t.focus(); t.setSelectionRange(0, t.value.length); try { ok = document.execCommand('copy'); } catch { /* 下で知らせる */ } }
  $('copyBtn').textContent = ok ? 'コピーしました' : '長押しでコピーしてください';
  setTimeout(() => { $('copyBtn').textContent = '全文をコピー'; }, 2500);
};

$('latestBtn').onclick = () => {
  if (pending) { pending = false; $('latestBtn').classList.remove('has-new'); render(); scrollTo(0, 0); }
  refresh(true);
};

/* ---------- アプリの更新 ---------- */
let reg = null, applying = false;
const sw = navigator.serviceWorker;
if (sw) {
  sw.register('sw.js', { updateViaCache: 'none' }).then(r => {
    reg = r;
    const mark = () => {
      if (!r.waiting || !sw.controller) return;
      // 開いたばかりで、まだ読み始めていない時は、押さなくても新しい版にする
      if (performance.now() < 8000 && scrollY < 50) { applying = true; r.waiting.postMessage('skipWaiting'); }
      else $('updateBtn').classList.add('has-new');
    };
    mark();
    r.addEventListener('updatefound', () => { const w = r.installing; if (w) w.addEventListener('statechange', mark); });
  }).catch(e => { note('アプリの保存ができません', e); renderTrouble(); });
  sw.addEventListener('controllerchange', () => { if (applying) location.reload(); });
}
const settled = w => new Promise((ok, ng) => {
  const f = () => { if (w.state === 'installed' || w.state === 'activated') ok(); else if (w.state === 'redundant') ng(new Error('新しい版を入れる途中で止まりました')); };
  w.addEventListener('statechange', f); f();
});
$('updateBtn').onclick = async () => {
  const b = $('updateBtn'); b.disabled = true; b.textContent = '確認中';
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error(`version.json：HTTP ${r.status} ${r.statusText}`);
    const v = (await r.json()).version;
    if (reg) { await reg.update(); if (reg.installing) await settled(reg.installing); }
    if (reg && reg.waiting) {
      toast(`新しい版 v${v} を入れます`); applying = true; reg.waiting.postMessage('skipWaiting');
      setTimeout(() => location.reload(), 4000);
      return;
    }
    if (v !== VERSION) { toast(`新しい版 v${v} を入れます`); setTimeout(() => location.reload(), 800); return; }
    toast(`v${VERSION} が最新の版です`);
  } catch (e) {
    note('新しい版を確認できません', e); renderTrouble(); toast('新しい版を確認できません');
  }
  b.disabled = false; b.textContent = '更新';
};

/* ---------- 始まり ---------- */
news = load(K.news, null);
busy = true; render(); busy = false;   // 前回の紙面をすぐ出してから、新しい記事を取りに行く
refresh(false);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (!news || Date.now() / 1000 - news.generated > 60) refresh(false);
});
setInterval(() => { if (document.visibilityState === 'visible') refresh(false); }, AUTO_MS);
