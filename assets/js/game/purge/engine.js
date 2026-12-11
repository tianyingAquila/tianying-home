/* 清障协议（PURGE PROTOCOL）规则引擎
   ------------------------------------------------------------------------
   纯逻辑、无 DOM、完全确定：同一个种子 + 同一串操作，永远得到同一个结果。
   浏览器里挂在 window.PurgeEngine；Node 里 require() 即可，后台可以拿它
   重放玩家提交的操作串来核对分数（见 tools/verify_purge.js）。

   操作串：每回合一个字符
     u r d l  向上/右/下/左移动；撞到敌人就是推击
     p        脉冲（推开周围八格）
     w        待机
     0 1 2    扇区清空后三选一补丁
   规则改动会让旧操作串重放出不同结果，所以改规则必须升 RULES。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) { module.exports = api; }
  else { root.PurgeEngine = api; }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var RULES = "p1.0";
  var N = 7;
  var FLOOR = 0, WALL = 1, PIT = 2;
  var DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  var DIR_KEYS = "urdl";
  var RING = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

  var ENEMIES = {
    crawler: { name: "爬虫", en: "CRAWLER", hp: 1, note: "追着你走，贴身后锁定你脚下这一格" },
    lancer: { name: "射线", en: "LANCER", hp: 1, note: "同一行列且无墙阻隔时发射贯穿射线，之后充能一回合" },
    bomber: { name: "炸弹", en: "BOMBER", hp: 1, note: "靠近后引爆周围 3×3；被打爆也会立刻炸开" },
    brute: { name: "重装", en: "BRUTE", hp: 3, note: "推不动，撞一次掉一格血；横扫三格，每动一次歇一回合" }
  };

  var PATCHES = {
    hull: { name: "加固外壳", desc: "生命上限 +1，并回复 1 点", max: 99 },
    repair: { name: "应急修复", desc: "立即回满生命", max: 99 },
    slam: { name: "重击模块", desc: "推击撞墙、撞敌时伤害 +1", max: 2 },
    capacitor: { name: "脉冲电容", desc: "脉冲所需充能 -1", max: 2 },
    shock: { name: "震荡线圈", desc: "脉冲先对周围敌人造成 1 伤害再推开", max: 1 },
    shield: { name: "相位护盾", desc: "每个扇区开始时获得一层护盾，挡下一次伤害", max: 1 },
    recycle: { name: "回收协议", desc: "借刀击杀（敌人误伤、连锁爆炸）额外 +1 充能", max: 1 }
  };
  var PATCH_ORDER = ["hull", "repair", "slam", "capacitor", "shock", "shield", "recycle"];

  /* ------------------------------------------------------------ 随机数 */

  function nextRand(s) {
    s.rng = (s.rng + 0x6D2B79F5) >>> 0;
    var t = s.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function randInt(s, n) { return Math.floor(nextRand(s) * n); }

  function hashString(str) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  }
  /* 每日挑战：所有人同一天拿到同一个种子。date 用 YYYY-MM-DD（北京时间）。 */
  function dailySeed(date) { return hashString("purge-daily:" + date); }

  /* ------------------------------------------------------------ 工具 */

  function inside(c, r) { return c >= 0 && r >= 0 && c < N && r < N; }
  function idx(c, r) { return r * N + c; }
  function tile(s, c, r) { return inside(c, r) ? s.tiles[idx(c, r)] : WALL; }
  function enemyAt(s, c, r) {
    for (var i = 0; i < s.enemies.length; i++) { var e = s.enemies[i]; if (e.c === c && e.r === r && e.hp > 0) { return e; } }
    return null;
  }
  function playerAt(s, c, r) { return s.player.c === c && s.player.r === r; }
  function occupied(s, c, r) { return playerAt(s, c, r) || !!enemyAt(s, c, r); }
  function walkable(s, c, r) { return tile(s, c, r) === FLOOR && !occupied(s, c, r); }
  function manhattan(a, b, c, d) { return Math.abs(a - c) + Math.abs(b - d); }
  function chebyshev(a, b, c, d) { return Math.max(Math.abs(a - c), Math.abs(b - d)); }
  function pulseCost(s) { return Math.max(1, 3 - s.patches.capacitor); }
  function slamDamage(s) { return 1 + s.patches.slam; }
  function clone(s) { return JSON.parse(JSON.stringify(s)); }

  /* 地形距离场：只看墙和断层，不看单位，用来给敌人找路 */
  function distanceField(s, tc, tr) {
    var dist = new Array(N * N).fill(-1);
    var q = [[tc, tr]];
    dist[idx(tc, tr)] = 0;
    for (var h = 0; h < q.length; h++) {
      var c = q[h][0], r = q[h][1];
      for (var d = 0; d < 4; d++) {
        var nc = c + DIRS[d][0], nr = r + DIRS[d][1];
        if (!inside(nc, nr) || tile(s, nc, nr) !== FLOOR || dist[idx(nc, nr)] >= 0) { continue; }
        dist[idx(nc, nr)] = dist[idx(c, r)] + 1;
        q.push([nc, nr]);
      }
    }
    return dist;
  }

  /* ------------------------------------------------------------ 扇区生成 */

  function floorCells(s) {
    var out = [];
    for (var r = 0; r < N; r++) { for (var c = 0; c < N; c++) { if (s.tiles[idx(c, r)] === FLOOR) { out.push([c, r]); } } }
    return out;
  }

  function buildTerrain(s) {
    var p = s.player;
    for (var attempt = 0; attempt < 40; attempt++) {
      s.tiles = new Array(N * N).fill(FLOOR);
      var walls = 3 + randInt(s, 4);
      var pits = s.sector >= 2 ? 1 + randInt(s, s.sector >= 5 ? 3 : 2) : 0;
      var place = function (kind, count) {
        for (var k = 0, guard = 0; k < count && guard < 200; guard++) {
          var c = randInt(s, N), r = randInt(s, N);
          if (chebyshev(c, r, p.c, p.r) <= 1 || s.tiles[idx(c, r)] !== FLOOR) { continue; }
          s.tiles[idx(c, r)] = kind; k++;
        }
      };
      place(WALL, walls);
      place(PIT, pits);
      var dist = distanceField(s, p.c, p.r);
      var ok = floorCells(s).every(function (f) { return dist[idx(f[0], f[1])] >= 0; });
      if (ok) { return; }
    }
    s.tiles = new Array(N * N).fill(FLOOR);
  }

  function pickEnemyType(s) {
    var pool = [["crawler", 5]];
    if (s.sector >= 2) { pool.push(["lancer", 3 + Math.floor(s.sector / 4)]); }
    if (s.sector >= 3) { pool.push(["bomber", 2 + Math.floor(s.sector / 5)]); }
    if (s.sector >= 4) { pool.push(["brute", 2 + Math.floor(s.sector / 6)]); }
    var total = pool.reduce(function (a, b) { return a + b[1]; }, 0);
    var roll = randInt(s, total);
    for (var i = 0; i < pool.length; i++) { roll -= pool[i][1]; if (roll < 0) { return pool[i][0]; } }
    return "crawler";
  }

  function makeEnemy(s, type, c, r) {
    /* 越往深处越硬：第 4 扇区起出现精英（+1 血），第 9、17…扇区起全体再 +1 */
    var elite = s.sector >= 4 && nextRand(s) < Math.min(0.7, (s.sector - 3) * 0.12);
    var bonus = Math.floor((s.sector - 1) / 8) + (elite ? 1 : 0);
    var e = { id: s.nextId++, type: type, c: c, r: r, hp: ENEMIES[type].hp + bonus, elite: elite,
      intent: { k: "idle" }, rest: 0, armed: false, displaced: false };
    e.maxHp = e.hp;
    return e;
  }

  function freeSpot(s, minDist) {
    var cells = floorCells(s).filter(function (f) {
      return !occupied(s, f[0], f[1]) && manhattan(f[0], f[1], s.player.c, s.player.r) >= minDist &&
        !s.spawns.some(function (m) { return m.c === f[0] && m.r === f[1]; }) &&
        !(s.exit && s.exit.c === f[0] && s.exit.r === f[1]);
    });
    if (!cells.length) { return null; }
    return cells[randInt(s, cells.length)];
  }

  var OVERTIME = 30, DECAY = 60, DECAY_EVERY = 5;
  function spawnInterval(s) { return Math.max(2, 4 - Math.floor(s.sector / 5)); }

  function startSector(s) {
    s.exit = null;
    s.enemies = [];
    s.spawns = [];
    s.sectorTurn = 0;
    buildTerrain(s);
    var initial = Math.min(7, 2 + Math.floor(s.sector * 0.6));
    s.quota = Math.min(8, 1 + Math.floor(s.sector / 2));
    s.spawnTimer = spawnInterval(s) - 1;
    for (var i = 0; i < initial; i++) {
      var spot = freeSpot(s, 3) || freeSpot(s, 2);
      if (!spot) { break; }
      s.enemies.push(makeEnemy(s, pickEnemyType(s), spot[0], spot[1]));
    }
    if (s.patches.shield) { s.player.shield = 1; }
    planAll(s);
  }

  function create(seed, opts) {
    opts = opts || {};
    var s = {
      rules: RULES, seed: seed >>> 0, rng: seed >>> 0, mode: opts.mode || "free", date: opts.date || "",
      sector: 1, tiles: [], enemies: [], spawns: [], exit: null, nextId: 1,
      player: { c: 3, r: 5, hp: 3, maxHp: 3, charge: 3, shield: 0 },
      patches: { hull: 0, repair: 0, slam: 0, capacitor: 0, shock: 0, shield: 0, recycle: 0 },
      phase: "play", offer: [], turn: 0, sectorTurn: 0, quota: 0, spawnTimer: 0,
      score: 0, kills: 0, chainKills: 0, crushes: 0, log: ""
    };
    startSector(s);
    return s;
  }

  /* ------------------------------------------------------------ 敌人意图 */

  function lineClear(s, c, r, tc, tr) {
    var dc = Math.sign(tc - c), dr = Math.sign(tr - r);
    for (var x = c + dc, y = r + dr; x !== tc || y !== tr; x += dc, y += dr) {
      if (tile(s, x, y) === WALL) { return false; }
    }
    return true;
  }

  function beamTiles(s, c, r, d) {
    var out = [];
    for (var x = c + DIRS[d][0], y = r + DIRS[d][1]; inside(x, y) && tile(s, x, y) !== WALL; x += DIRS[d][0], y += DIRS[d][1]) {
      out.push([x, y]);
    }
    return out;
  }

  function stepToward(s, e, dist, reserved) {
    var best = null, bestD = dist[idx(e.c, e.r)];
    if (bestD < 0) { bestD = 99; }
    for (var d = 0; d < 4; d++) {
      var nc = e.c + DIRS[d][0], nr = e.r + DIRS[d][1];
      if (!walkable(s, nc, nr) || reserved[idx(nc, nr)]) { continue; }
      var v = dist[idx(nc, nr)];
      if (v >= 0 && v < bestD) { bestD = v; best = [nc, nr]; }
    }
    return best;
  }

  function plan(s, e, dist, reserved) {
    var p = s.player;
    e.displaced = false;
    var adj = manhattan(e.c, e.r, p.c, p.r) === 1;
    var to;
    if (e.type === "crawler") {
      if (adj) { e.intent = { k: "strike", tiles: [[p.c, p.r]] }; return; }
      to = stepToward(s, e, dist, reserved);
    } else if (e.type === "bomber") {
      if (e.armed || chebyshev(e.c, e.r, p.c, p.r) <= 1) { e.armed = true; e.intent = { k: "blast" }; return; }
      to = stepToward(s, e, dist, reserved);
    } else if (e.type === "brute") {
      if (e.rest > 0) { e.intent = { k: "rest" }; return; }
      if (adj) {
        var dc = p.c - e.c, dr = p.r - e.r;
        e.intent = { k: "sweep", tiles: [[p.c, p.r], [p.c + dr, p.r + dc], [p.c - dr, p.r - dc]].filter(function (t) { return inside(t[0], t[1]); }) };
        return;
      }
      to = stepToward(s, e, dist, reserved);
    } else if (e.type === "lancer") {
      if (e.rest > 0) { e.intent = { k: "charge" }; return; }
      if ((e.c === p.c || e.r === p.r) && lineClear(s, e.c, e.r, p.c, p.r)) {
        var dir = e.c === p.c ? (p.r < e.r ? 0 : 2) : (p.c > e.c ? 1 : 3);
        e.intent = { k: "beam", dir: dir, tiles: beamTiles(s, e.c, e.r, dir) };
        return;
      }
      /* 找最近的一个"能看见你、又不贴脸"的射击位，沿最短路走一步 */
      var good = function (c, r) {
        return (c === p.c || r === p.r) && manhattan(c, r, p.c, p.r) >= 2 && lineClear(s, c, r, p.c, p.r);
      };
      var seen = {}, q = [[e.c, e.r, null]];
      seen[idx(e.c, e.r)] = true;
      to = null;
      for (var h = 0; h < q.length && !to; h++) {
        for (var d = 0; d < 4; d++) {
          var nc = q[h][0] + DIRS[d][0], nr = q[h][1] + DIRS[d][1];
          if (seen[idx(nc, nr)] || !walkable(s, nc, nr) || reserved[idx(nc, nr)]) { continue; }
          seen[idx(nc, nr)] = true;
          var first = q[h][2] || [nc, nr];
          if (good(nc, nr)) { to = first; break; }
          q.push([nc, nr, first]);
        }
      }
    }
    if (to) { reserved[idx(to[0], to[1])] = true; e.intent = { k: "move", to: to }; }
    else { e.intent = { k: "idle" }; }
  }

  function planAll(s) {
    var dist = distanceField(s, s.player.c, s.player.r);
    var reserved = {};
    s.enemies.forEach(function (e) { plan(s, e, dist, reserved); });
  }

  /* 下一次敌方行动会打到的格子，界面用来铺危险底色 */
  function threatTiles(s) {
    var out = [];
    s.enemies.forEach(function (e) {
      var k = e.intent.k;
      if (k === "strike" || k === "beam" || k === "sweep") { e.intent.tiles.forEach(function (t) { out.push({ c: t[0], r: t[1], from: e.id }); }); }
      if (k === "blast") { RING.forEach(function (o) { if (inside(e.c + o[0], e.r + o[1])) { out.push({ c: e.c + o[0], r: e.r + o[1], from: e.id }); } }); }
    });
    return out;
  }

  /* ------------------------------------------------------------ 伤害结算 */

  function hurtPlayer(s, amount, ev, cause) {
    var p = s.player;
    if (p.shield > 0) { p.shield--; ev.push({ t: "shield", c: p.c, r: p.r }); return; }
    p.hp = Math.max(0, p.hp - amount);
    ev.push({ t: "hurt", c: p.c, r: p.r, n: amount, cause: cause });
  }

  /* by: "player" 为自己出手，"chain" 为敌人误伤 / 连锁爆炸 */
  function hurtEnemy(s, e, amount, by, ev) {
    if (e.hp <= 0) { return; }
    e.hp -= amount;
    ev.push({ t: "hit", id: e.id, c: e.c, r: e.r, n: amount });
    if (e.hp > 0) { return; }
    killEnemy(s, e, by, ev, "kill");
  }

  function killEnemy(s, e, by, ev, how) {
    e.hp = 0;
    var chain = by === "chain";
    /* 超时增援不给分（防止在一个扇区里无限刷分），但照常给充能 */
    var gain = e.ot ? 0 : chain ? 25 : 10;
    s.score += gain;
    s.kills++;
    if (chain) { s.chainKills++; }
    var cost = pulseCost(s);
    s.player.charge = Math.min(cost, s.player.charge + 1 + (chain && s.patches.recycle ? 1 : 0));
    ev.push({ t: how, id: e.id, c: e.c, r: e.r, type: e.type, chain: chain, gain: gain });
    if (e.type === "bomber" && how !== "fall") { explode(s, e.c, e.r, e.id, ev); }
  }

  function explode(s, c, r, srcId, ev) {
    ev.push({ t: "blast", c: c, r: r, id: srcId });
    RING.forEach(function (o) {
      var x = c + o[0], y = r + o[1];
      if (!inside(x, y)) { return; }
      if (playerAt(s, x, y)) { hurtPlayer(s, 1, ev, "blast"); }
      var other = enemyAt(s, x, y);
      if (other) { hurtEnemy(s, other, 1, "chain", ev); }
    });
  }

  function cleanup(s) { s.enemies = s.enemies.filter(function (e) { return e.hp > 0; }); }

  /* 推击：dc/dr 可以是斜向（脉冲） */
  function push(s, e, dc, dr, ev) {
    var tc = e.c + dc, tr = e.r + dr;
    if (e.type === "brute") { ev.push({ t: "slam", id: e.id, c: e.c, r: e.r, dc: dc, dr: dr }); hurtEnemy(s, e, slamDamage(s), "player", ev); return; }
    var tt = tile(s, tc, tr);
    if (tt === WALL) { ev.push({ t: "slam", id: e.id, c: e.c, r: e.r, dc: dc, dr: dr }); hurtEnemy(s, e, slamDamage(s), "player", ev); return; }
    var other = enemyAt(s, tc, tr);
    if (other || playerAt(s, tc, tr)) {
      ev.push({ t: "slam", id: e.id, c: e.c, r: e.r, dc: dc, dr: dr });
      hurtEnemy(s, e, slamDamage(s), "player", ev);
      if (other) { hurtEnemy(s, other, slamDamage(s), "player", ev); }
      return;
    }
    ev.push({ t: "move", id: e.id, c: e.c, r: e.r, tc: tc, tr: tr, push: true });
    e.c = tc; e.r = tr;
    e.displaced = true;
    if (tt === PIT) { killEnemy(s, e, "player", ev, "fall"); }
  }

  /* ------------------------------------------------------------ 回合 */

  function parse(action) {
    var i = DIR_KEYS.indexOf(action);
    if (i >= 0) { return { k: "dir", d: i }; }
    if (action === "p") { return { k: "pulse" }; }
    if (action === "w") { return { k: "wait" }; }
    if (action === "0" || action === "1" || action === "2") { return { k: "pick", i: Number(action) }; }
    return null;
  }

  function legal(s, action) {
    var a = parse(action);
    if (!a) { return false; }
    if (s.phase === "choose") { return a.k === "pick" && a.i < s.offer.length; }
    if (s.phase !== "play") { return false; }
    if (a.k === "pick") { return false; }
    if (a.k === "pulse") { return s.player.charge >= pulseCost(s); }
    if (a.k === "dir") {
      var tc = s.player.c + DIRS[a.d][0], tr = s.player.r + DIRS[a.d][1];
      if (enemyAt(s, tc, tr)) { return true; }
      return tile(s, tc, tr) === FLOOR;
    }
    return true;
  }

  function offerPatches(s) {
    var pool = PATCH_ORDER.filter(function (k) { return s.patches[k] < PATCHES[k].max && !(k === "repair" && s.player.hp >= s.player.maxHp); });
    var out = [];
    while (out.length < 3 && pool.length) { out.push(pool.splice(randInt(s, pool.length), 1)[0]); }
    return out;
  }

  function applyPatch(s, key) {
    s.patches[key]++;
    var p = s.player;
    if (key === "hull") { p.maxHp++; p.hp = Math.min(p.maxHp, p.hp + 1); }
    if (key === "repair") { p.hp = p.maxHp; }
    if (key === "capacitor") { p.charge = Math.min(pulseCost(s), p.charge); }
  }

  function clearSector(s, ev) {
    var bonus = 100 * s.sector + Math.max(0, 24 - s.sectorTurn) * 4;
    s.score += bonus;
    s.player.hp = Math.min(s.player.maxHp, s.player.hp + 1);
    ev.push({ t: "clear", sector: s.sector, bonus: bonus });
    s.phase = "choose";
    s.offer = offerPatches(s);
    if (!s.offer.length) { s.offer = ["hull"]; }
  }

  function enemyPhase(s, ev) {
    var order = s.enemies.slice();
    for (var i = 0; i < order.length; i++) {
      var e = order[i];
      if (e.hp <= 0) { continue; }
      ev.push({ t: "step", id: e.id });
      var it = e.intent;
      /* 被推开的敌人原定动作作废；炸弹例外，它在新位置照样引爆 */
      if (e.displaced && !(e.type === "bomber" && it.k === "blast")) {
        if (it.k !== "idle" && it.k !== "move" && it.k !== "rest" && it.k !== "charge") { ev.push({ t: "cancel", id: e.id, c: e.c, r: e.r }); }
        if (it.k === "rest" || it.k === "charge") { e.rest = 0; }
        continue;
      }
      if (it.k === "move") {
        if (walkable(s, it.to[0], it.to[1])) {
          ev.push({ t: "move", id: e.id, c: e.c, r: e.r, tc: it.to[0], tr: it.to[1] });
          e.c = it.to[0]; e.r = it.to[1];
          if (e.type === "brute") { e.rest = 1; }
        }
      } else if (it.k === "strike" || it.k === "beam" || it.k === "sweep") {
        ev.push({ t: it.k, id: e.id, c: e.c, r: e.r, tiles: it.tiles, dir: it.dir });
        it.tiles.forEach(function (t) {
          if (playerAt(s, t[0], t[1])) { hurtPlayer(s, 1, ev, e.type); }
          var o = enemyAt(s, t[0], t[1]);
          if (o && o !== e) { hurtEnemy(s, o, 1, "chain", ev); }
        });
        if (e.type === "lancer") { e.rest = 1; }
        if (e.type === "brute") { e.rest = 1; }
      } else if (it.k === "blast") {
        e.hp = 0;
        ev.push({ t: "detonate", id: e.id, c: e.c, r: e.r });
        explode(s, e.c, e.r, e.id, ev);
      } else if (it.k === "rest" || it.k === "charge") {
        e.rest = 0;
      }
      if (s.player.hp <= 0) { break; }
    }
    cleanup(s);
  }

  function spawnPhase(s, ev) {
    var keep = [];
    s.spawns.forEach(function (m) {
      m.t--;
      if (m.t > 0) { keep.push(m); return; }
      if (playerAt(s, m.c, m.r)) {
        var cg = m.ot ? 0 : 15;
        s.crushes++; s.score += cg; s.kills++;
        s.player.charge = Math.min(pulseCost(s), s.player.charge + 1);
        ev.push({ t: "crush", c: m.c, r: m.r, gain: cg });
        return;
      }
      if (enemyAt(s, m.c, m.r)) { m.t = 1; keep.push(m); return; }
      var e = makeEnemy(s, m.type, m.c, m.r);
      if (m.ot) { e.ot = true; }
      s.enemies.push(e);
      ev.push({ t: "spawn", id: e.id, c: e.c, r: e.r, type: e.type });
    });
    s.spawns = keep;
    /* 拖太久会招来超时增援：配额用完也照样来，越拖越密，而且不给分 */
    if (s.quota > 0 || s.sectorTurn > OVERTIME) {
      s.spawnTimer--;
      if (s.spawnTimer <= 0) {
        var spot = freeSpot(s, 2);
        if (spot) {
          var ot = s.quota <= 0;
          s.spawns.push({ c: spot[0], r: spot[1], t: 2, type: pickEnemyType(s), ot: ot });
          if (s.quota > 0) { s.quota--; }
          ev.push({ t: "mark", c: spot[0], r: spot[1], ot: ot });
        }
        s.spawnTimer = s.sectorTurn > OVERTIME ? Math.max(1, spawnInterval(s) - 1 - Math.floor((s.sectorTurn - OVERTIME) / 12)) : spawnInterval(s);
      }
    }
  }

  /* 执行一步。返回 { ok, events }；非法操作不消耗回合。 */
  function act(s, action) {
    if (!legal(s, action)) { return { ok: false, events: [] }; }
    var a = parse(action);
    var ev = [];
    var p = s.player;
    s.log += action;

    if (a.k === "pick") {
      var key = s.offer[a.i];
      applyPatch(s, key);
      ev.push({ t: "patch", key: key });
      s.sector++;
      s.phase = "play";
      s.offer = [];
      startSector(s);
      ev.push({ t: "sector", sector: s.sector });
      return { ok: true, events: ev };
    }

    s.turn++;
    s.sectorTurn++;
    if (a.k === "dir") {
      var dc = DIRS[a.d][0], dr = DIRS[a.d][1];
      var target = enemyAt(s, p.c + dc, p.r + dr);
      if (target) {
        /* 推击：先打 1 点，活下来就被推后一格（重装推不动，直接吃撞击伤害） */
        ev.push({ t: "bump", c: p.c, r: p.r, dc: dc, dr: dr });
        if (target.type === "brute") { push(s, target, dc, dr, ev); }
        else {
          hurtEnemy(s, target, 1, "player", ev);
          if (target.hp > 0) { push(s, target, dc, dr, ev); }
        }
      } else {
        ev.push({ t: "move", id: 0, c: p.c, r: p.r, tc: p.c + dc, tr: p.r + dr });
        p.c += dc; p.r += dr;
        if (s.exit && s.exit.c === p.c && s.exit.r === p.r) { clearSector(s, ev); return { ok: true, events: ev }; }
      }
    } else if (a.k === "pulse") {
      p.charge = 0;
      ev.push({ t: "pulse", c: p.c, r: p.r });
      RING.forEach(function (o) {
        var e = enemyAt(s, p.c + o[0], p.r + o[1]);
        if (!e) { return; }
        if (s.patches.shock) { hurtEnemy(s, e, 1, "player", ev); }
        if (e.hp > 0) { push(s, e, o[0], o[1], ev); }
      });
    } else {
      ev.push({ t: "wait", c: p.c, r: p.r });
    }
    cleanup(s);

    if (p.hp > 0) { enemyPhase(s, ev); }
    if (p.hp > 0) { spawnPhase(s, ev); }
    /* 信号衰减：一个扇区拖过 DECAY 回合后，每 DECAY_EVERY 回合扣 1 点生命（护盾挡不住），保证每局都会结束 */
    if (p.hp > 0 && s.sectorTurn > DECAY && (s.sectorTurn - DECAY) % DECAY_EVERY === 0) {
      p.hp -= 1;
      ev.push({ t: "hurt", c: p.c, r: p.r, n: 1, cause: "decay" });
    }
    if (p.hp <= 0) {
      s.phase = "over";
      ev.push({ t: "over" });
      return { ok: true, events: ev };
    }
    planAll(s);
    /* 出口只看本扇区原有的坏块和配额；超时增援不挡出口 */
    if (!s.exit && s.quota <= 0 && !s.enemies.some(function (e) { return !e.ot; }) && !s.spawns.some(function (m) { return !m.ot; })) {
      var spot = freeSpot(s, 3) || freeSpot(s, 1);
      if (spot) { s.exit = { c: spot[0], r: spot[1] }; ev.push({ t: "exit", c: spot[0], r: spot[1] }); }
    }
    return { ok: true, events: ev };
  }

  function replay(seed, actions, opts) {
    var s = create(seed, opts);
    for (var i = 0; i < actions.length; i++) {
      if (!act(s, actions[i]).ok) { throw new Error("illegal action at " + i + ": " + actions[i]); }
    }
    return s;
  }

  /* 后台核对用：只依赖操作串重算的结果 */
  function summary(s) {
    return { rules: s.rules, score: s.score, sector: s.sector, kills: s.kills, chainKills: s.chainKills,
      crushes: s.crushes, turns: s.turn, over: s.phase === "over" };
  }

  return {
    RULES: RULES, OVERTIME: OVERTIME, DECAY: DECAY, DECAY_EVERY: DECAY_EVERY, SIZE: N, FLOOR: FLOOR, WALL: WALL, PIT: PIT, DIRS: DIRS, DIR_KEYS: DIR_KEYS,
    ENEMIES: ENEMIES, PATCHES: PATCHES,
    create: create, act: act, legal: legal, replay: replay, clone: clone, summary: summary,
    dailySeed: dailySeed, pulseCost: pulseCost, threatTiles: threatTiles, enemyAt: enemyAt, tile: tile
  };
});
