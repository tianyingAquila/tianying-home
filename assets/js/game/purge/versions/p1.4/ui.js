/* 清障协议 · 界面层
   ------------------------------------------------------------------------
   规则全部在 engine.js；这里只负责：画棋盘、播放每回合的动画、读输入、
   侧栏与记录榜，以及嵌进 GAME OS 卡带时的桥接（window.GameOSModule）。

   后台接口：
     GET  api.php?action=pg_scores
          → { ok: true, data: [ {id, name, mode, score, sector, kills, turns, timeMs, rules, createdAt, hasReplay} ] }
     GET  api.php?action=pg_replay&id=... 单局另含 seed 和 actions
     POST api.php?action=pg_score   Content-Type: application/json
          { name, submissionId, rules, mode, seed, actions, score, sector, kills, turns, timeMs }
          → { ok: true, data: [...更新后的榜单] } 或 { ok: false, error: "原因" }
     服务端可以用 tools/verify_purge.js 按 mode + seed + actions 重放，核对分数、扇区、击毁和回合数。 */
(function () {
  'use strict';

  const E = window.PurgeEngine;
  const modeName = mode => E.MAPS[mode].name;
  const API = 'api.php';
  const KEYS = { run: 'tianying:purge:run', name: 'tianying:purge:name', best: 'tianying:purge:best:' + E.RULES };
  const DIR_VEC = E.MOVES;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const $ = id => document.getElementById(id);
  const html = document.documentElement;

  /* ------------------------------------------------------------ 嵌入判定 */
  const embedded = window.parent !== window && (
    (window.frameElement && window.frameElement.dataset.gameos === '1') ||
    new URLSearchParams(location.search).get('gameos') === '1');
  if (embedded) { html.classList.add('pg-embedded', 'pg-preview'); }

  const el = {
    stage: $('pgStage'), status: $('pgStatus'), modes: $('pgModes'), timing: $('pgTiming'),
    sector: $('pgSector'), hp: $('pgHp'), hpBox: $('pgHpBox'), charge: $('pgCharge'), score: $('pgScore'),
    turn: $('pgTurn'), time: $('pgTime'), pulse: $('pgPulse'), wait: $('pgWait'), newGame: $('pgNew'),
    box: $('pgCanvasBox'), canvas: $('pgBoard'), hint: $('pgHint'),
    choice: $('pgChoice'), choiceTitle: $('pgChoiceTitle'), choiceEyebrow: $('pgChoiceEyebrow'), choiceList: $('pgChoiceList'),
    patchList: $('pgPatchList'), patchCount: $('pgPatchCount'), legend: $('pgLegend'), log: $('pgLog'),
    boardTabs: [...document.querySelectorAll('.pg-board-tab')], boardList: $('pgBoardList'), boardState: $('pgBoardState'), boardRule: $('pgBoardRule'),
    result: $('pgResult'), resultEyebrow: $('pgResultEyebrow'), resultTitle: $('pgResultTitle'), resultSub: $('pgResultSub'),
    resultStats: $('pgResultStats'), save: $('pgSave'), saveName: $('pgSaveName'), saveBtn: $('pgSaveBtn'), saveStatus: $('pgSaveStatus'),
    restart: $('pgRestart'), resultClose: $('pgResultClose'),
    confirm: $('pgConfirm'), confirmTitle: $('pgConfirmTitle'), confirmYes: $('pgConfirmYes'), confirmNo: $('pgConfirmNo')
  };
  const ctx = el.canvas.getContext('2d');
  el.canvas.tabIndex = 0;

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
    remove(k) { try { localStorage.removeItem(k); } catch {} }
  };

  function newId() {
    return window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(16) + Math.random().toString(16).slice(2);
  }
  function randomSeed() {
    if (window.crypto && crypto.getRandomValues) { return crypto.getRandomValues(new Uint32Array(1))[0]; }
    return Math.floor(Math.random() * 4294967296);
  }
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  function fmtTime(ms) {
    const s = Math.floor(ms / 1000);
    return pad(Math.floor(s / 60)) + ':' + pad(s % 60);
  }

  /* ------------------------------------------------------------ 颜色 */
  let C = {};
  function readColors() {
    const cs = getComputedStyle(document.body);
    const v = (name, fb) => (cs.getPropertyValue(name) || '').trim() || fb;
    C = {
      ink: v('--tk-ink', '#14161a'), file: v('--tk-file', '#f5f2ed'), bone: v('--tk-bone', '#e9e4e1'),
      accent: v('--tk-accent', '#b4794a'), program: v('--tk-program', '#7060a8'), steel: v('--tk-steel', '#4a6b82'),
      gold: v('--tk-gold', '#9a7b3f'), alert: v('--tk-alert', '#9c4a3f'), gain: v('--tk-gain', '#5f7a4f'),
      mono: v('--tk-mono', 'ui-monospace, monospace'), sans: v('--tk-sans', 'sans-serif'),
      floorA: '#f2eee8', floorB: '#ece7e0', wall: '#383b40', wallShadow: '#202327', pit: '#b9b0a5', pitDeep: '#9d9388'
    };
  }

  /* ------------------------------------------------------------ 状态 */
  const G = {
    s: null, mode: 'small', timeMs: 0, active: !embedded, submissionId: newId(),
    saved: false, saving: false, scores: [], scoresFailed: false, boardTab: 'rank', logs: [],
    hover: null, previewCache: new Map(), pendingMode: null, resultShown: false
  };

  const view = { units: new Map(), fx: [], start: 0, end: 0, fade: null, shake: null };
  let cell = 56, padPx = 10, boardW = 0, boardH = 0;

  /* ------------------------------------------------------------ 开局 / 存档 */
  function persist() {
    const s = G.s;
    if (!s || s.phase === 'over') { store.remove(KEYS.run); return; }
    store.set(KEYS.run, JSON.stringify({ rules: s.rules, seed: s.seed, mode: s.mode, log: s.log, timeMs: Math.round(G.timeMs), submissionId: G.submissionId }));
  }

  function restore() {
    try {
      const run = JSON.parse(store.get(KEYS.run));
      if (!run || run.rules !== E.RULES || typeof run.log !== 'string') { return false; }
      const s = E.replay(run.seed >>> 0, run.log, { mode: run.mode });
      if (s.phase === 'over') { return false; }
      G.s = s;
      G.mode = s.mode;
      G.timeMs = Number(run.timeMs) || 0;
      G.submissionId = run.submissionId || newId();
      addLog('已恢复上次的巡检进度', 'good');
      return true;
    } catch {
      store.remove(KEYS.run);
      return false;
    }
  }

  function newRun(mode) {
    G.mode = mode;
    G.s = E.create(randomSeed(), { mode });
    G.hover = null;
    G.previewCache.clear();
    flashUntil = 0;
    el.choice.hidden = true;
    G.timeMs = 0;
    G.saved = false;
    G.saving = false;
    G.resultShown = false;
    G.submissionId = newId();
    G.logs = [];
    addLog(modeName(mode) + ' · 巡检开始');
    sectorLog();
    hideResult();
    syncView();
    view.fade = { t0: performance.now(), dur: 380 };
    layout();
    renderBoard();
    persist();
    refreshAll();
    if (G.active) { revealBoard(); }
    kick();
  }

  function sectorLog() {
    const s = G.s;
    addLog('进入扇区 ' + pad(s.sector) + ' · 发现 ' + s.enemies.length + ' 个坏块' + (s.quota ? '，还有 ' + s.quota + ' 处入侵' : ''));
  }

  function inProgress() { return G.s && G.s.phase !== 'over' && (G.s.turn > 0 || G.s.sector > 1); }

  function askNew(mode) {
    if (!inProgress()) { newRun(mode); return; }
    G.pendingMode = mode;
    el.confirmTitle.textContent = mode === G.mode ? '开新的一局？' : '切换到' + modeName(mode) + '？';
    el.confirm.hidden = false;
    el.confirmYes.focus({ preventScroll: true });
  }

  /* ------------------------------------------------------------ 行动 */
  function animating(now = performance.now()) { return now < view.end; }

  function act(action) {
    const s = G.s;
    if (!s || !el.result.hidden || !el.confirm.hidden) { return; }
    if (animating()) { finishAnim(); }
    if (!E.legal(s, action)) {
      if (s.phase === 'play' && action === 'p') { flashHint('脉冲还在充能：每击毁一个坏块 +1 充能', true); }
      else if (s.phase === 'play' && E.DIR_KEYS.includes(action)) { flashHint('那边是墙或尖刺坑，走不过去', true); }
      return;
    }
    flashUntil = 0;
    const before = E.clone(s);
    const res = E.act(s, action);
    G.previewCache.clear();
    G.hover = null;
    describeTurn(before, res.events);
    schedule(before, res.events);
    persist();
    refreshAll();
    kick();
  }

  /* ------------------------------------------------------------ 预判 */
  const NAMES = Object.fromEntries(Object.entries(E.ENEMIES).map(([k, v]) => [k, v.name]));

  function preview(action) {
    if (!G.s || G.s.phase !== 'play') { return null; }
    if (G.previewCache.has(action)) { return G.previewCache.get(action); }
    let out = null;
    if (E.legal(G.s, action)) {
      const sim = E.clone(G.s);
      const res = E.act(sim, action);
      let dmg = 0, kills = 0, chain = 0, blocked = false, cancels = 0;
      const playerPart = [];
      let firstStep = res.events.findIndex(e => e.t === 'step');
      if (firstStep < 0) { firstStep = res.events.length; }
      res.events.forEach((e, i) => {
        if (e.t === 'hurt') { dmg += e.n; }
        if (e.t === 'shield') { blocked = true; }
        if (e.t === 'kill' || e.t === 'fall') { kills++; if (e.chain) { chain++; } }
        if (e.t === 'cancel') { cancels++; }
        if (i < firstStep) { playerPart.push(e); }
      });
      out = { dmg, kills, chain, blocked, cancels, playerPart, over: sim.phase === 'over', clears: res.events.some(e => e.t === 'clear') };
    }
    G.previewCache.set(action, out);
    return out;
  }

  function describeAction(action) {
    const s = G.s;
    const p = preview(action);
    if (!p) { return null; }
    let head;
    if (E.DIR_KEYS.includes(action)) {
      const d = E.DIR_KEYS.indexOf(action);
      const tc = s.player.c + DIR_VEC[d][0], tr = s.player.r + DIR_VEC[d][1];
      const foe = E.enemyAt(s, tc, tr);
      if (foe) {
        const name = NAMES[foe.type];
        const ev = p.playerPart;
        if (ev.some(e => e.t === 'fall')) { head = '把' + name + '推进尖刺坑'; }
        else if (ev.some(e => (e.t === 'kill') && e.id === foe.id)) { head = '推击' + name + '：击毁'; }
        else if (ev.some(e => e.t === 'slam')) { head = '推击' + name + '：撞上障碍，多吃一次伤害'; }
        else { head = '推击' + name + '：推后一格并打断它'; }
      } else if (p.clears) { head = '走进出口'; }
      else { head = '移动'; }
    } else if (action === 'p') { head = s.patches.widepulse ? '广域脉冲：推开菱形 12 格内的敌人' : '脉冲：推开周围八格'; }
    else { head = s.openingMoves ? '待机：提早结束连动' : '原地待机'; }
    let tail;
    if (p.clears) { tail = '扇区完成，最多回复 ' + E.exitRecovery(s) + ' 点'; }
    else if (p.over) { tail = '这一步会让信号中断'; }
    else if (p.dmg) { tail = '这一步会掉 ' + p.dmg + ' 点生命'; }
    else if (p.blocked) { tail = '护盾会挡下一次伤害'; }
    else { tail = '这一步不会受伤'; }
    const extra = p.chain ? '，借刀 ' + p.chain : '';
    return { text: head + extra + ' · ' + tail, level: p.dmg || p.over ? 'alert' : p.clears ? 'good' : '' };
  }

  const INTENT_TEXT = {
    boss: '已锁定一侧 2×3 格，伤害 2 点', stun: '眩晕中，无法行动',
    move: '正在逼近', idle: '原地观望', strike: '下回合攻击它锁定的格子', beam: '下回合沿红线发射射线',
    diagonal: '斜角四格各打 2 点，然后瞬移', hopmine: '正方向隔两格的四点，各打 1 点', blade: '锁定前方第二排三格，各打 1 点',
    sweep: '下回合横扫三格', blast: '已引信：下回合炸开周围 3×3', rest: '刚出过力，这回合歇着', charge: '射线充能中，这回合不能开火'
  };

  function describeTile(c, r) {
    const s = G.s;
    const foe = E.enemyAt(s, c, r);
    if (foe) {
      return { text: NAMES[foe.type] + (foe.elite ? '（精英）' : '') + (foe.ot ? '（增援）' : '') + ' · 生命 ' + foe.hp + ' · ' + (E.shouldInterrupt(foe) ? '动作已被打断' : foe.intent.via ? '下回合走两格' : INTENT_TEXT[foe.intent.k]), level: '' };
    }
    if (s.exit && s.exit.c === c && s.exit.r === r) { return { text: '出口：走进去完成这个扇区', level: 'good' }; }
    const mark = s.spawns.find(m => m.c === c && m.r === r);
    if (mark) { return { text: (mark.ot ? '超时增援' : '入侵点') + '：' + mark.t + ' 回合后出现' + NAMES[mark.type] + '；那时站在上面可以直接压制' + (mark.ot ? '（不计分）' : ''), level: mark.ot ? 'alert' : '' }; }
    const t = E.tile(s, c, r);
    if (t === E.WALL) { return { text: '墙：把敌人推上去会多吃一次伤害；射线也穿不过去', level: '' }; }
    if (t === E.PIT) { return { text: '尖刺坑：你走不过去，敌人被推进来就会坠落', level: '' }; }
    return null;
  }

  /* ------------------------------------------------------------ 战报 */
  function addLog(text, level) {
    G.logs.unshift({ turn: G.s ? G.s.turn : 0, text, level: level || '' });
    if (G.logs.length > 40) { G.logs.length = 40; }
  }

  function describeTurn(before, events) {
    const unitType = id => {
      const e = before.enemies.find(x => x.id === id);
      return e ? NAMES[e.type] : '坏块';
    };
    events.forEach(e => {
      switch (e.t) {
        case 'absorb': addLog('分流装甲抵消 1 点伤害', 'good'); break;
        case 'surge': addLog('三相超频 · 立即再行动一次', 'good'); break;
        case 'stun': addLog('脉冲眩晕了' + unitType(e.id), 'good'); break;
        case 'kill': addLog((e.chain ? '借刀击毁' : '击毁') + NAMES[e.type] + (e.gain ? ' +' + e.gain : '（增援不计分）'), e.chain && e.gain ? 'good' : ''); break;
        case 'fall': addLog(NAMES[e.type] + '坠入尖刺坑' + (e.gain ? ' +' + e.gain : '（增援不计分）')); break;
        case 'hurt': addLog(e.cause === 'decay' ? '信号衰减，扣 1 点生命' : '受到 ' + e.n + ' 点伤害' + (e.cause === 'blast' ? '（爆炸）' : NAMES[e.cause] ? '（' + NAMES[e.cause] + '）' : ''), 'alert'); break;
        case 'shield': addLog('护盾挡下了一次伤害', 'good'); break;
        case 'crush': addLog('压制入侵点' + (e.gain ? ' +' + e.gain : ''), 'good'); break;
        case 'mark': if (e.ot && !before.spawns.some(m => m.ot) && !before.enemies.some(x => x.ot)) { addLog('拖太久了，超时增援开始出现（不计分）', 'alert'); } break;
        case 'blink': addLog('斜刺怪瞬移换位'); break;
        case 'spawn': addLog(NAMES[e.type] + '从入侵点出现'); break;
        case 'cancel': addLog('打断了' + unitType(e.id) + '的攻击'); break;
        case 'exit': addLog('扇区清空，出口开启', 'good'); break;
        case 'clear': addLog('扇区 ' + pad(e.sector) + ' 完成 +' + e.bonus, 'good'); break;
        case 'patch': addLog('安装补丁：' + E.PATCHES[e.key].name, 'good'); break;
        case 'over': addLog('信号中断', 'alert'); break;
        default: break;
      }
    });
    if (events.some(e => e.t === 'sector')) { sectorLog(); }
  }

  /* ------------------------------------------------------------ 动画 */
  function unitFromState(e) {
    return { id: e.id, kind: e.type, c: e.c, r: e.r, hp: e.hp, maxHp: e.maxHp, elite: e.elite, armed: e.armed,
      moves: [], hpAt: [], flashAt: [], dieAt: null, dieHow: null, bornAt: null };
  }

  function syncView() {
    view.units.clear();
    const s = G.s;
    const p = s.player;
    view.units.set(0, { id: 0, kind: 'player', c: p.c, r: p.r, hp: p.hp, maxHp: p.maxHp, moves: [], hpAt: [], flashAt: [], dieAt: null, bornAt: null });
    s.enemies.forEach(e => view.units.set(e.id, unitFromState(e)));
    view.fx = [];
    view.end = 0;
    view.shake = null;
  }

  function finishAnim() {
    view.end = 0;
    syncView();
    afterAnim();
  }

  function schedule(before, events, now = performance.now()) {
    const speed = reduced.matches ? 0.5 : 1;
    // 动画从上一回合的画面出发
    view.units.clear();
    const p0 = before.player;
    view.units.set(0, { id: 0, kind: 'player', c: p0.c, r: p0.r, hp: p0.hp, maxHp: p0.maxHp, moves: [], hpAt: [], flashAt: [], dieAt: null, bornAt: null });
    before.enemies.forEach(e => view.units.set(e.id, unitFromState(e)));
    view.fx = [];
    view.start = now;

    let cursor = 0, pendingStep = false, enemySteps = 0, spawnPhase = false;
    const T = ms => now + ms * speed;
    const pos = id => {
      const u = view.units.get(id);
      if (!u) { return null; }
      const last = u.moves[u.moves.length - 1];
      return last ? { c: last.tc, r: last.tr } : { c: u.c, r: u.r };
    };
    const fx = (type, at, dur, data) => view.fx.push(Object.assign({ type, t0: T(at), dur: dur * speed }, data));
    const float = (at, c, r, text, color) => fx('float', at, 760, { c, r, text, color });

    events.forEach(e => {
      if (e.t === 'step') { pendingStep = true; return; }
      if (pendingStep && !['cancel'].includes(e.t)) {
        cursor += enemySteps === 0 ? 210 : 140;
        enemySteps++;
        pendingStep = false;
      } else if (pendingStep && e.t === 'cancel') {
        pendingStep = false;
      }
      if (!spawnPhase && (e.t === 'spawn' || e.t === 'crush' || e.t === 'mark')) {
        spawnPhase = true;
        cursor += 150;
      }
      const at = cursor;
      const u = e.id !== undefined ? view.units.get(e.id) : null;
      switch (e.t) {
        case 'move': {
          if (!u) { break; }
          if (e.via) {
            u.moves.push({ t0: T(at), dur: 80 * speed, fc: e.c, fr: e.r, tc: e.via[0], tr: e.via[1] });
            u.moves.push({ t0: T(at + 80), dur: 80 * speed, fc: e.via[0], fr: e.via[1], tc: e.tc, tr: e.tr });
          } else {
            u.moves.push({ t0: T(at), dur: (e.push ? 120 : 140) * speed, fc: e.c, fr: e.r, tc: e.tc, tr: e.tr });
          }
          if (e.push) { fx('dust', at, 300, { c: e.c, r: e.r }); }
          break;
        }
        case 'bump': {
          const pl = view.units.get(0);
          pl.moves.push({ t0: T(at), dur: 70 * speed, fc: e.c, fr: e.r, tc: e.c + e.dc * 0.32, tr: e.r + e.dr * 0.32 });
          pl.moves.push({ t0: T(at + 70), dur: 110 * speed, fc: e.c + e.dc * 0.32, fr: e.r + e.dr * 0.32, tc: e.c, tr: e.r });
          break;
        }
        case 'slam': fx('spark', at + 50, 280, { c: e.c + e.dc * 0.5, r: e.r + e.dr * 0.5 }); break;
        case 'hit': {
          if (!u) { break; }
          u.hpAt.push({ t: T(at + 40), hp: Math.max(0, (u.hpAt.length ? u.hpAt[u.hpAt.length - 1].hp : u.hp) - e.n) });
          u.flashAt.push(T(at + 40));
          const q = pos(e.id) || e;
          float(at + 40, q.c, q.r, '-' + e.n, C.ink);
          break;
        }
        case 'kill': {
          if (u) { u.dieAt = T(at + 70); u.dieHow = 'burst'; }
          fx('burst', at + 70, 420, { c: e.c, r: e.r, color: e.chain ? C.gold : C.steel });
          if (e.gain) { float(at + 120, e.c, e.r - 0.25, '+' + e.gain + (e.chain ? ' 借刀' : ''), e.chain ? C.gold : C.steel); }
          break;
        }
        case 'fall': {
          if (u) { u.dieAt = T(at + 120); u.dieHow = 'fall'; }
          float(at + 160, e.c, e.r - 0.25, e.gain ? '+' + e.gain + ' 坠落' : '坠落', C.steel);
          break;
        }
        case 'strike': case 'sweep': {
          fx('tiles', at, 300, { tiles: e.tiles, color: C.alert });
          if (u && e.tiles[0]) {
            const t = e.tiles[0];
            const dc = Math.sign(t[0] - e.c) * 0.28, dr = Math.sign(t[1] - e.r) * 0.28;
            u.moves.push({ t0: T(at), dur: 70 * speed, fc: e.c, fr: e.r, tc: e.c + dc, tr: e.r + dr });
            u.moves.push({ t0: T(at + 70), dur: 110 * speed, fc: e.c + dc, fr: e.r + dr, tc: e.c, tr: e.r });
          }
          break;
        }
        case 'boss':
          fx('tiles', at, 420, {tiles: e.tiles, color: C.alert});
          shake(T(at), 4);
          cursor += 150;
          break;
        case 'diagonal': case 'hopmine': case 'blade':
          fx('tiles', at, 260, { tiles: e.tiles, color: C.alert });
          break;
        case 'blink':
          if (u) { u.moves.push({ t0: T(at + 120), dur: 1, fc: e.c, fr: e.r, tc: e.tc, tr: e.tr }); }
          fx('ring', at + 75, 240, { c: e.c, r: e.r, color: C.steel });
          fx('ring', at + 120, 240, { c: e.tc, r: e.tr, color: C.steel });
          break;
        case 'beam': {
          const last = e.tiles[e.tiles.length - 1] || [e.c, e.r];
          const d = DIR_VEC[e.dir];
          fx('beam', at, 340, { c: e.c, r: e.r, tc: last[0] + d[0] * 0.5, tr: last[1] + d[1] * 0.5 });
          break;
        }
        case 'detonate': if (u) { u.dieAt = T(at); u.dieHow = 'burst'; } break;
        case 'blast': fx('blast', at, 460, { c: e.c, r: e.r }); shake(T(at), 5); break;
        case 'hurt': {
          const pl = view.units.get(0);
          pl.flashAt.push(T(at + 30));
          pl.hpAt.push({ t: T(at + 30), hp: Math.max(0, (pl.hpAt.length ? pl.hpAt[pl.hpAt.length - 1].hp : pl.hp) - e.n) });
          float(at + 30, e.c, e.r - 0.2, e.cause === 'decay' ? '衰减 -1' : '-' + e.n, C.alert);
          shake(T(at + 30), 7);
          break;
        }
        case 'surge': fx('banner', at, 800, {text:'三相超频 · 额外行动', color:C.program}); cursor += 550; break;
        case 'absorb': float(at, e.c, e.r, '减伤 1', C.gain); break;
        case 'stun': float(at, e.c, e.r, '眩晕', C.program); break;
        case 'shield': fx('ring', at + 30, 420, { c: e.c, r: e.r, color: C.program }); float(at + 30, e.c, e.r - 0.2, '护盾', C.program); break;
        case 'cancel': float(at, e.c, e.r - 0.2, '打断', C.accent); break;
        case 'pulse': fx('pulse', at, 420, { c: e.c, r: e.r, wide: e.wide }); break;
        case 'spawn': {
          const nu = unitFromState(G.s.enemies.find(x => x.id === e.id) || { id: e.id, type: e.type, c: e.c, r: e.r, hp: 1, maxHp: 1 });
          nu.c = e.c; nu.r = e.r; nu.bornAt = T(at);
          view.units.set(e.id, nu);
          fx('ring', at, 360, { c: e.c, r: e.r, color: C.program });
          break;
        }
        case 'crush': fx('burst', at, 420, { c: e.c, r: e.r, color: C.program }); float(at + 40, e.c, e.r - 0.25, e.gain ? '+' + e.gain + ' 压制' : '压制', C.program); break;
        case 'exit': fx('banner', at + 120, 1100, { text: '扇区清空 · 出口开启', color: C.gold }); break;
        case 'clear': fx('banner', at + 140, 900, { text: '扇区 ' + pad(e.sector) + ' 完成  +' + e.bonus, color: C.gold }); cursor += 260; break;
        case 'over': fx('banner', at + 200, 1400, { text: '信号中断', color: C.alert }); cursor += 400; break;
        case 'sector': view.fade = { t0: now, dur: 420 }; break;
        default: break;
      }
    });

    if (events.some(e => e.t === 'sector')) {
      // 换扇区：直接切到新地形，淡入
      syncView();
      view.end = now + 420;
      return;
    }
    view.end = T(cursor + 300);
  }

  function shake(t0, amp) {
    if (reduced.matches) { return; }
    view.shake = { t0, dur: 260, amp };
  }

  function afterAnim() {
    const s = G.s;
    if (!s) { return; }
    syncView();
    if (s.phase === 'choose' && el.choice.hidden) { showChoice(); }
    if (s.phase !== 'choose') { el.choice.hidden = true; }
    if (s.phase === 'over' && !G.resultShown) {
      G.resultShown = true;
      setTimeout(showResult, reduced.matches ? 0 : 380);
    }
    updateHint();
  }

  /* ------------------------------------------------------------ 绘制 */
  // 仅在开局、切图或进入卡带时校正一次，不跟随每步移动抢滚动位置。
  function revealBoard() {
    if (!G.active || G.mode !== 'large') { return; }
    const rect = el.canvas.getBoundingClientRect();
    const offset = rect.top < 0 ? rect.top - 6 : Math.max(0, rect.bottom - innerHeight + 6);
    if (offset) { window.scrollTo({ top: window.scrollY + offset, behavior: 'instant' }); }
  }

  function layout(now = performance.now()) {
    readColors();
    const { cols, rows } = G.s;
    const boxW = el.box.clientWidth;
    const vh = innerHeight || 700;
    const reserve = window.PurgeReplay ? el.box.getBoundingClientRect().top + scrollY + 24
      : embedded ? 166 : (innerWidth <= 620 ? 198 : 236);
    padPx = boxW < 380 ? 6 : 10;
    const widthPerCell = (boxW - 12 - padPx * 2) / cols;
    const heightPerCell = (vh - reserve - padPx * 2) / rows;
    // 通常保留至少 34px 的触控格；极矮的卡带窗口以完整棋盘为先。
    const minimum = window.PurgeReplay ? 22 : Math.min(34, Math.max(24, (vh - 16 - padPx * 2) / rows));
    cell = Math.floor(Math.min(widthPerCell, Math.max(minimum, heightPerCell), 92));
    cell = Math.max(1, cell);
    boardW = cell * cols + padPx * 2;
    boardH = cell * rows + padPx * 2;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    el.canvas.style.width = boardW + 'px';
    el.canvas.style.height = boardH + 'px';
    el.canvas.width = Math.round(boardW * dpr);
    el.canvas.height = Math.round(boardH * dpr);
    ctx.setTransform(el.canvas.width / boardW, 0, 0, el.canvas.height / boardH, 0, 0);
    draw(now);
  }

  const cx = c => padPx + (c + 0.5) * cell;
  const cy = r => padPx + (r + 0.5) * cell;
  const ease = t => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

  function unitPos(u, now) {
    let c = u.c, r = u.r;
    for (const m of u.moves) {
      if (now < m.t0) { break; }
      const k = ease((now - m.t0) / m.dur);
      c = m.fc + (m.tc - m.fc) * k;
      r = m.fr + (m.tr - m.fr) * k;
    }
    return { c, r };
  }
  function unitHp(u, now) {
    let hp = u.hp;
    for (const h of u.hpAt) { if (now >= h.t) { hp = h.hp; } }
    return hp;
  }

  function draw(now) {
    const s = G.s;
    ctx.clearRect(0, 0, boardW, boardH);
    if (!s) { return; }
    ctx.save();
    if (view.shake) {
      const k = (now - view.shake.t0) / view.shake.dur;
      if (k >= 0 && k < 1) {
        const a = view.shake.amp * (1 - k);
        ctx.translate(Math.sin(now * 0.09) * a, Math.cos(now * 0.11) * a * 0.6);
      }
    }
    const busy = animating(now);
    drawTerrain(s, now);
    drawExit(s);
    if (!busy) {
      drawSpawns(s);
      if (s.phase === 'play') { drawThreats(s, now); drawIntents(s, now); drawHover(s, now); }
    }
    view.units.forEach(u => drawUnit(u, now, busy));
    drawFx(now);
    ctx.restore();
    if (view.fade) {
      const k = (now - view.fade.t0) / view.fade.dur;
      if (k < 1) {
        ctx.fillStyle = C.file;
        ctx.globalAlpha = 1 - ease(k);
        ctx.fillRect(0, 0, boardW, boardH);
        ctx.globalAlpha = 1;
      } else { view.fade = null; }
    }
  }

  function rectFor(c, r, inset = 0) {
    return [padPx + c * cell + inset, padPx + r * cell + inset, cell - inset * 2, cell - inset * 2];
  }

  function drawTerrain(s, now) {
    ctx.fillStyle = C.file;
    ctx.fillRect(0, 0, boardW, boardH);
    for (let r = 0; r < s.rows; r++) {
      for (let c = 0; c < s.cols; c++) {
        const t = s.tiles[r * s.cols + c];
        const [x, y, w, h] = rectFor(c, r);
        ctx.fillStyle = (c + r) % 2 ? C.floorB : C.floorA;
        ctx.fillRect(x, y, w, h);
        if (t === E.WALL) {
          ctx.fillStyle = C.wallShadow;
          ctx.fillRect(x + 3, y + 4, w - 4, h - 4);
          ctx.fillStyle = C.wall;
          ctx.fillRect(x + 1, y + 1, w - 4, h - 4);
          ctx.save();
          ctx.beginPath();
          ctx.rect(x + 1, y + 1, w - 4, h - 4);
          ctx.clip();
          ctx.strokeStyle = 'rgba(255,255,255,0.07)';
          ctx.lineWidth = 1;
          for (let k = -w; k < w * 2; k += 7) { ctx.beginPath(); ctx.moveTo(x + k, y); ctx.lineTo(x + k + h, y + h); ctx.stroke(); }
          ctx.restore();
        } else if (t === E.PIT) {
          const i = Math.max(3, cell * 0.08);
          const left = x + i, top = y + i, span = w - 2 * i;
          const bottom = top + span;
          // 尖刺坑是向下凹的暗穴，坑底三枚双色尖刺，与实心墙区别开。
          ctx.fillStyle = C.wallShadow;
          ctx.fillRect(left, top, span, span);
          ctx.fillStyle = C.wall;
          ctx.fillRect(left + 1, top + span * 0.16, span - 2, span * 0.84 - 1);
          const pitch = span / 3;
          for (let j = 0; j < 3; j++) {
            const mid = left + pitch * (j + 0.5);
            const tip = bottom - span * (j === 1 ? 0.60 : 0.45);
            ctx.fillStyle = C.floorA;
            ctx.beginPath();
            ctx.moveTo(mid - pitch * 0.45, bottom - 1);
            ctx.lineTo(mid, tip);
            ctx.lineTo(mid + pitch * 0.45, bottom - 1);
            ctx.fill();
            ctx.fillStyle = C.pitDeep;
            ctx.beginPath();
            ctx.moveTo(mid, bottom - 1);
            ctx.lineTo(mid, tip);
            ctx.lineTo(mid + pitch * 0.45, bottom - 1);
            ctx.fill();
          }
        }
      }
    }
    ctx.strokeStyle = 'rgba(20,22,26,0.07)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= s.cols; i++) {
      const x = padPx + i * cell + 0.5;
      ctx.beginPath(); ctx.moveTo(x, padPx); ctx.lineTo(x, padPx + s.rows * cell); ctx.stroke();
    }
    for (let j = 0; j <= s.rows; j++) {
      const y = padPx + j * cell + 0.5;
      ctx.beginPath(); ctx.moveTo(padPx, y); ctx.lineTo(padPx + s.cols * cell, y); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(20,22,26,0.22)';
    ctx.strokeRect(padPx + 0.5, padPx + 0.5, s.cols * cell - 1, s.rows * cell - 1);
  }

  function drawExit(s) {
    if (s.exit) {
      const [x, y, w] = rectFor(s.exit.c, s.exit.r, cell * 0.12);
      ctx.fillStyle = 'rgba(154,123,63,0.16)';
      ctx.fillRect(x, y, w, w);
      ctx.strokeStyle = C.gold;
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 1, y + 1, w - 2, w - 2);
      diamond(cx(s.exit.c), cy(s.exit.r) - cell * 0.11, cell * 0.14, null, C.gold, 2);
      ctx.fillStyle = C.gold;
      ctx.font = '600 ' + Math.max(8, Math.round(cell * 0.15)) + 'px ' + C.mono;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText('EXIT', cx(s.exit.c), y + w - 3);
    }
  }

  function drawSpawns(s) {
    s.spawns.forEach(m => {
      const [x, y, w] = rectFor(m.c, m.r, cell * 0.14);
      const L = w * 0.28;
      const col = m.ot ? C.alert : C.program;
      ctx.fillStyle = m.ot ? 'rgba(156,74,63,0.10)' : 'rgba(112,96,168,0.10)';
      ctx.fillRect(x, y, w, w);
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.beginPath();
      [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + w, 1, -1], [x + w, y + w, -1, -1]].forEach(([px, py, sx, sy]) => {
        ctx.moveTo(px + sx * L, py); ctx.lineTo(px, py); ctx.lineTo(px, py + sy * L);
      });
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.font = '600 ' + Math.round(cell * 0.26) + 'px ' + C.mono;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(m.t), cx(m.c), cy(m.r) + 1);
    });
  }

  function drawThreats(s, now) {
    const tiles = E.threatTiles(s);
    const count = new Map();
    tiles.forEach(t => { const k = t.c + ',' + t.r; count.set(k, (count.get(k) || 0) + 1); });
    count.forEach((n, k) => {
      const [c, r] = k.split(',').map(Number);
      const [x, y, w, h] = rectFor(c, r, 1);
      ctx.fillStyle = 'rgba(156,74,63,' + Math.min(0.3, 0.12 + 0.06 * (n - 1)).toFixed(3) + ')';
      ctx.fillRect(x, y, w, h);
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      ctx.strokeStyle = 'rgba(156,74,63,0.22)';
      ctx.lineWidth = 1;
      for (let i = -w; i < w * 2; i += 6) { ctx.beginPath(); ctx.moveTo(x + i, y); ctx.lineTo(x + i + h, y + h); ctx.stroke(); }
      ctx.restore();
    });
    const p = s.player;
    if (count.has(p.c + ',' + p.r)) {
      const [x, y, w, h] = rectFor(p.c, p.r, 2);
      ctx.strokeStyle = C.alert;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.lineDashOffset = -now / 60;
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
    }
  }

  function drawIntents(s, now) {
    s.enemies.forEach(e => {
      if (E.shouldInterrupt(e)) { return; }
      const it = e.intent;
      if (it.k === 'beam') {
        const last = it.tiles[it.tiles.length - 1];
        if (!last) { return; }
        const d = DIR_VEC[it.dir];
        ctx.strokeStyle = C.alert;
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 5]);
        ctx.lineDashOffset = -now / 40;
        ctx.beginPath();
        ctx.moveTo(cx(e.c) + d[0] * cell * 0.3, cy(e.r) + d[1] * cell * 0.3);
        ctx.lineTo(cx(last[0]) + d[0] * cell * 0.45, cy(last[1]) + d[1] * cell * 0.45);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (it.k === 'move') {
        if (it.via) {
          const [c, r] = it.via;
          arrow(cx(e.c), cy(e.r), cx(c), cy(r), 'rgba(74,107,130,0.55)');
          arrow(cx(c), cy(r), cx(it.to[0]), cy(it.to[1]), 'rgba(74,107,130,0.75)');
          return;
        }
        const dc = it.to[0] - e.c, dr = it.to[1] - e.r;
        const x = cx(e.c) + dc * cell * 0.5, y = cy(e.r) + dr * cell * 0.5;
        const a = cell * 0.1;
        ctx.strokeStyle = 'rgba(74,107,130,0.75)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x - dc * a - dr * a, y - dr * a - dc * a);
        ctx.lineTo(x, y);
        ctx.lineTo(x - dc * a + dr * a, y - dr * a + dc * a);
        ctx.stroke();
      }
    });
  }

  function drawHover(s, now) {
    const h = G.hover;
    if (!h) { return; }
    if (h.action && E.DIR_KEYS.includes(h.action)) {
      const d = DIR_VEC[E.DIR_KEYS.indexOf(h.action)];
      const tc = s.player.c + d[0], tr = s.player.r + d[1];
      const [x, y, w] = rectFor(tc, tr, 2);
      const pv = preview(h.action);
      ctx.strokeStyle = pv && (pv.dmg || pv.over) ? C.alert : C.accent;
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, w, w);
      const foe = E.enemyAt(s, tc, tr);
      if (foe && pv) {
        const moved = pv.playerPart.find(e => e.t === 'move' && e.id === foe.id);
        if (moved) { arrow(cx(tc), cy(tr), cx(moved.tc), cy(moved.tr), C.accent); }
      }
    } else if (h.action === 'p' && E.legal(s, 'p')) {
      ctx.strokeStyle = C.program;
      ctx.lineWidth = 1.5;
      for (const [dc, dr] of E.pulseOffsets(s)) {
        const c = s.player.c + dc, r = s.player.r + dr;
        if (c < 0 || r < 0 || c >= s.cols || r >= s.rows) { continue; }
        const [x, y, w, h] = rectFor(c, r, 3);
        ctx.strokeRect(x, y, w, h);
      }
    } else if (h.tile) {
      const [x, y, w] = rectFor(h.tile.c, h.tile.r, 2);
      ctx.strokeStyle = 'rgba(20,22,26,0.28)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x, y, w, w);
    }
  }

  function arrow(x1, y1, x2, y2, color) {
    const a = Math.atan2(y2 - y1, x2 - x1);
    const L = cell * 0.13;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    ctx.moveTo(x2 - Math.cos(a - 0.6) * L, y2 - Math.sin(a - 0.6) * L);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x2 - Math.cos(a + 0.6) * L, y2 - Math.sin(a + 0.6) * L);
    ctx.stroke();
  }

  function diamond(x, y, r, fill, stroke, lw) {
    ctx.beginPath();
    ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); }
  }

  // 四块护板围绕同一个核心。白色缺口与外侧的红色导轨指向已锁定的攻击面。
  function drawCore(x, y, size, live, hp, maxHp, flash) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    const stunned = live && live.stun > 0;
    const accent = stunned ? C.program : C.alert;
    ctx.fillStyle = 'rgba(20,22,26,.2)';
    ctx.fillRect(-.86, -.83, 1.78, 1.78);
    ctx.fillStyle = flash ? accent : C.wall;
    ctx.fillRect(-.9, -.9, 1.8, 1.8);
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = flash ? C.file : '#635d5a';
      ctx.beginPath();
      ctx.moveTo(-.81,-.81); ctx.lineTo(-.04,-.81); ctx.lineTo(-.04,-.63);
      ctx.lineTo(-.63,-.04); ctx.lineTo(-.81,-.04); ctx.closePath(); ctx.fill();
      ctx.fillStyle = C.bone;
      ctx.fillRect(-.73,-.73,.09,.09);
    }
    diamond(0, 0, .6, accent, C.file, .035);
    diamond(0, 0, .37, C.wallShadow);
    ctx.fillStyle = C.file;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = 'bold .24px ' + C.mono;
    ctx.fillText(stunned ? 'Z' : String(hp), 0, 0, .54);
    ctx.fillStyle = C.wallShadow;
    ctx.fillRect(-.77,.65,1.54,.14);
    ctx.fillStyle = C.gold;
    ctx.fillRect(-.75,.67,1.5 * Math.max(0,hp) / maxHp,.1);
    if (live && live.intent.k === 'boss' && !stunned) {
      ctx.rotate(live.intent.dir * Math.PI / 2);
      ctx.fillStyle = C.alert;
      ctx.fillRect(-.78,-.98,1.56,.12);
      ctx.fillStyle = C.file;
      ctx.beginPath(); ctx.moveTo(0,-.99); ctx.lineTo(-.14,-.79); ctx.lineTo(.14,-.79); ctx.fill();
    }
    ctx.restore();
  }

  function drawUnit(u, now, busy) {
    if (u.bornAt && now < u.bornAt) { return; }
    let alpha = 1, scale = 1;
    if (u.bornAt) { const k = (now - u.bornAt) / 220; if (k < 1) { scale = ease(k); } }
    if (u.dieAt && now >= u.dieAt) {
      const k = (now - u.dieAt) / 240;
      if (k >= 1) { return; }
      alpha = 1 - k;
      scale = u.dieHow === 'fall' ? 1 - 0.7 * k : 1 + 0.25 * k;
    }
    const p = unitPos(u, now);
    const x = cx(p.c), y = cy(p.r);
    const flash = u.flashAt.some(t => now >= t && now - t < 140);
    const S = cell * 0.62 * scale;
    ctx.save();
    ctx.globalAlpha = alpha;
    const s = G.s;
    if (u.kind === 'player') {
      const pl = s.player;
      if (pl.shield > 0 && !busy) { diamond(x, y, S * 0.78, 'rgba(112,96,168,0.10)', C.program, 1.5); }
      diamond(x + 2, y + 3, S * 0.56, 'rgba(20,22,26,0.18)');
      diamond(x, y, S * 0.56, flash ? C.alert : C.accent);
      diamond(x, y, S * 0.3, C.file);
      diamond(x, y, S * 0.1, flash ? C.alert : C.accent);
    } else {
      const live = !busy ? s.enemies.find(e => e.id === u.id) : null;
      const intent = live && !E.shouldInterrupt(live) ? live.intent.k : null;
      const body = flash ? C.alert : C.steel;
      if (u.kind === 'boss') {
        drawCore(x + cell / 2, y + cell / 2, cell * scale, live, unitHp(u, now), u.maxHp, flash);
        ctx.restore();
        return;
      }
      if (u.kind === 'crawler') {
        const h = S * 0.42;
        ctx.fillStyle = 'rgba(20,22,26,0.16)';
        ctx.fillRect(x - h + 2, y - h + 3, h * 2, h * 2);
        ctx.fillStyle = body;
        ctx.fillRect(x - h, y - h, h * 2, h * 2);
        ctx.fillStyle = C.file;
        ctx.fillRect(x - h * 0.45, y - h * 0.45, h * 0.9, h * 0.9);
        ctx.fillStyle = body;
        ctx.fillRect(x - h * 0.16, y - h * 0.16, h * 0.32, h * 0.32);
      } else if (u.kind === 'lancer') {
        let dir = 0;
        if (live && live.intent.k === 'beam') { dir = live.intent.dir; }
        else {
          const pl = s.player;
          const dc = pl.c - p.c, dr = pl.r - p.r;
          dir = Math.abs(dc) > Math.abs(dr) ? (dc > 0 ? 1 : 3) : (dr > 0 ? 2 : 0);
        }
        const d = DIR_VEC[dir];
        const h = S * 0.5;
        const pts = [[x + d[0] * h, y + d[1] * h], [x - d[0] * h * 0.7 - d[1] * h * 0.8, y - d[1] * h * 0.7 - d[0] * h * 0.8], [x - d[0] * h * 0.7 + d[1] * h * 0.8, y - d[1] * h * 0.7 + d[0] * h * 0.8]];
        ctx.beginPath();
        pts.forEach((pt, i) => (i ? ctx.lineTo(pt[0] + 2, pt[1] + 3) : ctx.moveTo(pt[0] + 2, pt[1] + 3)));
        ctx.closePath();
        ctx.fillStyle = 'rgba(20,22,26,0.16)';
        ctx.fill();
        ctx.beginPath();
        pts.forEach((pt, i) => (i ? ctx.lineTo(pt[0], pt[1]) : ctx.moveTo(pt[0], pt[1])));
        ctx.closePath();
        if (intent === 'charge') { ctx.fillStyle = C.file; ctx.fill(); ctx.strokeStyle = body; ctx.lineWidth = 2; ctx.stroke(); }
        else { ctx.fillStyle = body; ctx.fill(); }
      } else if (u.kind === 'bomber') {
        const armed = live ? live.armed : u.armed;
        const rr = S * 0.44;
        ctx.beginPath(); ctx.arc(x + 2, y + 3, rr, 0, Math.PI * 2); ctx.fillStyle = 'rgba(20,22,26,0.16)'; ctx.fill();
        ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fillStyle = C.file; ctx.fill();
        ctx.lineWidth = Math.max(2.5, cell * 0.06);
        ctx.strokeStyle = armed || flash ? C.alert : body;
        ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, rr * 0.36, 0, Math.PI * 2); ctx.fillStyle = armed ? C.alert : body; ctx.fill();
        if (armed && !busy) {
          const k = (now % 700) / 700;
          ctx.globalAlpha = alpha * (1 - k);
          ctx.beginPath(); ctx.arc(x, y, rr * (1 + k * 0.6), 0, Math.PI * 2); ctx.strokeStyle = C.alert; ctx.lineWidth = 1.5; ctx.stroke();
          ctx.globalAlpha = alpha;
        }
      } else if (u.kind === 'brute') {
        const h = S * 0.52;
        ctx.fillStyle = 'rgba(20,22,26,0.2)';
        ctx.fillRect(x - h + 3, y - h + 4, h * 2, h * 2);
        ctx.fillStyle = body;
        ctx.fillRect(x - h, y - h, h * 2, h * 2);
        ctx.strokeStyle = C.file;
        ctx.lineWidth = 2;
        ctx.strokeRect(x - h * 0.62, y - h * 0.62, h * 1.24, h * 1.24);
        ctx.fillStyle = C.file;
        ctx.fillRect(x - h * 0.62, y - h * 0.12, h * 1.24, h * 0.24);
      } else if (u.kind === 'diagonal' || u.kind === 'hopmine' || u.kind === 'blade') {
        ctx.strokeStyle = body;
        ctx.lineWidth = Math.max(2, S * 0.15);
        ctx.lineCap = 'round';
        const h = S * 0.43;
        ctx.beginPath();
        if (u.kind === 'diagonal') {
          ctx.moveTo(x - h, y - h); ctx.lineTo(x + h, y + h);
          ctx.moveTo(x + h, y - h); ctx.lineTo(x - h, y + h);
        } else if (u.kind === 'hopmine') {
          ctx.moveTo(x - h, y); ctx.lineTo(x + h, y);
          ctx.moveTo(x, y - h); ctx.lineTo(x, y + h);
        } else {
          for (const dy of [-h * 0.65, h * 0.65]) {
            ctx.moveTo(x - h, y + dy); ctx.lineTo(x + h, y + dy);
          }
        }
        ctx.stroke();
        ctx.lineCap = 'butt';
        if (u.kind !== 'blade') {
          ctx.fillStyle = C.file;
          ctx.fillRect(x - S * 0.105, y - S * 0.105, S * 0.21, S * 0.21);
        }
      }
      if (u.elite) {
        ctx.fillStyle = C.gold;
        const o = S * 0.56;
        ctx.beginPath(); ctx.moveTo(x - o, y - o); ctx.lineTo(x - o + S * 0.3, y - o); ctx.lineTo(x - o, y - o + S * 0.3); ctx.closePath(); ctx.fill();
      }
      const hp = unitHp(u, now), max = Math.max(u.maxHp || 1, hp);
      if (max > 5) {
        ctx.font = 'bold ' + Math.max(9, Math.round(cell * .23)) + 'px ' + C.mono;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = C.file;
        ctx.fillRect(x - cell * .4, y + cell * .23, cell * .8, cell * .26);
        ctx.fillStyle = C.ink;
        ctx.fillText(String(hp), x, y + cell * .37, cell * .78);
      } else if (max > 1) {
        const w = Math.max(4, cell * 0.08), gap = 2;
        const total = max * w + (max - 1) * gap;
        for (let i = 0; i < max; i++) {
          const px = x - total / 2 + i * (w + gap), py = y + cell * 0.36;
          ctx.fillStyle = i < hp ? C.steel : 'rgba(74,107,130,0.22)';
          ctx.fillRect(px, py, w, w * 0.8);
        }
      }
      if (live && !busy) {
        const glyph = live.stun > 0 ? 'Z' : { strike: '!', sweep: '!', beam: '!', blast: '!', diagonal: '!', hopmine: '!', blade: '!', rest: 'z', charge: '…' }[intent];
        if (glyph) {
          const bx = x + cell * 0.3, by = y - cell * 0.3, br = cell * 0.13;
          const hot = glyph === '!';
          ctx.fillStyle = hot ? C.alert : C.file;
          ctx.fillRect(bx - br, by - br, br * 2, br * 2);
          if (!hot) { ctx.strokeStyle = 'rgba(20,22,26,0.3)'; ctx.lineWidth = 1; ctx.strokeRect(bx - br, by - br, br * 2, br * 2); }
          ctx.fillStyle = hot ? C.file : 'rgba(20,22,26,0.55)';
          ctx.font = '700 ' + Math.round(br * 1.6) + 'px ' + C.mono;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(glyph, bx, by + 1);
        }
      }
    }
    ctx.restore();
  }

  function drawFx(now) {
    view.fx = view.fx.filter(f => now < f.t0 + f.dur || now < f.t0);
    view.fx.forEach(f => {
      if (now < f.t0) { return; }
      const k = (now - f.t0) / f.dur;
      const x = cx(f.c || 0), y = cy(f.r || 0);
      ctx.save();
      switch (f.type) {
        case 'float': {
          ctx.globalAlpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
          ctx.fillStyle = f.color;
          ctx.font = '700 ' + Math.max(11, Math.round(cell * 0.22)) + 'px ' + C.mono;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(f.text, x, y - cell * 0.35 * ease(k));
          break;
        }
        case 'tiles': {
          ctx.globalAlpha = 1 - k;
          ctx.fillStyle = f.color;
          f.tiles.forEach(t => { const [tx, ty, w, h] = rectFor(t[0], t[1], 3); ctx.fillRect(tx, ty, w, h); });
          break;
        }
        case 'beam': {
          ctx.globalAlpha = 1 - k;
          ctx.strokeStyle = C.alert;
          ctx.lineWidth = Math.max(3, cell * 0.12) * (1 - k * 0.6);
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(cx(f.tc), cy(f.tr)); ctx.stroke();
          ctx.strokeStyle = C.file;
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(cx(f.tc), cy(f.tr)); ctx.stroke();
          break;
        }
        case 'blast': {
          const e = ease(k);
          const half = cell * (0.3 + 1.2 * e);
          ctx.globalAlpha = 1 - k;
          ctx.fillStyle = 'rgba(156,74,63,0.18)';
          ctx.fillRect(x - half, y - half, half * 2, half * 2);
          ctx.strokeStyle = C.alert;
          ctx.lineWidth = 3 * (1 - k) + 1;
          ctx.strokeRect(x - half, y - half, half * 2, half * 2);
          break;
        }
        case 'pulse': {
          const rr = cell * (0.3 + (f.wide ? 2.2 : 1.35) * ease(k));
          ctx.globalAlpha = 1 - k;
          diamond(x, y, rr, 'rgba(112,96,168,0.08)', C.program, 2.5 * (1 - k) + 0.5);
          break;
        }
        case 'ring': {
          ctx.globalAlpha = 1 - k;
          diamond(x, y, cell * (0.3 + 0.35 * ease(k)), null, f.color, 2);
          break;
        }
        case 'burst': case 'dust': case 'spark': {
          const n = f.type === 'burst' ? 8 : 5;
          const color = f.type === 'burst' ? f.color : f.type === 'spark' ? C.accent : 'rgba(20,22,26,0.35)';
          const reach = (f.type === 'burst' ? 0.55 : 0.3) * cell * ease(k);
          ctx.globalAlpha = 1 - k;
          ctx.fillStyle = color;
          for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2 + (f.c * 7 + f.r * 3);
            const sz = Math.max(2, cell * (f.type === 'burst' ? 0.07 : 0.045)) * (1 - k * 0.5);
            ctx.fillRect(x + Math.cos(a) * reach - sz / 2, y + Math.sin(a) * reach - sz / 2, sz, sz);
          }
          break;
        }
        case 'banner': {
          const a = k < 0.15 ? k / 0.15 : k > 0.8 ? (1 - k) / 0.2 : 1;
          ctx.globalAlpha = a;
          const bh = Math.max(34, cell * 0.7);
          let by = boardH / 2 - bh / 2;
          // 出口开启的横幅不能盖住刚刚出现的出口。
          const exit = G.s.exit;
          if (exit && Math.abs(cy(exit.r) - boardH / 2) < (cell + bh) / 2) {
            by += (cy(exit.r) < boardH / 2 ? 1 : -1) * Math.ceil((cell + bh) / 2);
          }
          ctx.fillStyle = 'rgba(245,242,237,0.92)';
          ctx.fillRect(0, by, boardW, bh);
          ctx.fillStyle = f.color;
          ctx.fillRect(0, by, boardW, 2);
          ctx.fillRect(0, by + bh - 2, boardW, 2);
          ctx.font = '800 ' + Math.max(14, Math.round(cell * 0.3)) + 'px ' + C.sans;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(f.text, boardW / 2, by + bh / 2 + 1);
          break;
        }
        default: break;
      }
      ctx.restore();
    });
  }

  /* ------------------------------------------------------------ 循环 */
  let raf = 0, lastFrame = 0, wasBusy = false;
  function running() { return G.active && !document.hidden; }
  function clockRunning() { return G.s && G.s.phase === 'play' && G.s.turn > 0 && el.result.hidden && running(); }
  function frame(now) {
    raf = 0;
    const dt = lastFrame ? Math.min(1000, now - lastFrame) : 0;
    lastFrame = now;
    if (clockRunning()) { G.timeMs += dt; el.time.textContent = fmtTime(G.timeMs); }
    const busy = animating(now);
    if (wasBusy && !busy) { afterAnim(); }
    wasBusy = busy;
    draw(now);
    if (running()) { raf = requestAnimationFrame(frame); }
  }
  function kick() {
    if (!raf && running()) { lastFrame = 0; raf = requestAnimationFrame(frame); }
    else if (!running()) { if (animating()) { finishAnim(); } draw(performance.now()); }
  }

  /* ------------------------------------------------------------ 界面同步 */
  function pips(target, on, total, extra) {
    target.innerHTML = '';
    if (total > 6) {
      target.textContent = on + '/' + total;
      total = 0;
    }
    for (let i = 0; i < total; i++) {
      const sp = document.createElement('span');
      sp.className = 'pg-pip' + (i < on ? ' is-on' : '');
      target.appendChild(sp);
    }
    for (let i = 0; i < (extra || 0); i++) {
      const sp = document.createElement('span');
      sp.className = 'pg-pip is-shield';
      target.appendChild(sp);
    }
  }

  function refreshAll() {
    const s = G.s;
    if (!s) { return; }
    const p = s.player;
    el.sector.textContent = pad(s.sector);
    pips(el.hp, p.hp, p.maxHp, p.shield);
    el.hp.setAttribute('aria-label', '生命 ' + p.hp + ' / ' + p.maxHp + (p.shield ? '，护盾 ' + p.shield : ''));
    el.hpBox.classList.toggle('is-alert', p.hp <= 1);
    const cost = E.pulseCost(s);
    pips(el.charge, p.charge, cost);
    el.charge.setAttribute('aria-label', '脉冲充能 ' + p.charge + ' / ' + cost);
    el.score.textContent = String(s.score);
    el.turn.textContent = pad(s.turn, 3);
    el.time.textContent = fmtTime(G.timeMs);
    el.pulse.disabled = !(s.phase === 'play' && p.charge >= cost);
    el.pulse.title = s.patches.widepulse ? '推开菱形 12 格内的敌人（空格）' : '推开周围八格的敌人（空格）';
    el.wait.title = s.openingMoves > 0 ? '提前结束首回合的连动（Z）' : '原地待机一回合（Z）';
    el.wait.disabled = s.phase !== 'play';
    el.status.textContent = s.phase === 'over' ? '信号中断 · 扇区 ' + pad(s.sector)
      : modeName(s.mode) + ' · ' + 'SECTOR ' + pad(s.sector) + ' · TURN ' + pad(s.turn, 3);
    el.status.classList.toggle('is-alert', s.phase === 'over' || p.hp <= 1);
    el.modes.querySelectorAll('.pg-mode').forEach(b => {
      b.classList.toggle('is-active', b.dataset.mode === s.mode);
      b.setAttribute('aria-pressed', String(b.dataset.mode === s.mode));
    });
    const map = E.MAPS[s.mode];
    el.timing.textContent = (s.sector === 10 ? '第 10 扇区不追加增援；' :
      '单个扇区超过 ' + map.overtime + ' 回合后开始呼叫超时增援（不计分）；') +
      '超过 ' + map.decay + ' 回合后每 ' + E.DECAY_EVERY + ' 回合扣 1 点生命。';
    renderPatches();
    renderLegend();
    renderLog();
    updateHint();
  }

  function patchEffect(s, key) {
    const count = s.patches[key];
    switch (key) {
      case 'hull': return '生命上限 +' + count + '（现为 ' + s.player.maxHp + '）';
      case 'slam': return '撞击伤害 +' + count + ' · 已用 ' + count + '/' + (2 + Math.floor((s.sector - 1) / 5)) + ' 次额度';
      case 'surge': return '脉冲伤到 3 个敌人可再行动 · ' + (s.surgeCooldown ? '再移动 ' + s.surgeCooldown + ' 格' : '就绪');
      case 'capacitor': return '脉冲所需充能 −' + count + '（现需 ' + E.pulseCost(s) + ' 点）';
      case 'starter': return '每扇区首回合多走 ' + count + ' 步（最多加 10 步）';
      case 'shield': return '每扇区挡 1 次伤害 · ' + (s.player.shield ? '可用' : '已消耗');
      default: return E.PATCHES[key].desc;
    }
  }

  function renderPatches() {
    const s = G.s;
    const owned = Object.keys(E.PATCHES).filter(k => s.patches[k] > 0 && k !== 'repair');
    el.patchList.innerHTML = '';
    el.patchCount.textContent = String(owned.reduce((a, k) => a + s.patches[k], 0));
    if (!owned.length) {
      const li = document.createElement('li');
      li.className = 'is-empty';
      li.textContent = '还没有补丁，清空扇区后三选一。';
      el.patchList.appendChild(li);
      return;
    }
    owned.forEach(k => {
      const li = document.createElement('li');
      li.innerHTML = '<span class="pg-patch-item-name"></span><span class="pg-patch-item-stack"></span>';
      li.firstChild.textContent = E.PATCHES[k].name;
      li.lastChild.textContent = s.patches[k] > 1 ? '×' + s.patches[k] : '';
      const effect = document.createElement('span');
      effect.className = 'pg-patch-item-effect';
      effect.textContent = patchEffect(s, k);
      li.appendChild(effect);
      el.patchList.appendChild(li);
    });
  }

  const GLYPHS = {
    boss: '<rect x="1" y="1" width="20" height="20" rx="2" fill="#383b40"/><path d="M11 3L19 11L11 19L3 11Z" fill="#9c4a3f" stroke="#fff"/><circle cx="11" cy="11" r="2" fill="#fff"/>',
    crawler: '<rect x="4" y="4" width="14" height="14" fill="#4a6b82"/><rect x="8" y="8" width="6" height="6" fill="#f5f2ed"/><rect x="10" y="10" width="2" height="2" fill="#4a6b82"/>',
    lancer: '<path d="M11 3 L19 18 L3 18 Z" fill="#4a6b82"/>',
    bomber: '<circle cx="11" cy="11" r="7.5" fill="#f5f2ed" stroke="#4a6b82" stroke-width="2.6"/><circle cx="11" cy="11" r="2.6" fill="#4a6b82"/>',
    brute: '<rect x="2" y="2" width="18" height="18" fill="#4a6b82"/><rect x="5.5" y="5.5" width="11" height="11" fill="none" stroke="#f5f2ed" stroke-width="1.6"/><rect x="5.5" y="10" width="11" height="2" fill="#f5f2ed"/>',
    diagonal: '<path d="M5 5L17 17M5 17L17 5" stroke="#4a6b82" stroke-width="3" stroke-linecap="round"/><rect x="10" y="10" width="2" height="2" fill="#f5f2ed"/>',
    hopmine: '<path d="M4 11H18M11 4V18" stroke="#4a6b82" stroke-width="3" stroke-linecap="round"/><rect x="10" y="10" width="2" height="2" fill="#f5f2ed"/>',
    blade: '<path d="M4 7H18M4 15H18" stroke="#4a6b82" stroke-width="3" stroke-linecap="round"/>'
  };
  const UNLOCK = E.ENEMY_UNLOCK;
  let legendSector = -1;
  function renderLegend() {
    const sector = G.s.sector;
    if (legendSector === sector) { return; }
    legendSector = sector;
    el.legend.innerHTML = '';
    Object.entries(E.ENEMIES).forEach(([k, info]) => {
      const li = document.createElement('li');
      const locked = sector < UNLOCK[k];
      li.className = locked ? 'is-locked' : '';
      li.innerHTML = '<svg viewBox="0 0 22 22" aria-hidden="true">' + GLYPHS[k] + '</svg><span class="pg-gl-name"></span><span class="pg-gl-en"></span><span class="pg-gl-note"></span>';
      li.querySelector('.pg-gl-name').textContent = info.name + (info.hp > 1 ? ' · ' + info.hp + ' 血' : '');
      li.querySelector('.pg-gl-en').textContent = locked ? '第 ' + UNLOCK[k] + ' 扇区起' : info.en;
      li.querySelector('.pg-gl-note').textContent = info.note;
      el.legend.appendChild(li);
    });
    const li = document.createElement('li');
    li.innerHTML = '<svg viewBox="0 0 22 22" aria-hidden="true"><path d="M3 3 L8 3 M3 3 L3 8 M19 3 L14 3 M19 3 L19 8 M3 19 L8 19 M3 19 L3 14 M19 19 L14 19 M19 19 L19 14" stroke="#7060a8" stroke-width="2" fill="none"/><text x="11" y="15" font-size="9" text-anchor="middle" fill="#7060a8" font-family="monospace">2</text></svg><span class="pg-gl-name">入侵点</span><span class="pg-gl-en">SPAWN</span><span class="pg-gl-note">数字是几回合后出现；到时站在上面可以直接压制 +15</span>';
    el.legend.appendChild(li);
  }

  function renderLog() {
    el.log.innerHTML = '';
    G.logs.slice(0, 9).forEach(item => {
      const li = document.createElement('li');
      li.innerHTML = '<span class="pg-log-turn"></span><span></span>';
      li.firstChild.textContent = 'T' + pad(item.turn, 3);
      li.lastChild.textContent = item.text;
      if (item.level) { li.lastChild.className = 'is-' + item.level; }
      el.log.appendChild(li);
    });
  }

  const DEFAULT_HINT = '点击任意方向走一格，正对角不动 · WASD / 方向键移动 · 空格脉冲 · Z 待机';
  const TOUCH_HINT = '点击或滑动走一格，正对角不动 · 撞向敌人就是推击';
  let flashUntil = 0;
  function setHint(text, level) {
    const s = G.s;
    const opening = s && s.phase === 'play' && s.openingMoves > 0;
    el.hint.textContent = opening ? '首回合可再走 ' + (s.openingMoves + 1) + ' 步 · ' + text : text;
    el.hint.classList.toggle('is-alert', level === 'alert');
    el.hint.classList.toggle('is-good', level === 'good');
  }
  function flashHint(text, alert) {
    flashUntil = performance.now() + 1600;
    setHint(text, alert ? 'alert' : '');
    setTimeout(() => { if (performance.now() >= flashUntil) { updateHint(); } }, 1650);
  }
  function updateHint() {
    if (performance.now() < flashUntil) { return; }
    const s = G.s;
    if (!s) { return; }
    if (s.phase === 'choose') { setHint('选一个补丁继续：点卡片，或按 1 / 2 / 3', 'good'); return; }
    if (s.phase === 'over') { setHint('信号中断。点「新一局」重新开始'); return; }
    const h = G.hover;
    if (h && !animating()) {
      const d = h.action ? describeAction(h.action) : h.tile ? describeTile(h.tile.c, h.tile.r) : null;
      if (d) { setHint(d.text, d.level); return; }
    }
    if (s.exit) { setHint('扇区已清空，走进金色出口进入下一个扇区', 'good'); return; }
    if (s.sectorTurn >= E.MAPS[s.mode].decay) {
      const left = E.DECAY_EVERY - ((s.sectorTurn - E.MAPS[s.mode].decay) % E.DECAY_EVERY);
      setHint('信号正在衰减：再过 ' + left + ' 回合扣 1 点生命，尽快清空扇区', 'alert');
      return;
    }
    if (s.sector !== 10 && s.sectorTurn > E.MAPS[s.mode].overtime) { setHint('拖太久了：超时增援不断出现且不计分，超过 ' + E.MAPS[s.mode].decay + ' 回合后信号衰减', 'alert'); return; }
    const threat = E.threatTiles(s).some(t => t.c === s.player.c && t.r === s.player.r);
    if (threat) { setHint('你脚下这一格下回合会挨打：移开，或者推开打你的那个', 'alert'); return; }
    if (s.openingMoves > 0) { setHint('敌人等你走完才动，待机可提前结束连动'); return; }
    if (s.log.length >= 490000) { setHint('已操作 ' + s.log.length + ' 步，超过 50 万步后仅能本地回放。', 'alert'); return; }
    setHint(s.patches.diagonal ? '八向移动 · 可点击或滑向斜角，也可按 7 / 9 / 1 / 3 斜走' : matchMedia('(pointer: coarse)').matches ? TOUCH_HINT : DEFAULT_HINT);
  }

  /* ------------------------------------------------------------ 补丁三选一 */
  function showChoice() {
    const s = G.s;
    el.choiceEyebrow.textContent = 'SECTOR ' + pad(s.sector) + ' CLEARED';
    el.choiceTitle.textContent = '扇区 ' + pad(s.sector) + ' 完成 · 选择一个补丁';
    el.choiceList.innerHTML = '';
    s.offer.forEach((key, i) => {
      const info = E.PATCHES[key];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pg-patch';
      b.innerHTML = '<span class="pg-patch-key"></span><span class="pg-patch-name"></span><span class="pg-patch-desc"></span><span class="pg-patch-stack"></span>';
      b.querySelector('.pg-patch-key').textContent = '[' + (i + 1) + ']';
      b.querySelector('.pg-patch-name').textContent = info.name;
      b.querySelector('.pg-patch-desc').textContent = info.desc;
      const have = s.patches[key];
      b.querySelector('.pg-patch-stack').textContent = key === 'slam' ? '已选 ' + have + ' / ' + E.slamLimit(s) + ' 次' : key === 'repair' ? '当前 ' + s.player.hp + ' / ' + s.player.maxHp : have ? '已装 ×' + have : '';
      b.addEventListener('click', () => pick(i));
      el.choiceList.appendChild(b);
    });
    el.choice.hidden = false;
    if (G.active) { const first = el.choiceList.querySelector('button'); if (first) { first.focus({ preventScroll: true }); } }
  }

  function pick(i) {
    if (!E.legal(G.s, String(i)) || G.s.phase !== 'choose') { return; }
    if (animating()) { finishAnim(); }
    el.choice.hidden = true;
    act(String(i));
    el.canvas.focus({ preventScroll: true });
  }

  /* ------------------------------------------------------------ 结算 */
  function bestRecord() {
    try { return JSON.parse(store.get(KEYS.best + ':' + G.mode)) || null; } catch { return null; }
  }

  function showResult() {
    if (G.s.phase !== 'over') { return; }
    const s = G.s;
    const best = bestRecord();
    const isBest = !best || s.score > best.score;
    if (isBest) { store.set(KEYS.best + ':' + G.mode, JSON.stringify({ score: s.score, sector: s.sector, at: Date.now() })); }
    el.resultEyebrow.textContent = 'SIGNAL LOST · ' + modeName(s.mode);
    el.resultTitle.textContent = '巡检中断';
    el.resultSub.textContent = '在第 ' + s.sector + ' 扇区失去信号。' + (isBest && s.score > 0 ? '这是这台设备上的最好成绩。' : best ? '这台设备的最好成绩是 ' + best.score + ' 分。' : '');
    const stats = [
      ['分数', s.score, true], ['扇区', s.sector], ['击毁', s.kills + (s.chainKills ? '（借刀 ' + s.chainKills + '）' : '')],
      ['回合', s.turn], ['用时', fmtTime(G.timeMs)], ['补丁', Object.keys(s.patches).reduce((a, k) => a + s.patches[k], 0)]
    ];
    el.resultStats.innerHTML = '';
    stats.forEach(([k, v, gold]) => {
      const d = document.createElement('div');
      d.innerHTML = '<span class="pg-result-k"></span><span class="pg-result-v"></span>';
      d.firstChild.textContent = k;
      d.lastChild.textContent = String(v);
      if (gold) { d.lastChild.classList.add('is-gold'); }
      el.resultStats.appendChild(d);
    });
    const tooLong = s.log.length > 500000;
    el.save.hidden = G.saved || s.score <= 0 || tooLong;
    // 片段不会随请求上传，未上榜的对局也能在新标签页观看。
    $('pgWatch').href = 'purge.html?replay=local#' + new URLSearchParams({
      rules: s.rules, mode: s.mode, seed: s.seed, actions: s.log
    });
    el.saveBtn.disabled = false;
    el.saveStatus.textContent = tooLong ? '超过 50 万步，不能提交榜单。可在这里回放本局。' : G.saved ? '成绩已保存。' : s.score <= 0 ? '没拿到分数，这局不上榜。' : '';
    if (!el.saveName.value) { el.saveName.value = store.get(KEYS.name) || ''; }
    el.result.hidden = false;
    if (G.active) { (el.save.hidden ? el.restart : el.saveName).focus({ preventScroll: true }); }
  }

  function hideResult() { el.result.hidden = true; }

  async function saveScore(event) {
    event.preventDefault();
    const s = G.s;
    if (G.saved || G.saving || s.phase !== 'over' || s.score <= 0 || s.log.length > 500000) { return; }
    const name = el.saveName.value.trim() || '匿名玩家';
    store.set(KEYS.name, name);
    const run = G.submissionId;
    G.saving = true;
    el.saveBtn.disabled = true;
    el.saveStatus.textContent = s.log.length > 20000 ? '正在重放校验长局，请稍候…' : '正在保存…';
    try {
      const response = await fetch(API + '?action=pg_score&history=1', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({
          name, submissionId: run, rules: s.rules, mode: s.mode, seed: s.seed, actions: s.log,
          score: s.score, sector: s.sector, kills: s.kills, turns: s.turn, timeMs: Math.round(G.timeMs)
        })
      });
      const data = await response.json();
      if (!response.ok || !data.ok) { throw new Error(data.error || '保存失败'); }
      if (Array.isArray(data.data)) { G.scores = data.data; G.scoresFailed = false; $('pgVersion').value = E.RULES; renderBoard(); }
      if (run !== G.submissionId) { return; }
      G.saved = true;
      el.save.hidden = true;
      el.saveStatus.textContent = '成绩已保存，本局不能重复保存。';
    } catch (error) {
      if (run !== G.submissionId) { return; }
      el.saveStatus.textContent = error instanceof SyntaxError || error instanceof TypeError ? '记录服务暂时连不上，稍后再试。' : (error.message || '保存失败，稍后再试。');
      el.saveBtn.disabled = false;
    } finally {
      G.saving = false;
    }
  }

  /* ------------------------------------------------------------ 记录榜 */
  async function loadScores() {
    el.boardState.textContent = '正在读取记录…';
    try {
      const response = await fetch(API + '?action=pg_scores&history=1', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json();
      if (!response.ok || !data.ok) { throw new Error(); }
      G.scores = Array.isArray(data.data) ? data.data : [];
      G.scoresFailed = false;
    } catch {
      G.scores = [];
      G.scoresFailed = true;
    }
    renderBoard();
  }

  function renderBoard() {
    const tab = G.boardTab;
    const label = modeName(G.mode);
    const versions = $('pgVersion');
    const available = new Set([E.RULES, ...G.scores.map(row => row.rules)]);
    const selected = available.has(versions.value) ? versions.value : E.RULES;
    versions.replaceChildren(...Array.from(available, v => new Option(v === E.RULES ? v : v + ' 历史', v)));
    versions.value = selected;
    let rows = G.scores.filter(row => row.mode === G.mode && row.rules === selected);
    $('pgClassic').hidden = G.mode !== 'small' || selected !== E.RULES ||
      !G.scores.some(row => row.id === '21e07faae4d0' && row.hasReplay);
    el.boardRule.textContent = label + (tab === 'latest' ? ' · 按保存时间倒序' : ' · 分数 → 扇区 → 回合数（越少越好）');
    if (tab === 'latest') { rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)); }
    else { rows.sort((a, b) => (b.score - a.score) || (b.sector - a.sector) || (a.turns - b.turns) || (a.timeMs - b.timeMs)); }
    rows = rows.slice(0, 20);
    el.boardList.innerHTML = '';
    if (G.scoresFailed) {
      const best = bestRecord();
      el.boardState.textContent = '记录读取失败，稍后再试。' + (best ? '这台设备的最好成绩：' + best.score + ' 分，第 ' + best.sector + ' 扇区。' : '');
      return;
    }
    if (!rows.length) {
      el.boardState.textContent = label + '暂无记录。';
      return;
    }
    el.boardState.textContent = '';
    rows.forEach((row, i) => {
      const li = document.createElement('li');
      li.className = 'pg-board-row' + (tab !== 'latest' && i === 0 ? ' is-first' : '');
      li.innerHTML = '<span class="pg-board-rank"></span><span class="pg-board-name"></span><span class="pg-board-sector"></span><span class="pg-board-score"></span>';
      li.children[0].textContent = tab === 'latest' ? '·' : String(i + 1);
      li.children[1].textContent = row.name || '匿名玩家';
      li.children[2].textContent = '扇区 ' + (row.sector || 1);
      li.children[3].textContent = String(row.score || 0);
      const watch = document.createElement(row.hasReplay ? 'a' : 'span');
      watch.className = 'pg-watch';
      watch.textContent = row.hasReplay ? '回放' : '无回放';
      if (row.hasReplay) {
        watch.href = 'purge.html?replay=' + encodeURIComponent(row.id);
        watch.target = '_blank';
        watch.rel = 'noopener';
        watch.setAttribute('aria-label', '查看' + li.children[1].textContent + '的回放（新标签页）');
      }
      li.appendChild(watch);
      if (row.createdAt) { li.title = '保存时间：' + new Date(row.createdAt * 1000).toLocaleString('zh-CN', { hour12: false }); }
      el.boardList.appendChild(li);
    });
  }

  /* ------------------------------------------------------------ 只读回放 */
  async function openReplay(id) {
    html.classList.add('pg-replay');
    document.title = '清障协议 · 对局回放';
    document.querySelector('.term-brand').textContent = '清障协议 · 对局回放';
    const message = $('pgReplayMessage');
    message.hidden = false;
    el.status.textContent = '对局回放';
    el.canvas.removeAttribute('tabindex');
    try {
      const record = window.PurgeReplay;
      if (record.rules !== E.RULES) {
        message.textContent = '回放与当前游戏规则版本不一致，无法播放。';
        return;
      }
      await startReplay(record, id !== 'local');
    } catch (error) {
      message.hidden = false;
      message.textContent = error instanceof TypeError || error instanceof SyntaxError
        ? '回放读取失败，请刷新重试。' : '操作记录不完整或与成绩不符，无法播放。';
    }
  }

  async function startReplay(record, ranked) {
    const { actions, seed, mode } = record;
    if (!['small', 'large'].includes(mode) || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff ||
        typeof actions !== 'string' || !/^[urdlpw0123579]+$/.test(actions) || (ranked && actions.length > 500000)) { throw new Error(); }
    const play = $('pgPlay'), prev = $('pgPrev'), next = $('pgNext'), seek = $('pgSeek'), speed = $('pgSpeed');
    const labels = { '7':'↖ 左上', '9':'↗ 右上', '5':'↙ 左下', '3':'↘ 右下', u: '↑ 向上', r: '→ 向右', d: '↓ 向下', l: '← 向左', p: '脉冲', w: '待机' };
    const steps = ['开局'];
    const sectors = [0];
    const snapshots = [];
    const stride = Math.max(128, Math.ceil(actions.length / 1024));
    let position = 0;
    let playing = false, time = 0, due = 1000, last = null;

    function advance(animate) {
      const action = actions[position++];
      G.s.log = ""; // 快照与动画只需要当前局面，操作串由播放器单独持有
      const before = animate ? E.clone(G.s) : { enemies: G.s.enemies.slice(), spawns: G.s.spawns.slice() };
      const result = E.act(G.s, action);
      if (!result.ok) { throw new Error(); }
      describeTurn(before, result.events);
      if (animate) {
        schedule(before, result.events, time);
        due = Math.max(view.end + 320, time + (G.s.phase === 'choose' || !labels[action] ? 1800 : 1000));
      }
      return result.events;
    }

    // 预演时保存稀疏快照和战报。操作步数包含连动与选补丁，不能用回合数代替。
    G.mode = mode;
    G.s = E.create(seed, { mode });
    sectorLog();
    let sliceStart = performance.now();
    for (let i = 0; i < actions.length; i++) {
      if (i % 256 === 0 && performance.now() - sliceStart > 40) {
        $('pgReplayMessage').textContent = '正在还原 ' + E.RULES + ' 对局 · ' + Math.floor(100 * i / actions.length) + '%';
        await new Promise(resolve => setTimeout(resolve, 0));
        sliceStart = performance.now();
      }
      if (i % stride === 0) { snapshots.push({ state: E.clone(G.s), logs: G.logs.slice() }); }
      const patch = advance(false).find(e => e.t === 'patch');
      if (patch) { sectors.push(i + 1); }
      steps.push(patch ? '安装 · ' + E.PATCHES[patch.key].name : labels[actions[i]]);
    }
    const summary = E.summary(G.s);
    if (!summary.over || (ranked && ['score', 'sector', 'turns', 'kills'].some(k => record[k] !== summary[k]))) {
      throw new Error();
    }

    function refreshPlayer() {
      const i = position;
      const ended = i === actions.length;
      play.textContent = ended ? '重播' : playing ? '暂停' : '播放';
      prev.disabled = i === 0;
      next.disabled = ended;
      seek.value = i;
      if (document.activeElement !== destination) { destination.value = G.s.sector; }
      $('pgProgress').textContent = i + ' / ' + actions.length + ' 步';
      $('pgReplayAction').textContent = steps[i] + (ended ? ' · 回放结束' : G.s.phase === 'choose' ? ' · 扇区清空' : '');
      refreshAll();
    }

    function jump(index, autoplay = false) {
      const checkpoint = Math.floor(Math.min(index, actions.length - 1) / stride);
      const snap = snapshots[checkpoint];
      G.s = E.clone(snap.state);
      G.logs = snap.logs.slice();
      position = checkpoint * stride;
      while (position < index) { advance(false); }
      playing = autoplay;
      last = null;
      view.fade = null;
      syncView();
      due = time + 1000;
      refreshPlayer();
      draw(time);
      if (playing && !raf) { raf = requestAnimationFrame(tick); }
    }

    // 动画和操作共用回放时钟，暂停和切换标签页时不推进。
    function tick(now) {
      raf = 0;
      if (!playing || document.hidden) { return; }
      time += last === null ? 0 : Math.min(100, now - last) * Number(speed.value);
      last = now;
      if (view.end && !animating(time)) { syncView(); }
      if (G.s.phase === 'over' && !animating(time)) { playing = false; }
      if (playing && time >= due) { advance(true); refreshPlayer(); }
      draw(time);
      if (playing) { raf = requestAnimationFrame(tick); }
    }

    $('pgReplayTitle').textContent = record.name + ' · ' + E.RULES + ' · ' + modeName(mode) + ' · ' + summary.score + ' 分';
    $('pgReplayMessage').hidden = true;
    $('pgPlayer').hidden = false;
    seek.max = actions.length;
    const jumpForm = $('pgJump'), destination = $('pgDestination');
    jumpForm.hidden = sectors.length < 2;
    destination.max = sectors.length;
    destination.title = '输入 1 到 ' + sectors.length + ' 之间的扇区编号';
    destination.addEventListener('focus', () => {
      if (playing && G.s.phase !== 'over') { play.click(); }
      destination.select();
    });
    jumpForm.addEventListener('submit', event => {
      event.preventDefault();
      destination.blur();
      jump(sectors[destination.valueAsNumber - 1]);
    });
    play.addEventListener('click', () => {
      if (G.s.phase === 'over') { jump(0, true); return; }
      playing = !playing;
      last = null;
      refreshPlayer();
      if (playing && !raf) { raf = requestAnimationFrame(tick); }
    });
    prev.addEventListener('click', () => jump(position - 1));
    next.addEventListener('click', () => jump(position + 1));
    seek.addEventListener('input', () => jump(Number(seek.value)));
    document.addEventListener('visibilitychange', () => {
      last = null;
      if (playing && !document.hidden && !raf) { raf = requestAnimationFrame(tick); }
    });
    window.addEventListener('resize', () => layout(time));
    const requested = Number(new URLSearchParams(location.search).get('sector') || record.startSector);
    if (Number.isInteger(requested) && sectors[requested - 1] !== undefined) { jump(sectors[requested - 1]); }
    else { jump(0, true); }
    layout(time);
  }

  // 回放不绑定游戏输入、续局存档、结算或提交事件。
  const replayId = new URLSearchParams(location.search).get('replay');
  if (window.PurgeReplay || replayId !== null) { openReplay(replayId); return; }

  /* ------------------------------------------------------------ 输入 */
  const DIAGONAL_KEYS = { '7':'7', '9':'9', '1':'5', '3':'3' };
  const KEYMAP = {
    ArrowUp: 'u', ArrowRight: 'r', ArrowDown: 'd', ArrowLeft: 'l', w: 'u', d: 'r', s: 'd', a: 'l',
    ' ': 'p', e: 'p', q: 'p', z: 'w', x: 'w', '.': 'w'
  };

  document.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) { return; }
    const tag = event.target && event.target.closest ? event.target.closest('input,textarea,select') : null;
    if (event.key === 'Escape') {
      if (!el.confirm.hidden) { el.confirm.hidden = true; event.preventDefault(); return; }
      if (!el.result.hidden) { hideResult(); event.preventDefault(); return; }
      if (embedded) {
        event.preventDefault();
        window.parent.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
      return;
    }
    if (tag || !el.result.hidden || !el.confirm.hidden || !G.s) { return; }
    if (G.s.phase === 'choose') {
      if (['1', '2', '3'].includes(event.key)) { event.preventDefault(); pick(Number(event.key) - 1); }
      return;
    }
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const action = KEYMAP[key] || (G.s.patches.diagonal && DIAGONAL_KEYS[key]);
    if (!action) { return; }
    if (event.target.closest && event.target.closest('button') && (key === ' ' || key === 'Enter')) { return; }
    event.preventDefault();
    if (event.repeat && animating()) { return; }
    act(action);
  });

  function tileAt(event) {
    const rect = el.canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) * boardW / rect.width - padPx;
    const y = (event.clientY - rect.top) * boardH / rect.height - padPx;
    const c = Math.floor(x / cell), r = Math.floor(y / cell);
    return c >= 0 && r >= 0 && c < G.s.cols && r < G.s.rows ? { c, r, x, y } : null;
  }
  function dominant(dx, dy) {
    if (G.s.patches.diagonal && Math.min(Math.abs(dx), Math.abs(dy)) >= .5 * Math.max(Math.abs(dx), Math.abs(dy))) {
      return dy < 0 ? (dx < 0 ? '7' : '9') : (dx < 0 ? '5' : '3');
    }
    // 浏览器可能将点击位置取整到 CSS 像素，两轴合计最多相差一个像素。
    if (Math.abs(Math.abs(dx) - Math.abs(dy)) <= 1) { return null; }
    if (Math.abs(dx) > Math.abs(dy)) { return dx > 0 ? 'r' : 'l'; }
    return dy > 0 ? 'd' : 'u';
  }
  function dirTo(t) {
    const p = G.s.player;
    if (t.c === p.c && t.r === p.r) { return null; }
    if (G.s.patches.diagonal) { return dominant(t.c - p.c, t.r - p.r); }
    return dominant(t.x - (p.c + 0.5) * cell, t.y - (p.r + 0.5) * cell);
  }

  let down = null;
  el.canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || !tileAt(event)) { return; }
    down = { x: event.clientX, y: event.clientY, id: event.pointerId };
    try { el.canvas.setPointerCapture(event.pointerId); } catch {}
  });
  el.canvas.addEventListener('pointerup', event => {
    if (!down || down.id !== event.pointerId || !G.s) { return; }
    const dx = event.clientX - down.x, dy = event.clientY - down.y;
    down = null;
    if (G.s.phase !== 'play') { return; }
    if (Math.hypot(dx, dy) > 26) {
      const swipe = dominant(dx, dy);
      if (swipe) { act(swipe); }
      return;
    }
    const t = tileAt(event);
    if (!t) { return; }
    const dir = dirTo(t);
    if (dir) { act(dir); return; }
    const info = describeTile(t.c, t.r);
    if (t.c === G.s.player.c && t.r === G.s.player.r) { flashHint('这是你。点击其他方向走一格；原地不动用「待机」'); }
    else { flashHint(info ? info.text : '正对角不移动，请稍偏向想走的方向'); }
  });
  el.canvas.addEventListener('pointercancel', () => { down = null; });
  el.canvas.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || !G.s || G.s.phase !== 'play') { return; }
    const t = tileAt(event);
    const dir = t ? dirTo(t) : null;
    const next = dir ? { action: dir } : t ? { tile: { c: t.c, r: t.r } } : null;
    const same = JSON.stringify(next) === JSON.stringify(G.hover);
    if (!same) { G.hover = next; updateHint(); kick(); }
  });
  el.canvas.addEventListener('pointerleave', () => { if (G.hover) { G.hover = null; updateHint(); kick(); } });

  [[el.pulse, 'p'], [el.wait, 'w']].forEach(([btn, action]) => {
    btn.addEventListener('click', () => { act(action); el.canvas.focus({ preventScroll: true }); });
    btn.addEventListener('pointerenter', () => { if (G.s && G.s.phase === 'play') { G.hover = { action }; updateHint(); kick(); } });
    btn.addEventListener('pointerleave', () => { G.hover = null; updateHint(); kick(); });
  });
  el.newGame.addEventListener('click', () => askNew(G.mode));
  el.modes.addEventListener('click', event => {
    const b = event.target.closest('.pg-mode');
    if (!b) { return; }
    const mode = b.dataset.mode;
    if (mode === G.mode && inProgress()) { return; }
    askNew(mode);
  });
  el.confirmYes.addEventListener('click', () => { el.confirm.hidden = true; newRun(G.pendingMode || G.mode); el.canvas.focus({ preventScroll: true }); });
  el.confirmNo.addEventListener('click', () => { el.confirm.hidden = true; el.canvas.focus({ preventScroll: true }); });
  el.restart.addEventListener('click', () => { newRun(G.mode); el.canvas.focus({ preventScroll: true }); });
  el.resultClose.addEventListener('click', () => { hideResult(); el.canvas.focus({ preventScroll: true }); });
  el.save.addEventListener('submit', saveScore);
  function syncTabs() {
    el.boardTabs.forEach(t => {
      const on = t.dataset.tab === G.boardTab;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', String(on));
    });
  }
  $('pgVersion').addEventListener('change', renderBoard);
  el.boardTabs.forEach(t => t.addEventListener('click', () => { G.boardTab = t.dataset.tab; syncTabs(); renderBoard(); }));

  let resizeTimer = 0;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(layout, 80); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { persist(); }
    kick();
  });
  window.addEventListener('pagehide', persist);

  /* ------------------------------------------------------------ GAME OS 桥接 */
  if (embedded) {
    let resolveReady;
    const ready = new Promise(resolve => { resolveReady = resolve; });
    const surface = () => el.stage;
    const centerOffset = () => {
      const rect = el.canvas.getBoundingClientRect();
      return { rect, y: (innerHeight - rect.height) / 2 - rect.y };
    };
    function setActive(value) {
      G.active = value;
      html.classList.toggle('pg-preview', !value);
      document.body.inert = !value;
      if (!value) { G.hover = null; }
      if (value) {
        setTimeout(() => {
          if (!G.active) { return; }
          revealBoard();
          const target = el.choice.hidden ? el.canvas : el.choiceList.querySelector('button');
          if (target) { target.focus({ preventScroll: true }); }
        }, 60);
      }
      kick();
    }
    window.GameOSModule = {
      ready,
      surface,
      setActive,
      previewPose() {
        window.scrollTo(0, 0);
        const s = surface();
        s.style.transform = 'none';
        layout();
        // 棋盘竖直居中在 iframe 视口里，外层的卡带窗口再从中间裁一块
        s.style.transform = 'translateY(' + centerOffset().y + 'px)';
        return s.style.transform;
      },
      unfold() { html.classList.remove('pg-preview'); },
      ejectPose() {
        const offset = window.scrollY;
        const s = surface();
        window.scrollTo(0, 0);
        s.style.transform = 'none';
        const { rect, y } = centerOffset();
        const bounds = { x: rect.x, y: rect.y + y, width: rect.width, height: rect.height };
        s.style.transform = 'translateY(' + (-offset) + 'px)';
        return { from: s.style.transform, to: 'translateY(' + y + 'px)', bounds };
      },
      bounds() {
        const rect = el.canvas.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      }
    };
    const onReady = () => {
      layout();
      setActive(false);
      resolveReady();
    };
    if (document.readyState === 'complete') { onReady(); }
    else { window.addEventListener('load', onReady, { once: true }); }
  }

  /* ------------------------------------------------------------ 启动 */
  readColors();
  if (!restore()) { newRun('small'); }
  syncView();
  layout();
  refreshAll();
  if (G.s.phase === 'choose') { showChoice(); }
  if (!embedded) { window.addEventListener('load', revealBoard, { once: true }); }
  loadScores();
  kick();
  window.PG_DEBUG = { state: () => G.s, act, view };
})();
