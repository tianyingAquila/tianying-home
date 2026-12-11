"use strict";
// 清障协议成绩校验：给后台用。按 seed + actions 重放整局，输出权威结果。
// 用法：echo '{"seed":123,"mode":"free","date":"","actions":"rrdp..."}' | node tools/verify_purge.js
// 输出：{"ok":true,"rules":"p1.0","score":...,"sector":...,"kills":...,"turns":...,"over":true}
//       或 {"ok":false,"error":"..."}。后台拿输出和客户端提交的数字逐项比对即可。
const path = require("node:path");
const E = require(path.join(__dirname, "../assets/js/game/purge/engine.js"));

function verify(input) {
  if (!input || typeof input.actions !== "string" || !/^[urdlpw012]{0,20000}$/.test(input.actions)) return { ok: false, error: "actions 格式不对" };
  if (input.rules && input.rules !== E.RULES) return { ok: false, error: "规则版本不符：" + input.rules };
  const mode = input.mode === "daily" ? "daily" : "free";
  const seed = Number(input.seed) >>> 0;
  if (mode === "daily") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date || "")) return { ok: false, error: "每日挑战缺少日期" };
    if (seed !== E.dailySeed(input.date)) return { ok: false, error: "种子和每日挑战日期对不上" };
  }
  try {
    const s = E.replay(seed, input.actions, { mode, date: mode === "daily" ? input.date : "" });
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
