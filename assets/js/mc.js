"use strict";

const islands = document.querySelector("#island-list");
const controls = document.querySelector(".island-controls");
const [previous, next] = controls.querySelectorAll("button");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

function updateIslandControls() {
  previous.disabled = islands.scrollLeft < 2;
  next.disabled = islands.scrollLeft + islands.clientWidth >= islands.scrollWidth - 2;
}

function moveIsland(step) {
  const [first, second] = islands.children;
  const stride = second.offsetLeft - first.offsetLeft;
  const index = Math.round(islands.scrollLeft / stride);
  islands.scrollTo({ left: (index + step) * stride, behavior: reduceMotion.matches ? "instant" : "smooth" });
}

controls.hidden = false;
controls.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (button) moveIsland(Number(button.dataset.step));
});
islands.addEventListener("scroll", updateIslandControls, { passive: true });
islands.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  moveIsland(event.key === "ArrowRight" ? 1 : -1);
});
new ResizeObserver(updateIslandControls).observe(islands);
updateIslandControls();

const copy = document.querySelector("#copy-ip");
const serverAddress = document.querySelector("#server-ip");
const status = document.querySelector("#copy-status");
let copyTimer;

copy.hidden = false;
copy.addEventListener("click", async () => {
  clearTimeout(copyTimer);
  try {
    await navigator.clipboard.writeText(serverAddress.textContent.trim());
    status.textContent = "服务器地址已复制";
    copy.textContent = "已复制";
  } catch {
    const range = document.createRange();
    range.selectNodeContents(serverAddress);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    status.textContent = "已选中服务器地址，请手动复制";
    copy.textContent = "请手动复制";
  }
  copyTimer = setTimeout(() => { copy.textContent = "复制地址"; }, 2200);
});

const serverStatus = document.querySelector("#server-status");

async function refreshServerStatus() {
  try {
    const response = await fetch("api.php?action=mc_status", { signal: AbortSignal.timeout(4000) });
    if (!response.ok) throw new Error("Status request failed");
    const { data } = await response.json();
    serverStatus.dataset.online = String(data.online);
    serverStatus.textContent = data.online ? `在线 ${data.players} / ${data.maxPlayers} 人` : "暂时无法连接游戏服务器";
  } catch {
    serverStatus.dataset.online = "false";
    serverStatus.textContent = "暂时无法获取在线人数";
  }
  serverStatus.hidden = false;
}

refreshServerStatus();
setInterval(() => { if (!document.hidden) refreshServerStatus(); }, 60_000);
