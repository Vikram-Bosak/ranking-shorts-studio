const RENDER_WORKFLOW = "generate-ranking-short.yml";

const els = {
  spVersionBadge: document.getElementById("spVersionBadge"),
  btnClearAllTop: document.getElementById("btnClearAllTop"),
  btnPowerToggle: document.getElementById("btnPowerToggle"),
  btnToggleSettings: document.getElementById("btnToggleSettings"),
  settingsPanel: document.getElementById("settingsPanel"),
  ghRepo: document.getElementById("ghRepo"),
  ghBranch: document.getElementById("ghBranch"),
  ghToken: document.getElementById("ghToken"),
  btnSaveSettings: document.getElementById("btnSaveSettings"),
  settingsMsg: document.getElementById("settingsMsg"),

  searchForm: document.getElementById("searchForm"),
  searchQuery: document.getElementById("searchQuery"),
  cbSplitCommas: document.getElementById("cbSplitCommas"),
  cbHoverPreview: document.getElementById("cbHoverPreview"),
  keywordChipsPreview: document.getElementById("keywordChipsPreview"),
  btnSearch: document.getElementById("btnSearch"),
  btnScanTabs: document.getElementById("btnScanTabs"),
  statusText: document.getElementById("statusText"),
  fullLimitBanner: document.getElementById("fullLimitBanner"),
  btnClearAllBanner: document.getElementById("btnClearAllBanner"),
  filterTabs: document.getElementById("filterTabs"),

  previewBox: document.getElementById("previewBox"),
  previewTitle: document.getElementById("previewTitle"),
  previewMediaWrap: document.getElementById("previewMediaWrap"),
  btnClosePreview: document.getElementById("btnClosePreview"),

  renderCard: document.getElementById("renderCard"),
  renderBody: document.getElementById("renderBody"),

  resultsGrid: document.getElementById("resultsGrid"),
  traySlots: document.getElementById("traySlots"),
  spChannelPresets: document.getElementById("spChannelPresets"),
  spWatermark: document.getElementById("spWatermark"),
  btnSaveSpChannel: document.getElementById("btnSaveSpChannel"),
  topicTitle: document.getElementById("topicTitle"),
  topicModeBadge: document.getElementById("topicModeBadge"),
  btnClearTopicTitle: document.getElementById("btnClearTopicTitle"),
  btnCopyTopicTitle: document.getElementById("btnCopyTopicTitle"),
  btnSendStudio: document.getElementById("btnSendStudio"),
};

let allVideos = [];
let pickedClips = [];
let activeSource = "all";
let pollTimer = null;
let isExtEnabled = true;
let isHoverPreviewEnabled = true;
let savedChannels = ["@RankLatch"];
let topicManuallyEdited = false;
let lastAutoTopic = "";
const igPreviewCache = new Map();
const igPreviewInFlight = new Map();
let activeCardHover = null;
let pendingCardHoverTimer = null;

function prefetchIgMp4(clip) {
  if (!clip || clip.source !== "instagram" || clip.direct_mp4 || !clip.url) return Promise.resolve("");
  if (igPreviewCache.has(clip.id)) {
    clip.direct_mp4 = igPreviewCache.get(clip.id);
    return Promise.resolve(clip.direct_mp4);
  }
  if (igPreviewInFlight.has(clip.id)) return igPreviewInFlight.get(clip.id);
  const job = new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: "RESOLVE_IG_DIRECT_MP4", url: clip.url }, (resp) => {
        const mp4 = resp?.direct_mp4 || "";
        if (mp4) {
          igPreviewCache.set(clip.id, mp4);
          clip.direct_mp4 = mp4;
        }
        resolve(mp4);
      });
    } catch {
      resolve("");
    }
  }).finally(() => {
    igPreviewInFlight.delete(clip.id);
  });
  igPreviewInFlight.set(clip.id, job);
  return job;
}

function esc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function updatePowerUI(enabled) {
  isExtEnabled = enabled !== false;
  if (!els.btnPowerToggle) return;
  els.btnPowerToggle.textContent = isExtEnabled ? "● ON" : "○ OFF";
  els.btnPowerToggle.classList.toggle("power-on", isExtEnabled);
  els.btnPowerToggle.classList.toggle("power-off", !isExtEnabled);
}

function toggleExtensionPower() {
  const nextState = !isExtEnabled;
  updatePowerUI(nextState);
  chrome.runtime.sendMessage({ type: "SET_EXTENSION_ENABLED", enabled: nextState }, () => {
    els.statusText.textContent = nextState
      ? "✅ एक्सटेंशन ON है — YouTube, TikTok व Instagram पर + Pick बटन दिखेंगे।"
      : "⏸️ एक्सटेंशन OFF है — पेज से + Pick बटन हटा दिए गए हैं।";
  });
}

function renderSpChannelPresets() {
  if (!els.spChannelPresets) return;
  const current = (els.spWatermark?.value || "").trim();
  els.spChannelPresets.innerHTML = "";
  for (const ch of savedChannels) {
    const pill = document.createElement("span");
    pill.className = `sp-ch-pill${ch === current ? " active" : ""}`;
    pill.innerHTML = `<span class="ch-name">${esc(ch)}</span>${
      savedChannels.length > 1 ? `<button type="button" class="del-ch" title="Remove">×</button>` : ""
    }`;
    pill.querySelector(".ch-name").addEventListener("click", () => {
      els.spWatermark.value = ch;
      chrome.storage.local.set({ rss_ext_watermark: ch });
      renderSpChannelPresets();
    });
    const delBtn = pill.querySelector(".del-ch");
    if (delBtn) {
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        savedChannels = savedChannels.filter((x) => x !== ch);
        if (!savedChannels.length) savedChannels = ["@RankLatch"];
        chrome.storage.local.set({ rss_ext_channels: savedChannels });
        renderSpChannelPresets();
      });
    }
    els.spChannelPresets.appendChild(pill);
  }
}

function saveSpChannel() {
  const ch = (els.spWatermark?.value || "").trim();
  if (!ch) return;
  if (!savedChannels.includes(ch)) {
    savedChannels.push(ch);
  }
  chrome.storage.local.set({ rss_ext_channels: savedChannels, rss_ext_watermark: ch }, () => {
    renderSpChannelPresets();
    els.statusText.textContent = `✓ चैनल वॉटरमार्क "${ch}" सेव हो गया!`;
  });
}

function updateTopicModeBadge() {
  if (!els.topicModeBadge) return;
  const val = (els.topicTitle?.value || "").trim();
  if (!val) {
    els.topicModeBadge.classList.add("hidden");
    return;
  }
  els.topicModeBadge.classList.remove("hidden");
  els.topicModeBadge.textContent = topicManuallyEdited ? "🔒 Custom Title" : "Auto";
}

function clearAllPicked() {
  pickedClips = [];
  savePicked();
  chrome.runtime.sendMessage({ type: "CLEAR_PICKED_VIDEOS" }).catch(() => {});
  renderTray();
  renderGrid();
  els.statusText.textContent = "🗑️ सभी चुने हुए वीडियो हटा दिए गए (0/5)।";
}

function loadSettings() {
  chrome.storage.local.get(
    [
      "rss_repo",
      "rss_branch",
      "rss_token",
      "rss_ext_picked",
      "rss_ext_enabled",
      "rss_ext_hover_preview",
      "rss_ext_channels",
      "rss_ext_watermark",
      "rss_ext_topic",
      "rss_ext_topic_manual",
      "rss_active_render",
    ],
    (res) => {
      els.ghRepo.value = res.rss_repo || "Vikram-Bosak/ranking-shorts-studio";
      els.ghBranch.value = res.rss_branch || "main";
      els.ghToken.value = res.rss_token || "";
      if (Array.isArray(res.rss_ext_picked)) {
        pickedClips = res.rss_ext_picked.slice(0, 5);
      }
      if (Array.isArray(res.rss_ext_channels) && res.rss_ext_channels.length) {
        savedChannels = res.rss_ext_channels;
      }
      if (els.spWatermark) {
        els.spWatermark.value = res.rss_ext_watermark || savedChannels[0] || "@RankLatch";
      }
      isHoverPreviewEnabled = res.rss_ext_hover_preview !== false;
      if (els.cbHoverPreview) els.cbHoverPreview.checked = isHoverPreviewEnabled;

      const savedTopic = String(res.rss_ext_topic || "").trim();
      if (els.topicTitle && savedTopic) {
        els.topicTitle.value = savedTopic;
        topicManuallyEdited = res.rss_ext_topic_manual !== false;
        lastAutoTopic = topicManuallyEdited ? "" : savedTopic;
      } else {
        lastAutoTopic = "";
        topicManuallyEdited = false;
        syncTopicFromKeyword(false);
      }
      updateTopicModeBadge();
      updatePowerUI(res.rss_ext_enabled !== false);
      renderSpChannelPresets();
      renderTray();
      renderGrid();

      const active = res.rss_active_render;
      if (active?.dispatchedAt && Date.now() - active.dispatchedAt < 25 * 60 * 1000 && els.ghToken.value.trim()) {
        els.renderCard.classList.remove("hidden");
        startRenderPolling(active.repo || els.ghRepo.value.trim(), els.ghToken.value.trim(), active.dispatchedAt);
      }
    }
  );
}

function saveSettings() {
  const repo = els.ghRepo.value.trim() || "Vikram-Bosak/ranking-shorts-studio";
  const branch = els.ghBranch.value.trim() || "main";
  const token = els.ghToken.value.trim();
  chrome.storage.local.set({ rss_repo: repo, rss_branch: branch, rss_token: token }, () => {
    els.settingsMsg.textContent = "✓ Saved!";
    setTimeout(() => {
      els.settingsPanel.classList.add("hidden");
    }, 600);
  });
}

function savePicked() {
  chrome.storage.local.set({ rss_ext_picked: pickedClips });
}

function mergeVideos(items) {
  const byId = new Map(allVideos.map((v) => [v.id, v]));
  for (const item of items) {
    if (item && item.id && ["youtube", "tiktok", "instagram"].includes(item.source)) {
      byId.set(item.id, item);
    }
  }
  const order = { tiktok: 0, instagram: 1, youtube: 2 };
  allVideos = [...byId.values()].sort((a, b) => (order[a.source] ?? 9) - (order[b.source] ?? 9));
  updateCounts();
  renderGrid();
}

function updateCounts() {
  const map = {
    all: allVideos.length,
    youtube: allVideos.filter((v) => v.source === "youtube").length,
    tiktok: allVideos.filter((v) => v.source === "tiktok").length,
    instagram: allVideos.filter((v) => v.source === "instagram").length,
  };
  const labels = { all: "All", youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram" };
  els.filterTabs.querySelectorAll(".ftab").forEach((btn) => {
    const s = btn.dataset.src;
    btn.textContent = `${labels[s]} (${map[s] || 0})`;
  });
}

function togglePick(clip) {
  const idx = pickedClips.findIndex((c) => c.id === clip.id);
  if (idx >= 0) {
    pickedClips.splice(idx, 1);
  } else {
    if (pickedClips.length >= 5) {
      els.statusText.textContent = "5 क्लिप पहले ही चुने जा चुके हैं! नया जोड़ने के लिए एक हटाएँ।";
      return;
    }
    pickedClips.push(clip);
  }
  savePicked();
  renderTray();
  renderGrid();
  if (idx < 0 && pickedClips.length === 5) {
    els.statusText.textContent = "🚀 5/5 वीडियो चुने गए — Rank Studio खुल रहा है...";
    chrome.runtime.sendMessage({
      type: "OPEN_RANK_STUDIO",
      clips: pickedClips,
      topic: els.topicTitle?.value.trim() || "",
      watermark: els.spWatermark?.value.trim() || "",
    });
  }
}

function openPreview(clip) {
  els.previewTitle.textContent = `${clip.source_label}: ${clip.title}`;
  els.previewMediaWrap.innerHTML = "";

  if (clip.direct_mp4) {
    const v = document.createElement("video");
    v.src = clip.direct_mp4;
    v.controls = true;
    v.autoplay = true;
    v.playsInline = true;
    v.preload = "auto";
    els.previewMediaWrap.appendChild(v);
  } else if (clip.embed_url) {
    const f = document.createElement("iframe");
    f.src = clip.embed_url;
    f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    f.referrerPolicy = "strict-origin-when-cross-origin";
    f.allowFullscreen = true;
    els.previewMediaWrap.appendChild(f);
  } else {
    const wrap = document.createElement("div");
    wrap.style.cssText = "padding:10px 0;text-align:center;";
    if (clip.thumbnail) {
      const img = document.createElement("img");
      img.src = clip.thumbnail;
      img.style.cssText = "max-width:100%;max-height:190px;border-radius:8px;display:block;margin:0 auto 8px;";
      wrap.appendChild(img);
    }
    const msg = document.createElement("div");
    msg.className = "hint";
    msg.textContent = `${clip.source_label} साइड पैनल में डायरेक्ट एम्बेड ब्लॉक करता है — टैब में खोलकर देखें और "+ Pick This Video" दबाएँ:`;
    wrap.appendChild(msg);

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "btn btn-primary btn-sm";
    openBtn.style.marginTop = "8px";
    openBtn.textContent = `↗ Open in Tab (${clip.source_label})`;
    openBtn.addEventListener("click", () => chrome.tabs.create({ url: clip.url, active: true }));
    wrap.appendChild(openBtn);
    els.previewMediaWrap.appendChild(wrap);
  }
  els.previewBox.classList.remove("hidden");
}

function renderTray() {
  const pills = pickedClips
    .map((c, idx) => {
      const rank = 5 - idx;
      return `
        <div class="slot-pill" title="${esc(c.title)}">
          <strong style="color:var(--accent);">#${rank}</strong>
          <span>${esc(c.title)}</span>
          <button type="button" data-title-idx="${idx}" title="इस वीडियो का टाइटल हेडर व MP4 नाम के लिए चुनें">📋</button>
          <button type="button" data-rm="${esc(c.id)}">✕</button>
        </div>
      `;
    })
    .join("");

  els.traySlots.innerHTML = `<strong style="font-size:11px;">Picked (${pickedClips.length}/5):</strong> ${
    pills || '<span class="hint">नीचे से 5 वीडियो चुनें</span>'
  } ${
    pickedClips.length
      ? '<button type="button" id="btnClearTray" class="tray-clear-btn">🗑 Clear All</button>'
      : ""
  }`;
  document.getElementById("btnClearTray")?.addEventListener("click", clearAllPicked);
  els.traySlots.querySelectorAll("[data-title-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const clip = pickedClips[Number(btn.dataset.titleIdx)];
      if (clip) applyClipTitleAsVideoTitle(clip.title);
    });
  });
  els.traySlots.querySelectorAll("[data-rm]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.rm;
      pickedClips = pickedClips.filter((c) => c.id !== id);
      savePicked();
      renderTray();
      renderGrid();
    });
  });

  if (els.btnClearAllTop) {
    const count = pickedClips.length;
    els.btnClearAllTop.classList.toggle("hidden", count === 0);
    els.btnClearAllTop.classList.toggle("is-full", count >= 5);
    els.btnClearAllTop.textContent = count >= 5 ? "🗑 Clear (5/5 Full)" : `🗑 Clear (${count}/5)`;
  }
  if (els.fullLimitBanner) {
    els.fullLimitBanner.classList.toggle("hidden", pickedClips.length < 5);
  }

  els.btnSendStudio.disabled = pickedClips.length !== 5;
}

function stopCardHoverPreview() {
  if (pendingCardHoverTimer) {
    clearTimeout(pendingCardHoverTimer);
    pendingCardHoverTimer = null;
  }
  const st = activeCardHover;
  activeCardHover = null;
  if (!st) return;
  if (st.timerId) clearTimeout(st.timerId);
  if (st.tickId) clearInterval(st.tickId);
  if (st.loadTimeoutId) clearTimeout(st.loadTimeoutId);
  if (st.bootTimerId) clearTimeout(st.bootTimerId);
  if (st.videoEl) {
    try {
      st.videoEl.pause();
      st.videoEl.removeAttribute("src");
      st.videoEl.load();
    } catch {}
  }
  if (st.layerEl) st.layerEl.remove();
}

function startCardHoverPreview(thumbEl, clip) {
  if (!isHoverPreviewEnabled || !thumbEl?.isConnected) return;
  stopCardHoverPreview();

  const layer = document.createElement("div");
  layer.className = "hover-preview-layer";

  const pill = document.createElement("div");
  pill.className = "hover-preview-pill";
  pill.textContent = "⏳ Loading...";

  const track = document.createElement("div");
  track.className = "hover-preview-track";
  const fill = document.createElement("div");
  fill.className = "hover-preview-fill";
  track.appendChild(fill);

  layer.appendChild(pill);
  layer.appendChild(track);
  thumbEl.appendChild(layer);

  const st = {
    layerEl: layer,
    videoEl: null,
    timerId: null,
    tickId: null,
    loadTimeoutId: null,
    bootTimerId: null,
  };
  activeCardHover = st;

  const createTimer = (onDone) => {
    const DURATION_MS = 6000;
    let started = false;
    let finished = false;
    let buffering = false;
    let playedMs = 0;
    let lastResumeAt = 0;

    const tick = () => {
      if (activeCardHover !== st || finished) return;
      const elapsed = playedMs + (!buffering && lastResumeAt ? Date.now() - lastResumeAt : 0);
      fill.style.width = `${Math.min(100, (elapsed / DURATION_MS) * 100)}%`;
      if (elapsed >= DURATION_MS) {
        finished = true;
        if (st.tickId) {
          clearInterval(st.tickId);
          st.tickId = null;
        }
        fill.style.width = "100%";
        pill.textContent = "✓ 6s done";
        onDone?.();
        return;
      }
      if (buffering) {
        pill.textContent = "⏳ Buffering...";
      } else {
        const rem = Math.max(1, Math.ceil((DURATION_MS - elapsed) / 1000));
        pill.textContent = `▶ ${rem}s`;
      }
    };

    const api = {
      begin() {
        if (activeCardHover !== st || finished) return;
        if (st.loadTimeoutId) {
          clearTimeout(st.loadTimeoutId);
          st.loadTimeoutId = null;
        }
        if (!started) {
          started = true;
          buffering = false;
          lastResumeAt = Date.now();
          if (st.tickId) clearInterval(st.tickId);
          st.tickId = setInterval(tick, 120);
          tick();
        } else if (buffering) {
          buffering = false;
          lastResumeAt = Date.now();
          tick();
        }
      },
      pauseForBuffer() {
        if (activeCardHover !== st || finished || !started || buffering) return;
        playedMs += Math.max(0, Date.now() - lastResumeAt);
        lastResumeAt = 0;
        buffering = true;
        tick();
      },
      stop() {
        finished = true;
        if (st.tickId) {
          clearInterval(st.tickId);
          st.tickId = null;
        }
        if (st.loadTimeoutId) {
          clearTimeout(st.loadTimeoutId);
          st.loadTimeoutId = null;
        }
      },
      armTimeout() {
        if (st.loadTimeoutId) clearTimeout(st.loadTimeoutId);
        st.loadTimeoutId = setTimeout(() => {
          if (activeCardHover !== st || started || finished) return;
          api.stop();
          pill.textContent = "Slow load";
        }, 12000);
      },
    };
    return api;
  };

  const mountVideo = (src) => {
    const v = document.createElement("video");
    v.src = src;
    v.muted = true;
    v.playsInline = true;
    v.autoplay = true;
    v.preload = "auto";
    v.style.opacity = "0";
    v.style.transition = "opacity 0.18s ease";

    const timer = createTimer(() => {
      try {
        v.pause();
      } catch {}
    });

    const reveal = () => {
      if (activeCardHover !== st) return;
      v.style.opacity = "1";
    };

    v.addEventListener("loadeddata", reveal, { once: true });
    v.addEventListener("playing", () => {
      if (activeCardHover !== st) return;
      reveal();
      timer.begin();
    });
    v.addEventListener("timeupdate", () => {
      if (activeCardHover !== st) return;
      if (v.currentTime > 0.02 && !v.paused) {
        reveal();
        timer.begin();
      }
    });
    v.addEventListener("waiting", () => timer.pauseForBuffer());
    v.addEventListener("stalled", () => timer.pauseForBuffer());
    v.addEventListener("error", () => {
      if (activeCardHover !== st) return;
      timer.stop();
      pill.textContent = "No preview";
    });
    pill.textContent = "⏳ Loading...";
    timer.armTimeout();
    layer.insertBefore(v, layer.firstChild);
    st.videoEl = v;
    try {
      v.load();
    } catch {}
    v.play().catch(() => {});
  };

  const mountIframe = (src) => {
    const f = document.createElement("iframe");
    f.src = src;
    f.allow = "autoplay; encrypted-media; picture-in-picture";
    f.referrerPolicy = "strict-origin-when-cross-origin";
    f.style.opacity = "0";
    f.style.transition = "opacity 0.2s ease";

    const timer = createTimer(() => {
      f.remove();
    });

    pill.textContent = "⏳ Loading video...";
    f.addEventListener(
      "load",
      () => {
        if (activeCardHover !== st) return;
        f.style.opacity = "1";
        st.bootTimerId = setTimeout(() => {
          if (activeCardHover !== st) return;
          timer.begin();
        }, 700);
      },
      { once: true }
    );
    f.addEventListener(
      "error",
      () => {
        if (activeCardHover !== st) return;
        timer.stop();
        pill.textContent = "No preview";
      },
      { once: true }
    );
    timer.armTimeout();
    layer.insertBefore(f, layer.firstChild);
  };

  if (clip.direct_mp4) {
    mountVideo(clip.direct_mp4);
    return;
  }
  if (clip.source === "youtube" && clip.embed_url) {
    const sep = clip.embed_url.includes("?") ? "&" : "?";
    mountIframe(`${clip.embed_url}${sep}preview=1&mute=1&start=0&end=6&controls=0`);
    return;
  }
  if (clip.source === "instagram") {
    prefetchIgMp4(clip).then((mp4) => {
      if (activeCardHover !== st) return;
      if (mp4) {
        mountVideo(mp4);
      } else {
        pill.textContent = "No preview";
      }
    });
    return;
  }
  if (clip.source === "tiktok" && clip.embed_url) {
    mountIframe(`${clip.embed_url}?autoplay=1&muted=1`);
    return;
  }
  pill.textContent = "No preview";
}

function renderGrid() {
  stopCardHoverPreview();
  const list = activeSource === "all" ? allVideos : allVideos.filter((v) => v.source === activeSource);
  els.resultsGrid.innerHTML = "";
  if (!list.length) {
    els.resultsGrid.innerHTML = `<div class="hint" style="grid-column:1/-1;">अभी कोई क्लिप नहीं दिखी। कीवर्ड सर्च करें या खुले टैब स्कैन करें।</div>`;
    return;
  }

  for (const clip of list) {
    const pIdx = pickedClips.findIndex((c) => c.id === clip.id);
    const picked = pIdx >= 0;
    const card = document.createElement("div");
    card.className = `vcard ${picked ? "picked" : ""}`;
    card.innerHTML = `
      <div class="vthumb" title="6 सेकंड प्रीव्यू के लिए माउस ऊपर रखें — क्लिक करके पूरा देखें">
        <img src="${esc(clip.thumbnail)}" alt="" />
        <span class="vbadge">${esc(clip.source_label)}</span>
      </div>
      <div class="vbody">
        <div class="vtitle">${esc(clip.title)}</div>
        <div class="vactions">
          <button type="button" class="btn btn-ghost btn-play">▶</button>
          <button type="button" class="btn btn-ghost btn-title" title="इस वीडियो का टाइटल हेडर व MP4 नाम के लिए चुनें">📋</button>
          <button type="button" class="btn ${picked ? "btn-accent is-picked" : "btn-primary"} btn-pick" title="${picked ? "क्लिक करके Untick / हटाएँ" : "इस वीडियो को चुनें"}">
            ${picked ? `✓ #${5 - pIdx}` : "+ Pick"}
          </button>
          ${
            clip.direct_mp4
              ? `<button type="button" class="btn btn-ghost btn-dl" title="Download MP4">⬇️</button>`
              : `<a class="btn btn-ghost" href="${esc(clip.url)}" target="_blank" rel="noopener" title="Open Link">↗</a>`
          }
        </div>
      </div>
    `;

    const thumbEl = card.querySelector(".vthumb");
    thumbEl.addEventListener("click", () => openPreview(clip));
    thumbEl.addEventListener("mouseenter", () => {
      if (!isHoverPreviewEnabled) return;
      if (clip.source === "instagram") prefetchIgMp4(clip);
      if (pendingCardHoverTimer) clearTimeout(pendingCardHoverTimer);
      pendingCardHoverTimer = setTimeout(() => {
        pendingCardHoverTimer = null;
        startCardHoverPreview(thumbEl, clip);
      }, 180);
    });
    thumbEl.addEventListener("mouseleave", () => {
      stopCardHoverPreview();
    });

    const pickBtn = card.querySelector(".btn-pick");
    if (picked) {
      pickBtn.addEventListener("mouseenter", () => {
        pickBtn.textContent = "✕ Untick";
      });
      pickBtn.addEventListener("mouseleave", () => {
        pickBtn.textContent = `✓ #${5 - pIdx}`;
      });
    }

    card.querySelector(".btn-play").addEventListener("click", () => openPreview(clip));
    card.querySelector(".btn-title").addEventListener("click", () => applyClipTitleAsVideoTitle(clip.title));
    pickBtn.addEventListener("click", () => togglePick(clip));
    card.querySelector(".btn-dl")?.addEventListener("click", () => {
      chrome.runtime.sendMessage({
        type: "DOWNLOAD_DIRECT_URL",
        url: clip.direct_mp4,
        filename: `${clip.source}_${clip.id.replace(":", "_")}.mp4`,
      });
    });
    els.resultsGrid.appendChild(card);
  }
}

async function scanOpenTabs() {
  if (!isExtEnabled) {
    els.statusText.textContent = "⏸️ एक्सटेंशन OFF है — स्कैन करने के लिए ऊपर ON दबाएँ।";
    return;
  }
  els.statusText.textContent = "🧲 खुले TikTok/Instagram/YouTube टैब्स स्कैन हो रहे हैं...";
  chrome.runtime.sendMessage({ type: "SCAN_OPEN_TABS" }, (resp) => {
    const vids = resp?.videos || [];
    mergeVideos(vids);
    els.statusText.textContent = `✅ कुल ${allVideos.length} क्लिप्स लोड हुए (${vids.length} खुले टैब्स से)।`;
  });
}

function parseSearchKeywords(raw) {
  const txt = String(raw || "").trim();
  if (!txt) return [];
  if (els.cbSplitCommas && !els.cbSplitCommas.checked) {
    return [txt];
  }
  const parts = txt
    .split(/[,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const unique = [];
  const seen = new Set();
  for (const p of parts) {
    const k = p.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      unique.push(p);
    }
    if (unique.length >= 5) break;
  }
  return unique;
}

function renderKeywordChipsPreview() {
  if (!els.keywordChipsPreview) return;
  const queries = parseSearchKeywords(els.searchQuery.value);
  if (queries.length <= 1) {
    els.keywordChipsPreview.classList.add("hidden");
    els.keywordChipsPreview.innerHTML = "";
    return;
  }
  const platCount = document.querySelectorAll(".plat-cb:checked").length || 1;
  const chips = queries
    .map((q, i) => `<span class="kw-chip">${i + 1}. ${esc(q)}</span>`)
    .join("");
  els.keywordChipsPreview.innerHTML = `${chips}<span class="kw-chip meta">→ ${queries.length * platCount} टैब खुलेंगे</span>`;
  els.keywordChipsPreview.classList.remove("hidden");
}

function titleFromKeyword(rawQuery) {
  const queries = parseSearchKeywords(rawQuery);
  if (!queries.length) return "";
  const cleanQ = queries[0].replace(/\s+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const hasMoments = /\b(moments|fails|clips|shorts)\b/i.test(cleanQ);
  return hasMoments ? `Ranking ${cleanQ}` : `Ranking ${cleanQ} Moments`;
}

/** Keep the video header title in sync with the keyword ONLY when user hasn't set a custom title. */
function syncTopicFromKeyword(force = false) {
  if (topicManuallyEdited) return;
  const currentVal = els.topicTitle.value.trim();
  if (currentVal && currentVal !== lastAutoTopic) {
    topicManuallyEdited = true;
    chrome.storage.local.set({ rss_ext_topic: currentVal, rss_ext_topic_manual: true });
    updateTopicModeBadge();
    return;
  }
  const generated = titleFromKeyword(els.searchQuery.value);
  if (!generated) return;
  if (!force && generated === lastAutoTopic && currentVal) return;
  lastAutoTopic = generated;
  els.topicTitle.value = generated;
  chrome.storage.local.set({ rss_ext_topic: generated, rss_ext_topic_manual: false });
  updateTopicModeBadge();
}

/** Use a copied/picked clip's title as the final video header & MP4 filename (locked!). */
function applyClipTitleAsVideoTitle(rawTitle) {
  const clean = String(rawTitle || "").trim();
  if (!clean) return;
  topicManuallyEdited = true;
  lastAutoTopic = "";
  els.topicTitle.value = clean;
  chrome.storage.local.set({ rss_ext_topic: clean, rss_ext_topic_manual: true });
  updateTopicModeBadge();
  els.statusText.textContent = `🏷️ वीडियो टाइटल लॉक: "${clean}" — यही हेडर और MP4 नाम में आएगा`;
}

async function handleSearch(e) {
  e.preventDefault();
  const rawQuery = els.searchQuery.value.trim();
  const queries = parseSearchKeywords(rawQuery);
  if (!queries.length) return;

  if (!els.topicTitle.value.trim()) {
    syncTopicFromKeyword(true);
  }

  const selectedPlats = [...document.querySelectorAll(".plat-cb:checked")].map((c) => c.value);
  if (!selectedPlats.length) {
    els.statusText.textContent = "कम से कम 1 प्लेटफ़ॉर्म चुनें (YouTube, TikTok या Instagram)।";
    return;
  }

  allVideos = [];
  updateCounts();
  const totalTabs = queries.length * selectedPlats.length;
  els.statusText.textContent =
    queries.length > 1
      ? `🔍 ${queries.length} कीवर्ड्स × ${selectedPlats.length} प्लेटफ़ॉर्म (${totalTabs} टैब) खोजे जा रहे हैं...`
      : `🔍 "${queries[0]}" खोजा जा रहा है...`;

  const tabPlats = selectedPlats.filter((p) => ["youtube", "tiktok", "instagram"].includes(p));
  if (tabPlats.length) {
    updatePowerUI(true);
    els.statusText.textContent =
      queries.length > 1
        ? `🌐 ${queries.length} कीवर्ड्स के ${tabPlats.join(", ")} (${queries.length * tabPlats.length} टैब) खुल रहे हैं!`
        : `🌐 ${tabPlats.join(", ")} टैब्स खुल रहे हैं — हर वीडियो पर + Pick दबाएँ!`;
    chrome.runtime.sendMessage({ type: "OPEN_PLATFORM_TABS", queries, platforms: tabPlats }, () => {
      setTimeout(scanOpenTabs, 2500);
      setTimeout(scanOpenTabs, 5500);
      setTimeout(scanOpenTabs, 9000);
      setTimeout(scanOpenTabs, 13000);
    });
  }

  if (selectedPlats.includes("youtube")) {
    chrome.runtime.sendMessage({ type: "SEARCH_YOUTUBE", queries }, (resp) => {
      const items = resp?.videos || [];
      mergeVideos(items);
      if (!tabPlats.length) {
        els.statusText.textContent = `⚡ ${items.length} YouTube Shorts मिले!`;
      }
    });
  }
}

function startRenderPolling(repo, token, dispatchedAt) {
  if (pollTimer) clearInterval(pollTimer);
  const check = async () => {
    const rRes = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${RENDER_WORKFLOW}/runs?per_page=5&_=${Date.now()}`,
      { headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` }, cache: "no-store" }
    );
    if (!rRes.ok) return;
    const rData = await rRes.json();
    const target = (rData.workflow_runs || []).find(
      (r) => new Date(r.created_at).getTime() >= dispatchedAt - 15000
    );
    if (!target) {
      els.renderBody.innerHTML = `<div class="hint">⏳ GitHub Actions क्लाउड मशीन शुरू हो रही है... (Rank Studio में लाइव लॉग्स खुल चुके हैं)</div>`;
      return;
    }

    const relRes = await fetch(
      `https://api.github.com/repos/${repo}/releases/tags/run-${target.id}?_=${Date.now()}`,
      { headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` }, cache: "no-store" }
    );
    const rel = relRes.ok ? await relRes.json() : null;
    const lm = rel?.body?.match(/<!-- LIVE_LOGS_START -->\s*([\s\S]*?)\s*<!-- LIVE_LOGS_END -->/);
    const logs = lm ? lm[1].trim() : "";

    if (target.status !== "completed") {
      els.renderBody.innerHTML = `
        <strong>🔄 Run #${target.run_number} (${target.status})</strong>
        <div class="log-box">${esc(logs || "⏳ 5 क्लिप्स डाउनलोड और एडिट हो रहे हैं...")}</div>
      `;
      return;
    }

    clearInterval(pollTimer);
    pollTimer = null;
    chrome.storage.local.remove("rss_active_render");
    els.btnSendStudio.disabled = false;

    const mp4Asset = (rel?.assets || []).find((a) => a.name.endsWith(".mp4"));
    const pagesUrl = `https://${repo.split("/")[0].toLowerCase()}.github.io/${repo.split("/")[1]}/`;
    els.renderBody.innerHTML = `
      <strong>✅ Video Ready! (${target.conclusion})</strong>
      <div class="log-box">${esc(logs)}</div>
      <div class="row-actions" style="margin-top:8px;">
        <a class="btn btn-sm btn-primary" style="text-decoration:none;" href="${pagesUrl}" target="_blank">🎬 Watch in Studio</a>
        ${mp4Asset ? `<a class="btn btn-sm btn-accent" style="text-decoration:none;" href="${mp4Asset.browser_download_url}" target="_blank">⬇️ Download MP4</a>` : ""}
      </div>
    `;
  };
  check();
  pollTimer = setInterval(check, 3500);
}

async function sendToRankStudio() {
  if (pickedClips.length !== 5) return;
  const repo = els.ghRepo.value.trim();
  const branch = els.ghBranch.value.trim() || "main";
  const token = els.ghToken.value.trim();

  if (!repo || !token) {
    els.settingsPanel.classList.remove("hidden");
    els.settingsMsg.textContent = "पहले GitHub PAT डालकर Save करें।";
    return;
  }

  let resolvedClips = pickedClips;
  try {
    const enrichResp = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "ENRICH_PICKED_CLIPS", clips: pickedClips }, (r) => resolve(r));
    });
    if (enrichResp?.ok && Array.isArray(enrichResp.clips) && enrichResp.clips.length === pickedClips.length) {
      resolvedClips = enrichResp.clips;
      pickedClips = resolvedClips;
      savePicked();
    }
  } catch {
    // Fallback to original clips if background enrichment fails
  }

  const payloadClips = resolvedClips.map((c, idx) => ({
    rank: 5 - idx,
    url: c.url,
    title: c.title,
    ...(c.direct_mp4 && String(c.direct_mp4).length < 2500 ? { direct_mp4: c.direct_mp4 } : {}),
  }));
  const topic = els.topicTitle.value.trim() || "Ranking Viral Moments";
  const watermark = (els.spWatermark?.value || "").trim() || "@RankLatch";
  chrome.storage.local.set({
    rss_ext_watermark: watermark,
    rss_ext_topic: topic,
    rss_ext_topic_manual: topicManuallyEdited,
  });

  els.btnSendStudio.disabled = true;
  els.renderCard.classList.remove("hidden");
  els.renderBody.innerHTML = `<div class="hint">🚀 5 क्लिप्स "${esc(watermark)}" वॉटरमार्क के साथ GitHub Actions पर भेजे जा रहे हैं...</div>`;

  const dispatchedAt = Date.now();
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${RENDER_WORKFLOW}/dispatches`,
      {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ref: branch,
          inputs: {
            clip_urls_json: JSON.stringify(payloadClips),
            topic_title: topic,
            hook_duration: "6.0",
            watermark,
          },
        }),
      }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    chrome.storage.local.set({
      rss_active_render: { repo, branch, topic, watermark, dispatchedAt },
    });
    chrome.runtime.sendMessage({
      type: "OPEN_RANK_STUDIO",
      repo,
      branch,
      token,
      topic,
      watermark,
      clips: pickedClips,
      dispatchedAt,
    });
    startRenderPolling(repo, token, dispatchedAt);
  } catch (err) {
    els.btnSendStudio.disabled = false;
    els.renderBody.innerHTML = `<span style="color:#f87171;">❌ ${esc(err.message)}</span>`;
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "PICKED_UPDATED" && Array.isArray(msg.picked)) {
    pickedClips = msg.picked.slice(0, 5);
    renderTray();
    renderGrid();
  }
  if (msg.type === "LIVE_TAB_VIDEOS" && Array.isArray(msg.videos)) {
    mergeVideos(msg.videos);
    els.statusText.textContent = `📡 लाइव टैब से ${allVideos.length} क्लिप्स लोड हुए!`;
  }
});

els.btnClearAllTop?.addEventListener("click", clearAllPicked);
els.btnClearAllBanner?.addEventListener("click", clearAllPicked);
els.btnPowerToggle.addEventListener("click", toggleExtensionPower);
els.btnSaveSpChannel.addEventListener("click", saveSpChannel);
els.topicTitle.addEventListener("input", () => {
  const val = els.topicTitle.value.trim();
  topicManuallyEdited = Boolean(val) && val !== lastAutoTopic;
  chrome.storage.local.set({
    rss_ext_topic: val,
    rss_ext_topic_manual: topicManuallyEdited,
  });
  updateTopicModeBadge();
});
els.btnClearTopicTitle?.addEventListener("click", () => {
  els.topicTitle.value = "";
  topicManuallyEdited = false;
  lastAutoTopic = "";
  chrome.storage.local.set({ rss_ext_topic: "", rss_ext_topic_manual: false });
  updateTopicModeBadge();
  els.topicTitle.focus();
});
els.btnCopyTopicTitle?.addEventListener("click", async () => {
  const val = els.topicTitle.value.trim();
  if (!val) {
    els.statusText.textContent = "कॉपी करने के लिए पहले कोई Video Title लिखें।";
    return;
  }
  try {
    await navigator.clipboard.writeText(val);
    els.statusText.textContent = `📋 Title कॉपी हो गया: "${val}"`;
  } catch {
    els.topicTitle.select();
    els.statusText.textContent = "Title सेलेक्ट कर दिया — Ctrl+C से कॉपी करें।";
  }
});
els.spWatermark.addEventListener("input", () => {
  chrome.storage.local.set({ rss_ext_watermark: els.spWatermark.value.trim() || "@RankLatch" });
  renderSpChannelPresets();
});
els.btnToggleSettings.addEventListener("click", () => els.settingsPanel.classList.toggle("hidden"));
els.btnSaveSettings.addEventListener("click", saveSettings);
els.searchForm.addEventListener("submit", handleSearch);
els.searchQuery.addEventListener("input", () => {
  renderKeywordChipsPreview();
  if (!topicManuallyEdited) {
    syncTopicFromKeyword(false);
  }
});
els.cbSplitCommas?.addEventListener("change", () => {
  renderKeywordChipsPreview();
  if (!topicManuallyEdited) {
    syncTopicFromKeyword(false);
  }
});
els.cbHoverPreview?.addEventListener("change", () => {
  isHoverPreviewEnabled = Boolean(els.cbHoverPreview.checked);
  if (!isHoverPreviewEnabled) stopCardHoverPreview();
  chrome.storage.local.set({ rss_ext_hover_preview: isHoverPreviewEnabled });
  els.statusText.textContent = isHoverPreviewEnabled
    ? "▶ 6-सेकंड Hover Preview ON हो गया।"
    : "⏸️ Hover Preview OFF कर दिया गया।";
});
document.querySelectorAll(".plat-cb").forEach((cb) => cb.addEventListener("change", renderKeywordChipsPreview));
els.btnScanTabs.addEventListener("click", scanOpenTabs);
els.btnClosePreview.addEventListener("click", () => {
  els.previewBox.classList.add("hidden");
  els.previewMediaWrap.innerHTML = "";
});
els.btnSendStudio.addEventListener("click", sendToRankStudio);

els.filterTabs.querySelectorAll(".ftab").forEach((btn) => {
  btn.addEventListener("click", () => {
    els.filterTabs.querySelectorAll(".ftab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activeSource = btn.dataset.src;
    renderGrid();
  });
});

try {
  const manifestVer = chrome.runtime?.getManifest?.().version;
  if (manifestVer && els.spVersionBadge) {
    els.spVersionBadge.textContent = `v${manifestVer}`;
  }
} catch {}

loadSettings();
