'use strict';
const VERSION = '1.0.0';
const SECTIONS = [['front', '1面'], ['keizai', '経済'], ['kigyo', '企業'], ['shijo', '市場'],
  ['seiji', '政治'], ['kokusai', '国際'], ['shakai', '社会']];
const K = { news: 'kc.news', read: 'kc.read' };
const STALE_MIN = 180;      // 集めた時刻がこれより古い時は、相場を今の値として出さない
const $ = id => document.getElementById(id);

let news = null, tab = 'front', busy = false, appErrors = [], fresh = new Set();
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
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(p.url, { cache: 'no-store', headers: p.headers || {}, signal: ctl.signal });
    const body = await r.text();
    if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText}\n${body.slice(0, 600)}`);
    const j = JSON.parse(body);
    if (!Array.isArray(j.articles) || !j.articles.length || !j.generated) throw new Error('記事の入ったデータではありません\n' + body.slice(0, 300));
    return j;
  } catch (e) {
    const why = e.name === 'AbortError' ? '15秒待っても返事がありません' : `${e.name}: ${e.message}`;
    throw new Error(`取りに行った先：${p.url}\n理由：${why}`);
  } finally { clearTimeout(timer); }
}

async function refresh(byButton) {
  if (busy) return;
  busy = true; appErrors = [];
  $('latestBtn').disabled = true; $('latestBtn').textContent = '取得中';
  let got = null;
  const all = places();
  for (const group of all) {
    for (const p of group) {
      try { got = await getNews(p); break; } catch (e) { note(`${p.name}から記事が取れません`, e); }
    }
    // 控えの取り先で新しい記事が取れた時は、エラーにしない
    if (got) { if (group !== all[all.length - 1] || all.length === 1) appErrors = []; break; }
  }
  const before = news;
  if (got && (!before || got.generated > before.generated)) {
    const known = new Set(before ? before.articles.flatMap(ids) : []);
    fresh = new Set(before ? got.articles.filter(a => !ids(a).some(i => known.has(i))).map(a => a.id) : []);
    news = got; store(K.news, got);
    if (byButton) { toast(`${when(got.generated)}の紙面にしました（新着${fresh.size}本）`); scrollTo(0, 0); }
  } else if (byButton) {
    toast(got ? `いま出ている紙面が最新です（${when(news.generated)}）`
      : news ? '新しい記事が取れません。前回の記事を出しています' : '記事が取れません');
  }
  busy = false;
  $('latestBtn').disabled = false; $('latestBtn').textContent = '最新';
  render();
}

/* ---------- 画面 ---------- */
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
const ids = a => [a.id, ...(a.also || []).map(x => x.id)];
const isRead = a => ids(a).some(i => read[i]);
const inSec = s => s === 'front' ? news.articles.filter(a => a.front).sort((a, b) => a.front - b.front)
  : news.articles.filter(a => a.s === s);

function render() {
  renderHead(); renderMarkets(); renderTrouble(); renderNav(); renderPage();
}

function renderHead() {
  $('ver').textContent = 'v' + VERSION;
  const d = $('date'); d.textContent = '';
  d.append(el('b', '', F.day.format(new Date())));
  if (news) {
    const n = news.articles.filter(isRead).length;
    d.append(`${when(news.generated)}版　読了 ${n}/${news.articles.length}`);
  }
}

function renderMarkets() {
  const box = $('markets'); box.textContent = '';
  if (!news) return;
  const stale = Date.now() / 1000 - news.generated > STALE_MIN * 60;
  for (const m of news.markets || []) {
    const q = el('div', 'q'); q.append(el('div', 'n', m.name));
    const num = v => v.toLocaleString('ja-JP', { minimumFractionDigits: m.dg, maximumFractionDigits: m.dg });
    const last = m.ok ? { price: m.price, ts: m.ts } : m.last;
    if (m.ok && !stale) {
      q.append(el('div', 'v', num(m.price)));
      if (m.prev) {
        const diff = m.price - m.prev, s = diff > 0 ? '+' : diff < 0 ? '−' : '±';
        q.append(el('div', 'c ' + (diff > 0 ? 'up' : diff < 0 ? 'down' : ''), `${s}${num(Math.abs(diff))} ${s}${Math.abs(diff / m.prev * 100).toFixed(2)}%`));
      }
      q.append(el('div', 'w', `${whenFull(m.ts)}${m.unit ? '・' + m.unit : ''}`));
    } else {
      q.classList.add('old');
      q.append(el('div', 'v', m.ok ? '更新待ち' : '取得できず'));
      if (last) q.append(el('div', 'w', `前回 ${num(last.price)}`), el('div', 'w', whenFull(last.ts)));
    }
    box.append(q);
  }
}

function failures() {
  const src = news ? news.sources.filter(s => !s.ok) : [];
  const mk = news ? (news.markets || []).filter(m => !m.ok) : [];
  return { src, mk };
}
function renderTrouble() {
  const { src, mk } = failures(), t = [];
  if (appErrors.length) t.push(news ? '新しい記事が取れません（前回の記事を表示中）' : '記事が取れません');
  if (src.length || mk.length) t.push('取れなかった所：' + [...src, ...mk].map(s => s.name).join('、'));
  $('trouble').hidden = !t.length;
  $('troubleText').textContent = t.join('　');
}
function errorText() {
  const { src, mk } = failures();
  return [`経済朝刊 v${VERSION}`, `表示中の紙面：${news ? new Date(news.generated * 1000).toLocaleString('ja-JP') : 'なし'}`, ...appErrors,
    ...src.map(s => `【${s.name}】\n取りに行った先：${s.url}\n理由：${s.err}\n前回取れた時刻：${s.lastOk ? whenFull(s.lastOk) : 'なし'}`),
    ...mk.map(m => `【相場 ${m.name}】\n理由：${m.err}`), `端末：${navigator.userAgent}`].join('\n\n');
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
  c.append(el('h3', '', a.t));
  if (a.d) c.append(el('p', '', a.d));
  const m = el('div', 'meta');
  if (fresh.has(a.id)) m.append(el('span', 'new', '新着'));
  m.append(el('span', '', a.m), el('span', '', when(a.ts)));
  if (a.free) m.append(el('span', 'free', '無料で全文'));
  if (a.also) m.append(el('span', '', `ほか ${a.also.slice(0, 3).map(x => x.m).join('、')}${a.also.length > 3 ? `など${a.also.length}媒体` : ''}`));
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

function renderPage() {
  const page = $('page'); page.textContent = '';
  if (!news) { page.append(el('div', 'empty', busy ? '記事を取っています' : '記事がまだありません。「最新」を押してください')); return; }
  const name = Object.fromEntries(SECTIONS)[tab], list = inSec(tab);
  if (tab !== 'front') {
    page.append(head(name + '面', `${list.length}本`), ...list.map((a, i) => card(a, i === 0)));
    if (!list.length) page.append(el('div', 'empty', 'この面の記事はまだありません'));
    return;
  }
  page.append(...list.map((a, i) => card(a, i === 0)));
  for (const [k, n] of SECTIONS.slice(1)) {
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

$('latestBtn').onclick = () => refresh(true);

/* ---------- アプリの更新 ---------- */
let reg = null, applying = false;
const sw = navigator.serviceWorker;
if (sw) {
  sw.register('sw.js', { updateViaCache: 'none' }).then(r => {
    reg = r;
    const mark = () => { if (r.waiting && sw.controller) $('updateBtn').classList.add('has-new'); };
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
render();
refresh(false);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  // 読んでいる途中で並びが変わらないよう、しばらく離れていた時だけ取り直す
  if (!news || Date.now() / 1000 - news.generated > 3600) refresh(false); else { renderHead(); renderMarkets(); }
});
