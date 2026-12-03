(() => {
  'use strict';
  if (window !== window.top) return;

  const root = document.documentElement;
  const portalKey = 'tianying:portal';
  const bootKey = 'tianying:home-boot';
  const archiveFocusKey = 'tianying:initial-archive';
  const gameFocusKey = 'tianying:initial-game';
  const ease = 'cubic-bezier(.22,1,.36,1)';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  const WORLDS = {
    archives: { title: 'ARCHIVE OS', sub: '正在展开档案阵列' },
    games: { title: 'GAME OS', sub: '正在装载游戏程序' }
  };

  let curtain = null;
  let leaving = false;
  let ready = false;
  let arrival = null;
  let arrivalTimer = 0;
  let bootTimer = 0;

  const storage = {
    get(key) { try { return sessionStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { sessionStorage.setItem(key, value); return true; } catch { return false; } },
    remove(key) { try { sessionStorage.removeItem(key); } catch {} }
  };

  try {
    const saved = JSON.parse(storage.get(portalKey));
    if (saved && saved.target === location.pathname && Date.now() - saved.time < 12000) {
      arrival = saved;
    }
  } catch {}
  storage.remove(portalKey);

  function createCurtain(world, label) {
    const meta = WORLDS[world] || WORLDS.archives;
    const layer = document.createElement('div');
    layer.className = 'os-curtain';
    layer.dataset.world = world === 'games' ? 'games' : 'archives';
    layer.setAttribute('aria-hidden', 'true');

    const axis = document.createElement('div');
    axis.className = 'os-curtain-axis';

    const core = document.createElement('div');
    core.className = 'os-curtain-core';

    const mark = document.createElement('span');
    mark.className = 'os-curtain-mark';

    const title = document.createElement('span');
    title.className = 'os-curtain-title';
    title.textContent = meta.title;

    const beam = document.createElement('span');
    beam.className = 'os-curtain-beam';
    beam.append(document.createElement('i'));

    const sub = document.createElement('span');
    sub.className = 'os-curtain-sub';
    sub.textContent = label || meta.sub;

    core.append(mark, title, beam, sub);
    layer.append(axis, core);
    root.append(layer);
    return layer;
  }

  /* 目标页首帧前立即铺好同色幕布，消灭白屏与跳闪 */
  if (arrival) {
    root.dataset.osArrival = 'armed';
    curtain = createCurtain(arrival.world, arrival.label);
    curtain.classList.add('is-active');
    arrivalTimer = setTimeout(reveal, 2400);
  }

  function reveal() {
    ready = true;
    if (!arrival || !curtain) return;
    clearTimeout(arrivalTimer);
    arrival = null;

    const layer = curtain;
    root.dataset.osArrival = 'revealing';
    layer.classList.add('is-revealing');

    const cleanup = () => {
      layer.remove();
      if (curtain === layer) curtain = null;
      delete root.dataset.osArrival;
    };

    if (reduced.matches || !layer.animate) {
      layer.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease', fill: 'forwards' }).finished.then(cleanup, cleanup) || cleanup();
      return;
    }

    const anim = layer.animate(
      [
        { clipPath: 'inset(0px 0px 0px 0px)', opacity: 1 },
        { clipPath: 'inset(0px 0px 100% 0px)', opacity: 0.18 }
      ],
      { duration: 380, easing: ease, fill: 'forwards' }
    );
    anim.finished.then(cleanup, cleanup);
  }

  addEventListener('os:scene-ready', () => {
    requestAnimationFrame(() => requestAnimationFrame(reveal));
  });

  /* 首次进入首页的短开场 */
  const home = /\/(?:index\.html)?$/.test(location.pathname);
  const navigation = performance.getEntriesByType('navigation')[0];
  const boot = home && navigation?.type !== 'back_forward' && !storage.get(bootKey);
  if (boot) {
    root.dataset.osBoot = 'armed';
    bootTimer = setTimeout(startBoot, 1400);
    addEventListener('os:home-ready', startBoot, { once: true });
  }

  function startBoot() {
    if (root.dataset.osBoot !== 'armed') return;
    clearTimeout(bootTimer);
    storage.set(bootKey, '1');
    root.dataset.osBoot = 'running';
    bootTimer = setTimeout(() => { delete root.dataset.osBoot; }, 900);
  }

  function syncNavPreview(targetPath) {
    document.querySelectorAll('.site-header .nav-link').forEach(a => {
      try {
        const match = new URL(a.href, location.href).pathname === targetPath;
        a.classList.toggle('is-current', match);
      } catch {}
    });
  }

  function restoreNavCurrent() {
    document.querySelectorAll('.site-header .nav-link').forEach(a => {
      a.classList.toggle('is-current', a.getAttribute('aria-current') === 'page');
    });
  }

  addEventListener('DOMContentLoaded', () => {
    if (ready) reveal();

    /* 一次性清洗浏览器早期因无 Cache-Control 留下的旧版 HTML 启发式缓存 */
    try {
      const cacheKey = 'tianying:html-cache-20261203';
      if (!localStorage.getItem(cacheKey)) {
        Promise.allSettled(
          ['index.html', 'projects.html', 'games.html', 'mc.html'].map(p =>
            fetch(p, { cache: 'reload', credentials: 'same-origin' })
          )
        ).then(results => {
          if (results.every(r => r.status === 'fulfilled' && r.value.ok)) {
            try { localStorage.setItem(cacheKey, '1'); } catch {}
          }
        });
      }
    } catch {}

    document.addEventListener('click', async event => {
      const link = event.target.closest('a.bay-link');
      if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target) return;
      if (leaving) { event.preventDefault(); return; }

      const bay = link.closest('.access-bay');
      const stage = bay?.querySelector('.bay-stage');
      if (!bay || !stage) return;

      event.preventDefault();
      leaving = true;
      root.dataset.osLeaving = '';
      bay.classList.add('is-launching');

      const world = bay.dataset.world === 'games' ? 'games' : 'archives';
      const targetUrl = new URL(link.href, location.href);

      /* 把首页预选焦点带给目标页 */
      let label = '';
      if (world === 'archives' && bay.dataset.selectedArchive) {
        storage.set(archiveFocusKey, bay.dataset.selectedArchive);
        const name = bay.querySelector('[data-archive-name]')?.textContent?.trim();
        if (name) label = `${bay.dataset.selectedArchive} · ${name}`;
      } else if (world === 'games' && bay.dataset.selectedGame) {
        storage.set(gameFocusKey, bay.dataset.selectedGame);
        const activeTab = bay.querySelector('.bay-tab.is-active');
        if (activeTab) label = `正在装载 · ${activeTab.textContent.trim()}`;
      }

      syncNavPreview(targetUrl.pathname);

      const data = { target: targetUrl.pathname, world, label, time: Date.now() };
      storage.set(portalKey, JSON.stringify(data));

      const rect = stage.getBoundingClientRect();
      curtain = createCurtain(world, label);
      const layer = curtain;

      if (reduced.matches || !layer.animate) {
        layer.classList.add('is-active');
        if (layer.animate) {
          try {
            await layer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease', fill: 'forwards' }).finished;
          } catch {}
        }
        if (leaving && curtain === layer) location.assign(targetUrl.href);
        return;
      }

      /* 先留 85ms 让档案抽出 / 卡带入槽物理反馈清晰可见，再从视窗矩形展开纯 GPU 幕布 */
      const top = Math.max(0, rect.top);
      const right = Math.max(0, innerWidth - rect.right);
      const bottom = Math.max(0, innerHeight - rect.bottom);
      const left = Math.max(0, rect.left);

      layer.style.clipPath = `inset(${top}px ${right}px ${bottom}px ${left}px round 12px)`;
      layer.style.opacity = '0';

      await new Promise(resolve => setTimeout(resolve, 85));
      if (!leaving || curtain !== layer) return;

      requestAnimationFrame(() => layer.classList.add('is-active'));

      const expand = layer.animate(
        [
          { clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round 12px)`, opacity: 0.72 },
          { clipPath: 'inset(0px 0px 0px 0px round 0px)', opacity: 1 }
        ],
        { duration: 310, easing: ease, fill: 'forwards' }
      );

      /* 在展开将满的瞬间（动势未停）直接发起跳转，消除刹停感 */
      try { await expand.finished; } catch {}
      if (!leaving || curtain !== layer) return;
      location.assign(targetUrl.href);
    });
  });

  addEventListener('pageswap', event => {
    if (leaving && event.viewTransition) {
      event.viewTransition.ready.catch(() => {});
      event.viewTransition.skipTransition();
    }
  });

  function reset() {
    clearTimeout(arrivalTimer);
    clearTimeout(bootTimer);
    curtain?.remove();
    curtain = null;
    arrival = null;
    leaving = false;
    delete root.dataset.osLeaving;
    delete root.dataset.osArrival;
    delete root.dataset.osBoot;
    document.querySelectorAll('.access-bay.is-launching').forEach(el => el.classList.remove('is-launching'));
    restoreNavCurrent();
    storage.remove(portalKey);
  }

  addEventListener('pagereveal', () => { if (leaving) reset(); });
  addEventListener('pageshow', event => { if (event.persisted || leaving) reset(); });
})();
