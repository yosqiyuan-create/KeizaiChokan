#!/usr/bin/env python3
"""経済朝刊：公開RSSと相場を集めて news.json を作る（標準ライブラリだけで動く）

1つの媒体が失敗しても止まらず、その媒体は前回までに取れた記事を使う。
保存するのは見出し・短い説明・出所・時刻・リンクだけで、本文は保存しない。
"""
import argparse
import concurrent.futures as cf
import datetime as dt
import email.utils
import hashlib
import html
import json
import math
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter

from feeds import FEEDS, QUOTES

UA = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/131.0 Safari/537.36')
JST = dt.timezone(dt.timedelta(hours=9))
WINDOW_H = 36        # 紙面に載せる時間の幅
KEEP_H = 72          # 手元に残す時間の幅（失敗した媒体の前回分に使う）
MIN_ARTICLES = 120   # これより少ない時は時間の幅を広げる
DESC_MAX = 110


# ---------- 取得 ----------
def http_get(url, tries=2):
    last = None
    for i in range(tries):
        if i:
            time.sleep(2)
        try:
            req = urllib.request.Request(url, headers={
                'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.5', 'Accept': '*/*'})
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.read(5_000_000)
        except urllib.error.HTTPError as e:
            last = RuntimeError(f'HTTP {e.code} {e.reason}')
            if e.code in (401, 403, 404, 410):
                break
        except Exception as e:  # 通信の失敗は種類を問わず、その媒体だけの失敗にする
            last = RuntimeError(f'{type(e).__name__}: {e}')
    raise last


def local(tag):
    return tag.rsplit('}', 1)[-1].lower()


def clean(s):
    s = html.unescape(s or '')
    s = re.sub(r'<(script|style)\b.*?</\1>', '', s, flags=re.S | re.I)
    s = html.unescape(re.sub(r'<[^>]+>', ' ', s))
    return re.sub(r'\s+', ' ', s).strip()


def shorten(s, n=DESC_MAX):
    if len(s) <= n:
        # 配信元で途中まで切られている説明は、続きがあると分かるようにする
        return s if len(s) < 60 or re.search(r'[。」）)＞…!?！？]$', s) else s + '…'
    cut = s[:n]
    p = cut.rfind('。')
    return cut[:p + 1] if p >= n * 0.45 else cut.rstrip('、。 ') + '…'


def parse_date(s):
    s = (s or '').strip()
    if not s:
        return None
    try:
        d = email.utils.parsedate_to_datetime(s)
    except (TypeError, ValueError):
        try:
            d = dt.datetime.fromisoformat(s.replace('Z', '+00:00'))
        except ValueError:
            return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=JST)
    return int(d.timestamp())


def photo_of(el):
    """RSSに書いてある写真の場所。写真がない時の代わりの絵は使わない"""
    for x in el.iter():
        k = local(x.tag)
        if k not in ('enclosure', 'thumbnail', 'content', 'image'):
            continue
        u = (x.get('url') or (x.text if k == 'image' else '') or '').strip()
        if u.startswith('https://') and '/default.' not in u and not re.match(r'(audio|video)', x.get('type', '')):
            return u
    return ''


def parse_feed(raw, now):
    root = ET.fromstring(raw.strip())
    items = []
    for el in root.iter():
        if local(el.tag) not in ('item', 'entry'):
            continue
        f = {}
        for c in el:
            k = local(c.tag)
            if k == 'link':
                v = (c.text or '').strip() or (
                    c.get('href', '') if c.get('rel', 'alternate') == 'alternate' else '')
            else:
                v = c.text or ''
            if v and k not in f:
                f[k] = v
        title, url = clean(f.get('title')), (f.get('link') or '').strip()
        if not title or not re.match(r'https?://', url):
            continue
        ts = parse_date(f.get('pubdate') or f.get('date') or f.get('published') or f.get('updated'))
        if ts is None or ts > now + 600:
            continue   # 時刻が分からない記事と未来の記事は載せない
        items.append({'t': title, 'd': clean(f.get('description') or f.get('summary')),
                      'u': url, 'ts': ts, 'i': photo_of(el)})
    if not items:
        raise RuntimeError('RSSは開けましたが、時刻付きの記事が1本もありません')
    return items


def fetch_feed(feed, now):
    items = parse_feed(http_get(feed['url']), now)
    for it in items:
        if feed.get('title_cut'):
            it['t'] = re.sub(feed['title_cut'], '', it['t']).strip() or it['t']
        # Yahoo!ニュースは見出しの最後に（配信した媒体名）が付くので、出所として使う
        m = feed.get('yahoo') and re.search(r'\s*[(（]([^()（）]+(?:（[^（）]+）)?)[)）]$', it['t'])
        if m and it['t'][:m.start()]:
            it['t'], it['m'] = it['t'][:m.start()], m.group(1)
        if it['d'] == it['t']:
            it['d'] = ''
        it['d'] = shorten(it['d'])
        it['f'] = feed['id']
    return [it for it in items if not re.search(r'PR(［PR］|企画)|［PR］|【PR】', it['t'] + it.get('m', ''))]


# ---------- 相場 ----------
def chart(host, symbol, params):
    url = (f'https://{host}.finance.yahoo.com/v8/finance/chart/'
           f'{urllib.parse.quote(symbol)}?{params}')
    try:
        return json.loads(http_get(url, tries=1))['chart']['result'][0]
    except Exception as e:
        raise RuntimeError(f'{url} → {e if isinstance(e, RuntimeError) else repr(e)}')


def fetch_quote(q):
    errs = []
    for host in ('query1', 'query2'):
        try:
            r = chart(host, q['symbol'], 'range=10d&interval=1d')
            m = r['meta']
            price, ts = float(m['regularMarketPrice']), int(m['regularMarketTime'])
            if not price > 0:
                raise RuntimeError(f'値が正しくありません：{price}')
            # 前日比は、今の値がついた日より前の、一番新しい終値と比べる
            day = lambda t: (t + m.get('gmtoffset', 0)) // 86400
            past = [c for t, c in zip(r.get('timestamp', []), r['indicators']['quote'][0].get('close', []))
                    if day(t) < day(ts)]
            prev = past[-1] if past else None
            if prev is None:   # 前日の終値がまだ入っていない時
                try:
                    prev = chart(host, q['symbol'], 'range=1d&interval=5m')['meta'].get('previousClose')
                except RuntimeError:
                    prev = None   # 前日比だけを出さない
            return {'price': price, 'prev': round(prev, 4) if prev else None, 'ts': ts}
        except Exception as e:
            errs.append(str(e) if isinstance(e, RuntimeError) else repr(e))
    raise RuntimeError('\n'.join(errs))


# ---------- 面の振り分け ----------
# 言葉の一覧は、アプリ（live.js）と同じ rules.json を使う
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'rules.json'), encoding='utf-8') as _f:
    RULES = json.load(_f)
W = {s: {int(p): ws for p, ws in d.items()} for s, d in RULES['words'].items()}
WORDS = {s: [(w, p) for p, ws in d.items() for w in ws.split()] for s, d in W.items()}
ECON = [w for s in ('keizai', 'kigyo', 'shijo') for w, p in WORDS[s]] + ['関税', '貿易', 'FRB', '輸出', '投資']
JAPAN_ECON, BIG, SOFT = RULES['japan'], RULES['big'], re.compile(RULES['soft'])


def nrm(s):
    return unicodedata.normalize('NFKC', s)


def has(word, text):
    # 英字の単語は、別の単語の一部（EVとREVIEWなど）に当たらないようにする
    if word.isascii():
        return re.search(rf'(?<![A-Za-z]){re.escape(word)}(?![A-Za-z])', text) is not None
    return word in text


def section_of(it, feed):
    t, d = nrm(it['t']), nrm(it['d'])
    sc = Counter()
    for s, words in WORDS.items():
        for w, p in words:
            if has(w, t):
                sc[s] += p * 2
            elif has(w, d):
                sc[s] += p * 0.5
    sec = feed.get('sec')
    if sec:
        sc[sec] += feed.get('bias', 4)
    if not sc:
        return None
    return max(sc, key=lambda s: (sc[s], s == sec))


def is_econ(it):
    t, d = nrm(it['t']), nrm(it['d'])
    return sum(2 if has(w, t) else 1 if has(w, d) else 0 for w in ECON) >= 2


# ---------- 同じ出来事をまとめる ----------
TOK = re.compile(r'\d[\d,.]*(?:兆|億|万|%|円|ドル|人|社|倍)?|[ァ-ヴー]{2,}|[A-Za-z][A-Za-z&]+|[一-龥々]{2,}')


def tokens(s):
    out = set()
    for w in TOK.findall(nrm(s)):
        if re.match(r'[一-龥々]', w) and len(w) > 2:
            out.update(w[i:i + 2] for i in range(len(w) - 1))
        else:
            out.add(w.lower())
    return out


def media_of(it, feeds):
    return it.get('m') or feeds[it['f']]['media']


def cluster(items, feeds):
    """見出しを主に、説明を補助に使って、言葉の重なりが多い記事を1つにまとめる"""
    vecs = []
    for x in items:
        v = {w: 0.45 for w in tokens(x['d'][:90])}
        v.update({w: 1.0 for w in tokens(x['t'])})
        vecs.append(v)
    df = Counter(w for v in vecs for w in v)
    n = max(len(items), 1)
    for v in vecs:
        for w in v:
            v[w] *= math.log(1 + n / df[w])
        size = math.sqrt(sum(p * p for p in v.values())) or 1
        for w in v:
            v[w] /= size
    index, groups, where = {}, [], {}
    for i, it in enumerate(items):
        sims, shared = Counter(), Counter()
        for w, p in vecs[i].items():
            for j, q in index.get(w, ()):
                sims[j] += p * q
                shared[j] += 1
        best, bs = None, 0
        for j, v in sims.items():
            if shared[j] < 3 or abs(items[j]['ts'] - it['ts']) > 30 * 3600:
                continue
            same = media_of(items[j], feeds) == media_of(it, feeds)
            if v >= (RULES['same'] if same else RULES['other']) and v > bs:
                best, bs = where[j], v
        if best is None:
            best = len(groups)
            groups.append([])
        groups[best].append(it)
        where[i] = best
        for w, p in vecs[i].items():
            index.setdefault(w, []).append((i, p))
    return groups


def aid(url):
    return hashlib.sha1(re.sub(r'[?#].*', '', url).encode()).hexdigest()[:10]


def build(store, now):
    feeds = {f['id']: f for f in FEEDS}
    for hours in (WINDOW_H, 48, KEEP_H):
        seen, items = set(), []
        for it in sorted(store, key=lambda x: -x['ts']):
            feed = feeds.get(it['f'])
            if not feed or it['ts'] < now - hours * 3600 or aid(it['u']) in seen:
                continue
            if SOFT.search(nrm(it['t'])) or (feed.get('econ_only') and not is_econ(it)):
                continue
            seen.add(aid(it['u']))
            items.append(it)
        arts = paper(cluster(items, feeds), feeds, now)
        if len(arts) >= MIN_ARTICLES:
            break
    return arts


def paper(groups, feeds, now):
    arts = []
    for g in groups:
        # 無料で全文が読める記事 → 説明のある記事 → 新しい記事 の順で代表にする
        g = sorted(g, key=lambda x: (not feeds[x['f']]['free'], not x['d'], feeds[x['f']].get('rank', 5), -x['ts']))
        top, media = g[0], {media_of(x, feeds) for x in g}
        votes = Counter()
        for x in g:
            s = section_of(x, feeds[x['f']])
            if s:
                votes[s] += 1
        if not votes:
            continue
        sec = votes.most_common(1)[0][0]
        text = nrm(top['t'])
        age = (now - max(x['ts'] for x in g)) / 3600
        pick = max(feeds[x['f']].get('top', 0) for x in g)   # 編集部が主要と選んだ記事
        score = 3 * min(len(media) - 1, 4) + pick - feeds[top['f']].get('pen', 0)
        score += min(6, sum(p for s in ('keizai', 'shijo') for w, p in WORDS[s] if has(w, text)))
        score += 1.5 if feeds[top['f']]['free'] else 0
        score += 1 if top['d'] else 0
        score -= age * (0.5 if sec == 'shijo' else 0.22)   # 相場の記事は古くなるのが早い
        big = any(w in text for w in BIG)
        if re.search('日報日本語版|聯合ニュース|ハンギョレ', media_of(top, feeds)):
            score -= 3   # 韓国の国内の話が国際面の上に並びすぎないようにする
        if sec == 'kokusai' and any(w in text for w in JAPAN_ECON):
            score += 3
        if sec == 'shakai':
            if not big and len(media) < 2:
                continue   # 社会面は大きな事件だけ
            score += 2 if big else 0
        desc = top['d'] or next((x['d'] for x in g if x['d']), '')
        a = {'id': aid(top['u']), 't': top['t'], 'd': desc, 'u': top['u'],
             'm': media_of(top, feeds), 'ts': top['ts'], 's': sec,
             'free': 1 if feeds[top['f']]['free'] else 0, 'p': round(score, 1)}
        # 写真は、その記事か、同じ媒体の同じ出来事の記事に付いている物だけを使う
        photo = next((x['i'] for x in g if x.get('i') and media_of(x, feeds) == a['m']), '')
        if photo:
            a['i'] = photo
        also, used = [], {a['m']}
        for x in g[1:]:
            m = media_of(x, feeds)
            if m not in used:
                used.add(m)
                also.append({'id': aid(x['u']), 'm': m, 'u': x['u']})
        if pick or len(media) > 1:
            a['main'] = 1
        if also:
            a['also'] = also
        arts.append(a)
    arts.sort(key=lambda a: -a['p'])
    keep, count = [], Counter()
    for a in arts:
        count[a['s']] += 1
        if count[a['s']] <= (12 if a['s'] == 'shakai' else 50):
            keep.append(a)
    # 1面：点の高い順。同じ面の記事ばかりにならないようにする
    front, per = 0, Counter()
    limit = {'keizai': 4, 'kigyo': 3, 'shijo': 2, 'seiji': 2, 'kokusai': 3, 'shakai': 1}
    for a in keep:
        main_story = a.get('main', 0)
        if main_story and front < 10 and per[a['s']] < limit[a['s']] and now - a['ts'] < 26 * 3600:
            per[a['s']] += 1
            front += 1
            a['front'] = front
    return keep


# ---------- まとめ ----------
def load(path, default):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def save(path, obj):
    with open(path + '.tmp', 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(path + '.tmp', path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default='out')
    out = ap.parse_args().out
    os.makedirs(out, exist_ok=True)
    now = int(time.time())
    old_news = load(f'{out}/news.json', {})
    store = {(x['f'], x['u']): x for x in load(f'{out}/store.json', [])}
    old_src = {s['id']: s for s in old_news.get('sources', [])}
    old_mk = {m['id']: m for m in old_news.get('markets', [])}

    def attempt(fn, *a):
        try:
            return fn(*a), None
        except Exception as e:
            return None, (str(e) if isinstance(e, RuntimeError) else f'{type(e).__name__}: {e}')

    with cf.ThreadPoolExecutor(6) as ex:
        fr = [(f, ex.submit(attempt, fetch_feed, f, now)) for f in FEEDS]
        qr = [(q, ex.submit(attempt, fetch_quote, q)) for q in QUOTES]

    sources = []
    for f, fut in fr:
        items, err = fut.result()
        prev = old_src.get(f['id'], {})
        for it in items or []:
            store[(it['f'], it['u'])] = it
        s = {'id': f['id'], 'name': f['name'], 'ok': err is None, 'n': len(items or []),
             'lastOk': now if err is None else prev.get('lastOk')}
        if err:
            s['err'], s['url'] = err, f['url']
        sources.append(s)
        print(('OK  ' if s['ok'] else 'NG  ') + f['name'], s['n'], err or '')

    markets = []
    for q, fut in qr:
        r, err = fut.result()
        m = {'id': q['id'], 'name': q['name'], 'unit': q['unit'], 'dg': q['dg']}
        if r:
            m.update(r, ok=True)
        else:
            # 古い値は「前回」としてだけ残す。今の値の欄（price）には入れない
            p = old_mk.get(q['id'], {})
            last = {'price': p['price'], 'ts': p['ts']} if p.get('ok') else p.get('last')
            m.update(ok=False, err=err)
            if last:
                m['last'] = last
        markets.append(m)
        print(('OK  ' if m['ok'] else 'NG  ') + q['name'], m.get('price', ''), err or '')

    kept = [x for x in store.values() if x['ts'] > now - KEEP_H * 3600]
    arts = build(kept, now)
    if not arts and old_news.get('articles'):
        arts = old_news['articles']
    save(f'{out}/store.json', kept)
    save(f'{out}/news.json', {'v': 1, 'generated': now, 'articles': arts,
                              'sources': sources, 'markets': markets})
    print(f'記事 {len(arts)}本', dict(Counter(a['s'] for a in arts)),
          f'媒体 {sum(s["ok"] for s in sources)}/{len(sources)}')
    if not arts:
        sys.exit('記事が1本もありません')


if __name__ == '__main__':
    main()
