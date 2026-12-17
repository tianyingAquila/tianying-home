"use strict";
// 清障协议成绩校验：给后台用。按 mode + seed + actions 重放整局，输出权威结果。
// 用法：echo '{"seed":123,"mode":"small","actions":"rrdp..."}' | node tools/verify_purge.js
// 输出：{"ok":true,"rules":"p1.4","score":...,"sector":...,"kills":...,"turns":...,"over":true}
//       或 {"ok":false,"error":"..."}。后台拿输出和客户端提交的数字逐项比对即可。
const path = require("node:path");
const current = require(path.join(__dirname, "../assets/js/game/purge/engine.js"));

function verify(input) {
  if (!input || typeof input.actions !== "string" || !/^[urdlpw0123579]{0,500000}$/.test(input.actions)) return { ok: false, error: "actions 格式不对" };
  let E = current;
  if (input.rules && input.rules !== current.RULES && /^p\d+\.\d+$/.test(input.rules)) {
    try { E = require(path.join(__dirname, "../assets/js/game/purge/versions", input.rules, "engine.js")); }
    catch { return {ok:false,error:"找不到对应规则的回放引擎"}; }
  }
  if (input.rules && input.rules !== E.RULES) return { ok: false, error: "规则版本不符：" + input.rules };
  const mode = input.mode;
  if (mode !== "small" && mode !== "large") return { ok: false, error: "未知的地图模式" };
  if (!Number.isInteger(input.seed) || input.seed < 0 || input.seed > 0xffffffff) return { ok: false, error: "种子不合法" };
  const seed = input.seed;
  try {
    const s = E.replay(seed, input.actions, { mode });
    return Object.assign({ ok: true }, E.summary(s));
  } catch (error) {
    return { ok: false, error: "重放失败：" + error.message };
  }
}

module.exports = { verify };
if (require.main === module) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", chunk => { raw += chunk; });
  process.stdin.on("end", () => {
    let input;
    try { input = JSON.parse(raw); } catch { input = null; }
    const out = input ? verify(input) : { ok: false, error: "输入不是 JSON" };
    process.stdout.write(JSON.stringify(out) + "\n");
    process.exitCode = out.ok ? 0 : 1;
  });
}
