import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { DOT, hillAt, savedLook } from '../src/ui/seat.ts';

const save = (data: Record<string, string>) => {
  vi.stubGlobal('localStorage', { getItem: (k: string) => data[k] ?? null });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
};
afterEach(() => vi.unstubAllGlobals());

it('山的位置和 home.css 一样', () => {
  const css = readFileSync('src/home.css', 'utf8');
  expect(css).toMatch(/\.peak-home \{\s*top: max\(5\.5dvh, 48px\);\s*height: 55dvh;/);
  expect(css).toMatch(/max-height: 699px\) \{\s*\.peak-home \{\s*top: 58px;\s*height: 49dvh;/);
  expect(hillAt(390, 844)).toEqual({ y: Math.max(844 * 0.055, 48), w: 390, h: 844 * 0.55 });
  expect(hillAt(375, 667)).toEqual({ y: 58, w: 375, h: 667 * 0.49 });
  expect(hillAt(1440, 900)).toEqual({ y: 0, w: 1440, h: 900 });
});

it('读到的难度、颜色和首页自己读到的一样，坏存档也一样', async () => {
  save({});
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {} });
  vi.stubGlobal('addEventListener', () => undefined);
  vi.stubGlobal('document', { documentElement: { dataset: {} }, addEventListener() {} });
  const { loadGoSettings } = await import('../src/go/go-mode.ts');
  const { loadAISettings } = await import('../src/modes/ai-mode.ts');
  for (const ai of ['', 'null', '3', '{', '{"level":5,"color":"white"}', '{"level":9,"color":"x"}', '{"level":3,"color":"random"}'])
    for (const go of ['', '{"fullLevel":4}', '{"fullLevel":"a"}'])
      for (const last of ['', 'go']) {
        save({ 'qipan.ai.settings': ai, 'qipan.go.settings': go, 'qipan.lastGame': last });
        const look = savedLook();
        expect(look.go).toBe(last === 'go');
        expect(look.v + 1).toBe(last === 'go' ? loadGoSettings().fullLevel : loadAISettings().level);
        expect(look.white).toBe(last !== 'go' && loadAISettings().color === 'white');
      }
});

it('交接时的颜色和 index.html 第一帧画的一样', () => {
  const html = readFileSync('index.html', 'utf8');
  for (const t of [DOT.light, DOT.dark]) for (const c of [t.paper, ...t.black, ...t.white]) expect(html).toContain(c);
});
