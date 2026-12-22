# 补齐自己托管的裁剪字体：找出源码里用到、public/fonts/ 里还没有的汉字，从 Google Fonts 下载只含这些字的字体，接在 fonts.css 后面。
# 首页用到的字另外打成每种字重一个小包（<字体>-home.woff2，字表在 scripts/home-chars.json）：不然首页的字散在好几个大包里，手机要多下 700 多 KB。
# 已有的大包不动。加了新文案以后跑一次：python3 scripts/build-fonts.py（tests/fonts.test.ts 会在缺字时报错）

import glob, json, os, re, urllib.parse, urllib.request

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT = os.path.join(ROOT, 'public/fonts')
UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
VARIANTS = [('Ma Shan Zheng', 'Ma+Shan+Zheng', 400, 'mashanzheng'), ('Noto Serif SC', 'Noto+Serif+SC:wght@400', 400, 'notoserifsc-400'),
            ('Noto Serif SC', 'Noto+Serif+SC:wght@600', 600, 'notoserifsc-600'), ('Noto Serif SC', 'Noto+Serif+SC:wght@900', 900, 'notoserifsc-900')]


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=60).read()


def fetch(query, slug, chars, name):
    """下载只含这些字的字体，返回 fonts.css 里的一条"""
    sheet = get(f'https://fonts.googleapis.com/css2?family={query}&text={urllib.parse.quote(chars)}').decode()
    urls = re.findall(r'url\((https://fonts\.gstatic\.com/[^)]+)\)', sheet)
    assert len(urls) == 1, (slug, len(urls))
    data = get(urls[0])
    assert data[:4] == b'wOF2', slug
    open(os.path.join(OUT, name), 'wb').write(data)
    print(name, len(data), chars)
    family, weight = next((v[0], v[2]) for v in VARIANTS if v[3] == slug)
    ranges = ', '.join(f'U+{ord(c):x}' for c in chars)
    return f"@font-face {{ font-family: '{family}'; font-style: normal; font-weight: {weight}; font-display: swap; src: url(/fonts/{name}) format('woff2'); unicode-range: {ranges}; }}\n"


def used():
    text = ''
    for f in glob.glob(os.path.join(ROOT, 'src/**/*.ts'), recursive=True) + [os.path.join(ROOT, 'index.html')]:
        s = open(f, encoding='utf8').read()
        s = re.sub(r'<!--.*?-->', '', re.sub(r'/\*.*?\*/', '', s, flags=re.S), flags=re.S)
        text += re.sub(r'(?m)(^|\s)//.*$', '', s)
    return {c for c in text if '\u4e00' <= c <= '\u9fff'}


def covered(css, slug):
    have = set()
    for line in css.splitlines():
        if f'/{slug}-' not in line:
            continue
        for x in re.search(r'unicode-range: ([^;]*)', line)[1].split(', '):
            a, _, b = x[2:].partition('-')
            have |= set(range(int(a, 16), int(b or a, 16) + 1))
    return have


path = os.path.join(OUT, 'fonts.css')
css = open(path, encoding='utf8').read()
# 首页小包每次重做，而且放最后：同一个字有几个包时，浏览器用写在后面的
css = ''.join(l + '\n' for l in css.splitlines() if '-home.woff2' not in l)
for family, query, weight, slug in VARIANTS:
    missing = ''.join(sorted(c for c in used() if ord(c) not in covered(css, slug)))
    if missing:
        n = 0
        while os.path.exists(os.path.join(OUT, f'{slug}-{n}.woff2')):
            n += 1
        css += fetch(query, slug, missing, f'{slug}-{n}.woff2')
home = json.load(open(os.path.join(ROOT, 'scripts/home-chars.json'), encoding='utf8'))
for family, query, weight, slug in VARIANTS:
    css += fetch(query, slug, home[slug], f'{slug}-home.woff2')
open(path, 'w', encoding='utf8').write(css)
