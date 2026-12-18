// 分享这盘棋：底部弹出一张卡片，上面是分享图预览，下面是复制链接、保存图片、发送给…

import { h } from './dom.ts';
import { icon } from './icons.ts';
import { t } from '../i18n.ts';
import { shareCode, type GameSource } from '../modes/game-source.ts';
import { drawShareImage } from './share-image.ts';

export function openShareSheet(host: HTMLElement, src: GameSource): () => void {
  const url = `${location.origin}/g/${shareCode(src)}`;
  const img = h('img', { class: 'share-img', alt: t('shareGame') });
  const holder = h('div', { class: 'share-img-wrap loading' }, img);
  let blob: Blob | null = null;
  let objectUrl = '';

  const copyBtn = h('button', { type: 'button', class: 'btn seal-btn', text: t('copyLink') });
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = h('textarea', { style: 'position:fixed;opacity:0' });
      ta.value = url;
      document.body.append(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    copyBtn.textContent = t('copied');
    setTimeout(() => (copyBtn.textContent = t('copyLink')), 1600);
  });

  const saveBtn = h('a', { class: 'btn line-btn', download: src.go ? 'weiqi.png' : 'wuziqi.png', href: '#', text: t('saveImage'), 'aria-disabled': 'true' });
  const row = h('div', { class: 'btn-row' }, copyBtn, saveBtn);

  const canShare = typeof navigator.share === 'function';
  const sendBtn = canShare
    ? h('button', {
        type: 'button',
        class: 'btn line-btn wide',
        text: t('sendTo'),
        on: {
          click: () => {
            const file = blob ? new File([blob], src.go ? 'weiqi.png' : 'wuziqi.png', { type: 'image/png' }) : null;
            const data: ShareData = { title: t('siteName'), url };
            if (file && navigator.canShare?.({ files: [file] })) data.files = [file];
            void navigator.share(data).catch(() => undefined);
          },
        },
      })
    : null;

  const close = () => {
    scrim.remove();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);

  const scrim = h(
    'div',
    { class: 'sheet-scrim', on: { click: (e) => e.target === scrim && close() } },
    h(
      'div',
      { class: 'sheet share-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'share-title' },
      h(
        'div',
        { class: 'sheet-head' },
        h('p', { class: 'sheet-title', id: 'share-title', text: t('shareGame') }),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('close'), on: { click: close } }, icon('close')),
      ),
      holder,
      h('p', { class: 'sheet-sub', text: t('imageHint') }),
      row,
      sendBtn,
    ),
  );
  host.append(scrim);

  void drawShareImage(src, url).then((canvas) => {
    canvas.toBlob((b) => {
      if (!b || !scrim.isConnected) return;
      blob = b;
      objectUrl = URL.createObjectURL(b);
      img.src = objectUrl;
      holder.classList.remove('loading');
      saveBtn.setAttribute('href', objectUrl);
      saveBtn.removeAttribute('aria-disabled');
    }, 'image/png');
  });
  return close;
}
