import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// index.html 里提前取的字体都要真有；首页的画，两种棋各取各的，代码里点到的都要有文件
it('提前取的字体都在', () => {
  expect(readFileSync('index.html', 'utf8')).toContain("/fonts/notoserifsc-' + w + '-home.woff2");
  for (const w of ['400', '600']) expect(existsSync(`public/fonts/notoserifsc-${w}-home.woff2`)).toBe(true);
});

it('首页的画文件都在，只属于一种棋的画都真的用到', () => {
  const code = readFileSync('src/ui/picture.ts', 'utf8');
  const used = [...code.matchAll(/(?:img|sea)\('([\w-]+)'/g), ...code.matchAll(/src: '\/ink\/home\/([\w-]+)\.webp'/g)].map((x) => x[1]);
  expect(used.length).toBeGreaterThan(10);
  for (const n of used) expect(existsSync(`public/ink/home/${n}.webp`), n).toBe(true);
  const table = /const ONLY[^=]*= \{([^}]+)\}/.exec(code)![1];
  const only = [...table.matchAll(/'?([\w-]+)'?: '(?:go|gomoku)'/g)].map((x) => x[1]);
  expect(only.length).toBeGreaterThan(4);
  for (const n of only) expect(used).toContain(n);
});
