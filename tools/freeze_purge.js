// 固定每版规则、播放器和棋盘界面。已有目录不可覆盖。
"use strict";
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const root = path.resolve(__dirname, "..");
const base = path.join(root, "assets/js/game/purge");
const versions = path.join(base, "versions");
const current = require(path.join(base, "engine.js")).RULES;
const versionPattern = /^p\d+\.\d+$/;
if (!versionPattern.test(current)) throw Error("清障规则版本无效");
const html = fs.readFileSync(path.join(root, "purge.html"), "utf8");
const stage = html.match(/<main class="pg-stage"[\s\S]+?(?=\s*<script )/);
if (!stage || !stage[0].includes('id="pgConfirm"')) throw Error("缺少清障协议界面");
const files = {
  "engine.js": fs.readFileSync(path.join(base, "engine.js")),
  "ui.js": fs.readFileSync(path.join(base, "ui.js")),
  "purge.css": fs.readFileSync(path.join(root, "assets/css/purge.css")),
  "stage.html": Buffer.from(stage[0])
};
const hash = data => crypto.createHash("sha256").update(data).digest("hex");
function check() {
  if (!fs.existsSync(path.join(base, "boot.js"))) throw Error("缺少清障协议启动脚本");
  const names = fs.readdirSync(versions);
  if (!names.includes(current) || !names.includes("p1.3")) throw Error("缺少清障规则快照");
  for (const rules of names) {
    if (!versionPattern.test(rules)) throw Error("无效快照目录");
    const dir = path.join(versions, rules);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json")));
    if (manifest.rules !== rules || require(path.join(dir, "engine.js")).RULES !== rules) throw Error("快照版本不符");
    for (const [name, bytes] of Object.entries(files)) {
      const saved = fs.readFileSync(path.join(dir, name));
      if (manifest.files[name] !== hash(saved)) throw Error("快照已变动 " + rules + "/" + name);
      if (rules === current && !saved.equals(bytes)) throw Error("当前文件与快照不符 " + name);
    }
  }
  if (!html.includes('data-rules="' + current + '"') || !html.includes('game/purge/boot.js?v=')) throw Error("清障页面版本不符");
}
if (require.main === module) {
  const dir = path.join(versions, current);
  fs.mkdirSync(versions, {recursive:true});
  fs.mkdirSync(dir);
  const manifest = {rules:current, files:{}};
  for (const [name, bytes] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), bytes);
    manifest.files[name] = hash(bytes);
  }
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log("已冻结清障协议 " + current);
}
module.exports = { check };
