/* 首页双联接入舱轻量演示：零引擎加载，仅交互预览与焦点传递。 */
(() => {
  'use strict';

  const consoleEl = document.querySelector('.access-console');
  if (!consoleEl) return;

  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const prefetched = new Set();

  function prefetchPage(href) {
    if (!href || prefetched.has(href)) return;
    try {
      const url = new URL(href, location.href);
      if (url.origin !== location.origin) return;
      prefetched.add(href);
      const link = document.createElement('link');
      link.rel = 'prefetch';
      link.as = 'document';
      link.href = url.href;
      document.head.appendChild(link);
    } catch {}
  }

  consoleEl.querySelectorAll('.access-bay').forEach(bay => {
    const link = bay.querySelector('.bay-link');
    if (!link) return;
    const warm = () => prefetchPage(link.getAttribute('href'));
    bay.addEventListener('pointerenter', warm, { once: true, passive: true });
    link.addEventListener('focus', warm, { once: true });
    bay.addEventListener('pointerdown', warm, { once: true, passive: true });
  });

  /* -------------------------------------------------------------- 左舱：立体档案匣 */
  const archiveBay = consoleEl.querySelector('.access-bay[data-world="archives"]');
  if (archiveBay) {
    const ARCHIVE_FILES = [
      { id: 'P-001', title: 'DeepSeek 余额悬浮小工具' },
      { id: 'P-002', title: '天鹰个人网站' },
      { id: 'P-003', title: 'Minecraft 原生 MCP' },
      { id: 'X-001', title: '莱茵生命' },
      { id: 'X-013', title: '精密仪器校准' },
      { id: 'X-020', title: '生态观测' },
      { id: 'X-028', title: '源石制品的工序' },
      { id: 'X-034', title: '明日的坐标' },
      { id: 'X-037', title: '孤星航迹' }
    ];

    const rail = archiveBay.querySelector('.archive-rail');
    const cursor = archiveBay.querySelector('.archive-cursor');
    const readoutCode = archiveBay.querySelector('[data-archive-code]');
    const readoutName = archiveBay.querySelector('[data-archive-name]');
    const counter = archiveBay.querySelector('[data-bay-code]');
    const caption = archiveBay.querySelector('[data-bay-caption]');
    const stage = archiveBay.querySelector('.bay-stage');
    const archiveTabs = [...archiveBay.querySelectorAll('[data-archive-jump]')];

    const blades = ARCHIVE_FILES.map((file, index) => {
      const el = document.createElement('div');
      el.className = 'archive-blade';
      el.style.setProperty('--boot-step', String(index));
      el.innerHTML =
        '<span class="blade-dot"></span>' +
        `<span class="blade-code">${file.id}</span>` +
        '<span class="blade-spine"></span>' +
        '<span class="blade-notch"></span>';
      rail.appendChild(el);
      return el;
    });

    let restFocus = 1; // 默认高亮 P-002 天鹰个人网站
    let activeIndex = restFocus;
    let rafId = 0;
    let hoverRatio = null;

    function visibleBladeCount() {
      return window.innerWidth <= 620 ? 7 : blades.length;
    }

    function syncArchiveTabs(idx) {
      const group = idx <= 2 ? 0 : idx <= 4 ? 1 : 2;
      archiveTabs.forEach((tab, i) => {
        const active = i === group;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-pressed', String(active));
      });
    }

    function applyArchivePose(ratio, hovering) {
      const count = visibleBladeCount();
      const targetPos = hovering ? ratio * (count - 1) : Math.min(restFocus, count - 1);
      const nearest = Math.max(0, Math.min(count - 1, Math.round(targetPos)));
      activeIndex = nearest;

      blades.forEach((blade, i) => {
        if (i >= count) return;
        const dist = Math.abs(i - targetPos);
        const pull = hovering
          ? Math.max(0, Math.exp(-(dist * dist) / 1.45))
          : (i === nearest ? 0.48 : Math.abs(i - nearest) === 1 ? 0.14 : 0);
        blade.style.setProperty('--pull', pull.toFixed(3));
        blade.classList.toggle('is-focus', i === nearest);
      });

      const file = ARCHIVE_FILES[nearest];
      archiveBay.dataset.selectedArchive = file.id;
      syncArchiveTabs(nearest);
      if (cursor) {
        const pct = ((nearest + 0.5) / count) * 100;
        cursor.style.setProperty('--cursor-x', `${pct.toFixed(2)}%`);
      }
      if (readoutCode) readoutCode.textContent = file.id;
      if (readoutName) readoutName.textContent = file.title;
      if (counter) counter.textContent = hovering ? file.id : '09 FILES';
      if (caption) {
        caption.textContent = hovering
          ? `${file.id} · ${file.title}`
          : `${file.id} · ${file.title}`;
      }
    }

    archiveTabs.forEach(tab => {
      const pick = () => {
        restFocus = Number(tab.dataset.archiveJump) || 1;
        hoverRatio = null;
        applyArchivePose(0, false);
      };
      tab.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        pick();
      });
      tab.addEventListener('pointerenter', () => {
        if (!finePointer.matches || document.documentElement.hasAttribute('data-os-leaving')) return;
        pick();
      });
    });

    applyArchivePose(0, false);

    archiveBay.addEventListener('pointermove', event => {
      if (!finePointer.matches || event.pointerType === 'touch' || document.documentElement.hasAttribute('data-os-leaving')) return;
      const rect = stage.getBoundingClientRect();
      if (event.clientY < rect.top || event.clientY > rect.bottom) return;
      const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width)));
      const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / Math.max(1, rect.height)));
      hoverRatio = x;
      if (!rafId) {
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          if (!reducedMotion.matches) {
            stage.style.setProperty('--gx', `${(x * 100).toFixed(1)}%`);
            stage.style.setProperty('--gy', `${(y * 100).toFixed(1)}%`);
          }
          if (hoverRatio !== null) applyArchivePose(hoverRatio, true);
        });
      }
    });

    const resetArchive = () => {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      hoverRatio = null;
      stage.style.setProperty('--gx', '50%');
      if (!archiveBay.classList.contains('is-launching')) {
        applyArchivePose(0, false);
      }
    };

    archiveBay.addEventListener('pointerleave', resetArchive);
    archiveBay.addEventListener('pointercancel', resetArchive);
    addEventListener('pageshow', resetArchive);
    addEventListener('resize', () => applyArchivePose(0, false), { passive: true });
  }

  /* -------------------------------------------------------------- 右舱：四联卡带机舱 */
  const gameBay = consoleEl.querySelector('.access-bay[data-world="games"]');
  if (gameBay) {
    const GAMES = [
      { id: 'minesweeper', code: 'G-001', name: '技能扫雷', desc: '技能扫雷 · 三档棋盘与 27 种随机效果' },
      { id: 'tower', code: 'G-002', name: '网格塔防', desc: '网格塔防 · 四张地图布防与成绩回放' },
      { id: 'chaos-cards', code: 'G-003', name: '混乱牌战', desc: '混乱牌战 · 197 张卡牌构筑与联机对战' },
      { id: 'purge', code: 'G-004', name: '清障协议', desc: '清障协议 · 7×7 / 7×14 双地图回合战术' }
    ];

    const carts = [...gameBay.querySelectorAll('.mini-cart')];
    const tabs = [...gameBay.querySelectorAll('.bay-tab')];
    const counter = gameBay.querySelector('[data-bay-code]');
    const dockCode = gameBay.querySelector('[data-dock-code]');
    const caption = gameBay.querySelector('[data-bay-caption]');
    const stage = gameBay.querySelector('.bay-stage');

    let activeGame = 0;
    let lockedByTab = false;
    let rafId = 0;

    function setActiveGame(index) {
      activeGame = (index + GAMES.length) % GAMES.length;
      const leftIdx = (activeGame + GAMES.length - 1) % GAMES.length;
      const rightIdx = (activeGame + 1) % GAMES.length;

      carts.forEach((cart, i) => {
        cart.dataset.slot = i === activeGame ? 'active' : i === leftIdx ? 'left' : i === rightIdx ? 'right' : 'back';
      });
      tabs.forEach((tab, i) => {
        const isCurrent = i === activeGame;
        tab.classList.toggle('is-active', isCurrent);
        tab.setAttribute('aria-pressed', String(isCurrent));
      });

      const current = GAMES[activeGame];
      gameBay.dataset.selectedGame = current.id;
      if (counter) counter.textContent = current.code;
      if (dockCode) dockCode.textContent = `SLOT 01 / ${current.code}`;
      if (caption) caption.textContent = current.desc;
    }

    setActiveGame(0);

    tabs.forEach((tab, i) => {
      tab.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        lockedByTab = true;
        setActiveGame(i);
      });
      tab.addEventListener('pointerenter', () => {
        if (!finePointer.matches || document.documentElement.hasAttribute('data-os-leaving')) return;
        lockedByTab = true;
        setActiveGame(i);
      });
    });

    gameBay.addEventListener('pointermove', event => {
      if (!finePointer.matches || event.pointerType === 'touch' || document.documentElement.hasAttribute('data-os-leaving')) return;
      const rect = stage.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width)));
      if (!rafId) {
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          if (!reducedMotion.matches) {
            stage.style.setProperty('--gx', `${(x * 100).toFixed(1)}%`);
          }
          // 鼠标滑过视窗四区可自然检视四张卡带（若刚点过按钮则保留锁定直到离开）
          if (!lockedByTab && event.clientY >= rect.top && event.clientY <= rect.bottom) {
            const zone = Math.min(GAMES.length - 1, Math.floor(x * GAMES.length));
            if (zone !== activeGame) setActiveGame(zone);
          }
        });
      }
    });

    const resetGameBay = () => {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      lockedByTab = false;
      stage.style.setProperty('--gx', '50%');
    };

    gameBay.addEventListener('pointerleave', resetGameBay);
    gameBay.addEventListener('pointercancel', resetGameBay);
    addEventListener('pageshow', () => {
      resetGameBay();
      gameBay.classList.remove('is-launching');
    });
  }
})();
