import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// index.html 里提前取的画，和首页（src/ui/picture.ts）真正用到的要一样：少了会晚出来，多了白下载
describe('首页提前取的画和字', () => {
  const html = readFileSync('index.html', 'utf8');
  const code = readFileSync('src/ui/picture.ts', 'utf8');
  const m = /\('([a-z ]+)' \+ \(go \? '([^']+)' : '([^']+)'\) \+ '([^']+)'\)/.exec(html)!;
  const words = (s: string) => s.trim().split(/\s+/);

  it('清单和代码一致，文件都在', () => {
    const list = m.slice(1).flatMap(words);
    const used = [...code.matchAll(/img\('([\w-]+)'\)/g), ...code.matchAll(/src: '\/ink\/home\/([\w-]+)\.webp'/g)].map((x) => x[1]);
    expect(list.sort()).toEqual([...new Set(used)].sort());
    for (const n of list) expect(existsSync(`public/ink/home/${n}.webp`), n).toBe(true);
    for (const w of ['400', '600']) expect(existsSync(`public/fonts/notoserifsc-${w}-home.woff2`)).toBe(true);
  });

  it('两种棋各取各的', () => {
    const table = /const ONLY[^=]*= \{([^}]+)\}/.exec(code)![1];
    const only = (k: string) => [...table.matchAll(new RegExp(`'?([\\w-]+)'?: '${k}'`, 'g'))].map((x) => x[1]).sort();
    expect(words(m[2]).sort()).toEqual(only('go'));
    expect(words(m[3]).sort()).toEqual(only('gomoku'));
  });
});
