/* 清障协议（PURGE PROTOCOL）规则引擎
   ------------------------------------------------------------------------
   纯逻辑、无 DOM、完全确定：同一个种子 + 同一串操作，永远得到同一个结果。
   浏览器里挂在 window.PurgeEngine；Node 里 require() 即可，后台可以拿它
   重放玩家提交的操作串来核对分数（见 tools/verify_purge.js）。

   操作串：每次行动一个字符（首回合可连续走多步）
     u r d l  向上/右/下/左移动；撞到敌人就是推击
     7 9 5 3  左上 / 右上 / 左下 / 右下
     p        脉冲（基础八格；广域补丁扩至十二格）
     w        待机
     0 1 2    扇区清空后三选一补丁
   规则改动会让旧操作串重放出不同结果，所以改规则必须升 RULES。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) { module.exports = api; }
  else { root.PurgeEngine = api; }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var RULES = "p1.4";
  var COLS = 7;
  var MAPS = {
    small: { name: "小地图", rows: 7, overtime: 42, decay: 72 },
    large: { name: "大地图", rows: 14, overtime: 56, decay: 86 }
  };
  var FLOOR = 0, WALL = 1, PIT = 2;
  var DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  var DIR_KEYS = "urdl7953";
  var MOVES = DIRS.concat([[-1,-1], [1,-1], [-1,1], [1,1]]);
  var RING = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

  var DIAGONALS = RING.filter(function (o) { return o[0] !== 0 && o[1] !== 0; });
  var DOUBLE_CROSS = DIRS.map(function (o) { return [o[0] * 2, o[1] * 2]; });
  var DIAMOND = RING.concat(DOUBLE_CROSS);
  var ATTACK_DAMAGE = { strike: 1, beam: 1, sweep: 1, diagonal: 2, hopmine: 1, blade: 1, boss: 2 };

  var ENEMIES = {
    boss: { name: "矩阵核心", en: "BOSS", hp: 12, note: "固定占 2×2 格，每回合锁定一侧 2×3 格，各打 2 点。推不动，可重击、眩晕" },
    crawler: { name: "爬虫", en: "CRAWLER", hp: 1, note: "追着你走，贴身后锁定你脚下这一格" },
    lancer: { name: "射线", en: "LANCER", hp: 1, note: "同一行列且无墙阻隔时发射贯穿射线，之后充能一回合" },
    bomber: { name: "炸弹", en: "BOMBER", hp: 1, note: "靠近后引爆周围 3×3；被打爆也会立刻炸开" },
    brute: { name: "重装", en: "BRUTE", hp: 3, note: "推不动，撞一次掉一格血；横扫三格，每动一次歇一回合" },
    diagonal: { name: "斜刺怪", en: "DIAGONAL", hp: 1, note: "打相邻四个斜角，各 2 点伤害；打完瞬移到周围 12 格内的可达空格，并歇一回合" },
    hopmine: { name: "跳雷怪", en: "HOP MINE", hp: 1, note: "只打正上、下、左、右隔两格的四点，各 1 点伤害，贴在身边不挨这招" },
    blade: { name: "宽刃怪", en: "WIDE BLADE", hp: 2, note: "锁定前方第二排并排三格，各 1 点伤害；移动时连走两格，遇阻提前停下" }
  };

  var PATCHES = {
    hull: { name: "加固外壳", desc: "生命上限 +1，并回复 1 点", max: 99 },
    repair: { name: "应急修复", desc: "立即回满生命", max: 99 },
    slam: { name: "重击模块", desc: "撞击伤害 +1。初始可选 2 次，每过 5 层增加 1 次额度", max: Infinity },
    capacitor: { name: "脉冲电容", desc: "脉冲所需充能 -1", max: 2 },
    shock: { name: "震荡线圈", desc: "脉冲先对周围敌人造成 1 伤害再推开", max: 1 },
    shield: { name: "相位护盾", desc: "每个扇区开始时获得一层护盾，挡下一次伤害", max: 1 },
    recycle: { name: "回收协议", desc: "借刀击杀（敌人误伤、连锁爆炸）额外 +1 充能", max: 1 },
    widepulse: { name: "广域脉冲", desc: "脉冲覆盖身边八格，加正上、下、左、右各第二格（共 12 格）", max: 1 },
    exitHeal: { name: "出口修复", desc: "走进出口时回复 2 点生命，而不是 1 点", max: 1 },
    stun: { name: "失谐脉冲", desc: "脉冲使范围内的敌人眩晕 1 回合，能打断重装、首领和已引信的炸弹", max: 1 },
    force: { name: "矢量增压", desc: "脉冲多推 1 格，撞墙伤害 +1，途中遇到尖刺坑立即坠落", max: 1 },
    interrupt: { name: "延迟中断", desc: "推开敌人时，打断时间再延长 1 回合", max: 1 },
    diagonal: { name: "斜向通路", desc: "可斜向移动和推击。点击或滑向斜角，键盘用数字 7、9、1、3", max: 1 },
    surge: { name: "三相超频", desc: "一次脉冲伤到至少 3 个敌人，立即再行动一次。移动 5 格后冷却完成", max: 1 },
    armor: { name: "分流装甲", desc: "同回合累计受到至少 2 点伤害时少掉 1 点生命，每回合一次", max: 1 },
    starter: { name: "启动电容", desc: "每层首回合多行动 1 步，走完后敌人才动（可叠 10 层；待机可提前结束）", max: 10 }
  };
  var PATCH_ORDER = ["hull", "repair", "slam", "capacitor", "shock", "shield", "recycle", "widepulse", "exitHeal", "starter", "stun", "force", "interrupt", "diagonal", "surge", "armor"];

  /* ------------------------------------------------------------ 随机数 */

  function nextRand(s) {
    s.rng = (s.rng + 0x6D2B79F5) >>> 0;
    var t = s.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function randInt(s, n) { return Math.floor(nextRand(s) * n); }

  /* ------------------------------------------------------------ 工具 */

  function inside(s, c, r) { return c >= 0 && r >= 0 && c < COLS && r < s.rows; }
  function idx(c, r) { return r * COLS + c; }
  function tile(s, c, r) { return inside(s, c, r) ? s.tiles[idx(c, r)] : WALL; }
  function enemyAt(s, c, r) {
    for (var i = 0; i < s.enemies.length; i++) {
      var e = s.enemies[i];
      if (e.hp <= 0) { continue; }
      if (e.type === "boss" ? c >= e.c && c <= e.c + 1 && r >= e.r && r <= e.r + 1 : e.c === c && e.r === r) { return e; }
    }
    return null;
  }
  function playerAt(s, c, r) { return s.player.c === c && s.player.r === r; }
  function occupied(s, c, r) { return playerAt(s, c, r) || !!enemyAt(s, c, r); }
  function walkable(s, c, r) { return tile(s, c, r) === FLOOR && !occupied(s, c, r); }
  function manhattan(a, b, c, d) { return Math.abs(a - c) + Math.abs(b - d); }
  function chebyshev(a, b, c, d) { return Math.max(Math.abs(a - c), Math.abs(b - d)); }
  function pulseOffsets(s) { return s.patches.widepulse ? DIAMOND : RING; }
  function exitRecovery(s) { return 1 + s.patches.exitHeal; }
  function pulseCost(s) { return Math.max(1, 3 - s.patches.capacitor); }
  function slamDamage(s) { return 1 + s.patches.slam; }
  function clone(s) {
    // 历史串不可变，避免每次预判、开局探测都重新编码整局历史。
    var copy = JSON.parse(JSON.stringify(Object.assign({}, s, { log: "" })));
    copy.log = s.log;
    return copy;
  }

  /* 地形距离场：只看墙和断层，不看单位，用来给敌人找路 */
  function distanceField(s, tc, tr) {
    var dist = new Array(COLS * s.rows).fill(-1);
    var q = [[tc, tr]];
    dist[idx(tc, tr)] = 0;
    for (var h = 0; h < q.length; h++) {
      var c = q[h][0], r = q[h][1];
      for (var d = 0; d < 4; d++) {
        var nc = c + DIRS[d][0], nr = r + DIRS[d][1];
        if (!inside(s, nc, nr) || tile(s, nc, nr) !== FLOOR || dist[idx(nc, nr)] >= 0) { continue; }
        dist[idx(nc, nr)] = dist[idx(c, r)] + 1;
        q.push([nc, nr]);
      }
    }
    return dist;
  }

  /* ------------------------------------------------------------ 扇区生成 */

  function floorCells(s) {
    var out = [];
    for (var r = 0; r < s.rows; r++) { for (var c = 0; c < COLS; c++) { if (s.tiles[idx(c, r)] === FLOOR) { out.push([c, r]); } } }
    return out;
  }

  function buildTerrain(s) {
    var p = s.player;
    for (var attempt = 0; attempt < 40; attempt++) {
      s.tiles = new Array(COLS * s.rows).fill(FLOOR);
      var walls = 3 + randInt(s, 4);
      var pits = s.sector >= 2 ? 1 + randInt(s, s.sector >= 5 ? 3 : 2) : 0;
      var place = function (kind, count) {
        for (var k = 0, guard = 0; k < count && guard < 200; guard++) {
          var c = randInt(s, COLS), r = randInt(s, s.rows);
          if (chebyshev(c, r, p.c, p.r) <= 1 || s.tiles[idx(c, r)] !== FLOOR) { continue; }
          s.tiles[idx(c, r)] = kind; k++;
        }
      };
      var areaScale = s.rows / COLS;
      place(WALL, walls * areaScale);
      place(PIT, pits * areaScale);
      var dist = distanceField(s, p.c, p.r);
      var ok = floorCells(s).every(function (f) { return dist[idx(f[0], f[1])] >= 0; });
      if (ok) { return; }
    }
    s.tiles = new Array(COLS * s.rows).fill(FLOOR);
  }

  // 新坏块占原有名额。首发有一只当层主题怪，不靠随机池碰运气。
  var ENEMY_UNLOCK = { crawler: 1, lancer: 2, bomber: 3, brute: 4, diagonal: 5, hopmine: 7, blade: 9, boss: 16 };
  var INTRO = { 1: "crawler", 2: "lancer", 3: "bomber", 4: "brute", 5: "diagonal", 7: "hopmine", 9: "blade" };

  function pickEnemyType(s, exclude) {
    var pool = Object.keys(ENEMY_UNLOCK).filter(function (key) {
      return key !== "boss" && s.sector >= ENEMY_UNLOCK[key] && (!exclude || !exclude.includes(key));
    }).map(function (key) {
      return [key, key === "crawler" ? 5 : key === "lancer" ? 3 : 2];
    });
    var total = pool.reduce(function (a, b) { return a + b[1]; }, 0);
    var roll = randInt(s, total);
    for (var i = 0; i < pool.length; i++) { roll -= pool[i][1]; if (roll < 0) { return pool[i][0]; } }
    return "crawler";
  }

  function makeEnemy(s, type, c, r, showcase) {
    // 首发教学怪不变精英；前十层最多一只精英，全体加血从第 11 层开始。
    var elite = !showcase && s.sector >= 5 &&
      (s.sector > 10 || !s.enemies.some(function (e) { return e.elite && e.hp > 0; })) &&
      nextRand(s) < Math.min(0.7, (s.sector - 3) * 0.12);
    var bonus = (s.sector < 11 ? 0 : 1 + Math.floor((s.sector - 11) / 8)) + (elite ? 1 : 0);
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

  // 从核心的外边缘起算。只有完整的两列、三排且无墙的方向才会亮起。
  function bossLines(s, e) {
    var lines = [];
    DIRS.forEach(function (v, dir) {
      var tiles = [];
      for (var depth = 1; depth <= 3; depth++) {
        for (var i = 0; i < 2; i++) {
          var c = e.c + (v[0] ? (v[0] > 0 ? 1 : 0) + v[0] * depth : i);
          var r = e.r + (v[1] ? (v[1] > 0 ? 1 : 0) + v[1] * depth : i);
          if (tile(s, c, r) === WALL) { return; }
          tiles.push([c, r]);
        }
      }
      lines.push({ k: "boss", dir: dir, tiles: tiles });
    });
    return lines;
  }

  function placeBoss(s) {
    var options = [];
    for (var r = 0; r < s.rows - 1; r++) {
      for (var c = 0; c < COLS - 1; c++) {
        if (![[c,r],[c+1,r],[c,r+1],[c+1,r+1]].every(function (t) {
          return walkable(s,t[0],t[1]) && manhattan(t[0],t[1],s.player.c,s.player.r) >= 3;
        })) { continue; }
        var spot = {c:c, r:r};
        if (bossLines(s, spot).length) { options.push(spot); }
      }
    }
    if (!options.length) { return; }
    var pos = options[randInt(s, options.length)];
    s.enemies.push(makeEnemy(s, "boss", pos.c, pos.r, true));
  }

  var DECAY_EVERY = 5;

  // 开局必须能靠一次普通移动无伤脱身。实际结算可覆盖射线引爆炸弹等连锁；
  // 不把消耗护盾、脉冲或原地等待当作出路。探测只改副本，不扰动正式随机序列。
  function safeOpening(s) {
    return DIRS.some(function (dir, i) {
      if (!walkable(s, s.player.c + dir[0], s.player.r + dir[1])) { return false; }
      var trial = clone(s);
      trial.openingMoves = 0; // 检验只走一步就结束回合，也有无伤出路。
      var turn = act(trial, DIR_KEYS[i]);
      return turn.ok && !turn.events.some(function (e) { return e.t === "hurt" || e.t === "shield"; });
    });
  }

  function spawnInterval(s) { return Math.max(s.sector <= 10 ? 3 : 2, 4 - Math.floor(s.sector / 5)); }

  function startSector(s) {
    s.exit = null;
    s.enemies = [];
    s.spawns = [];
    s.sectorTurn = 0;
    s.turnDamage = 0;
    s.openingMoves = Math.min(PATCHES.starter.max, s.patches.starter);
    buildTerrain(s);
    var initial = Math.min(7, 2 + Math.floor(s.sector * 0.6));
    s.quota = s.sector === 10 ? 0 : Math.min(8, 1 + Math.floor(s.sector / 2));
    s.spawnTimer = spawnInterval(s) - 1;
    var intro = INTRO[s.sector];
    var startMix = s.sector === 10 ? ["diagonal", "hopmine", "blade", "crawler", "lancer"] :
      s.sector === 8 ? [randInt(s, 2) ? "diagonal" : "hopmine"] :
      s.sector === 6 ? ["diagonal", "crawler"] : intro ? [intro] : [];
    var newTypes = ["diagonal", "hopmine", "blade"];
    if (s.sector >= ENEMY_UNLOCK.boss && nextRand(s) < 0.10) { placeBoss(s); }
    for (var i = s.enemies.length; i < initial; i++) {
      var spot = freeSpot(s, 3) || freeSpot(s, 2);
      if (!spot) { break; }
      var type = startMix[i] || (s.sector === 5 || s.sector === 6 ? "crawler" :
        pickEnemyType(s, s.sector <= 10 ? newTypes.concat(intro || []) : null));
      s.enemies.push(makeEnemy(s, type, spot[0], spot[1], i === 0 && !!intro));
    }
    if (s.patches.shield) { s.player.shield = 1; }
    planAll(s);
    // 即便只做一次普通移动再交回合，也必须有无伤解。禁开局交叉射线；
    // 遇到其他互相叠住的火力，把已预告的攻击降为一拍整备，再交还控制。
    var beams = s.enemies.filter(function (e) { return e.intent.k === "beam"; });
    if (beams.some(function (e) { return (e.intent.dir % 2) !== (beams[0].intent.dir % 2); })) {
      beams.forEach(function (e) { e.intent = { k: "charge" }; });
    }
    if (s.enemies.some(function (e) { return ATTACK_DAMAGE[e.intent.k] || e.intent.k === "blast"; }) && !safeOpening(s)) {
      s.enemies.forEach(function (e) {
        if (ATTACK_DAMAGE[e.intent.k] || e.intent.k === "blast") {
          e.intent = { k: e.type === "lancer" ? "charge" : "rest" };
        }
      });
    }
  }

  function create(seed, opts) {
    opts = opts || {};
    var mode = opts.mode === undefined ? "small" : opts.mode;
    if (mode !== "small" && mode !== "large") { throw new Error("未知的地图模式"); }
    var s = {
      rules: RULES, seed: seed >>> 0, rng: seed >>> 0, mode: mode, cols: COLS, rows: MAPS[mode].rows,
      sector: 1, tiles: [], enemies: [], spawns: [], exit: null, nextId: 1,
      player: { c: 3, r: MAPS[mode].rows - 2, hp: 3, maxHp: 3, charge: 3, shield: 0 },
      patches: { hull: 0, repair: 0, slam: 0, capacitor: 0, shock: 0, shield: 0, recycle: 0, widepulse: 0, exitHeal: 0, starter: 0,
        stun: 0, force: 0, interrupt: 0, diagonal: 0, surge: 0, armor: 0 },
      surgeCooldown: 0, turnDamage: 0,
      phase: "play", offer: [], turn: 0, sectorTurn: 0, openingMoves: 0, quota: 0, spawnTimer: 0,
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
    for (var x = c + DIRS[d][0], y = r + DIRS[d][1]; inside(s, x, y) && tile(s, x, y) !== WALL; x += DIRS[d][0], y += DIRS[d][1]) {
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

  function pattern(s, e, offsets) {
    return offsets.map(function (o) { return [e.c + o[0], e.r + o[1]]; }).filter(function (t) {
      return inside(s, t[0], t[1]) && tile(s, t[0], t[1]) !== WALL;
    });
  }

  /* 站在 (c, r) 时这一击能否打到玩家；能则返回要打的格子 */
  function attackFrom(s, type, c, r) {
    var at = { c: c, r: r };
    var hits = function (t) { return t.some(function (x) { return playerAt(s, x[0], x[1]); }); };
    if (type === "blade") {
      // 固定本回合攻击方向，红格与伤害使用同一组坐标。
      for (var side = 0; side < DIRS.length; side++) {
        var o = DOUBLE_CROSS[side], cross = DIRS[(side + 1) % 4];
        var row = pattern(s, at, [[o[0] - cross[0], o[1] - cross[1]], o, [o[0] + cross[0], o[1] + cross[1]]]);
        if (hits(row)) { return row; }
      }
      return null;
    }
    var tiles = pattern(s, at, type === "diagonal" ? DIAGONALS : DOUBLE_CROSS);
    return hits(tiles) ? tiles : null;
  }

  /* 从 (c, r) 出发找最近的合格站位，返回沿最短路的第一步 */
  function seekSpot(s, c0, r0, reserved, good) {
    var seen = {}, q = [[c0, r0, null]];
    seen[idx(c0, r0)] = true;
    for (var h = 0; h < q.length; h++) {
      for (var d = 0; d < 4; d++) {
        var nc = q[h][0] + DIRS[d][0], nr = q[h][1] + DIRS[d][1];
        if (seen[idx(nc, nr)] || !walkable(s, nc, nr) || reserved[idx(nc, nr)]) { continue; }
        seen[idx(nc, nr)] = true;
        var first = q[h][2] || [nc, nr];
        if (good(nc, nr)) { return first; }
        q.push([nc, nr, first]);
      }
    }
    return null;
  }

  function plan(s, e, dist, reserved) {
    var p = s.player;
    e.displaced = false;
    if (e.stun > 0) { e.intent = { k: "stun" }; return; }
    if (e.type === "boss") {
      var lines = bossLines(s, e);
      e.intent = lines.find(function (line) {
        return line.tiles.some(function (t) { return playerAt(s,t[0],t[1]); });
      }) || lines[randInt(s, lines.length)] || {k:"idle"};
      return;
    }
    var adj = manhattan(e.c, e.r, p.c, p.r) === 1;
    var to, via = null;
    if (e.type === "diagonal" || e.type === "hopmine" || e.type === "blade") {
      if (e.rest > 0) { e.intent = { k: "rest" }; return; }
      var tiles = attackFrom(s, e.type, e.c, e.r);
      if (tiles) { e.intent = { k: e.type, tiles: tiles }; return; }
      /* 走向"能打到你"的站位，而不是贴脸发呆；到位后先亮红格，下回合才出手 */
      var canHit = function (c, r) { return !!attackFrom(s, e.type, c, r); };
      to = seekSpot(s, e.c, e.r, reserved, canHit) || stepToward(s, e, dist, reserved);
      if (e.type === "blade" && to && !canHit(to[0], to[1])) {
        var further = seekSpot(s, to[0], to[1], reserved, canHit) || stepToward(s, { c: to[0], r: to[1] }, dist, reserved);
        if (further && !(further[0] === e.c && further[1] === e.r)) { via = to; to = further; }
      }
    } else if (e.type === "crawler") {
      if (adj) { e.intent = { k: "strike", tiles: [[p.c, p.r]] }; return; }
      to = stepToward(s, e, dist, reserved);
    } else if (e.type === "bomber") {
      if (e.armed || chebyshev(e.c, e.r, p.c, p.r) <= 1) { e.armed = true; e.intent = { k: "blast" }; return; }
      to = stepToward(s, e, dist, reserved);
    } else if (e.type === "brute") {
      if (e.rest > 0) { e.intent = { k: "rest" }; return; }
      if (adj) {
        var dc = p.c - e.c, dr = p.r - e.r;
        e.intent = { k: "sweep", tiles: [[p.c, p.r], [p.c + dr, p.r + dc], [p.c - dr, p.r - dc]].filter(function (t) { return inside(s, t[0], t[1]); }) };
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
    if (to) {
      reserved[idx(to[0], to[1])] = true;
      e.intent = { k: "move", to: to };
      if (via) { reserved[idx(via[0], via[1])] = true; e.intent.via = via; }
    }
    else { e.intent = { k: "idle" }; }
  }

  function planAll(s) {
    var dist = distanceField(s, s.player.c, s.player.r);
    var reserved = {};
    s.enemies.forEach(function (e) { plan(s, e, dist, reserved); });
  }

  function shouldInterrupt(e) { return e.stun > 0 || (e.displaced && !(e.type === "bomber" && e.intent.k === "blast")); }

  /* 下一次敌方行动会打到的格子，界面用来铺危险底色 */

  function threatTiles(s) {
    var out = [];
    s.enemies.forEach(function (e) {
      if (shouldInterrupt(e)) { return; }
      var k = e.intent.k;
      if (ATTACK_DAMAGE[k]) { e.intent.tiles.forEach(function (t) { out.push({ c: t[0], r: t[1], from: e.id }); }); }
      if (k === "blast") { RING.forEach(function (o) { if (inside(s, e.c + o[0], e.r + o[1])) { out.push({ c: e.c + o[0], r: e.r + o[1], from: e.id }); } }); }
    });
    return out;
  }

  /* ------------------------------------------------------------ 伤害结算 */

  function hurtPlayer(s, amount, ev, cause) {
    var p = s.player;
    if (cause !== "decay" && p.shield > 0) { p.shield--; ev.push({ t: "shield", c: p.c, r: p.r }); return; }
    // 第二点伤害抵消一次。连动中的自爆和敌方阶段属于同一回合。
    var previous = s.turnDamage;
    s.turnDamage += amount;
    if (s.patches.armor && previous < 2 && s.turnDamage >= 2) {
      amount--;
      ev.push({ t:"absorb", c:p.c, r:p.r });
    }
    if (amount === 0) { return; }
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
    var struck = new Set();
    RING.forEach(function (o) {
      var x = c + o[0], y = r + o[1];
      if (!inside(s, x, y)) { return; }
      if (playerAt(s, x, y)) { hurtPlayer(s, 1, ev, "blast"); }
      var other = enemyAt(s, x, y);
      if (other && !struck.has(other.id)) { struck.add(other.id); hurtEnemy(s, other, 1, "chain", ev); }
    });
  }

  function cleanup(s) { s.enemies = s.enemies.filter(function (e) { return e.hp > 0; }); }

  /* 推击：dc/dr 可以是斜向（脉冲） */
  function push(s, e, dc, dr, ev, extra = 0) {
    var movement;
    for (var step = 0; step <= extra; step++) {
      var tc = e.c + dc, tr = e.r + dr;
      var tt = tile(s, tc, tr);
      var fixed = e.type === "brute" || e.type === "boss";
      var other = fixed ? null : enemyAt(s, tc, tr);
      if (fixed || tt === WALL || other || playerAt(s, tc, tr)) {
        ev.push({ t: "slam", id: e.id, c: e.c, r: e.r, dc: dc, dr: dr });
        hurtEnemy(s, e, slamDamage(s) + (!fixed && tt === WALL ? extra : 0), "player", ev);
        if (other) { hurtEnemy(s, other, slamDamage(s), "player", ev); }
        break;
      }
      if (!movement) {
        movement = { t:"move", id:e.id, c:e.c, r:e.r, push:true };
        ev.push(movement);
      }
      movement.tc = e.c = tc;
      movement.tr = e.r = tr;
      e.displaced = true;
      if (step === 0 && s.patches.interrupt && !(e.type === "bomber" && e.intent.k === "blast")) {
        e.stun = Math.max(e.stun || 0, 2);
      }
      if (tt === PIT) { killEnemy(s, e, "player", ev, "fall"); break; }
    }
  }

  /* ------------------------------------------------------------ 回合 */

  function parse(action) {
    if (typeof action !== "string" || action.length !== 1) { return null; }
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
      if (a.d >= 4 && !s.patches.diagonal) { return false; }
      var tc = s.player.c + MOVES[a.d][0], tr = s.player.r + MOVES[a.d][1];
      if (enemyAt(s, tc, tr)) { return true; }
      return tile(s, tc, tr) === FLOOR;
    }
    return true;
  }

  function slamLimit(s) { return 2 + Math.floor(s.sector / 5); }

  function offerPatches(s) {
    var pool = PATCH_ORDER.filter(function (k) { return s.patches[k] < (k === "slam" ? slamLimit(s) : PATCHES[k].max) && !(k === "repair" && s.player.hp >= s.player.maxHp); });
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
    s.player.hp = Math.min(s.player.maxHp, s.player.hp + exitRecovery(s));
    ev.push({ t: "clear", sector: s.sector, bonus: bonus });
    s.phase = "choose";
    s.offer = offerPatches(s);
    if (!s.offer.length) { s.offer = ["hull"]; }
  }

  // 两步内必须有合法路线。随机只选当前确实能走到的空格；无空格就留在原地。
  function blink(s, e, ev) {
    var cells = [[e.c, e.r, 0]], seen = {};
    seen[idx(e.c, e.r)] = true;
    for (var i = 0; i < cells.length; i++) {
      var from = cells[i];
      if (from[2] === 2) { continue; }
      DIRS.forEach(function (o) {
        var c = from[0] + o[0], r = from[1] + o[1];
        if (!walkable(s, c, r) || seen[idx(c, r)]) { return; }
        seen[idx(c, r)] = true;
        cells.push([c, r, from[2] + 1]);
      });
    }
    if (cells.length === 1) { return; }
    var to = cells[1 + randInt(s, cells.length - 1)];
    ev.push({ t: "blink", id: e.id, c: e.c, r: e.r, tc: to[0], tr: to[1] });
    e.c = to[0]; e.r = to[1];
  }

  function enemyPhase(s, ev) {
    var order = s.enemies.slice();
    for (var i = 0; i < order.length; i++) {
      var e = order[i];
      if (e.hp <= 0) { continue; }
      ev.push({ t: "step", id: e.id });
      var it = e.intent;
      /* 被推开的敌人原定动作作废；炸弹例外，它在新位置照样引爆 */
      if (shouldInterrupt(e)) {
        if (e.stun > 0) { e.stun--; }
        if (it.k !== "stun" && it.k !== "idle" && it.k !== "move" && it.k !== "rest" && it.k !== "charge") { ev.push({ t: "cancel", id: e.id, c: e.c, r: e.r }); }
        if (it.k === "rest" || it.k === "charge") { e.rest = 0; }
        continue;
      }
      if (it.k === "move") {
        var path = it.via ? [it.via, it.to] : [it.to];
        var c = e.c, r = e.r, via = null;
        for (var j = 0; j < path.length; j++) {
          var cell = path[j];
          if (!walkable(s, cell[0], cell[1])) { break; }
          if (j === 1) { via = [e.c, e.r]; }
          e.c = cell[0]; e.r = cell[1];
        }
        if (e.c !== c || e.r !== r) {
          ev.push({ t: "move", id: e.id, c: c, r: r, tc: e.c, tr: e.r, via: via });
          if (e.type === "brute") { e.rest = 1; }
        }
      } else if (ATTACK_DAMAGE[it.k]) {
        var damage = ATTACK_DAMAGE[it.k];
        ev.push({ t: it.k, id: e.id, c: e.c, r: e.r, tiles: it.tiles, dir: it.dir });
        var struck = new Set();
        it.tiles.forEach(function (t) {
          if (playerAt(s, t[0], t[1])) { hurtPlayer(s, damage, ev, e.type); }
          var o = enemyAt(s, t[0], t[1]);
          if (o && o !== e && !struck.has(o.id)) { struck.add(o.id); hurtEnemy(s, o, damage, "chain", ev); }
        });
        if (e.type === "diagonal" && e.hp > 0) { blink(s, e, ev); e.rest = 1; }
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
    var overtime = MAPS[s.mode].overtime;
    if (s.sector !== 10 && (s.quota > 0 || s.sectorTurn > overtime)) {
      s.spawnTimer--;
      if (s.spawnTimer <= 0) {
        var spot = freeSpot(s, 2);
        if (spot) {
          var ot = s.quota <= 0;
          s.spawns.push({ c: spot[0], r: spot[1], t: 2, type: pickEnemyType(s), ot: ot });
          if (s.quota > 0) { s.quota--; }
          ev.push({ t: "mark", c: spot[0], r: spot[1], ot: ot });
        }
        s.spawnTimer = s.sectorTurn > overtime ? Math.max(1, spawnInterval(s) - 1 - Math.floor((s.sectorTurn - overtime) / 12)) : spawnInterval(s);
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

    var bonusMove = a.k === "dir" && s.openingMoves > 0;
    if (bonusMove) { s.openingMoves--; }
    else {
      s.openingMoves = 0; // 待机或脉冲可以直接交回合。
      s.turn++;
      s.sectorTurn++;
    }
    if (a.k === "dir") {
      var dc = MOVES[a.d][0], dr = MOVES[a.d][1];
      var target = enemyAt(s, p.c + dc, p.r + dr);
      if (target) {
        /* 推击：先打 1 点，活下来就被推后一格（重装推不动，直接吃撞击伤害） */
        ev.push({ t: "bump", c: p.c, r: p.r, dc: dc, dr: dr });
        if (target.type === "brute" || target.type === "boss") { push(s, target, dc, dr, ev); }
        else {
          hurtEnemy(s, target, 1, "player", ev);
          if (target.hp > 0) { push(s, target, dc, dr, ev); }
        }
      } else {
        ev.push({ t: "move", id: 0, c: p.c, r: p.r, tc: p.c + dc, tr: p.r + dr });
        p.c += dc; p.r += dr;
        if (s.surgeCooldown > 0) { s.surgeCooldown--; }
        if (s.exit && s.exit.c === p.c && s.exit.r === p.r) {
          if (bonusMove) { s.openingMoves = 0; s.turn++; s.sectorTurn++; }
          clearSector(s, ev);
          return { ok: true, events: ev };
        }
      }
    } else if (a.k === "pulse") {
      p.charge = 0;
      ev.push({ t: "pulse", c: p.c, r: p.r, wide: !!s.patches.widepulse });
      // 先锁定每个目标，近处的敌人被推到第二格也不会在同一发脉冲中再吃一遍。
      var pulsed = new Set();
      pulseOffsets(s).map(function (o) {
        return { e: enemyAt(s, p.c + o[0], p.r + o[1]), o: o };
      }).forEach(function (target) {
        var e = target.e, o = target.o;
        if (!e || e.hp <= 0 || pulsed.has(e.id)) { return; }
        pulsed.add(e.id);
        if (s.patches.shock) { hurtEnemy(s, e, 1, "player", ev); }
        if (e.hp > 0) { push(s, e, Math.sign(o[0]), Math.sign(o[1]), ev, s.patches.force); }
        if (e.hp > 0 && s.patches.stun) {
          // 先结算原有的位移打断，再额外晕一拍；未被推走的敌人也会停手。
          var stopped = shouldInterrupt(e) ? Math.max(1, e.stun || 0) : 0;
          e.stun = stopped + 1;
          ev.push({t:"stun", id:e.id, c:e.c, r:e.r});
        }
      });
      if (s.patches.surge && !s.surgeCooldown && p.hp > 0) {
        var damaged = new Set(ev.filter(function (v) { return v.t === "hit" || v.t === "fall"; }).map(function (v) { return v.id; }));
        if (damaged.size >= 3) {
          s.surgeCooldown = 5;
          s.turn--; s.sectorTurn--;
          ev.push({ t:"surge", c:p.c, r:p.r });
          cleanup(s);
          return { ok:true, events:ev };
        }
      }
    } else {
      ev.push({ t: "wait", c: p.c, r: p.r });
    }
    cleanup(s);

    if (bonusMove && p.hp > 0) { return { ok: true, events: ev }; }
    if (bonusMove) { s.openingMoves = 0; s.turn++; s.sectorTurn++; }
    if (p.hp > 0) { enemyPhase(s, ev); }
    if (p.hp > 0) { spawnPhase(s, ev); }
    /* 信号衰减：一个扇区拖过 DECAY 回合后，每 DECAY_EVERY 回合扣 1 点生命（护盾挡不住），保证每局都会结束 */
    var decay = MAPS[s.mode].decay;
    if (p.hp > 0 && s.sectorTurn > decay && (s.sectorTurn - decay) % DECAY_EVERY === 0) {
      hurtPlayer(s, 1, ev, "decay");
    }
    s.turnDamage = 0;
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
    RULES: RULES, MAPS: MAPS, DECAY_EVERY: DECAY_EVERY, COLS: COLS, FLOOR: FLOOR, WALL: WALL, PIT: PIT, DIRS: DIRS, MOVES: MOVES, DIR_KEYS: DIR_KEYS, slamLimit: slamLimit,
    ENEMIES: ENEMIES, ENEMY_UNLOCK: ENEMY_UNLOCK, PATCHES: PATCHES,
    create: create, act: act, legal: legal, replay: replay, clone: clone, summary: summary,
    pulseCost: pulseCost, pulseOffsets: pulseOffsets, exitRecovery: exitRecovery, shouldInterrupt: shouldInterrupt,
    threatTiles: threatTiles, enemyAt: enemyAt, tile: tile
  };
});
