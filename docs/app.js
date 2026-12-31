const WORKFLOW_FILE = "generate-ranking-short.yml";
const DEFAULT_DRIVE_FOLDERS = [
  { name: "@RankLatch", folder_url: "https://drive.google.com/drive/folders/1azgIiUZA7CEJK05i5EOdpDAGzsqVKsw9" },
  { name: "@ViralVibe", folder_url: "https://drive.google.com/drive/folders/1aVKAx1JdVMDbBc4mwBujZr8boIb15ZAX" },
];
const REMOVED_CHANNEL_ALIASES = new Map([
  ["@therank_pulse", "@RankLatch"],
  ["therank_pulse", "@RankLatch"],
  ["@viralvibeshorts-f4d", "@ViralVibe"],
  ["viralvibeshorts-f4d", "@ViralVibe"],
  ["@channel3", ""],
  ["channel3", ""],
]);

function normalizeChannelHandle(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const lower = s.toLowerCase();
  if (REMOVED_CHANNEL_ALIASES.has(lower)) {
    return REMOVED_CHANNEL_ALIASES.get(lower);
  }
  return s;
}

const els = {
  btnThemeToggle: document.getElementById("btnThemeToggle"),
  setupPanel: document.getElementById("setupPanel"),
  btnToggleSetup: document.getElementById("btnToggleSetup"),
  connBadge: document.getElementById("connBadge"),
  ghRepo: document.getElementById("ghRepo"),
  ghBranch: document.getElementById("ghBranch"),
  ghToken: document.getElementById("ghToken"),
  btnVerifyGh: document.getElementById("btnVerifyGh"),
  ghCheckMsg: document.getElementById("ghCheckMsg"),

  inputDriveUrl: null,
  selectedClipsBox: document.getElementById("selectedClipsBox"),
  btnClearClips: document.getElementById("btnClearClips"),
  topicTitle: document.getElementById("topicTitle"),
  topicFeedback: document.getElementById("topicFeedback"),
  hookDuration: document.getElementById("hookDuration"),
  hookDurVal: document.getElementById("hookDurVal"),

  titleWhite: document.getElementById("titleWhite"),
  titleAccent: document.getElementById("titleAccent"),
  titleCyan: document.getElementById("titleCyan"),
  watermark: document.getElementById("watermark"),
  channelPresets: document.getElementById("channelPresets"),
  btnSaveChannel: document.getElementById("btnSaveChannel"),
  btnEditDriveFolders: document.getElementById("btnEditDriveFolders"),
  driveFoldersEditBox: document.getElementById("driveFoldersEditBox"),
  driveFoldersGrid: document.getElementById("driveFoldersGrid"),

  btnGenerate: document.getElementById("btnGenerate"),
  btnRefreshRuns: document.getElementById("btnRefreshRuns"),
  activeRunCard: document.getElementById("activeRunCard"),
  activeRunBox: document.getElementById("activeRunBox"),
  runsHistory: document.getElementById("runsHistory"),

  previewTabs: document.getElementById("previewTabs"),
  btnModePreview: document.getElementById("btnModePreview"),
  btnModePlayer: document.getElementById("btnModePlayer"),
  templateView: document.getElementById("templateView"),
  playerView: document.getElementById("playerView"),
  outputVideoPlayer: document.getElementById("outputVideoPlayer"),
  playerMeta: document.getElementById("playerMeta"),
  playerActions: document.getElementById("playerActions"),
  pvBanner: document.getElementById("pvBanner"),
  pvWhite: document.getElementById("pvWhite"),
  pvRed: document.getElementById("pvRed"),
  pvCyan: document.getElementById("pvCyan"),
  pvLadder: document.getElementById("pvLadder"),
  pvWatermark: document.getElementById("pvWatermark"),
};

let activePreviewRank = 5;
let pollTimer = null;
let studioClips = [];

function esc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function decodeExtPayload(b64) {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

function loadStudioClips() {
  try {
    const raw = JSON.parse(localStorage.getItem("rss_studio_clips") || "[]");
    if (Array.isArray(raw)) {
      studioClips = raw.slice(0, 5);
    }
  } catch {
    studioClips = [];
  }
}

function saveStudioClips() {
  localStorage.setItem("rss_studio_clips", JSON.stringify(studioClips));
}

function renderSelectedClipsBox() {
  if (!els.selectedClipsBox) return;
  const rowsHtml = [5, 4, 3, 2, 1]
    .map((rank, idx) => {
      const clip = studioClips[idx] || { rank, url: "", title: "", source_label: "" };
      const labelTxt = clip.title
        ? `${clip.source_label ? `[${clip.source_label}] ` : ""}${clip.title}`
        : `Clip #${rank} (Chrome Extension से + Pick करें या URL पेस्ट करें)`;
      return `
        <div class="ext-clip-row">
          <div class="ext-clip-rank">#${rank}</div>
          <div class="ext-clip-info">
            <div class="ext-clip-meta" title="${esc(labelTxt)}">${esc(labelTxt)}</div>
            <input type="url" class="ext-clip-url" data-idx="${idx}" value="${esc(clip.url || "")}" placeholder="https://www.youtube.com/shorts/... or TikTok/IG URL" />
          </div>
          <div class="ext-clip-actions">
            ${clip.url ? `<a class="btn btn-secondary btn-sm" style="text-decoration:none;" href="${esc(clip.url)}" target="_blank" rel="noopener" title="Watch video">▶ Watch</a>` : ""}
          </div>
        </div>
      `;
    })
    .join("");
  els.selectedClipsBox.innerHTML = rowsHtml;

  els.selectedClipsBox.querySelectorAll(".ext-clip-url").forEach((inp) => {
    inp.addEventListener("input", () => {
      const idx = Number(inp.dataset.idx);
      const rank = 5 - idx;
      const cur = studioClips[idx] || { rank, title: `Clip #${rank}` };
      cur.url = inp.value.trim();
      cur.rank = rank;
      studioClips[idx] = cur;
      saveStudioClips();
    });
  });
}

function consumeExtensionPayloadFromHash() {
  const hash = window.location.hash || "";
  const m = hash.match(/ext_payload=([^&]+)/);
  if (!m) return { hasPayload: false, dispatchedAt: 0 };

  try {
    const payload = decodeExtPayload(decodeURIComponent(m[1]));
    if (payload.repo) localStorage.setItem("rss_repo", String(payload.repo).trim());
    if (payload.branch) localStorage.setItem("rss_branch", String(payload.branch).trim());
    if (payload.token) localStorage.setItem("rss_token", String(payload.token).trim());
    if (Array.isArray(payload.channels) && payload.channels.length) {
      const incoming = payload.channels.map((c) => normalizeChannelHandle(c)).filter(Boolean);
      const merged = [...new Set([...loadSavedChannels(), ...incoming])];
      saveChannelsList(merged);
    }
    if (Array.isArray(payload.drive_folders) && payload.drive_folders.length) {
      const nextFolders = payload.drive_folders
        .map((f, i) => ({
          name: normalizeChannelHandle(f?.name || payload.channels?.[i] || DEFAULT_DRIVE_FOLDERS[i]?.name || ""),
          folder_url: extractDriveFolderUrl(f?.folder_url || f?.url || f?.folder_id || DEFAULT_DRIVE_FOLDERS[i]?.folder_url || ""),
        }))
        .filter((f) => f.name);
      if (nextFolders.length) saveDriveFolders(nextFolders);
    }
    if (payload.watermark) {
      const normalizedWm = normalizeChannelHandle(payload.watermark) || DEFAULT_CHANNELS[0];
      localStorage.setItem("rss_active_channel", normalizedWm);
      syncDriveFolderFromWatermark(normalizedWm, false);
    }
    if (payload.topic) {
      localStorage.setItem("rss_studio_topic", String(payload.topic).trim());
    }
    if (Array.isArray(payload.clips) && payload.clips.length) {
      studioClips = payload.clips.slice(0, 5).map((c, idx) => ({
        rank: 5 - idx,
        url: c.url || "",
        title: c.title || `Clip #${5 - idx}`,
        source_label: c.source_label || "",
        direct_mp4: c.direct_mp4 && String(c.direct_mp4).length < 2500 ? c.direct_mp4 : "",
      }));
      saveStudioClips();
    }
    const dispatchedAt = Number(payload.dispatchedAt || 0);
    if (dispatchedAt > 0) {
      localStorage.setItem("rss_active_dispatched_at", String(dispatchedAt));
    }
    history.replaceState(null, "", window.location.pathname + window.location.search);
    return { hasPayload: true, dispatchedAt };
  } catch (err) {
    console.error("Failed to parse ext_payload:", err);
    return { hasPayload: false, dispatchedAt: 0 };
  }
}

function guessRepoFromPagesUrl() {
  const host = window.location.hostname;
  const pathParts = window.location.pathname.split("/").filter(Boolean);
  if (host.endsWith(".github.io") && pathParts.length >= 1) {
    const owner = host.replace(".github.io", "");
    return `${owner}/${pathParts[0]}`;
  }
  return "";
}

const DEFAULT_CHANNELS = ["@RankLatch", "@ViralVibe"];

function loadSavedChannels() {
  let saved = [];
  try {
    const raw = JSON.parse(localStorage.getItem("rss_channels") || "[]");
    if (Array.isArray(raw) && raw.length) {
      saved = raw.map((c) => normalizeChannelHandle(c)).filter(Boolean);
    }
  } catch {}
  const merged = [...new Set([...DEFAULT_CHANNELS, ...saved])];
  if (JSON.stringify(merged) !== localStorage.getItem("rss_channels")) {
    saveChannelsList(merged);
  }
  return merged;
}

function saveChannelsList(list) {
  localStorage.setItem("rss_channels", JSON.stringify(list));
}

function renderChannelPresets() {
  const list = loadSavedChannels();
  const current = normalizeChannelHandle(els.watermark.value) || DEFAULT_CHANNELS[0];
  els.channelPresets.innerHTML = "";
  for (const ch of list) {
    const pill = document.createElement("span");
    pill.className = `ch-pill ${ch.toLowerCase() === current.toLowerCase() ? "active" : ""}`;
    pill.textContent = ch;
    pill.addEventListener("click", () => {
      els.watermark.value = ch;
      localStorage.setItem("rss_active_channel", ch);
      syncDriveFolderFromWatermark(ch, true);
      renderChannelPresets();
      updatePreview();
    });
    if (!DEFAULT_CHANNELS.includes(ch)) {
      const rm = document.createElement("button");
      rm.type = "button";
      rm.textContent = "✕";
      rm.addEventListener("click", (e) => {
        e.stopPropagation();
        const next = loadSavedChannels().filter((x) => x !== ch);
        saveChannelsList(next);
        renderChannelPresets();
      });
      pill.appendChild(rm);
    }
    els.channelPresets.appendChild(pill);
  }
}

function loadSettings() {
  const savedRepo = localStorage.getItem("rss_repo") || guessRepoFromPagesUrl();
  const savedBranch = localStorage.getItem("rss_branch") || "main";
  const savedToken = localStorage.getItem("rss_token") || "";
  const rawChannel = localStorage.getItem("rss_active_channel");
  const savedChannel = rawChannel !== null ? normalizeChannelHandle(rawChannel) || DEFAULT_CHANNELS[0] : null;
  const savedTopic = localStorage.getItem("rss_studio_topic") || "";
  els.ghRepo.value = savedRepo;
  els.ghBranch.value = savedBranch;
  els.ghToken.value = savedToken;
  if (savedChannel !== null) {
    els.watermark.value = savedChannel;
    if (savedChannel !== rawChannel) localStorage.setItem("rss_active_channel", savedChannel);
  }
  syncDriveFolderFromWatermark(els.watermark.value, false);
  if (els.topicTitle && savedTopic) els.topicTitle.value = savedTopic;
  loadStudioClips();
  renderSelectedClipsBox();
  renderChannelPresets();
  renderDriveFolders();
  if (savedRepo && savedToken) {
    els.setupPanel.classList.add("hidden");
  }
}

function saveSettings() {
  localStorage.setItem("rss_repo", els.ghRepo.value.trim());
  localStorage.setItem("rss_branch", els.ghBranch.value.trim() || "main");
  localStorage.setItem("rss_token", els.ghToken.value.trim());
}

function getGhHeaders() {
  const token = els.ghToken.value.trim();
  const headers = { Accept: "application/vnd.github+json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function getRankConfig() {
  const cfg = {};
  const dur = parseFloat(els.hookDuration.value || "6.0");
  for (let r = 5; r >= 1; r--) {
    cfg[r] = { label: "", start: 0, duration: dur };
  }
  return cfg;
}

/** Mirror auto_ranker.split_folder_title() so preview matches the rendered header exactly. */
function splitTitleForPreview(raw) {
  const cleaned = String(raw || "").trim().replace(/\s+/g, " ");
  if (!cleaned) return ["RANKING", "VIRAL", "CRAZY MOMENTS"];
  if (/[|/]/.test(cleaned)) {
    const parts = cleaned.split(/\s*[|/]\s*/);
    const l1 = parts[0].split(" ");
    const l2 = (parts[1] || "").toUpperCase();
    if (!l2) return [l1[0]?.toUpperCase() || "", l1.slice(1).join(" ").toUpperCase(), ""];
    return l1.length >= 2
      ? [l1[0].toUpperCase(), l1.slice(1).join(" ").toUpperCase(), l2]
      : [parts[0].toUpperCase(), "", l2];
  }
  const w = cleaned.toUpperCase().split(" ");
  if (w.length === 1) return [w[0], "", ""];
  if (w.length === 2) return [w[0], w[1], ""];
  if (w.length === 3) return [w[0], w[1], w[2]];
  const splitIdx = w.length === 4 ? 2 : Math.floor((w.length + 1) / 2);
  return [w[0], w.slice(1, splitIdx).join(" "), w.slice(splitIdx).join(" ")];
}

function updatePreview() {
  const hasCustomTitle =
    els.titleWhite.value.trim() || els.titleAccent.value.trim() || els.titleCyan.value.trim();
  const [white, accent, cyan] = splitTitleForPreview(els.topicTitle?.value || "");
  els.pvWhite.textContent = hasCustomTitle ? (els.titleWhite.value || "").toUpperCase() : white;
  els.pvRed.textContent = hasCustomTitle ? (els.titleAccent.value || "").toUpperCase() : accent;
  els.pvCyan.textContent = hasCustomTitle ? (els.titleCyan.value || "").toUpperCase() : cyan;
  els.pvWatermark.textContent = els.watermark.value.trim();

  // Top banner stays visible across the entire video (ranks 5 -> 1)
  els.pvBanner.classList.remove("hidden");

  const cfg = getRankConfig();
  els.pvLadder.innerHTML = "";
  for (let r = 1; r <= 5; r++) {
    const row = document.createElement("div");
    row.className = "pv-row";
    const num = document.createElement("span");
    num.className = "pv-num";
    num.textContent = `${r}.`;
    row.appendChild(num);

    if (r === activePreviewRank) {
      const pill = document.createElement("span");
      pill.className = "pv-pill";
      pill.textContent = cfg[r]?.label || `Random Word #${r}`;
      row.appendChild(pill);
    } else if (r > activePreviewRank) {
      const pill = document.createElement("span");
      pill.className = "pv-pill dimmed";
      pill.textContent = cfg[r]?.label || `Random Word #${r}`;
      row.appendChild(pill);
    }
    els.pvLadder.appendChild(row);
  }
}

async function verifyGithubConnection(silent = false) {
  saveSettings();
  const repo = els.ghRepo.value.trim();
  const token = els.ghToken.value.trim();
  if (!repo || !token) {
    els.connBadge.className = "pill-status offline";
    els.connBadge.textContent = "Not Connected";
    if (!silent) els.ghCheckMsg.textContent = "Repository और PAT दोनों भरें।";
    return false;
  }

  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW_FILE}`, {
      headers: getGhHeaders(),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    els.connBadge.className = "pill-status online";
    els.connBadge.textContent = `Connected: ${repo}`;
    if (!silent) {
      els.ghCheckMsg.textContent = "✓ Workflow मिला और GitHub कनेक्ट हो गया!";
      els.setupPanel.classList.add("hidden");
    }
    await fetchRecentRuns();
    return true;
  } catch (err) {
    els.connBadge.className = "pill-status offline";
    els.connBadge.textContent = "Connection Error";
    if (!silent) els.ghCheckMsg.textContent = `✗ Error: ${err.message} (Repo/PAT जांचें)`;
    return false;
  }
}

function parseReleaseResultJson(bodyText) {
  if (!bodyText) return null;
  const match = bodyText.match(/<!-- RESULT_JSON_START -->\s*([\s\S]*?)\s*<!-- RESULT_JSON_END -->/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

function parseReleaseLiveLogs(bodyText) {
  if (!bodyText) return "";
  const match = bodyText.match(/<!-- LIVE_LOGS_START -->\s*([\s\S]*?)\s*<!-- LIVE_LOGS_END -->/);
  return match ? match[1].trim() : "";
}

function extractProgressPct(logsText, steps) {
  const m = [...(logsText || "").matchAll(/FFmpeg rendering:\s*(\d+)%/g)];
  if (m.length) {
    const ffmpegPct = Number(m[m.length - 1][1]);
    return Math.min(92, 40 + Math.round(ffmpegPct * 0.52));
  }
  if ((logsText || "").includes("Render complete!")) return 96;
  if ((logsText || "").includes("Downloaded 5/5")) return 35;
  if ((logsText || "").includes("Downloading 5 selected clips")) return 22;
  if ((logsText || "").includes("Header Title:")) return 40;
  const doneCount = (steps || []).filter((s) => s.status === "completed").length;
  return Math.min(85, Math.max(8, doneCount * 10));
}

function setRightPanelMode(mode) {
  const isPlayer = mode === "player";
  els.btnModePreview.classList.toggle("active", !isPlayer);
  els.btnModePlayer.classList.toggle("active", isPlayer);
  els.templateView.classList.toggle("hidden", isPlayer);
  els.playerView.classList.toggle("hidden", !isPlayer);
  els.previewTabs.classList.toggle("hidden", isPlayer);
}

let previewPollTimer = null;

async function resolvePlayablePreviewUrl(outName) {
  const candidates = [
    `previews/${encodeURIComponent(outName)}`,
    "previews/latest.mp4",
  ];
  for (const relPath of candidates) {
    try {
      const res = await fetch(`${relPath}?_=${Date.now()}`, { method: "HEAD", cache: "no-store" });
      if (res.ok) return `${relPath}?v=${Date.now()}`;
    } catch {}
  }
  return null;
}

function getChannelFolderDefaults() {
  return DEFAULT_DRIVE_FOLDERS;
}

function extractDriveFolderUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  let m = s.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (!m) m = s.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (!m && /^[a-zA-Z0-9_-]{15,}$/.test(s)) m = [s, s];
  return m ? `https://drive.google.com/drive/folders/${m[1]}` : "";
}

function loadDriveFolders() {
  let saved = [];
  try {
    const raw = JSON.parse(localStorage.getItem("rss_drive_folders") || "[]");
    if (Array.isArray(raw)) saved = raw;
  } catch {}

  const normalizedSaved = saved
    .map((item) => ({
      name: normalizeChannelHandle(item?.name || ""),
      folder_url: extractDriveFolderUrl(item?.folder_url || item?.url || item?.folder_id || ""),
    }))
    .filter((item) => item.name);

  const byName = new Map(normalizedSaved.map((item) => [item.name.toLowerCase(), item]));
  const result = DEFAULT_DRIVE_FOLDERS.map((def) => {
    const existing = byName.get(def.name.toLowerCase());
    return {
      name: def.name,
      folder_url: existing?.folder_url || def.folder_url,
    };
  });

  // Keep any genuinely custom user-added folders (excluding removed placeholders)
  for (const item of normalizedSaved) {
    if (!result.some((r) => r.name.toLowerCase() === item.name.toLowerCase())) {
      result.push(item);
    }
  }

  if (JSON.stringify(result) !== localStorage.getItem("rss_drive_folders")) {
    saveDriveFolders(result);
  }
  return result;
}

function saveDriveFolders(list) {
  localStorage.setItem("rss_drive_folders", JSON.stringify(list));
}

function findDriveFolderIndexByWatermark(watermark) {
  const normalized = normalizeChannelHandle(watermark).toLowerCase();
  if (!normalized) return -1;
  const bare = normalized.replace(/^@/, "");
  const list = loadDriveFolders();
  return list.findIndex((f) => {
    const fn = String(f.name || "").trim().toLowerCase();
    return fn === normalized || fn.replace(/^@/, "") === bare;
  });
}

function syncDriveFolderFromWatermark(watermark, rerender = true) {
  const idx = findDriveFolderIndexByWatermark(watermark);
  if (idx >= 0) {
    localStorage.setItem("rss_active_drive_folder_idx", String(idx));
    if (rerender) renderDriveFolders();
    return true;
  }
  return false;
}

function getActiveDriveFolderIndex() {
  const list = loadDriveFolders();
  const idx = Number(localStorage.getItem("rss_active_drive_folder_idx"));
  if (Number.isInteger(idx) && idx >= 0 && idx < list.length) return idx;
  return 0;
}

function getTargetDriveFolder() {
  const list = loadDriveFolders();
  const idx = getActiveDriveFolderIndex();
  return { index: idx, ...(list[idx] || DEFAULT_DRIVE_FOLDERS[0]) };
}

function updatePreflightSummary() {
  const box = document.getElementById("preflightSummary");
  if (!box) return;
  const folder = getTargetDriveFolder();
  const wm = normalizeChannelHandle(els.watermark?.value) || folder.name;
  const title = (els.topicTitle?.value || "").trim() || "Ranking Viral Moments (Auto)";
  box.innerHTML = `
    <div>🏷️ <strong>Watermark / Channel:</strong> ${esc(wm)}</div>
    <div>📂 <strong>Target Google Drive Folder:</strong> ${esc(folder.name)}${folder.folder_url ? ` <a href="${esc(folder.folder_url)}" target="_blank" rel="noopener">Open ↗</a>` : " <span class=\"hint\">(लिंक सेट नहीं)</span>"}</div>
    <div>🎬 <strong>Video Title / Header / MP4 Name:</strong> ${esc(title)}</div>
  `;
}

function renderDriveFolders() {
  updatePreflightSummary();
  if (!els.driveFoldersGrid) return;
  const list = loadDriveFolders();
  const activeIdx = getActiveDriveFolderIndex();
  els.driveFoldersGrid.innerHTML = "";

  list.forEach((folder, idx) => {
    const card = document.createElement("div");
    card.className = `drive-folder-card ${idx === activeIdx ? "active" : ""}`;
    card.innerHTML = `
      <div class="drive-folder-head">
        <span class="drive-folder-icon">📁</span>
        <strong>${esc(folder.name)}</strong>
        ${idx === activeIdx ? `<span class="drive-folder-badge">✓ Target</span>` : ""}
      </div>
      <div class="drive-folder-sub">${folder.folder_url ? "Google Drive फ़ोल्डर सेट है — क्लिक करके वीडियो देखें" : "Drive लिंक सेट नहीं — ✏️ Edit Folders से जोड़ें"}</div>
      <div class="drive-folder-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-select-folder="${idx}">${idx === activeIdx ? "✓ Selected" : "Select Target"}</button>
        ${folder.folder_url ? `<a class="btn btn-primary btn-sm" style="text-decoration:none;" href="${esc(folder.folder_url)}" target="_blank" rel="noopener">📂 Open Folder ↗</a>` : ""}
      </div>
    `;
    const selectFolderAndWatermark = () => {
      localStorage.setItem("rss_active_drive_folder_idx", String(idx));
      if (folder.name && els.watermark) {
        els.watermark.value = folder.name;
        localStorage.setItem("rss_active_channel", folder.name);
        renderChannelPresets();
        updatePreview();
      }
      renderDriveFolders();
    };
    card.addEventListener("click", (e) => {
      if (e.target.closest("[data-select-folder]") || e.target.closest("a")) return;
      selectFolderAndWatermark();
      if (folder.folder_url) {
        window.open(folder.folder_url, "_blank", "noopener");
      } else {
        els.driveFoldersEditBox?.classList.remove("hidden");
        renderDriveFoldersEditBox();
      }
    });
    card.querySelector("[data-select-folder]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      selectFolderAndWatermark();
    });
    els.driveFoldersGrid.appendChild(card);
  });
}

function renderDriveFoldersEditBox() {
  const box = els.driveFoldersEditBox;
  if (!box) return;
  const list = loadDriveFolders();
  box.innerHTML = `
    <div class="drive-folders-edit-rows">
      ${list.map((folder, i) => `
        <div class="drive-folders-edit-row">
          <span class="hint">#${i + 1}</span>
          <input type="text" data-folder-name="${i}" value="${esc(folder.name)}" placeholder="Channel / Folder name" />
          <input type="url" data-folder-url="${i}" value="${esc(folder.folder_url)}" placeholder="https://drive.google.com/drive/folders/..." />
        </div>
      `).join("")}
    </div>
    <button type="button" id="btnSaveDriveFolders" class="btn btn-primary btn-sm">Save Folders</button>
  `;
  box.querySelector("#btnSaveDriveFolders")?.addEventListener("click", () => {
    const updated = list
      .map((_, i) => ({
        name: normalizeChannelHandle(box.querySelector(`input[data-folder-name="${i}"]`)?.value || "") || DEFAULT_DRIVE_FOLDERS[i]?.name || `Channel ${i + 1}`,
        folder_url: extractDriveFolderUrl(box.querySelector(`input[data-folder-url="${i}"]`)?.value || ""),
      }))
      .filter((f) => f.name);
    saveDriveFolders(updated);
    const merged = [...new Set([...DEFAULT_CHANNELS, ...updated.map((f) => f.name).filter(Boolean)])];
    saveChannelsList(merged);
    loadSettings();
    box.classList.add("hidden");
    renderDriveFolders();
  });
}

function createDownloadMenuElement({ mp4Url, outName, driveInfo = null }) {
  const wrap = document.createElement("div");
  wrap.className = "direct-upload-bar";

  const topRow = document.createElement("div");
  topRow.className = "direct-actions-row";

  const directLink = document.createElement("a");
  directLink.className = "link-mp4";
  directLink.href = mp4Url;
  directLink.download = outName || "ranking_short.mp4";
  directLink.target = "_blank";
  directLink.rel = "noopener";
  directLink.textContent = "⬇️ Direct Download MP4";
  topRow.appendChild(directLink);

  const videoDriveUrl = driveInfo?.web_view_link || "";
  if (videoDriveUrl) {
    const driveLink = document.createElement("a");
    driveLink.className = "link-gh";
    driveLink.href = videoDriveUrl;
    driveLink.target = "_blank";
    driveLink.rel = "noopener";
    driveLink.textContent = "📁 Open Video in Google Drive ↗";
    topRow.appendChild(driveLink);
  }

  const targetFolder = getTargetDriveFolder();
  const folderUrl = driveInfo?.folder_url || targetFolder.folder_url;
  if (folderUrl) {
    const folderLink = document.createElement("a");
    folderLink.className = "link-gh";
    folderLink.href = folderUrl;
    folderLink.target = "_blank";
    folderLink.rel = "noopener";
    folderLink.textContent = `📂 ${driveInfo?.folder_name || targetFolder.name} Folder ↗`;
    topRow.appendChild(folderLink);
  }

  wrap.appendChild(topRow);
  return wrap;
}

async function loadVideoIntoPlayer(mp4Url, outName, titleText, waitForPages = false, driveInfo = null) {
  if (!mp4Url) return;
  if (previewPollTimer) {
    clearInterval(previewPollTimer);
    previewPollTimer = null;
  }
  setRightPanelMode("player");
  els.playerActions.innerHTML = "";
  els.playerActions.appendChild(
    createDownloadMenuElement({ mp4Url, outName, driveInfo })
  );

  const setPlayerSrc = (srcUrl, labelPrefix = "") => {
    if (els.outputVideoPlayer.src !== srcUrl) {
      els.outputVideoPlayer.src = srcUrl;
      els.outputVideoPlayer.load();
    }
    els.playerMeta.textContent = `${labelPrefix}${titleText ? titleText + " · " : ""}${outName}`;
  };

  const playable = await resolvePlayablePreviewUrl(outName);
  if (playable) {
    setPlayerSrc(playable);
    return;
  }

  if (!waitForPages) {
    setPlayerSrc(mp4Url);
    return;
  }

  // Wait up to 30s for deploy-pages.yml to publish same-origin video/mp4
  els.playerMeta.textContent = `⏳ ब्राउज़र प्लेयर के लिए वीडियो पब्लिश हो रहा है (10–20s)... डाउनलोड बटन अभी चालू है।`;
  let attempts = 0;
  previewPollTimer = setInterval(async () => {
    attempts += 1;
    const readyUrl = await resolvePlayablePreviewUrl(outName);
    if (readyUrl) {
      clearInterval(previewPollTimer);
      previewPollTimer = null;
      setPlayerSrc(readyUrl, "✅ Ready: ");
    } else if (attempts >= 12) {
      clearInterval(previewPollTimer);
      previewPollTimer = null;
      setPlayerSrc(mp4Url);
    }
  }, 3000);
}

async function fetchReleaseForRun(repo, runId) {
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/tags/run-${runId}?_=${Date.now()}`, {
      headers: getGhHeaders(),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const rel = await res.json();
    const resultJson = parseReleaseResultJson(rel.body);
    const liveLogs = parseReleaseLiveLogs(rel.body);
    const mp4Asset = (rel.assets || []).find((a) => a.name.endsWith(".mp4"));
    return {
      resultJson,
      liveLogs,
      mp4Url: mp4Asset?.browser_download_url || null,
      releaseUrl: rel.html_url,
    };
  } catch {
    return null;
  }
}

async function fetchRecentRuns() {
  const repo = els.ghRepo.value.trim();
  const token = els.ghToken.value.trim();
  if (!repo || !token) return;

  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=5&_=${Date.now()}`,
      { headers: getGhHeaders(), cache: "no-store" }
    );
    if (!res.ok) return;
    const data = await res.json();
    const runs = data.workflow_runs || [];
    els.runsHistory.innerHTML = "";

    let autoLoadedLatest = false;
    for (const run of runs) {
      const div = document.createElement("div");
      div.className = "history-item";
      const statusLabel = run.status === "completed" ? run.conclusion : run.status;
      const dt = new Date(run.created_at).toLocaleString();
      div.innerHTML = `
        <div>
          <strong>#${run.run_number}</strong> · <span>${statusLabel}</span>
          <div class="hint">${dt}</div>
        </div>
        <div class="row-actions">
          <a href="${run.html_url}" target="_blank" rel="noopener">GitHub Log ↗</a>
        </div>
      `;
      if (run.status === "completed" && run.conclusion === "success") {
        fetchReleaseForRun(repo, run.id).then((relInfo) => {
          if (!relInfo) return;
          const linkBox = div.querySelector(".row-actions");
          if (relInfo.mp4Url) {
            const outName = relInfo.resultJson?.output_filename || "ranking_short.mp4";
            const titleText = relInfo.resultJson?.title || "";
            const driveInfo = relInfo.resultJson?.drive_upload || null;

            const playBtn = document.createElement("button");
            playBtn.type = "button";
            playBtn.className = "btn-play";
            playBtn.textContent = "▶ Play";
            playBtn.addEventListener("click", () => {
              loadVideoIntoPlayer(relInfo.mp4Url, outName, titleText, false, driveInfo);
              els.outputVideoPlayer.play().catch(() => {});
            });

            if (driveInfo?.web_view_link) {
              const driveA = document.createElement("a");
              driveA.href = driveInfo.web_view_link;
              driveA.target = "_blank";
              driveA.rel = "noopener";
              driveA.style.color = "#86efac";
              driveA.textContent = "📁 Drive ↗";
              linkBox.prepend(driveA);
            }

            const dlA = document.createElement("a");
            dlA.className = "link-mp4";
            dlA.style.padding = "5px 10px";
            dlA.style.fontSize = "12px";
            dlA.href = relInfo.mp4Url;
            dlA.download = outName;
            dlA.target = "_blank";
            dlA.rel = "noopener";
            dlA.textContent = "⬇️ MP4";
            linkBox.prepend(dlA);
            linkBox.prepend(playBtn);

            if (!autoLoadedLatest && !els.outputVideoPlayer.src) {
              autoLoadedLatest = true;
              loadVideoIntoPlayer(relInfo.mp4Url, outName, titleText, false, driveInfo);
            }
          }
        });
      }
      els.runsHistory.appendChild(div);
    }
  } catch (err) {
    console.error(err);
  }
}

async function fetchRunSteps(repo, runId) {
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/runs/${runId}/jobs?_=${Date.now()}`, {
      headers: getGhHeaders(),
      cache: "no-store",
    });
    if (!res.ok) return [];
    const data = await res.json();
    const job = (data.jobs || [])[0];
    return job?.steps || [];
  } catch {
    return [];
  }
}

function renderLogTerminal(logsText) {
  const box = document.getElementById("liveLogBox");
  if (!box) return;
  box.textContent = logsText || "⏳ Python पाइपलाइन शुरू होने की प्रतीक्षा है...";
  box.scrollTop = box.scrollHeight;
}

async function pollRunUntilDone(repo, dispatchedAtMs) {
  if (pollTimer) clearInterval(pollTimer);

  const check = async () => {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=5&_=${Date.now()}`,
      { headers: getGhHeaders(), cache: "no-store" }
    );
    if (!res.ok) return;
    const data = await res.json();
    const runs = data.workflow_runs || [];
    const target = runs.find((r) => new Date(r.created_at).getTime() >= dispatchedAtMs - 15000);

    if (!target) {
      els.activeRunBox.className = "run-box";
      els.activeRunBox.innerHTML = `
        <div><strong>⏳ GitHub Cloud Runner चालू हो रहा है...</strong></div>
        <div class="progress-track"><div class="progress-fill" style="width:5%"></div></div>
        <div id="liveLogBox" class="log-terminal"></div>
      `;
      renderLogTerminal("⏳ GitHub Actions रन क्यू में जा रहा है...");
      return;
    }

    const [steps, relInfo] = await Promise.all([
      fetchRunSteps(repo, target.id),
      fetchReleaseForRun(repo, target.id),
    ]);

    const liveLogs = relInfo?.liveLogs || "";
    const pct = target.status === "completed" ? 100 : extractProgressPct(liveLogs, steps);

    const stepsHtml = steps
      .map((st) => {
        const icon =
          st.status === "completed"
            ? st.conclusion === "success"
              ? "✅"
              : "⏭️"
            : st.status === "in_progress"
            ? "⏳"
            : "•";
        return `<div class="gh-step ${st.status}"><span>${icon} ${st.name}</span><span>${st.conclusion || st.status}</span></div>`;
      })
      .join("");

    if (target.status !== "completed") {
      els.activeRunBox.className = "run-box";
      els.activeRunBox.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>🔄 Processing Run #${target.run_number} (${target.status})</strong>
          <span><strong>${pct}%</strong></span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        ${stepsHtml ? `<div class="gh-steps">${stepsHtml}</div>` : ""}
        <div id="liveLogBox" class="log-terminal"></div>
        <div class="output-links">
          <a class="link-gh" href="${target.html_url}" target="_blank" rel="noopener">GitHub Actions Run ↗</a>
        </div>
      `;
      renderLogTerminal(liveLogs || "⏳ Python एनवायरनमेंट व FFmpeg तैयार हो रहा है...");
      return;
    }

    clearInterval(pollTimer);
    pollTimer = null;
    localStorage.removeItem("rss_active_dispatched_at");
    els.btnGenerate.disabled = false;

    if (target.conclusion !== "success") {
      const failedRanks = [...new Set([...(liveLogs || "").matchAll(/Rank #([1-5]) failed/g)].map((m) => Number(m[1])))];
      document.querySelectorAll(".ext-clip-row").forEach((row, idx) => {
        const rank = 5 - idx;
        row.classList.toggle("clip-err", failedRanks.includes(rank));
      });
      const failedHint = failedRanks.length
        ? `<div class="hint" style="color:#fca5a5;margin:6px 0;font-weight:600;">⚠️ Rank #${failedRanks.join(", #")} वाला वीडियो Instagram पर प्राइवेट/रिस्ट्रिक्टेड है — ऊपर लाल बॉक्स में उसकी जगह कोई पब्लिक TikTok/YouTube/Reel लिंक डालकर दोबारा Start दबाएँ (बाकी सही क्लिप्स वैसे ही रहेंगे)।</div>`
        : "";

      els.activeRunBox.className = "run-box";
      els.activeRunBox.innerHTML = `
        <div><strong>❌ Run #${target.run_number} Failed (${target.conclusion})</strong></div>
        ${failedHint}
        ${stepsHtml ? `<div class="gh-steps">${stepsHtml}</div>` : ""}
        <div id="liveLogBox" class="log-terminal"></div>
        <div class="output-links">
          <a class="link-gh" href="${target.html_url}" target="_blank" rel="noopener">Error Log देखें ↗</a>
        </div>
      `;
      renderLogTerminal(liveLogs || "❌ Error occurred. Open GitHub Run link for details.");
      fetchRecentRuns();
      return;
    }

    const mp4Url = relInfo?.mp4Url;
    const outName = relInfo?.resultJson?.output_filename || "ranking_short.mp4";
    const titleText = relInfo?.resultJson?.title || "";
    const driveInfo = relInfo?.resultJson?.drive_upload || null;
    const targetFolder = getTargetDriveFolder();
    const driveFolderUrl = driveInfo?.folder_url || targetFolder.folder_url;
    const driveFolderName = driveInfo?.folder_name || targetFolder.name;
    const clipsUsed = (relInfo?.resultJson?.clips_used || [])
      .map((c) => `<div class="gh-step completed"><span><strong>#${c.rank}</strong> ${c.label}</span><span class="hint">${c.filename}</span></div>`)
      .join("");

    els.activeRunBox.className = "run-box";
    els.activeRunBox.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong>✅ Video Ready! (Run #${target.run_number})</strong>
        <span><strong>100%</strong></span>
      </div>
      <div class="progress-track"><div class="progress-fill" style="width:100%"></div></div>
      <div class="hint" style="margin-top:4px;">
        फ़ाइल नाम: <code>${outName}</code>
        ${driveInfo?.web_view_link ? ` · 📁 <strong>${esc(driveFolderName)}</strong> Drive फ़ोल्डर में सेव हो गया` : (driveInfo?.error ? ` · ⚠️ Drive अपलोड: ${esc(driveInfo.error)}` : "")}
      </div>
      ${clipsUsed ? `<div class="gh-steps">${clipsUsed}</div>` : ""}
      <div id="liveLogBox" class="log-terminal"></div>
      <div id="activeOutputLinks" class="output-links">
        ${mp4Url ? `<button type="button" id="btnPlayLatest" class="btn btn-primary btn-sm">▶ Player में देखें</button>` : ""}
        ${driveInfo?.web_view_link ? `<a class="link-mp4" style="background:#16a34a;color:#fff;" href="${esc(driveInfo.web_view_link)}" target="_blank" rel="noopener">📁 Video in Google Drive ↗</a>` : ""}
        ${driveFolderUrl ? `<a class="link-gh" href="${esc(driveFolderUrl)}" target="_blank" rel="noopener">📂 ${esc(driveFolderName)} Folder ↗</a>` : ""}
        <a class="link-gh" href="${target.html_url}" target="_blank" rel="noopener">GitHub Run ↗</a>
      </div>
    `;
    renderLogTerminal(liveLogs || "✅ Video ready!");
    if (mp4Url) {
      const activeLinksBox = document.getElementById("activeOutputLinks");
      if (activeLinksBox) {
        activeLinksBox.insertBefore(
          createDownloadMenuElement({ mp4Url, outName, driveInfo }),
          activeLinksBox.children[1] || null
        );
      }
      loadVideoIntoPlayer(mp4Url, outName, titleText, true, driveInfo);
      document.getElementById("btnPlayLatest")?.addEventListener("click", () => {
        loadVideoIntoPlayer(mp4Url, outName, titleText, true, driveInfo);
        els.outputVideoPlayer.play().catch(() => {});
      });
    }
    fetchRecentRuns();
  };

  await check();
  pollTimer = setInterval(check, 3000);
}

async function triggerGeneration() {
  saveSettings();
  const repo = els.ghRepo.value.trim();
  const branch = els.ghBranch.value.trim() || "main";
  const token = els.ghToken.value.trim();

  if (!repo || !token) {
    els.setupPanel.classList.remove("hidden");
    alert("पहले GitHub Repository और PAT कनेक्ट करें।");
    return;
  }

  const validClips = [];
  document.querySelectorAll(".ext-clip-url").forEach((inp, idx) => {
    const u = inp.value.trim();
    if (u) {
      validClips.push({
        rank: 5 - idx,
        url: u,
        title: studioClips[idx]?.title || `Clip #${5 - idx}`,
        ...(studioClips[idx]?.direct_mp4 ? { direct_mp4: studioClips[idx].direct_mp4 } : {}),
      });
    }
  });

  if (validClips.length < 5) {
    els.topicFeedback.className = "field-hint err";
    els.topicFeedback.textContent = `5 वीडियो लिंक ज़रूरी हैं (अभी ${validClips.length}/5 हैं)। Chrome Extension से 5 वीडियो चुनें!`;
    els.selectedClipsBox?.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }

  const topic = els.topicTitle.value.trim() || "Ranking Viral Moments";
  const watermark = normalizeChannelHandle(els.watermark.value) || DEFAULT_CHANNELS[0];
  els.watermark.value = watermark;
  syncDriveFolderFromWatermark(watermark, true);
  const targetFolder = getTargetDriveFolder();
  localStorage.setItem("rss_studio_topic", topic);
  localStorage.setItem("rss_active_channel", watermark);

  const payload = {
    ref: branch,
    inputs: {
      clip_urls_json: JSON.stringify(validClips),
      topic_title: topic,
      hook_duration: String(els.hookDuration.value),
      title_white: els.titleWhite.value.trim(),
      title_accent: els.titleAccent.value.trim(),
      title_cyan: els.titleCyan.value.trim(),
      watermark,
      labels_json: JSON.stringify(getRankConfig()),
      drive_folder_id: targetFolder.folder_url || "",
      drive_folder_name: targetFolder.name,
    },
  };

  els.btnGenerate.disabled = true;
  els.activeRunBox.className = "run-box";
  els.activeRunBox.innerHTML = "🚀 GitHub Workflow ट्रिगर हो रहा है...";
  els.activeRunCard?.scrollIntoView({ behavior: "smooth", block: "start" });

  const dispatchedAtMs = Date.now();
  localStorage.setItem("rss_active_dispatched_at", String(dispatchedAtMs));
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/dispatches`,
      {
        method: "POST",
        headers: {
          ...getGhHeaders(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      }
    );
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`HTTP ${res.status}: ${txt}`);
    }
    await pollRunUntilDone(repo, dispatchedAtMs);
  } catch (err) {
    localStorage.removeItem("rss_active_dispatched_at");
    els.btnGenerate.disabled = false;
    els.activeRunBox.innerHTML = `<strong>❌ Dispatch Failed:</strong> ${err.message}`;
  }
}

// Event Listeners
els.btnToggleSetup.addEventListener("click", () => {
  els.setupPanel.classList.toggle("hidden");
});
els.btnEditDriveFolders?.addEventListener("click", () => {
  renderDriveFoldersEditBox();
  els.driveFoldersEditBox?.classList.toggle("hidden");
});
els.btnVerifyGh.addEventListener("click", () => verifyGithubConnection(false));
els.btnRefreshRuns.addEventListener("click", fetchRecentRuns);
els.btnGenerate.addEventListener("click", triggerGeneration);

els.btnClearClips?.addEventListener("click", () => {
  studioClips = [];
  saveStudioClips();
  renderSelectedClipsBox();
});

els.topicTitle?.addEventListener("input", () => {
  localStorage.setItem("rss_studio_topic", els.topicTitle.value.trim());
  updatePreview();
  updatePreflightSummary();
});

els.hookDuration.addEventListener("input", () => {
  els.hookDurVal.textContent = `${parseFloat(els.hookDuration.value).toFixed(1)}s`;
});

[els.titleWhite, els.titleAccent, els.titleCyan, els.watermark].forEach((el) => {
  el.addEventListener("input", () => {
    if (el === els.watermark) {
      const cleaned = normalizeChannelHandle(els.watermark.value);
      localStorage.setItem("rss_active_channel", cleaned);
      syncDriveFolderFromWatermark(cleaned, true);
      renderChannelPresets();
    }
    updatePreview();
  });
});

els.btnSaveChannel.addEventListener("click", () => {
  const name = normalizeChannelHandle(els.watermark.value);
  if (!name) return;
  els.watermark.value = name;
  const list = loadSavedChannels();
  if (!list.some((x) => x.toLowerCase() === name.toLowerCase())) {
    list.push(name);
    saveChannelsList(list);
  }
  localStorage.setItem("rss_active_channel", name);
  syncDriveFolderFromWatermark(name, true);
  renderChannelPresets();
  updatePreview();
});

els.btnModePreview.addEventListener("click", () => setRightPanelMode("preview"));
els.btnModePlayer.addEventListener("click", () => setRightPanelMode("player"));

els.previewTabs.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    els.previewTabs.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activePreviewRank = Number(btn.dataset.rank);
    updatePreview();
  });
});

function bootStudio(fromHash = false) {
  const { hasPayload, dispatchedAt } = consumeExtensionPayloadFromHash();
  loadSettings();
  updatePreview();

  const repo = els.ghRepo.value.trim();
  const token = els.ghToken.value.trim();
  if (repo && token) {
    verifyGithubConnection(true);
    const activeTs = dispatchedAt || Number(localStorage.getItem("rss_active_dispatched_at") || "0");
    if (activeTs && Date.now() - activeTs < 25 * 60 * 1000) {
      els.btnGenerate.disabled = true;
      els.activeRunCard?.scrollIntoView({ behavior: "smooth", block: "start" });
      pollRunUntilDone(repo, activeTs);
    } else if (hasPayload && studioClips.length === 5) {
      els.topicFeedback.className = "field-hint ok";
      els.topicFeedback.textContent = "✅ Extension से 5 वीडियो लोड हो गए हैं — अब Start Cloud Machine दबाएँ!";
      if (fromHash) {
        els.selectedClipsBox?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }
}

function applyTheme(theme) {
  const mode = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", mode);
  localStorage.setItem("rss_theme", mode);
  if (els.btnThemeToggle) {
    els.btnThemeToggle.textContent = mode === "dark" ? "☀️ Light" : "🌙 Dark";
  }
}

els.btnThemeToggle?.addEventListener("click", () => {
  const cur = document.documentElement.getAttribute("data-theme") || "light";
  applyTheme(cur === "dark" ? "light" : "dark");
});

window.addEventListener("hashchange", () => bootStudio(true));
applyTheme(localStorage.getItem("rss_theme") || "light");
bootStudio(true);
