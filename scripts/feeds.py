"""集める先の一覧。実際に取れることを確認した所だけを入れる。

free: 無料・ログインなしで全文が読める媒体
sec / bias: その媒体の記事が入りやすい面と、その強さ
econ_only: 経済に関係する記事だけを載せる
top: 編集部が主要と選んだ記事の点（1面の候補になる）
pen: 並びを後ろにする点
"""

def nhk(n, name, **k):
    return dict(id=f'nhk{n}', media='NHK', name=f'NHK {name}', free=True, rank=1,
                url=f'https://news.web.nhk/n-data/conf/na/rss/cat{n}.xml', **k)


def yahoo(kind, cat, name, **k):
    return dict(dict(id=f'y-{kind[0]}-{cat}', media='Yahoo!ニュース', name=f'Yahoo!ニュース {name}', free=True, rank=3,
                     yahoo=True, url=f'https://news.yahoo.co.jp/rss/{kind}/{cat}.xml'), **k)


def ymedia(mid, name, **k):
    # Yahoo!ニュースに無料で全文が出ている媒体
    return yahoo('media', f'{mid}/all', name, id=f'ym-{mid}', media=name, **k)


FEEDS = [
    nhk(0, '主要', top=5),
    nhk(5, '経済', sec='keizai', top=2),
    nhk(4, '政治', sec='seiji', bias=6),
    nhk(6, '国際', sec='kokusai', bias=6),
    nhk(1, '社会', sec='shakai'),
    yahoo('topics', 'business', '経済', sec='keizai', bias=2, top=2),
    yahoo('topics', 'world', '国際', sec='kokusai', bias=6, top=1),
    yahoo('topics', 'domestic', '国内・政治', top=1),
    yahoo('categories', 'business', '経済（新着）', sec='kigyo', bias=1, econ_only=True, pen=2),
    yahoo('categories', 'world', '国際（新着）', sec='kokusai', bias=6, pen=2),
    ymedia('kyodonews', '共同通信', rank=2),
    ymedia('san', '産経新聞', rank=3, pen=1),
    ymedia('tvtnews', 'テレ東BIZ', rank=2),
    ymedia('teikokudb', '帝国データバンク', sec='kigyo', bias=5),
    ymedia('biz_shoko', '東京商工リサーチ', sec='kigyo', bias=5),
    ymedia('newswitch', 'ニュースイッチ', sec='kigyo', bias=3, econ_only=True),
    ymedia('nrin', 'NRI研究員の時事解説', sec='keizai', bias=3),
    ymedia('shikihoz', '会社四季報オンライン', sec='shijo', bias=5),
    ymedia('biz_mos', 'ウエルスアドバイザー', sec='shijo', bias=5),
    ymedia('minkabu', 'みんかぶマガジン', sec='shijo', bias=3, econ_only=True),
    ymedia('dzai', 'ダイヤモンド・ザイ', sec='shijo', bias=5),
    dict(id='nikkeibiz', media='日経ビジネス', name='日経ビジネス電子版', free=False, sec='kigyo',
         url='https://business.nikkei.com/rss/sns/nb.rdf'),
    dict(id='toyokeizai', media='東洋経済', name='東洋経済オンライン', free=True, rank=4, sec='kigyo', bias=1,
         econ_only=True, title_cut=r'\s*\|[^|]*(\|[^|]*)?$', url='https://toyokeizai.net/list/feed/rss'),
    dict(id='diamond', media='ダイヤモンド', name='ダイヤモンド・オンライン', free=False, sec='kigyo', bias=1,
         econ_only=True, url='https://diamond.jp/list/feed/rss/dol'),
    dict(id='itmedia', media='ITmedia', name='ITmedia ビジネスオンライン', free=True, rank=4, sec='kigyo', bias=3,
         econ_only=True, url='https://rss.itmedia.co.jp/rss/2.0/business.xml'),
    dict(id='jetro', media='ジェトロ', name='ジェトロ ビジネス短信', free=True, rank=4, sec='kokusai', bias=5,
         url='https://www.jetro.go.jp/rss2/biznews.xml'),
    dict(id='boj', media='日本銀行', name='日本銀行', free=True, rank=4, sec='keizai', bias=8, pen=3,
         url='https://www.boj.or.jp/rss/whatsnew.xml'),
    dict(id='bbc', media='BBC', name='BBCニュース 日本語', free=True, rank=3, sec='kokusai', bias=8,
         url='https://feeds.bbci.co.uk/japanese/rss.xml'),
]

QUOTES = [
    dict(id='n225', name='日経平均', symbol='^N225', unit='円', dg=2),
    dict(id='usdjpy', name='ドル円', symbol='JPY=X', unit='円', dg=2),
    dict(id='dow', name='NYダウ', symbol='^DJI', unit='ドル', dg=2),
    dict(id='nasdaq', name='ナスダック', symbol='^IXIC', unit='', dg=2),
    dict(id='gold', name='金', symbol='GC=F', unit='ドル', dg=1),
    dict(id='oil', name='原油 WTI', symbol='CL=F', unit='ドル', dg=2),
]
