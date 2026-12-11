# Tianying的巢

[访问网站](https://tianying0.com/)。这里是个人网站的公开前台源码。

| 页面 | 内容 |
| --- | --- |
| `index.html` | 资料、随笔、留言、照片、Steam状态和音乐 |
| `projects.html` | 电脑三维档案阵列、手机列表及项目详情 |
| `games.html` | 扫雷、塔防、混乱牌战、清障协议的GAME OS入口 |
| `mc.html` | MC 冒险服介绍、八座主题岛、在线人数和 PCL2 整合包下载 |
| `minesweeper.html` | 三种棋盘、27个效果的技能扫雷 |
| `tower.html`、`replay.html` | 四图塔防、成绩详情和按版本回放；当前新局v1.07 |
| `chaos-cards.html` | 197张随从，自由／三选一／疯狂模式构筑，联机及两档电脑对手；222张独立插画 |
| `purge.html` | 7×7回合战术「清障协议」：敌人先亮出下一步，推、撞、借刀清空扇区，三选一补丁；随机扇区与每日挑战；规则p1.0 |

## 预览与检查

原生HTML、CSS、JavaScript，无构建步骤；使用静态HTTP服务打开本目录。留言、Steam、榜单、保存和牌战联机需要对应在线接口；静态预览不能替代完整服务验收。

```sh
node tools/check_release.js
node --test tests/smoke.test.mjs
```

游戏终端保留同一iframe实例，退出可回到原局，刷新不保证续玩。牌战回合由服务器计时，收起页面不暂停；鼠标停在手牌区时，滚轮可左右浏览手牌，选牌与对局更新保留浏览位置。塔防回放在新标签页打开。

样式与脚本修改需更新对应页面的缓存参数；旧塔防versions和patches是历史成绩的运行依赖，保持冻结。`tests/smoke.test.mjs` 只做冒烟：牌战能打完一局、塔防新旧版本回放一致、清障协议整局重放一致。

清障协议榜单需要服务端提供两个接口（尚未接入，前台读取失败时显示本机最好成绩）：`GET api.php?action=pg_scores` 返回 `{ok:true,data:[{name,mode,date,score,sector,kills,turns,timeMs,createdAt}]}`；`POST api.php?action=pg_score` 提交 `{name,submissionId,rules,mode,seed,date,actions,score,sector,kills,turns,timeMs}`，成功返回 `{ok:true,data:更新后的榜单}`，失败返回 `{ok:false,error}`。服务端用 `node tools/verify_purge.js`（标准输入传 seed、mode、date、actions）重放整局，确认 `over` 为 true，再把输出的分数、扇区、击毁、回合与提交值比对；每日挑战会同时核对种子是否属于该日期。规则改动需要升级 `RULES` 版本，旧成绩按旧规则校验。

本仓库包含页面、assets、tests和tools，不包含整个网站的服务端及运行数据。项目档案参考RhineLabUI，许可见 `assets/data/RHINELABUI-LICENSE.txt`。
