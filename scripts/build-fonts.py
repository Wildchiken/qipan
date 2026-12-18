# 生成自己托管的裁剪字体：在 scratch 目录里放好 chars.txt（网站用到的全部字），运行 python3 build-fonts.py <输出目录>，再把结果复制到 public/fonts/

import urllib.request, urllib.parse, re, os, sys
OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
chars = open('chars.txt').read()
batches = [chars[i:i+300] for i in range(0, len(chars), 300)]
variants = [('Ma Shan Zheng', 'Ma+Shan+Zheng', 400, 'mashanzheng'), ('Noto Serif SC', 'Noto+Serif+SC:wght@400', 400, 'notoserifsc-400'),
            ('Noto Serif SC', 'Noto+Serif+SC:wght@600', 600, 'notoserifsc-600'), ('Noto Serif SC', 'Noto+Serif+SC:wght@900', 900, 'notoserifsc-900')]
def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=60).read()
def ranges(cs):
    cps = sorted(set(ord(c) for c in cs)); out = []; i = 0
    while i < len(cps):
        j = i
        while j + 1 < len(cps) and cps[j+1] == cps[j] + 1: j += 1
        out.append(f'U+{cps[i]:x}' if i == j else f'U+{cps[i]:x}-{cps[j]:x}'); i = j + 1
    return ', '.join(out)
css = ['/* 自己托管的裁剪字体：只含网站文案用到的字（scripts 里没有生成脚本，见 docs/打磨清单.md 第 1 项）。字体许可：SIL OFL 1.1 */']
total = 0
for fam, q, w, slug in variants:
    for bi, b in enumerate(batches):
        c = get(f'https://fonts.googleapis.com/css2?family={q}&text={urllib.parse.quote(b)}').decode()
        urls = re.findall(r'url\((https://[^)]+)\)', c)
        assert len(urls) == 1, (slug, bi, len(urls))
        data = get(urls[0]); total += len(data)
        name = f'{slug}-{bi}.woff2'
        open(os.path.join(OUT, name), 'wb').write(data)
        css.append(f"@font-face {{ font-family: '{fam}'; font-style: normal; font-weight: {w}; font-display: swap; src: url(/fonts/{name}) format('woff2'); unicode-range: {ranges(b)}; }}")
open(os.path.join(OUT, 'fonts.css'), 'w').write('\n'.join(css) + '\n')
print('files', len(variants) * len(batches), 'bytes', total)
