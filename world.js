'use strict';
/* 海外の新聞・通信社の大きなニュース。各社が公式アカウントで公開している見出しを取り、
   地域に分けて、日本語に翻訳する。 */
const REGIONS = [['us', 'アメリカ'], ['eu', 'ヨーロッパ'], ['cn', '中国'], ['asia', 'アジア'], ['me', '中東']];
const WORLD = [
  { a: 'reuters.com', m: 'ロイター', r: 'us', w: 2, n: 100 }, { a: 'apnews.com', m: 'AP通信', r: 'us', w: 2, free: 1 },
  { a: 'nytimes.com', m: 'ニューヨーク・タイムズ', r: 'us', w: 2 }, { a: 'washingtonpost.com', m: 'ワシントン・ポスト', r: 'us', w: 1 },
  { a: 'bloomberg.com', m: 'ブルームバーグ', r: 'us', w: 2 }, { a: 'cnbc.com', m: 'CNBC', r: 'us', w: 1, free: 1 },
  { a: 'npr.org', m: 'NPR', r: 'us', w: 1, free: 1 },
  { a: 'theguardian.com', m: 'ガーディアン', r: 'eu', w: 1, free: 1 }, { a: 'financialtimes.com', m: 'フィナンシャル・タイムズ', r: 'eu', w: 2 },
  { a: 'politico.eu', m: 'ポリティコ欧州版', r: 'eu', w: 2, free: 1 }, { a: 'english.lemonde.fr', m: 'ル・モンド', r: 'eu', w: 2 },
  { a: 'euronews.com', m: 'ユーロニュース', r: 'eu', w: 1, free: 1 },
  { a: 'hongkongfp.com', m: '香港フリープレス', r: 'cn', w: 1, free: 1 },
  { a: 'asia.nikkei.com', m: '日経アジア', r: 'asia', w: 2, n: 100 }, { a: 'thediplomat.com', m: 'ザ・ディプロマット', r: 'asia', w: 1 },
  { a: 'thehindu.com', m: 'ザ・ヒンドゥー', r: 'asia', w: 1 },
  { a: 'aljazeera.com', m: 'アルジャジーラ', r: 'me', w: 2, free: 1, n: 100 }, { a: 'thenationalnews.com', m: 'ザ・ナショナル', r: 'me', w: 1, free: 1 },
];
const PER_REGION = 12;
const PLACE = {
  us: /\b(U\.?S\.?|USA|America\w*|Trump|White House|Congress|Senate|Pentagon|Fed|Federal Reserve|Wall Street|Washington|California|Texas|New York|Florida|Cuba\w*|Havana|Mexic\w*|Canad\w*|Venezuela\w*|Brazil\w*|Argentin\w*|Colombia\w*|Panama)\b/g,
  eu: /\b(Europe\w*|EU|E\.U\.|Brussels|Britain|British|UK|U\.K\.|London|Starmer|France|French|Macron|Paris|German\w*|Berlin|Merz|Ital\w+|Meloni|Spain|Spanish|Poland|Polish|Ukrain\w*|Kyiv|Zelensky\w*|Russia\w*|Putin|Moscow|Kremlin|NATO|Finland|Finnish|Swed\w+|Norw\w+|Denmark|Danish|Greenland|Dutch|Netherlands|Belgi\w+|Austria\w*|Hungar\w+|Serbia\w*|Greece|Greek|Swiss|Switzerland|Ireland|Irish|Portug\w+|Romania\w*|ECB|Pope|Vatican)\b/g,
  cn: /\b(China\w*|Chinese|Beijing|Xi Jinping|Xi|Hong Kong|Shanghai|Shenzhen|Tibet\w*|Xinjiang|Huawei|BYD|Alibaba|Tencent|DeepSeek|PBOC|Macau)\b/g,
  asia: /\b(Asia\w*|ASEAN|Japan\w*|Tokyo|Korea\w*|Seoul|Pyongyang|Kim Jong\w*|Taiwan\w*|Taipei|TSMC|India\w*|Modi|Delhi|Mumbai|Pakistan\w*|Bangladesh\w*|Sri Lanka\w*|Nepal\w*|Indonesia\w*|Jakarta|Philippin\w*|Filipino|Manila|Vietnam\w*|Hanoi|Thai\w*|Bangkok|Malaysia\w*|Singapore\w*|Myanmar|Cambodia\w*|Australia\w*|Kazakhstan|Uzbekistan|Afghan\w*|Taliban|Samsung)\b/g,
  me: /\b(Middle East\w*|Israel\w*|Netanyahu|Gaza\w*|Palestin\w*|Hamas|Hezbollah|West Bank|Leban\w+|Beirut|Syria\w*|Damascus|Iran\w*|Tehran|Iraq\w*|Baghdad|Saudi\w*|Riyadh|UAE|Emirat\w*|Dubai|Abu Dhabi|Qatar\w*|Doha|Kuwait\w*|Oman\w*|Yemen\w*|Houthi\w*|Turk\w+|Ankara|Erdogan|Egypt\w*|Cairo|Jordan\w*|OPEC|Hormuz|Red Sea)\b/g,
};
const HARD = /\b(war|strikes?|attack\w*|missiles?|ceasefire|troops|military|sanction\w*|tariffs?|trade|econom\w*|inflation|interest rates?|central bank|markets?|stocks?|shares|oil|gas|energy|bonds?|dollar|yen|yuan|chips?|semiconductors?|export\w*|AI|election\w*|president|prime minister|parliament|government|deal|talks|summit|nuclear|bank\w*|billion|trillion|jobs|budget|debt|resign\w*|killed|dead|dies|quake|earthquake|crisis|court)\b/gi;
const LIGHT = /^(opinion|contributor|analysis \||review|watch|listen|quiz|recipe|letters?|photos?|podcast|video)\b|\b(NFL|NBA|MLB|NHL|Premier League|World Cup|Champions League|football|soccer|cricket|innings|wickets?|rugby|tennis|golf|quarterback|coach|playoffs?|movies?|films?|album|songs?|singer|actor|actress|celebrit\w+|recipes?|horoscope|crossword|wordle|fashion|best books|travel tips|horror|dating|skincare|wellness|gift|obituar\w+|TV show|streaming|here's how|how to|things to know|test your)\b/i;

async function getWorld(src) {
  const now = Date.now() / 1000;
  const j = JSON.parse(await getText(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?limit=${src.n || 50}&filter=posts_no_replies&actor=${src.a}`, 5000));
  const out = [], seen = new Set();
  for (const { post, reason } of j.feed || []) {
    const x = post && post.embed && post.embed.external;
    if (!x || reason || !/^https:\/\//.test(x.uri)) continue;
    const t = tidy(x.title).replace(/\s+[|–-]\s+[^|–-]{2,30}$/, ''), ts = Date.parse(post.record.createdAt) / 1000;
    if (t.length < 20 || LIGHT.test(t) || seen.has(t) || !(ts > now - 36 * 3600) || ts > now + 600) continue;
    seen.add(t);
    let d = tidy(x.description); if (d.length > 170) d = d.slice(0, 170).replace(/\s+\S*$/, '') + '…';
    out.push({ id: await articleId(x.uri), t, d: d === t ? '' : d, u: x.uri, i: photo(x.thumb), ts: Math.floor(ts), a: src.a });
  }
  return out;
}

function regionOf(x, home) {
  const s = {};
  for (const [r, re] of Object.entries(PLACE)) {
    const n = (x.t.match(re) || []).length, m = (x.d.match(re) || []).length;
    // アメリカはどの地域の記事にも出てくるので、軽く数える
    s[r] = (Math.min(n, 2) * 3 + Math.min(m, 2)) * (r === 'us' ? 0.5 : 1) + (r === home ? 0.8 : 0);
  }
  return Object.entries(s).sort((a, b) => b[1] - a[1])[0][0];
}

/* 何社もが伝えている出来事ほど上に出す。同じ出来事は1つにまとめる */
function pickWorld(items) {
  const now = Date.now() / 1000, src = Object.fromEntries(WORLD.map(s => [s.a, s])), stop = /^(the|and|for|with|from|that|this|says?|said|after|over|into|will|has|have|are|was|its|his|her|their|new|more|than|amid|who|what|how|why|not|but|you|your|about|could|would)$/;
  const words = s => new Set((s.toLowerCase().match(/[a-z][a-z'’-]{2,}|\d+/g) || []).map(w => w.replace(/['’]s$/, '').replace(/(ing|ed|es|s)$/, '')).filter(w => w.length > 2 && !stop.test(w)));
  items = items.filter(x => src[x.a]).sort((a, b) => b.ts - a.ts);
  const df = new Map(), vec = items.map(x => {
    const v = new Map(); for (const w of words(x.d)) v.set(w, 0.5); for (const w of words(x.t)) v.set(w, 1);
    for (const w of v.keys()) df.set(w, (df.get(w) || 0) + 1);
    return v;
  });
  for (const v of vec) {
    let n = 0; for (const [w, p] of v) { const q = p * Math.log(1 + items.length / df.get(w)); v.set(w, q); n += q * q; }
    n = Math.sqrt(n) || 1; for (const [w, q] of v) v.set(w, q / n);
  }
  const groups = [];
  items.forEach((x, i) => {
    let best = null, bs = 0.26;
    for (const g of groups) for (const j of g) {
      let s = 0, c = 0; for (const [w, q] of vec[i]) { const r = vec[j].get(w); if (r) { s += q * r; c++; } }
      if (c >= 3 && s > bs) { bs = s; best = g; }
    }
    if (best) best.push(i); else groups.push([i]);
  });
  const out = Object.fromEntries(REGIONS.map(([r]) => [r, []]));
  for (const g of groups) {
    const xs = g.map(i => items[i]), media = [...new Set(xs.map(x => src[x.a].m))];
    const score = x => src[x.a].w + (src[x.a].free ? 1.5 : 0) + (x.i ? 1.5 : 0) + (x.d ? 0.5 : 0) - (now - x.ts) / 3600 * 0.15;
    const top = xs.slice().sort((a, b) => score(b) - score(a))[0], s = src[top.a];
    const hard = new Set((`${top.t} ${top.d}`.match(HARD) || []).map(w => w.toLowerCase())).size;
    if (media.length < 2 && !hard) continue;
    out[regionOf(top, s.r)].push({ ...top, m: s.m, free: s.free || 0, s: 'world', p: (Math.min(media.length, 6) - 1) * 3 + Math.min(hard, 4) + s.w - (now - top.ts) / 3600 * 0.25,
      also: xs.filter(x => x !== top).map(x => ({ id: x.id, m: src[x.a].m, u: x.u })) });
  }
  for (const r of Object.keys(out)) out[r] = out[r].sort((a, b) => b.p - a.p).slice(0, PER_REGION).map(({ a, ...x }) => ({ ...x, r }));
  return out;
}

/* ---------- 翻訳（無料・鍵なし）。訳した物はiPhoneの中に残し、同じ記事は二度訳さない ---------- */
async function translate(list) {   // [原文] → [訳文 または null]
  const out = list.map(() => null), errs = [], jobs = [];
  for (let i = 0; i < list.length; i += 12) {
    const part = list.slice(i, i + 12);
    jobs.push((async () => {
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 5000), url = 'https://translate.googleapis.com/translate_a/t?client=gtx&sl=en&tl=ja';
      try {
        const r = await fetch(url, { method: 'POST', body: new URLSearchParams(part.map(q => ['q', q])), signal: ctl.signal });
        if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText}`);
        const j = await r.json();
        part.forEach((_, k) => { const v = Array.isArray(j[k]) ? j[k][0] : j[k]; if (typeof v === 'string' && /[ぁ-んァ-ヶ一-龥]/.test(v)) out[i + k] = v; });
      } catch (e) { errs.push(`取りに行った先：${url}\n理由：${e.name}: ${e.message}`); } finally { clearTimeout(timer); }
    })());
  }
  await Promise.all(jobs);
  // 予備の翻訳は1日の量が決まっているので、上の方の見出しだけに使う
  const left = out.map((v, i) => (v ? -1 : i)).filter(i => i >= 0).slice(0, 15);
  await Promise.all(left.map(async i => {
    const url = 'https://api.mymemory.translated.net/get?langpair=en%7Cja&q=' + encodeURIComponent(list[i].split('\n')[0].slice(0, 400));
    try {
      const j = JSON.parse(await getText(url, 6000)), v = j.responseData && j.responseData.translatedText;
      if (+j.responseStatus !== 200 || !/[ぁ-んァ-ヶ一-龥]/.test(v || '')) throw new Error(`取りに行った先：${url}\n理由：${String(j.responseDetails || v).slice(0, 200)}`);
      out[i] = v;
    } catch (e) { errs.push(e.message); }
  }));
  return { out, errs };
}
/* 軍事攻撃の strike が「ストライキ」と訳されるのを防ぐ。労働争議の話の時は変えない */
const plain = s => (/\b(unions?|workers?|walkouts?|labou?r|picket\w*|pay dispute)\b/i.test(s) ? s : s.replace(/\bstrikes\b/g, 'attacks').replace(/\bStrikes\b/g, 'Attacks').replace(/\bstrike\b/g, 'attack').replace(/\bStrike\b/g, 'Attack'));
/* 訳は news.world の各記事に j（見出し）と e（説明）として付ける */
async function translateWorld(world, memo) {
  const all = REGIONS.flatMap(([r]) => world[r].map((x, i) => [i, x])).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const todo = all.filter(x => !memo[x.id]);
  let errs = [];
  if (todo.length) {
    const r = await translate(todo.map(x => plain(x.t + (x.d ? '\n' + x.d : ''))));
    errs = r.errs;
    r.out.forEach((v, i) => {
      if (!v) return;
      const [t, ...d] = v.split('\n');
      memo[todo[i].id] = [t.trim(), d.join(' ').trim(), Date.now()];
    });
  }
  for (const x of all) if (memo[x.id]) [x.j, x.e] = memo[x.id];
  return { errs, missing: all.filter(x => !x.j).length };
}
