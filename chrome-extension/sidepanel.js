const RENDER_WORKFLOW = "generate-ranking-short.yml";

const els = {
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
  keywordChipsPreview: document.getElementById("keywordChipsPreview"),
  btnSearch: document.getElementById("btnSearch"),
  btnScanTabs: document.getElementById("btnScanTabs"),
  statusText: document.getElementById("statusText"),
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
  btnCopyTopicTitle: document.getElementById("btnCopyTopicTitle"),
  btnSendStudio: document.getElementById("btnSendStudio"),
};

let allVideos = [];
let pickedClips = [];
let activeSource = "all";
let pollTimer = null;
let isExtEnabled = true;
let savedChannels = ["@TheRank_Pulse"];
let topicManuallyEdited = false;
let lastAutoTopic = "";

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
        if (!savedChannels.length) savedChannels = ["@TheRank_Pulse"];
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

function loadSettings() {
  chrome.storage.local.get(
    [
      "rss_repo",
      "rss_branch",
      "rss_token",
      "rss_ext_picked",
      "rss_ext_enabled",
      "rss_ext_channels",
      "rss_ext_watermark",
      "rss_ext_topic",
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
        els.spWatermark.value = res.rss_ext_watermark || savedChannels[0] || "@TheRank_Pulse";
      }
      if (els.topicTitle && res.rss_ext_topic) {
        els.topicTitle.value = res.rss_ext_topic;
      }
      lastAutoTopic = "";
      topicManuallyEdited = false;
      syncTopicFromKeyword(true);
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
    els.previewMediaWrap.appendChild(v);
  } else if (clip.embed_url) {
    const f = document.createElement("iframe");
    f.src = clip.embed_url;
    f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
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
      ? '<button type="button" id="btnClearTray" class="btn btn-sm btn-ghost" style="padding:2px 6px;font-size:10px;">Clear</button>'
      : ""
  }`;
  document.getElementById("btnClearTray")?.addEventListener("click", () => {
    pickedClips = [];
    savePicked();
    renderTray();
    renderGrid();
  });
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

  els.btnSendStudio.disabled = pickedClips.length !== 5;
}

function renderGrid() {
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
      <div class="vthumb">
        <img src="${esc(clip.thumbnail)}" alt="" />
        <span class="vbadge">${esc(clip.source_label)}</span>
      </div>
      <div class="vbody">
        <div class="vtitle">${esc(clip.title)}</div>
        <div class="vactions">
          <button type="button" class="btn btn-ghost btn-play">▶</button>
          <button type="button" class="btn btn-ghost btn-title" title="इस वीडियो का टाइटल हेडर व MP4 नाम के लिए चुनें">📋</button>
          <button type="button" class="btn ${picked ? "btn-accent" : "btn-primary"} btn-pick">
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

    card.querySelector(".vthumb").addEventListener("click", () => openPreview(clip));
    card.querySelector(".btn-play").addEventListener("click", () => openPreview(clip));
    card.querySelector(".btn-title").addEventListener("click", () => applyClipTitleAsVideoTitle(clip.title));
    card.querySelector(".btn-pick").addEventListener("click", () => togglePick(clip));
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

/** Keep the video header title in sync with the keyword being searched. */
function syncTopicFromKeyword(force = false) {
  if (topicManuallyEdited) return;
  const generated = titleFromKeyword(els.searchQuery.value);
  if (!generated) return;
  if (!force && generated === lastAutoTopic && els.topicTitle.value.trim()) return;
  lastAutoTopic = generated;
  els.topicTitle.value = generated;
  chrome.storage.local.set({ rss_ext_topic: generated });
}

/** Use a copied/picked clip's title as the final video header & MP4 filename. */
function applyClipTitleAsVideoTitle(rawTitle) {
  const clean = String(rawTitle || "").trim();
  if (!clean) return;
  topicManuallyEdited = false;
  lastAutoTopic = clean;
  els.topicTitle.value = clean;
  chrome.storage.local.set({ rss_ext_topic: clean });
  els.statusText.textContent = `🏷️ वीडियो टाइटल सेट: "${clean}" — यही हेडर और MP4 नाम में आएगा`;
}

async function handleSearch(e) {
  e.preventDefault();
  const rawQuery = els.searchQuery.value.trim();
  const queries = parseSearchKeywords(rawQuery);
  if (!queries.length) return;

  syncTopicFromKeyword(true);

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
      persistPicked();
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
  const watermark = (els.spWatermark?.value || "").trim() || "@TheRank_Pulse";
  chrome.storage.local.set({ rss_ext_watermark: watermark, rss_ext_topic: topic });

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

els.btnPowerToggle.addEventListener("click", toggleExtensionPower);
els.btnSaveSpChannel.addEventListener("click", saveSpChannel);
els.topicTitle.addEventListener("input", () => {
  topicManuallyEdited = els.topicTitle.value.trim() !== lastAutoTopic;
  chrome.storage.local.set({ rss_ext_topic: els.topicTitle.value });
});
els.spWatermark.addEventListener("input", () => {
  chrome.storage.local.set({ rss_ext_watermark: els.spWatermark.value.trim() || "@TheRank_Pulse" });
  renderSpChannelPresets();
});
els.btnToggleSettings.addEventListener("click", () => els.settingsPanel.classList.toggle("hidden"));
els.btnSaveSettings.addEventListener("click", saveSettings);
els.searchForm.addEventListener("submit", handleSearch);
els.searchQuery.addEventListener("input", () => {
  renderKeywordChipsPreview();
  topicManuallyEdited = false;
  syncTopicFromKeyword(true);
});
els.cbSplitCommas?.addEventListener("change", () => {
  renderKeywordChipsPreview();
  topicManuallyEdited = false;
  syncTopicFromKeyword(true);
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

loadSettings();
