import { describe, expect, it } from 'vitest';
import { setLang, t } from '../src/i18n.ts';

// setLang 会改页面的 lang 属性；测试里没有页面，给一个假的
(globalThis as { document?: unknown }).document ??= { documentElement: {} };

describe('文字', () => {
  it('同一个占位符出现多次都替换', () => {
    setLang('en');
    expect(t('goSizeName', { n: 9 })).toBe('9×9');
    expect(t('goSub', { size: 7, n: 3 })).toBe('7×7 · first to capture 3 wins');
    setLang('zh');
    expect(t('goSizeName', { n: 9 })).toBe('9 路');
  });
});
