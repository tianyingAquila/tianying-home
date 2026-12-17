import test from 'node:test';
import assert from 'node:assert/strict';
import E from '../assets/js/game/purge/engine.js';
import legacy from '../assets/js/game/purge/versions/p1.3/engine.js';
import verifier from '../tools/verify_purge.js';

for (const [mode, rows] of [['small', 7], ['large', 14]]) {
  test(mode + '：地图尺寸、边界与回放', () => {
    const s = E.create(42, {mode});
    assert.equal(s.cols, 7);
    assert.equal(s.rows, rows);
    assert.equal(s.tiles.length, 7 * rows);
    for (const [x, y] of [[-1, 2], [7, 1], [3, -1], [3, rows]]) {
      assert.equal(E.tile(s, x, y), E.WALL);
    }
    for (let i = 0; i < 250 && s.phase === 'play'; i++) E.act(s, 'w');
    assert.equal(s.phase, 'over');
    assert.deepEqual(E.replay(s.seed, s.log, {mode}), s);
    assert.deepEqual(verifier.verify({mode, rules: E.RULES, seed: s.seed, actions: s.log}),
      {ok: true, ...E.summary(s)});
  });

  test(mode + '：任意出生点有无伤普通走法，且开局没有交叉射线', () => {
    // 模拟跨扇区：继承前一出口（含边角），实际选补丁以走过完整的生成流程。
    let charging = 0;
    for (let seed = 0; seed < 2048; seed++) {
      const s = E.create(seed, {mode});
      s.player.c = seed % s.cols;
      s.player.r = Math.floor(seed / s.cols) % rows;
      s.player.charge = 0;
      s.sector = 1 + (seed % 24);
      s.phase = 'choose'; s.offer = ['slam'];
      assert.ok(E.act(s, '0').ok);
      const beams = s.enemies.filter(e => e.intent.k === 'beam');
      assert.ok(new Set(beams.map(e => e.intent.dir % 2)).size <= 1);
      if (s.enemies.some(e => e.intent.k === 'charge')) charging++;
      assert.ok([...E.DIR_KEYS].some(dir => {
        const t = E.clone(s);
        const res = E.act(t, dir);
        return res.ok && (t.player.c !== s.player.c || t.player.r !== s.player.r)
          && !res.events.some(e => e.t === 'hurt' || e.t === 'shield');
      }), '无安全落点: ' + mode + '/' + seed);
    }
    assert.ok(charging > 0, '应覆盖开局射线蓄力分支');
  });

  test(mode + '：超时增援延后，信号衰减不会提前扣血', () => {
    const { overtime, decay } = E.MAPS[mode];
    assert.ok(overtime > 30 && decay > 60);
    const s = E.create(17, {mode});
    s.enemies = []; s.quota = 0; s.spawnTimer = 1;
    s.sectorTurn = overtime - 1;
    assert.equal(E.act(s, 'w').events.some(e => e.t === 'mark'), false);
    assert.ok(E.act(s, 'w').events.some(e => e.t === 'mark' && e.ot));
    s.spawns = []; s.spawnTimer = 50;
    s.sectorTurn = decay + E.DECAY_EVERY - 2;
    assert.equal(E.act(s, 'w').events.some(e => e.t === 'hurt'), false);
    assert.ok(E.act(s, 'w').events.some(e => e.t === 'hurt' && e.cause === 'decay'));
  });
}

function arena(mode, player = [3, 3], sector = 5) {
  const s = E.create(501, {mode});
  s.tiles.fill(E.FLOOR);
  s.enemies = [];
  s.spawns = [];
  s.quota = 0;
  s.spawnTimer = 100;
  s.sector = sector;
  [s.player.c, s.player.r] = player;
  s.player.hp = s.player.maxHp = 8;
  return s;
}

function add(s, type, c, r, hp = E.ENEMIES[type].hp, intent = { k: 'idle' }) {
  const e = {id: s.nextId++, type, c, r, hp, maxHp: hp, intent, rest: 0, armed: false, displaced: false};
  s.enemies.push(e);
  return e;
}
function points(s, unit) {
  return E.threatTiles(s).filter(t => t.from === unit.id).map(t => [t.c, t.r].join(',')).sort();
}

for (const mode of ['small', 'large']) {
  test(mode + '：斜刺只打四角、2 点并随机落在可达菱形，再歇一拍', () => {
    const landings = new Set();
    for (let seed = 0; seed < 60; seed++) {
      const s = arena(mode, [2, 2]);
      s.rng = seed;
      const e = add(s, 'diagonal', 3, 3);
      const ally = add(s, 'crawler', 4, 4, 3);
      s.tiles[3 * s.cols + 4] = E.WALL;
      s.tiles[2 * s.cols + 3] = E.PIT;
      E.act(s, 'w');
      assert.deepEqual(points(s, e), ['2,2', '2,4', '4,2', '4,4']);
      const before = E.clone(s);
      const {events} = E.act(s, 'w');
      assert.deepEqual(events, E.act(before, 'w').events);
      assert.equal(s.player.hp, 6);
      assert.ok(events.some(q => q.t === 'hit' && q.id === ally.id && q.n === 2));
      const blink = events.find(q => q.t === 'blink');
      assert.ok(blink);
      assert.deepEqual([e.c,e.r], [blink.tc,blink.tr]);
      assert.ok(1 <= Math.abs(e.c-3) + Math.abs(e.r-3) && Math.abs(e.c-3) + Math.abs(e.r-3) <= 2);
      assert.notDeepEqual([e.c,e.r],[4,2], '两条中转路线都被挡住');
      assert.equal(E.tile(s,e.c,e.r), E.FLOOR);
      assert.notDeepEqual([e.c,e.r], [2,2], '不会落在玩家格');
      assert.equal(e.intent.k, 'rest');
      landings.add(e.c + ',' + e.r);
    }
    assert.ok(landings.size >= 4);
  });

  test(mode + '：跳雷是隔两格的十字，不会误伤贴身玩家', () => {
    const s = arena(mode, [3, 5], 7);
    const e = add(s, 'hopmine', 3, 3);
    E.act(s, 'w');
    assert.deepEqual(points(s,e), ['1,3','3,1','3,5','5,3']);
    const still = E.clone(s);
    assert.equal(E.act(still, 'w').events.find(x=>x.t==='hurt').n, 1);
    assert.ok(!E.act(s, 'u').events.some(x=>x.t==='hurt'));
    assert.equal(s.player.hp, 8);
  });

  test(mode + '：宽刃预告二格路径但不能穿人，攻击固定第二排三格', () => {
    const s = arena(mode, [3, 4], 9);
    const e = add(s, 'blade', 3, 0);
    E.act(s, 'w');
    assert.deepEqual(e.intent, {k:'move',to:[3,2],via:[3,1]});
    const blockedByPlayer = E.clone(s);
    Object.assign(blockedByPlayer.player,{c:2,r:2});
    E.act(blockedByPlayer,'r');
    assert.deepEqual([blockedByPlayer.enemies[0].c, blockedByPlayer.enemies[0].r],[3,1]);
    const movement = E.act(s,'w').events.find(x=>x.t==='move' && x.id===e.id);
    assert.deepEqual([movement.via,movement.tc,movement.tr], [[3,1],3,2]);
    assert.deepEqual(points(s,e),['2,4','3,4','4,4']);
    assert.equal(E.act(E.clone(s),'r').events.find(x=>x.t==='hurt').n,1);
    assert.ok(!E.act(s,'d').events.some(x=>x.t==='hurt'), '落点变了但已公布的攻击行不能改');
  });

  test(mode + '：广域十二格只对每个目标结算一次、仍然只推一格，出口修复量封顶', () => {
    const baseline = arena(mode);
    const target = add(baseline,'crawler',1,3,4);
    assert.ok(!E.act(baseline,'p').events.some(q=>q.t==='move' && q.id===target.id && q.push));
    const s = arena(mode);
    s.patches.widepulse = 1;
    s.patches.shock = 1;
    const close = add(s,'crawler',3,2,4);
    const far = add(s,'crawler',1,3,4);
    const outside = add(s,'crawler',5,2,4);
    assert.equal(E.pulseOffsets(s).length, 12);
    const pushes = E.act(s,'p').events.filter(q=>q.t==='move' && q.push);
    assert.deepEqual(pushes.map(q=>[q.id,q.tc,q.tr]).sort((a,b)=>a[0]-b[0]), [[close.id,3,1],[far.id,0,3]]);
    assert.equal(close.hp,3);
    assert.equal(far.hp,3);
    assert.equal(outside.hp,4);
    for (const hp of [2,7]) {
      const sf = arena(mode);
      sf.patches.exitHeal = 1;
      sf.player.hp = hp;
      sf.exit = {c:3,r:2};
      assert.ok(E.act(sf,'u').events.some(q=>q.t==='clear'));
      assert.equal(sf.player.hp,Math.min(hp+2,8));
    }
  });

  test(mode + '：启动电容首回合最多十一动、途中不走敌方阶段，阻挡不扣步', () => {
    const s = E.create(503, {mode});
    s.sector = 7;
    s.patches.starter = 9;
    s.phase = 'choose'; s.offer = ['starter'];
    assert.ok(E.act(s,'0').ok);
    assert.equal(s.openingMoves,10);
    s.tiles.fill(E.FLOOR);
    s.player.c = s.player.r = 3;
    s.tiles[2*s.cols+3] = E.WALL;
    s.enemies = []; s.spawns = [];
    s.quota = 0;
    const e = add(s,'crawler',1,1,4,{k:'move',to:[1,2]});
    const startingSeed = s.rng;
    assert.equal(E.act(s,'u').ok,false);
    assert.equal(s.openingMoves,10);
    for (const d of 'rlrlrlrlrl') {
      assert.ok(!E.act(s,d).events.some(q=>q.t==='step'));
      assert.equal(s.turn,0);
      assert.equal(s.sectorTurn,0);
    }
    assert.deepEqual([e.c,e.r],[1,1]);
    assert.equal(s.rng,startingSeed);
    assert.equal(s.openingMoves,0);
    assert.ok(E.act(s,'r').events.some(q=>q.t==='step'));
    assert.deepEqual([e.c,e.r],[1,2]);
    assert.equal(s.turn,1);
    assert.equal(s.sectorTurn,1);
    const next = arena(mode);
    next.patches.starter = 10;
    next.exit = { c:3, r:2 };
    E.act(next,'u');
    assert.ok(!next.offer.includes('starter'));
    const sw = arena(mode);
    sw.openingMoves = 10;
    assert.ok(E.act(sw,'w').ok);
    assert.equal(sw.openingMoves,0);
    assert.equal(sw.sectorTurn,1);
  });

  test(mode + '：1–10 波依次引出怪种、限制精英、10 波不增援且 11 波照常开始', () => {
    const entries = {1:'crawler',2:'lancer',3:'bomber',4:'brute',5:'diagonal',7:'hopmine',9:'blade'};
    for (let wave = 1; wave <= 11; wave++) {
      for (let seed = 0; seed < 30; seed++) {
        let s = E.create(seed, {mode});
        if (wave > 1) {
          s.sector = wave - 1;
          s.phase = 'choose'; s.offer = ['hull'];
          E.act(s,'0');
        }
        assert.equal(s.sector,wave);
        if (entries[wave]) assert.equal(s.enemies[0].type,entries[wave]);
        assert.ok(s.enemies.every(e=>E.ENEMY_UNLOCK[e.type]<=wave));
        if (wave <= 10) assert.ok(s.enemies.filter(e=>e.elite).length <= (wave >= 5 ? 1 : 0));
        for (const e of s.enemies) {
          assert.equal(e.hp,E.ENEMIES[e.type].hp+Number(e.elite)+(wave===11?1:0));
        }
        if (wave === 10) {
          for (const key of ['diagonal','hopmine','blade']) assert.ok(s.enemies.some(e=>e.type===key));
          assert.equal(s.quota,0);
          s.enemies=[]; s.spawns=[];
          s.sectorTurn=E.MAPS[mode].overtime+1;
          s.spawnTimer=0;
          assert.ok(!E.act(s,'w').events.some(q=>q.t==='mark'));
          s.phase = 'choose'; s.offer = ['hull'];
          E.act(s,'0');
          assert.equal(s.sector,11);
          assert.ok(s.quota>0);
        }
      }
    }
  });
}

const fullRunLogs = {
  "small": "uuuuuurrrdudupddddd0uwuuwuwuddwdlpddl0uduullduuuuurdrududududududududududududududududulddddudrwrrld0uuruddwluwpdururudwpuuuu0lllrdrudruldrupdlpuullld1ruwllrddrrulwddwduudurpldddd0lprlrldduurulddluwdlurr0lwrpldlurupuduwpddrdududududududududududududrldwrdrwrpdd0wuplrulprulluduudlrrdlluur0uplwrdrpulprdd0dllwpdplwrupuududrudpuull0",
  "large": "uuururulruuuuuuuuurdududududududududududududududududududududdlpddd1uudrddldrdldllrrrddlurdlurdlurdlurdlurdlurdlurdlurdlurdlulddddl1urlluuuruuulprrd0wuuuurdrudlupdllrdrururuuuududduudwududududududududududududddddl0wrlduldpudluddll1dddulrpuuuurrpddddddrrd1ddudllullulluuluwurpuddwlrddd0ulwwpwuuurrpurpruuuurlrlrlrlrlrlrlrlrlrlrlrlrlrlrlrlrlrlrlrlldduudll2wwdlpddprrwruwudppdrd0wrlruplrwpddlwldduul0rlruldrllllrrpdwulduururrruuuurrrlrldudududududududududududududwdulldlpd0"
};
for (const [mode, log] of Object.entries(fullRunLogs)) {
  test(mode + '：p1.3 历史记录真实操作越过 10 层，包含三种补丁，客户端与验证器的录像一致', () => {
    const s = legacy.create(0,{mode});
    const seen=new Set(), used=new Set();
    for (const a of log) {
      const {ok,events} = legacy.act(s,a);
      assert.ok(ok);
      for (const e of s.enemies) seen.add(e.type);
      for (const e of events) if(e.t==='patch') used.add(e.key);
    }
    assert.equal(s.sector,12);
    for (const key of ['diagonal','hopmine','blade']) assert.ok(seen.has(key));
    for (const key of ['starter','exitHeal','widepulse']) assert.ok(used.has(key));
    assert.deepEqual(legacy.replay(0,log,{mode}),s);
    assert.deepEqual(verifier.verify({rules:legacy.RULES, seed:0, mode, actions:log}),{ok:true,...legacy.summary(s)});
  });
}

// 用小场景锁定 p1.4 的回合边界、占格和补丁额度。
test('矩阵核心四格共用血量，固定六格预警，单次攻击不重复命中', () => {
  const s = arena('large',[2,7],16);
  const core = add(s,'boss',2,3,12);
  for (const x of [2,3]) for (const y of [3,4]) assert.equal(E.enemyAt(s,x,y),core);
  E.act(s,'w');
  assert.equal(core.intent.k,'boss');
  assert.deepEqual(points(s,core),['2,5','2,6','2,7','3,5','3,6','3,7']);
  assert.equal(E.act(s,'w').events.find(e=>e.t==='hurt').n,2);
  Object.assign(s.player,{c:3,r:5});
  s.patches.shock = s.patches.stun = 1;
  const pulse = E.act(s,'p').events;
  assert.equal(core.hp,10);
  assert.deepEqual([core.c,core.r],[2,3]);
  assert.ok(!pulse.some(e=>e.t==='boss'));
  const attacker = add(s,'lancer',2,1,1,{k:'beam',dir:2,tiles:[[2,3],[2,4]]});
  E.act(s,'w');
  assert.equal(core.hp,9);
  assert.ok(attacker.hp);
});

test('首领从 16 层起出现，不重叠、不占坑墙，每层最多一只', () => {
  for (const mode of ['small','large']) {
    let count = 0;
    for (let i=0; i<256; i++) {
      const s=E.create(i,{mode});
      s.sector=i<64?14:15;
      s.phase='choose'; s.offer=['hull']; E.act(s,'0');
      const bosses=s.enemies.filter(e=>e.type==='boss');
      assert.ok(bosses.length <= (i<64 ? 0 : 1));
      if (!bosses.length) continue;
      count++;
      const b=bosses[0];
      for (const c of [b.c,b.c+1]) for (const r of [b.r,b.r+1]) {
        assert.equal(E.tile(s,c,r),E.FLOOR);
        assert.ok(!s.enemies.some(e=>e!==b && e.c===c && e.r===r));
      }
    }
    assert.ok(count>0 && count<50);
  }
});

test('重击初始两次额度，通关每五层再积攒一次', () => {
  for (const [sector,limit] of [[1,2],[4,2],[5,3],[10,4],[5000,1002]]) {
    for (const used of [limit,limit-1]) {
      const s=arena('small',[3,3],sector);
      for (const k in s.patches) s.patches[k]=E.PATCHES[k].max;
      s.patches.slam=used;
      s.exit={c:3,r:2};
      E.act(s,'u');
      assert.equal(s.offer.includes('slam'),used<limit);
    }
  }
});

test('斜向推击需要补丁，打断延长一回合，双格脉冲不跨越坑墙', () => {
  const s=arena('small');
  const e=add(s,'crawler',4,2,6);
  assert.ok(!E.act(s,'9').ok);
  s.patches.diagonal=s.patches.interrupt=1;
  assert.ok(E.act(s,'9').ok);
  assert.deepEqual([e.c,e.r,e.stun],[5,1,1]);
  E.act(s,'w');
  assert.deepEqual([e.c,e.r,e.stun],[5,1,0]);
  E.act(s,'9');
  assert.deepEqual([s.player.c,s.player.r],[4,2]);
  const p=arena('small');
  p.patches.force=1;
  const a=add(p,'crawler',3,2,8),b=add(p,'crawler',4,3,8),c=add(p,'crawler',2,3,8);
  p.tiles[3]=E.WALL;
  p.tiles[3*p.cols+1]=E.PIT;
  E.act(p,'p');
  assert.deepEqual([a.r,a.hp,b.c,c.hp],[1,6,6,0]);
});

test('三相超频数不同受伤目标，额外行动期间敌人不动，实走五格解除冷却', () => {
  const s=arena('large',[3,5]);
  s.patches.shock=s.patches.surge=1;
  for(const x of [2,3,4]) add(s,'crawler',x,4,1);
  const {events}=E.act(s,'p');
  assert.ok(events.some(e=>e.t==='surge'));
  assert.ok(!events.some(e=>e.t==='step'));
  assert.equal(s.turn,0);
  E.act(s,'w');
  assert.equal(s.surgeCooldown,5);
  for(const a of 'drlrl') E.act(s,a);
  assert.equal(s.surgeCooldown,0);
  const t=arena('small');
  t.patches.shock=t.patches.surge=1;
  add(t,'brute',3,2,6); add(t,'brute',2,3,6);
  assert.ok(!E.act(t,'p').events.some(e=>e.t==='surge'));
});

test('分流装甲对同回合第二点伤害仅抵消一次，护盾吸收不计入', () => {
  for (const [types,shield,loss] of [[['strike'],0,1],[['boss'],0,1],[['strike','strike','strike'],0,2],[['strike','strike'],1,1]]) {
    const s=arena('small');
    s.patches.armor=1; s.player.shield=shield;
    types.forEach((k,i)=>add(s,'crawler',i,0,2,{k,tiles:[[3,3]]}));
    E.act(s,'w');
    assert.equal(s.player.hp,8-loss);
    assert.equal(s.turnDamage,0);
  }
});
