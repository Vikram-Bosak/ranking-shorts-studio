const SEARCH_WORKFLOW = "search-shorts.yml";
const RENDER_WORKFLOW = "generate-ranking-short.yml";

const els = {
  connBadge: document.getElementById("connBadge"),
  searchForm: document.getElementById("searchForm"),
  searchQuery: document.getElementById("searchQuery"),
  maxDuration: document.getElementById("maxDuration"),
  btnSearch: document.getElementById("btnSearch"),
  sourceTabs: document.getElementById("sourceTabs"),
  searchStatus: document.getElementById("searchStatus"),
  resultsGrid: document.getElementById("resultsGrid"),
  traySlots: document.getElementById("traySlots"),
  topicTitle: document.getElementById("topicTitle"),
  btnSendToStudio: document.getElementById("btnSendToStudio"),
  renderStatusCard: document.getElementById("renderStatusCard"),
  renderStatusBody: document.getElementById("renderStatusBody"),
  playerModal: document.getElementById("playerModal"),
  modalTitle: document.getElementById("modalTitle"),
  modalFrame: document.getElementById("modalFrame"),
  modalSourceLink: document.getElementById("modalSourceLink"),
  btnModalPick: document.getElementById("btnModalPick"),
  btnCloseModal: document.getElementById("btnCloseModal"),
};

let allResults = [];
let activeSource = "all";
let pickedClips = [];
let modalClip = null;
let searchPollTimer = null;
let renderPollTimer = null;

function getGhConfig() {
  return {
    repo: (localStorage.getItem("rss_repo") || "").trim(),
    branch: (localStorage.getItem("rss_branch") || "main").trim() || "main",
    token: (localStorage.getItem("rss_token") || "").trim(),
  };
}

function getGhHeaders() {
  const { token } = getGhConfig();
  const h = { Accept: "application/vnd.github+json" };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

function updateConnBadge() {
  const { repo, token } = getGhConfig();
  if (repo && token) {
    els.connBadge.className = "pill-status online";
    els.connBadge.textContent = `Connected: ${repo}`;
  } else {
    els.connBadge.className = "pill-status offline";
    els.connBadge.textContent = "GitHub Not Connected (Open Rank Studio first)";
  }
}

function fmtDur(sec) {
  if (sec === null || sec === undefined) return "Video";
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Instant browser searches (CORS-enabled, zero API keys)
async function searchDailymotionInstant(query, maxDur) {
  const params = new URLSearchParams({
    search: query,
    shorter_than: String(maxDur),
    longer_than: "4",
    fields: "id,title,duration,thumbnail_480_url,url,embed_url",
    limit: "12",
  });
  const res = await fetch(`https://api.dailymotion.com/videos?${params}`);
  if (!res.ok) return [];
  const data = await res.json();
  return (data.list || []).map((item) => ({
    id: `dm:${item.id}`,
    source: "dailymotion",
    source_label: "Dailymotion",
    title: item.title || item.id,
    duration: item.duration ?? null,
    thumbnail: item.thumbnail_480_url || "",
    url: item.url || `https://www.dailymotion.com/video/${item.id}`,
    embed_url: item.embed_url || `https://www.dailymotion.com/embed/video/${item.id}?autoplay=1`,
  }));
}

async function searchArchiveInstant(query) {
  const q = `(${query}) AND mediatype:movies`;
  const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier,title&rows=6&output=json`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const data = await res.json();
  return (data.response?.docs || []).map((doc) => ({
    id: `ia:${doc.identifier}`,
    source: "archive",
    source_label: "Internet Archive",
    title: doc.title || doc.identifier,
    duration: null,
    thumbnail: `https://archive.org/services/img/${doc.identifier}`,
    url: `https://archive.org/details/${doc.identifier}`,
    embed_url: `https://archive.org/embed/${doc.identifier}`,
  }));
}

function mergeResults(incoming) {
  const byId = new Map(allResults.map((r) => [r.id, r]));
  for (const item of incoming) {
    byId.set(item.id, item);
  }
  // Put YouTube Shorts first, then Dailymotion, then Archive
  const order = { youtube: 0, dailymotion: 1, archive: 2 };
  allResults = [...byId.values()].sort((a, b) => (order[a.source] ?? 9) - (order[b.source] ?? 9));
  updateSourceCounts();
  renderGrid();
}

function updateSourceCounts() {
  const counts = {
    all: allResults.length,
    youtube: allResults.filter((r) => r.source === "youtube").length,
    dailymotion: allResults.filter((r) => r.source === "dailymotion").length,
    archive: allResults.filter((r) => r.source === "archive").length,
  };
  els.sourceTabs.querySelectorAll(".filter-tab").forEach((btn) => {
    const src = btn.dataset.src;
    const base = src === "all" ? "All" : src === "youtube" ? "YouTube Shorts" : src === "dailymotion" ? "Dailymotion" : "Internet Archive";
    btn.textContent = `${base} (${counts[src] || 0})`;
  });
}

function isPicked(clipId) {
  return pickedClips.some((c) => c.id === clipId);
}

function togglePick(clip) {
  const idx = pickedClips.findIndex((c) => c.id === clip.id);
  if (idx >= 0) {
    pickedClips.splice(idx, 1);
  } else {
    if (pickedClips.length >= 5) {
      alert("5 क्लिप पहले ही चुने जा चुके हैं! नया जोड़ने के लिए पहले एक हटाएँ।");
      return;
    }
    pickedClips.push(clip);
  }
  renderTray();
  renderGrid();
  if (modalClip && modalClip.id === clip.id) {
    els.btnModalPick.textContent = isPicked(clip.id) ? "✓ Picked (Click to Remove)" : "☑ Pick for Ranking";
  }
}

function renderTray() {
  const slotsHtml = pickedClips
    .map((c, idx) => {
      const rank = 5 - idx;
      return `
        <div class="slot-chip" title="${escapeHtml(c.title)}">
          <strong style="color:var(--accent);">#${rank}</strong>
          <span class="slot-txt">${escapeHtml(c.title)}</span>
          <button type="button" data-rm="${escapeHtml(c.id)}">✕</button>
        </div>
      `;
    })
    .join("");

  els.traySlots.innerHTML = `
    <strong>Picked (${pickedClips.length}/5):</strong>
    ${slotsHtml || '<span class="hint">वीडियो कार्ड पर "+ Pick" दबाकर 5 क्लिप चुनें</span>'}
  `;
  els.traySlots.querySelectorAll("[data-rm]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.rm;
      pickedClips = pickedClips.filter((c) => c.id !== id);
      renderTray();
      renderGrid();
    });
  });

  els.btnSendToStudio.disabled = pickedClips.length !== 5;
}

function openModal(clip) {
  modalClip = clip;
  els.modalTitle.textContent = `${clip.source_label} · ${clip.title}`;
  els.modalFrame.src = clip.embed_url;
  els.modalSourceLink.href = clip.url;
  els.btnModalPick.textContent = isPicked(clip.id) ? "✓ Picked (Click to Remove)" : "☑ Pick for Ranking";
  els.playerModal.classList.remove("hidden");
}

function closeModal() {
  els.playerModal.classList.add("hidden");
  els.modalFrame.src = "";
  modalClip = null;
}

function renderGrid() {
  const list = activeSource === "all" ? allResults : allResults.filter((r) => r.source === activeSource);
  els.resultsGrid.innerHTML = "";
  if (!list.length) {
    els.resultsGrid.innerHTML = `<div class="hint">कोई वीडियो नहीं मिला। दूसरा कीवर्ड डालकर देखें।</div>`;
    return;
  }

  for (const clip of list) {
    const pickedIdx = pickedClips.findIndex((c) => c.id === clip.id);
    const picked = pickedIdx >= 0;
    const card = document.createElement("div");
    card.className = `clip-card ${picked ? "picked" : ""}`;
    card.innerHTML = `
      <div class="thumb-wrap">
        <img src="${escapeHtml(clip.thumbnail)}" alt="" loading="lazy" />
        <span class="badge-src">${escapeHtml(clip.source_label)}</span>
        <span class="badge-dur">${fmtDur(clip.duration)}</span>
      </div>
      <div class="clip-body">
        <div class="clip-title">${escapeHtml(clip.title)}</div>
        <div class="clip-actions">
          <button type="button" class="btn btn-secondary btn-watch">▶ Play</button>
          <button type="button" class="btn ${picked ? "btn-picked" : "btn-primary"} btn-pick">
            ${picked ? `✓ #${5 - pickedIdx}` : "+ Pick"}
          </button>
          <a class="btn btn-secondary" style="text-decoration:none;flex:0 0 auto;" href="${escapeHtml(clip.url)}" target="_blank" rel="noopener">↗</a>
        </div>
      </div>
    `;
    card.querySelector(".thumb-wrap").addEventListener("click", () => openModal(clip));
    card.querySelector(".btn-watch").addEventListener("click", () => openModal(clip));
    card.querySelector(".btn-pick").addEventListener("click", () => togglePick(clip));
    els.resultsGrid.appendChild(card);
  }
}

function parseTagJson(bodyText, startTag, endTag) {
  if (!bodyText) return null;
  const re = new RegExp(`${startTag}\\s*([\\s\\S]*?)\\s*${endTag}`);
  const m = bodyText.match(re);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

async function runGithubYoutubeSearch(query, maxDur) {
  const { repo, branch, token } = getGhConfig();
  if (!repo || !token) {
    els.searchStatus.textContent = "Instant Dailymotion/Archive परिणाम लोड हुए! (YouTube Shorts के लिए पहले Rank Studio में GitHub Connect करें)";
    return;
  }

  els.searchStatus.textContent = "⚡ Instant क्लिप्स लोड हुए; अब GitHub Actions से YouTube Shorts भी लाए जा रहे हैं (~15s)...";
  const dispatchedAt = Date.now();
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${SEARCH_WORKFLOW}/dispatches`,
      {
        method: "POST",
        headers: { ...getGhHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ ref: branch, inputs: { query, max_duration: String(maxDur) } }),
      }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    if (searchPollTimer) clearInterval(searchPollTimer);
    searchPollTimer = setInterval(async () => {
      try {
        const runsRes = await fetch(
          `https://api.github.com/repos/${repo}/actions/workflows/${SEARCH_WORKFLOW}/runs?per_page=5&_=${Date.now()}`,
          { headers: getGhHeaders(), cache: "no-store" }
        );
        if (!runsRes.ok) return;
        const runsData = await runsRes.json();
        const target = (runsData.workflow_runs || []).find(
          (r) => new Date(r.created_at).getTime() >= dispatchedAt - 15000
        );
        if (!target || target.status !== "completed") return;

        clearInterval(searchPollTimer);
        searchPollTimer = null;
        if (target.conclusion !== "success") {
          els.searchStatus.textContent = `YouTube सर्च रन फेल हुआ (${target.conclusion}); नीचे Instant परिणाम उपलब्ध हैं।`;
          return;
        }
        const relRes = await fetch(
          `https://api.github.com/repos/${repo}/releases/tags/search-${target.id}?_=${Date.now()}`,
          { headers: getGhHeaders(), cache: "no-store" }
        );
        if (!relRes.ok) return;
        const rel = await relRes.json();
        const searchJson = parseTagJson(rel.body, "<!-- SEARCH_JSON_START -->", "<!-- SEARCH_JSON_END -->");
        if (searchJson?.results) {
          mergeResults(searchJson.results);
          els.searchStatus.textContent = `✅ कुल ${allResults.length} शॉर्ट क्लिप्स लोड हुए (YouTube Shorts + Dailymotion + Archive)!`;
        }
      } catch {}
    }, 3000);
  } catch (err) {
    els.searchStatus.textContent = `YouTube सर्च शुरू नहीं हो सका (${err.message}); Instant परिणाम नीचे हैं।`;
  }
}

async function handleSearch(e) {
  e.preventDefault();
  const query = els.searchQuery.value.trim();
  if (!query) return;
  const maxDur = Number(els.maxDuration.value || 70);

  if (!els.topicTitle.value.trim()) {
    const cleanQ = query.replace(/\s+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    els.topicTitle.value = `Ranking ${cleanQ} Moments`;
  }

  allResults = [];
  updateSourceCounts();
  els.resultsGrid.innerHTML = `<div class="hint">🔍 "${escapeHtml(query)}" खोजा जा रहा है...</div>`;
  els.searchStatus.textContent = "Instant सोर्स खोजे जा रहे हैं...";

  const [dmRes, iaRes] = await Promise.allSettled([
    searchDailymotionInstant(query, maxDur),
    searchArchiveInstant(query),
  ]);
  const instant = [
    ...(dmRes.status === "fulfilled" ? dmRes.value : []),
    ...(iaRes.status === "fulfilled" ? iaRes.value : []),
  ];
  mergeResults(instant);

  runGithubYoutubeSearch(query, maxDur);
}

async function sendPickedToStudio() {
  if (pickedClips.length !== 5) return;
  const { repo, branch, token } = getGhConfig();
  if (!repo || !token) {
    alert("पहले Rank Studio में ⚙️ GitHub Connect पर जाकर अपना PAT सेव करें।");
    return;
  }

  const clipsPayload = pickedClips.map((c, idx) => ({
    rank: 5 - idx,
    url: c.url,
    title: c.title,
  }));
  const topicTitle = els.topicTitle.value.trim() || `Ranking ${els.searchQuery.value.trim() || "Viral"} Moments`;

  els.btnSendToStudio.disabled = true;
  els.renderStatusCard.classList.remove("hidden");
  els.renderStatusBody.innerHTML = `<div class="hint">🚀 5 चुने हुए क्लिप्स GitHub Actions पर भेजे जा रहे हैं...</div>`;

  const dispatchedAt = Date.now();
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${RENDER_WORKFLOW}/dispatches`,
      {
        method: "POST",
        headers: { ...getGhHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({
          ref: branch,
          inputs: {
            drive_folder_url: "",
            clip_urls_json: JSON.stringify(clipsPayload),
            topic_title: topicTitle,
            hook_duration: "6.0",
            watermark: "@TheRank_Pulse",
          },
        }),
      }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);

    if (renderPollTimer) clearInterval(renderPollTimer);
    renderPollTimer = setInterval(async () => {
      const runsRes = await fetch(
        `https://api.github.com/repos/${repo}/actions/workflows/${RENDER_WORKFLOW}/runs?per_page=5&_=${Date.now()}`,
        { headers: getGhHeaders(), cache: "no-store" }
      );
      if (!runsRes.ok) return;
      const runsData = await runsRes.json();
      const target = (runsData.workflow_runs || []).find(
        (r) => new Date(r.created_at).getTime() >= dispatchedAt - 15000
      );
      if (!target) return;

      const relRes = await fetch(
        `https://api.github.com/repos/${repo}/releases/tags/run-${target.id}?_=${Date.now()}`,
        { headers: getGhHeaders(), cache: "no-store" }
      );
      const rel = relRes.ok ? await relRes.json() : null;
      const logsMatch = rel?.body?.match(/<!-- LIVE_LOGS_START -->\s*([\s\S]*?)\s*<!-- LIVE_LOGS_END -->/);
      const logsTxt = logsMatch ? logsMatch[1].trim() : "";

      if (target.status !== "completed") {
        els.renderStatusBody.innerHTML = `
          <div><strong>🔄 Run #${target.run_number} (${target.status})</strong></div>
          <div class="log-terminal">${escapeHtml(logsTxt || "⏳ 5 क्लिप्स डाउनलोड और एडिट हो रहे हैं...")}</div>
          <div class="output-links"><a class="link-gh" href="${target.html_url}" target="_blank" rel="noopener">GitHub Run ↗</a></div>
        `;
        return;
      }

      clearInterval(renderPollTimer);
      renderPollTimer = null;
      els.btnSendToStudio.disabled = false;

      if (target.conclusion !== "success") {
        els.renderStatusBody.innerHTML = `<div><strong>❌ Run Failed (${target.conclusion})</strong></div><div class="log-terminal">${escapeHtml(logsTxt)}</div>`;
        return;
      }

      const resultJson = parseTagJson(rel?.body, "<!-- RESULT_JSON_START -->", "<!-- RESULT_JSON_END -->");
      const mp4Asset = (rel?.assets || []).find((a) => a.name.endsWith(".mp4"));
      const outName = resultJson?.output_filename || "ranking_short.mp4";
      els.renderStatusBody.innerHTML = `
        <div><strong>✅ Video Ready! (${escapeHtml(outName)})</strong></div>
        <div class="log-terminal">${escapeHtml(logsTxt)}</div>
        <div class="output-links">
          <a class="link-drive" href="index.html">🎬 Video Player में देखें</a>
          ${mp4Asset ? `<a class="link-mp4" href="${mp4Asset.browser_download_url}" download="${escapeHtml(outName)}" target="_blank" rel="noopener">⬇️ Download ${escapeHtml(outName)}</a>` : ""}
        </div>
      `;
    }, 3500);
  } catch (err) {
    els.btnSendToStudio.disabled = false;
    els.renderStatusBody.innerHTML = `<div style="color:#f87171;">❌ ${escapeHtml(err.message)}</div>`;
  }
}

// Events
els.searchForm.addEventListener("submit", handleSearch);
els.sourceTabs.querySelectorAll(".filter-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    els.sourceTabs.querySelectorAll(".filter-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activeSource = btn.dataset.src;
    renderGrid();
  });
});
els.btnCloseModal.addEventListener("click", closeModal);
els.playerModal.addEventListener("click", (e) => {
  if (e.target === els.playerModal) closeModal();
});
els.btnModalPick.addEventListener("click", () => {
  if (modalClip) togglePick(modalClip);
});
els.btnSendToStudio.addEventListener("click", sendPickedToStudio);

updateConnBadge();
renderTray();
