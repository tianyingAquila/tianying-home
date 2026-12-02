(function () {
  "use strict";

  const DEFAULT_CONFIG = {
    brand: "Tianying的巢",
    name: "Tianying",
    intro: "兴趣使然开发的个人小站",
    motto: "月落乌啼霜满天",
    mottos: [
      "月落乌啼霜满天",
      "千里江陵一日还",
      "莫使金樽空对月",
      "云自无心水自闲",
      "停车坐爱枫林晚",
    ],
    avatar: "assets/img/avatar.webp",
    background: "/assets/img/background.webp?v=20261102",
    github: "https://github.com/tianyingAquila",
    steam: {
      id: "76561199375770516",
      url: "https://steamcommunity.com/profiles/76561199375770516/",
    },
    social: [
      { name: "GitHub", url: "https://github.com/tianyingAquila", icon: "github" },
      { name: "B站", url: "https://space.bilibili.com/385516184", icon: "bilibili" },
    ],
    music: {
      cover: "assets/img/music-cover.webp",
      tracks: [
        {
          title: "Ex-Otogibanashi",
          artist: "ryo (supercell) / 夏吉ゆうこ / 早見沙織",
          src: "assets/music/ex-otogibanashi.mp3",
        },
        {
          title: "ワールドイズマイン (かぐや&月見ヤチヨ ver.) [CPK! Remix]",
          artist: "ryo (supercell) / 夏吉ゆうこ / 早見沙織",
          src: "assets/music/world-is-mine-cpk-remix.mp3",
        },
      ],
    },

    gallery: [
      { src: "assets/img/photo1.webp", caption: "" },
      { src: "assets/img/photo2.webp", caption: "" },
      { src: "assets/img/photo3.webp", caption: "" },
    ],
    icp: "",
  };

  const state = {
    config: { ...DEFAULT_CONFIG },
    messages: [],
    currentImageIndex: -1,
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function safeUrl(value, fallback = "#") {
    const text = String(value || "").trim();
    if (/^(https?:|mailto:|\/)/i.test(text)) {
      return text;
    }
    return fallback;
  }

  function formatTime(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function formatUptime(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    if (days > 0) {
      return `${days} 天 ${hours} 小时`;
    }
    const minutes = Math.floor((total % 3600) / 60);
    return `${hours} 小时 ${minutes} 分钟`;
  }

  async function request(action, options = {}) {
    const url = `api.php?action=${encodeURIComponent(action)}`;
    const init = {
      method: options.method || "GET",
      headers: options.headers || {},
      credentials: "same-origin",
    };
    if (options.cache) { init.cache = options.cache; }
    if (init.method !== "GET") {
      init.headers["X-Requested-With"] = "XMLHttpRequest";
    }
    if (options.body !== undefined) {
      init.body = options.body;
      if (!init.headers["Content-Type"] && !(options.body instanceof FormData)) {
        init.headers["Content-Type"] = "application/json";
      }
    }
    const response = await fetch(url, init);
    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      throw new Error("服务器返回了无法解析的数据");
    }
    if (!response.ok || !data.ok) {
      throw new Error(data.error || "请求失败");
    }
    return data.data;
  }

  function applyTheme(theme) {
    document.body.dataset.theme = theme;
    localStorage.setItem("tianying-theme", theme);
  }

  function setupTheme() {
    const saved = localStorage.getItem("tianying-theme") || "light";
    applyTheme(saved);
    $("themeToggle").addEventListener("click", () => {
      const next = document.body.dataset.theme === "dark" ? "light" : "dark";
      applyTheme(next);
    });
  }

  function renderBackground() {
    const bg = $("bg");
    // Refresh the bundled wallpaper even when the saved config keeps its original URL.
    const image = /^(\/)?assets\/img\/background\.webp$/.test(state.config.background)
      ? DEFAULT_CONFIG.background
      : state.config.background;
    if (image) {
      bg.style.setProperty("--bg-image", `url("${CSS.escape(image)}")`);
      bg.classList.add("has-image");
    } else {
      bg.classList.remove("has-image");
    }
  }

  function renderProfile() {
    document.title = state.config.brand || "Tianying的巢";
    $("brandText").textContent = state.config.brand || "Tianying的巢";
    $("nameText").textContent = state.config.name || "Tianying";
    $("introText").textContent = state.config.intro || "";
    $("mottoText").textContent = state.config.motto || "月落乌啼霜满天";
    $("avatarImg").src = state.config.avatar || DEFAULT_CONFIG.avatar;
    $("avatarImg").alt = state.config.name ? `${state.config.name} 的头像` : "头像";
    $("socialLinks").innerHTML = "";
    (state.config.social || []).forEach((item) => {
      const link = document.createElement("a");
      link.className = "social-link";
      link.href = safeUrl(item.icon === "github" || item.name === "GitHub" ? state.config.github || item.url : item.url);
      link.textContent = item.name || item.icon || "链接";
      if (/^https?:/i.test(item.url || "")) {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      }
      $("socialLinks").appendChild(link);
    });
    setupSteam();
  }

  function buildBeianItems() {
    const list = $("beianList");
    if (!list) {
      return;
    }
    list.replaceChildren();

    const icp = (state.config.icp || "").trim() || ["闽ICP备", "2026037169", "号-1"].join("");
    if (icp) {
      const link = document.createElement("a");
      link.className = "beian-item";
      link.href = "https://beian.miit.gov.cn/";
      link.target = "_blank";
      link.rel = "noopener noreferrer";

      const tag = document.createElement("span");
      tag.className = "beian-tag";
      tag.textContent = "ICP";

      const text = document.createElement("span");
      text.className = "beian-code";
      text.textContent = icp;

      const arrow = document.createElement("span");
      arrow.className = "beian-ext";
      arrow.setAttribute("aria-hidden", "true");
      arrow.textContent = "↗";

      link.append(tag, text, arrow);
      list.appendChild(link);
    }

    const gonganCode = ["350211", "0200", "2810"].join("");
    const gonganLink = document.createElement("a");
    gonganLink.className = "beian-item";
    gonganLink.href = `https://beian.mps.gov.cn/#/query/webSearch?code=${gonganCode}`;
    gonganLink.target = "_blank";
    gonganLink.rel = "noopener noreferrer";

    const badge = document.createElement("img");
    badge.className = "beian-badge";
    badge.src = "assets/img/gongan-beian.webp";
    badge.width = 16;
    badge.height = 17;
    badge.alt = "";

    const gonganText = document.createElement("span");
    gonganText.className = "beian-code";
    gonganText.textContent = `闽公网安备${gonganCode}号`;

    const gonganArrow = document.createElement("span");
    gonganArrow.className = "beian-ext";
    gonganArrow.setAttribute("aria-hidden", "true");
    gonganArrow.textContent = "↗";

    gonganLink.append(badge, gonganText, gonganArrow);
    list.appendChild(gonganLink);
  }

  function setupBeianModal() {
    const trigger = $("beianTrigger");
    const modal = $("beianModal");
    const closeBtn = $("beianClose");
    const list = $("beianList");
    if (!trigger || !modal || !closeBtn || !list) {
      return;
    }

    const open = () => {
      buildBeianItems();
      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add("is-open"));
      document.body.style.overflow = "hidden";
      closeBtn.focus({ preventScroll: true });
    };

    const close = () => {
      if (modal.hidden) {
        return;
      }
      modal.classList.remove("is-open");
      modal.hidden = true;
      list.replaceChildren();
      if ($("lightbox").hidden) {
        document.body.style.overflow = "";
      }
      trigger.focus({ preventScroll: true });
    };

    trigger.addEventListener("click", open);
    closeBtn.addEventListener("click", close);
    modal.addEventListener("click", (event) => {
      if (event.target === modal) {
        close();
      }
    });
    document.addEventListener("keydown", (event) => {
      if (!modal.hidden && event.key === "Escape") {
        close();
      }
    });
  }

  function setupSteam() {
    const steam = state.config.steam;
    if (!steam || !steam.url) {
      return;
    }
    const link = document.createElement("a");
    link.className = "social-link steam-link";
    link.href = safeUrl(steam.url, "#");
    if (/^https?:/i.test(steam.url || "")) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    const label = document.createElement("span");
    label.className = "steam-label";
    label.textContent = "Steam";
    const status = document.createElement("span");
    status.className = "steam-status";
    status.id = "steamStatus";
    status.textContent = "状态获取中…";
    link.appendChild(label);
    link.appendChild(status);
    $("socialLinks").appendChild(link);
  }

  function formatHours(minutes) {
    const total = Math.max(0, Math.floor(Number(minutes) || 0));
    if (total < 60) {
      return "不足 1 小时";
    }
    if (total < 600) {
      return `${(total / 60).toFixed(1)} 小时`;
    }
    return `${Math.round(total / 60)} 小时`;
  }

  function renderRecentGames(list) {
    const box = $("recentGames");
    const container = $("recentGamesList");
    if (!box || !container) {
      return;
    }
    const games = (Array.isArray(list) ? list : []).filter((game) => game && game.name);
    container.replaceChildren();
    if (!games.length) {
      box.hidden = true;
      return;
    }
    games.forEach((game) => {
      const item = document.createElement("li");
      item.className = "recent-game";
      if (typeof game.icon === "string" && game.icon.startsWith("api.php?action=steam_icon&")) {
        const icon = document.createElement("img");
        icon.className = "recent-game-icon";
        icon.src = game.icon;
        icon.alt = "";
        icon.width = 24;
        icon.height = 24;
        icon.loading = "lazy";
        icon.addEventListener("error", () => icon.remove());
        item.appendChild(icon);
      }
      const name = document.createElement("span");
      name.className = "recent-game-name";
      name.textContent = game.name;
      const time = document.createElement("span");
      time.className = "recent-game-time";
      time.textContent = formatHours(game.minutesTotal);
      if (Number(game.minutes2w) > 0) {
        time.title = `近两周 ${formatHours(game.minutes2w)}`;
      }
      item.appendChild(name);
      item.appendChild(time);
      container.appendChild(item);
    });
    box.hidden = false;
  }

  async function loadSteamStatus() {
    const status = $("steamStatus");
    if (!status) {
      return;
    }
    try {
      const data = await request("steam_status");
      status.textContent = data.display || (data.online ? "在线" : "离线");
      status.classList.toggle("is-online", Boolean(data.online));
      renderRecentGames(data.recent);
    } catch (error) {
      status.textContent = "状态暂不可用";
      renderRecentGames([]);
    }
  }

  function setupMottoSwap() {
    const mottos =
      Array.isArray(state.config.mottos) && state.config.mottos.length
        ? state.config.mottos
        : [state.config.motto || DEFAULT_CONFIG.motto];
    let index = mottos.indexOf(state.config.motto || DEFAULT_CONFIG.motto);
    if (index < 0) {
      index = 0;
    }
    $("mottoSwap").addEventListener("click", () => {
      index = (index + 1) % mottos.length;
      $("mottoText").textContent = mottos[index];
    });
  }

  function setupMusic() {
    const audio = $("musicAudio");
    const playButton = $("musicPlay");
    const cover = $("musicCover");
    const record = document.querySelector(".record-wrap");
    const progress = $("musicProgress");

    const musicConfig = state.config.music || {};
    let musicIndex = 0;
    let musicTracks = [];
    if (Array.isArray(musicConfig.tracks) && musicConfig.tracks.length) {
      musicTracks = musicConfig.tracks;
    } else if (musicConfig.src) {
      musicTracks = [
        {
          title: musicConfig.title || "未命名曲目",
          artist: musicConfig.artist || "Tianying",
          src: musicConfig.src,
        },
      ];
    } else {
      musicTracks = DEFAULT_CONFIG.music.tracks;
    }

    cover.src = state.config.music.cover || DEFAULT_CONFIG.music.cover;

    function loadTrack(index) {
      if (!musicTracks.length) {
        return;
      }
      musicIndex = (index + musicTracks.length) % musicTracks.length;
      const track = musicTracks[musicIndex];
      const wasPlaying = !audio.paused;
      audio.src = track.src || "";
      $("musicTitle").textContent = track.title || "未命名曲目";
      $("musicArtist").textContent = track.artist || "Tianying";
      audio.load();
      if (wasPlaying) {
        audio.play().catch(() => {});
      }
    }

    function togglePlay() {
      if (audio.paused) {
        audio.play().catch(() => {
          // 浏览器可能拦截自动播放，用户点击后通常可以播放。
        });
      } else {
        audio.pause();
      }
    }

    function updatePlayState() {
      const playing = !audio.paused;
      playButton.innerHTML = playing ? "&#10074;&#10074;" : "&#9654;";
      playButton.setAttribute("aria-label", playing ? "暂停" : "播放");
      record.classList.toggle("playing", playing);
    }

    function updateProgress() {
      if (!Number.isFinite(audio.duration) || audio.duration <= 0) {
        progress.value = "0";
        $("totalTime").textContent = "00:00";
        return;
      }
      const percent = (audio.currentTime / audio.duration) * 100;
      progress.value = String(percent);
      progress.style.setProperty("--value", `${percent}%`);
      $("currentTime").textContent = formatTime(audio.currentTime);
      $("totalTime").textContent = formatTime(audio.duration);
    }

    audio.addEventListener("loadedmetadata", updateProgress);
    audio.addEventListener("timeupdate", updateProgress);
    audio.addEventListener("play", updatePlayState);
    audio.addEventListener("pause", updatePlayState);
    audio.addEventListener("ended", () => {
      loadTrack(musicIndex + 1);
      if (audio.paused) {
        audio.play().catch(() => {});
      }
    });

    playButton.addEventListener("click", togglePlay);
    $("musicPrev").addEventListener("click", () => {
      if (audio.currentTime > 3) {
        audio.currentTime = 0;
      } else {
        loadTrack(musicIndex - 1);
        audio.play().catch(() => {});
      }
    });
    $("musicNext").addEventListener("click", () => {
      loadTrack(musicIndex + 1);
      audio.play().catch(() => {});
    });
    progress.addEventListener("input", () => {
      if (!Number.isFinite(audio.duration)) {
        return;
      }
      const percent = Number(progress.value) || 0;
      audio.currentTime = (percent / 100) * audio.duration;
      progress.style.setProperty("--value", `${percent}%`);
    });

    loadTrack(0);
  }

  function renderMessages() {
    const list = $("messageList");
    list.innerHTML = "";
    if (!state.messages.length) {
      const empty = document.createElement("p");
      empty.className = "empty-hint";
      empty.textContent = "还没有留言，来做第一个吧。";
      list.appendChild(empty);
      return;
    }
    state.messages.forEach((message) => {
      const item = document.createElement("div");
      item.className = "message-item";
      const avatar = document.createElement("div");
      avatar.className = "message-avatar";
      avatar.textContent = (message.name || "客").slice(0, 1);
      const body = document.createElement("div");
      body.className = "message-body";
      const meta = document.createElement("div");
      meta.className = "message-meta";
      const name = document.createElement("span");
      name.className = "message-name";
      name.textContent = message.name || "访客";
      const time = document.createElement("span");
      const date = new Date((message.time || 0) * 1000);
      time.textContent = isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN", { hour12: false });
      meta.append(name, time);
      const text = document.createElement("p");
      text.className = "message-text";
      text.textContent = message.text;
      body.append(meta, text);
      item.append(avatar, body);
      list.appendChild(item);
    });
  }

  async function loadMessages() {
    try {
      state.messages = await request("messages", { cache: "no-store" });
    } catch (error) {
      state.messages = [];
    }
    renderMessages();
  }

  function setupGuestbook() {
    const form = $("messageForm");
    const nameInput = $("guestName");
    const messageInput = $("guestMessage");
    const count = $("charCount");
    const status = $("messageStatus");

    $("guestbookHelp").addEventListener("click", () => {
      $("guestbookHelp").classList.toggle("tooltip-open");
    });

    messageInput.addEventListener("input", () => {
      count.textContent = `${messageInput.value.length} / 20`;
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const message = messageInput.value.trim();
      if (!message) {
        return;
      }
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      status.textContent = "正在发送…";
      try {
        state.messages = await request("message", {
          method: "POST",
          body: JSON.stringify({
            name: nameInput.value.trim(),
            message,
          }),
        });
        messageInput.value = "";
        nameInput.value = "";
        count.textContent = "0 / 20";
        status.textContent = "已发送";
        renderMessages();
      } catch (error) {
        status.textContent = error.message || "发送失败";
      } finally {
        button.disabled = false;
        window.setTimeout(() => {
          status.textContent = "";
        }, 3000);
      }
    });
  }

  let galleryTimer = null;
  let galleryIndex = 0;

  function stopGalleryAutoplay() {
    if (galleryTimer) {
      window.clearInterval(galleryTimer);
      galleryTimer = null;
    }
  }

  function startGalleryAutoplay() {
    stopGalleryAutoplay();
    galleryTimer = window.setInterval(() => {
      const images = state.config.gallery || [];
      if (images.length > 1) {
        moveGallery((galleryIndex + 1) % images.length);
      }
    }, 4200);
  }

  function moveGallery(index) {
    const images = state.config.gallery || [];
    if (!images.length) {
      return;
    }
    galleryIndex = (index + images.length) % images.length;
    const track = $("galleryTrack");
    track.style.transform = `translateX(-${galleryIndex * 100}%)`;
    const dots = Array.from($("galleryDots").querySelectorAll(".carousel-dot"));
    dots.forEach((dot, dotIndex) => {
      dot.classList.toggle("active", dotIndex === galleryIndex);
    });
  }

  function setupGalleryControls() {
    $("galleryPrev").addEventListener("click", () => moveGallery(galleryIndex - 1));
    $("galleryNext").addEventListener("click", () => moveGallery(galleryIndex + 1));
    const carousel = $("galleryCarousel");
    carousel.addEventListener("mouseenter", stopGalleryAutoplay);
    carousel.addEventListener("mouseleave", startGalleryAutoplay);

    let startX = 0;
    carousel.addEventListener("touchstart", (event) => {
      startX = event.touches[0].clientX;
      stopGalleryAutoplay();
    }, { passive: true });
    carousel.addEventListener("touchend", (event) => {
      const endX = event.changedTouches[0].clientX;
      const diff = startX - endX;
      if (Math.abs(diff) > 45) {
        moveGallery(galleryIndex + (diff > 0 ? 1 : -1));
      }
      startGalleryAutoplay();
    }, { passive: true });
  }

  function renderGallery() {
    const track = $("galleryTrack");
    const dots = $("galleryDots");
    track.innerHTML = "";
    dots.innerHTML = "";
    galleryIndex = 0;
    const images = state.config.gallery || [];
    if (!images.length) {
      const empty = document.createElement("p");
      empty.className = "empty-hint";
      empty.textContent = "图片还没有放进来。";
      track.appendChild(empty);
      return;
    }
    images.forEach((image, index) => {
      const slide = document.createElement("div");
      slide.className = "gallery-slide";
      const img = document.createElement("img");
      img.src = image.src;
      img.width = 1200;
      img.height = 820;
      img.loading = index === 0 ? "eager" : "lazy";
      img.decoding = "async";
      img.alt = image.caption || `图片 ${index + 1}`;
      slide.appendChild(img);
      if (image.caption) {
        const caption = document.createElement("p");
        caption.className = "gallery-caption";
        caption.textContent = image.caption;
        slide.appendChild(caption);
      }
      slide.addEventListener("click", () => openLightbox(index));
      track.appendChild(slide);

      const dot = document.createElement("button");
      dot.type = "button";
      dot.className = "carousel-dot";
      dot.setAttribute("aria-label", `切换到第 ${index + 1} 张`);
      dot.addEventListener("click", () => moveGallery(index));
      dots.appendChild(dot);
    });
    moveGallery(0);
    startGalleryAutoplay();
  }

  function openLightbox(index) {
    const images = state.config.gallery || [];
    if (!images[index]) {
      return;
    }
    state.currentImageIndex = index;
    $("lightboxImg").src = images[index].src;
    $("lightboxImg").alt = images[index].caption || "照片大图";
    $("lightboxCaption").textContent = images[index].caption || "";
    $("lightbox").hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeLightbox() {
    $("lightbox").hidden = true;
    document.body.style.overflow = "";
  }

  function setupLightbox() {
    $("lightboxClose").addEventListener("click", closeLightbox);
    $("lightbox").addEventListener("click", (event) => {
      if (event.target === $("lightbox")) {
        closeLightbox();
      }
    });
    document.addEventListener("keydown", (event) => {
      if (!$("lightbox").hidden && event.key === "Escape") {
        closeLightbox();
      }
    });
  }

  function setupParticles() {
    const container = $("bgParticles");
    const count = window.innerWidth < 620 ? 10 : 18;
    for (let i = 0; i < count; i += 1) {
      const dot = document.createElement("span");
      dot.className = "particle";
      const size = 2 + Math.random() * 4;
      dot.style.left = `${Math.random() * 100}%`;
      dot.style.width = `${size}px`;
      dot.style.height = `${size}px`;
      dot.style.animationDuration = `${8 + Math.random() * 10}s`;
      dot.style.animationDelay = `${Math.random() * 8}s`;
      dot.style.opacity = String(0.35 + Math.random() * 0.5);
      container.appendChild(dot);
    }
  }

  function setupSakura() {
    const container = $("sakura");
    const count = window.innerWidth < 620 ? 12 : 20;
    for (let i = 0; i < count; i += 1) {
      const petal = document.createElement("span");
      petal.className = "petal";
      petal.style.left = `${Math.random() * 100}%`;
      petal.style.animationDuration = `${7 + Math.random() * 8}s`;
      petal.style.animationDelay = `${Math.random() * 8}s`;
      petal.style.setProperty("--petal-scale", String(0.65 + Math.random() * 0.75));
      container.appendChild(petal);
    }
  }

  function setupUptime() {
    const updateUptime = async () => {
      try {
        const data = await request("uptime");
        $("uptimeText").textContent = formatUptime(data.uptimeSeconds);
      } catch (error) {
        $("uptimeText").textContent = "--";
      }
    };
    updateUptime();
    window.setInterval(updateUptime, 60000);
  }

  async function init() {
    setupTheme();
    setupParticles();
    setupSakura();
    setupUptime();
    setupLightbox();
    setupBeianModal();
    setupGalleryControls();

    try {
      state.config = await request("config");
    } catch (error) {
      state.config = { ...DEFAULT_CONFIG };
    }

    renderBackground();
    renderProfile();
    loadSteamStatus();
    setupMottoSwap();
    setupMusic();
    renderGallery();
    setupGuestbook();
    loadMessages();
    window.dispatchEvent(new Event('os:home-ready'));
  }

  init();
})();
