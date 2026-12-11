"use strict";
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const root = path.resolve(__dirname, "..");
const tower = path.join(root, "assets/js/game/tower");
const config = fs.readFileSync(path.join(tower, "config.js"), "utf8");
const version = config.match(/var VERSION = "(v\d+\.\d+)"/)[1];
const revision = Number((config.match(/var REVISION = (\d+)/) || [0, 0])[1]);
const current = (revision ? "patches/" : "versions/") + version + (revision ? "-r" + revision : "");
const engineFiles = ["config", "grid", "enemies", "towers", "engine", "render"].map(name => name + ".js");
if (!fs.existsSync(path.join(tower, current, "manifest.json"))) throw new Error("Current frozen version missing");
const dirs = fs.readdirSync(path.join(tower, "versions")).map(dir => "versions/" + dir);
if (fs.existsSync(path.join(tower, "patches"))) dirs.push(...fs.readdirSync(path.join(tower, "patches")).map(dir => "patches/" + dir));
for (const dir of dirs) {
  const manifest = JSON.parse(fs.readFileSync(path.join(tower, dir, "manifest.json")));
  const expected = (manifest.revision ? "patches/" : "versions/") + manifest.version + (manifest.revision ? "-r" + manifest.revision : "");
  if (expected !== dir || engineFiles.some(file => !manifest.files[file]) || Object.keys(manifest.files).length !== engineFiles.length) throw new Error("Incomplete frozen manifest: " + dir);
  for (const [file, hash] of Object.entries(manifest.files)) {
    const bytes = fs.readFileSync(path.join(tower, dir, file));
    if (crypto.createHash("sha256").update(bytes).digest("hex").toUpperCase() !== hash) throw new Error("Frozen file changed: " + dir + "/" + file);
    if (dir === current && !bytes.equals(fs.readFileSync(path.join(tower, file)))) throw new Error("Current engine differs from frozen version");
  }
}
const html = fs.readFileSync(path.join(root, "tower.html"), "utf8");
for (const file of engineFiles) {
  if (!html.includes('src="assets/js/game/tower/' + current + '/' + file + '"')) throw new Error("HTML version mismatch: " + file);
}
console.log("Release validated: " + version);
if (!fs.existsSync(path.join(root, 'chaos-cards.html'))) throw new Error('Chaos Cards page missing');
{
  const purgeHtml = fs.readFileSync(path.join(root, 'purge.html'), 'utf8');
  const games = fs.readFileSync(path.join(root, 'games.html'), 'utf8');
  if (!/game\/purge\/engine\.js\?v=\d+/.test(purgeHtml) || !/game\/purge\/ui\.js\?v=\d+/.test(purgeHtml)) throw new Error('Purge page scripts missing');
  if (!games.includes('data-src="purge.html?gameos=1"')) throw new Error('Purge cartridge missing from GAME OS');
  console.log('Purge Protocol page validated: rules ' + require(path.join(root, 'assets/js/game/purge/engine.js')).RULES);
}
import(require('node:url').pathToFileURL(path.join(root,'assets/js/game/chaos-cards/cards.mjs')).href).then(({POOL,LIST})=>{
  if(POOL.length!==197||LIST.length!==222||POOL.some(c=>!c.themes.length))throw new Error('Chaos Cards catalog incomplete');
  const art=JSON.parse(fs.readFileSync(path.join(root,'assets/data/chaos-cards-art.json'),'utf8'));
  const entries=new Map(art.cards.map(c=>[c.id,c]));
  if(art.cards.length!==LIST.length||entries.size!==LIST.length||art.size[0]!==384||art.size[1]!==384)throw new Error('Card artwork manifest incomplete');
  for(const card of LIST){
    const file=path.join(root,'assets/img/chaos-cards/cards-v1',card.id+'.webp');
    const bytes=fs.readFileSync(file);
    const entry=entries.get(card.id);
    if(!entry||entry.bytes!==bytes.length||entry.sha256!==crypto.createHash('sha256').update(bytes).digest('hex'))throw new Error('Card artwork manifest mismatch: '+card.id);
    if(bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WEBP')throw new Error('Card art is not WebP: '+card.id);
  }
  console.log('Chaos Cards release validated: 197 cards / 25 templates');
  console.log('Chaos Cards artwork validated: 222 WebP illustrations');
}).catch(e=>{console.error(e);process.exitCode=1;});
