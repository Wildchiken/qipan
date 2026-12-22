import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : f.name.endsWith('.ts') ? [join(dir, f.name)] : []));

it('界面用到的汉字，自己托管的字体里都有（缺了就跑 python3 scripts/build-fonts.py）', () => {
  const text = [...files('src'), 'index.html']
    .map((f) =>
      readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/(^|\s)\/\/.*$/gm, ''),
    )
    .join('');
  const used = new Set(text.match(/[\u4e00-\u9fff]/g));
  const css = readFileSync('public/fonts/fonts.css', 'utf8').split('\n');
  for (const slug of ['mashanzheng', 'notoserifsc-400', 'notoserifsc-600', 'notoserifsc-900']) {
    const have = new Set<number>();
    for (const line of css.filter((l) => l.includes(`/${slug}-`))) {
      for (const [, a, b] of line.matchAll(/U\+([0-9a-f]+)(?:-([0-9a-f]+))?/gi)) {
        for (let c = parseInt(a, 16); c <= parseInt(b ?? a, 16); c++) have.add(c);
      }
    }
    expect([...used].filter((c) => !have.has(c.charCodeAt(0))).join(''), slug).toBe('');
  }
});
