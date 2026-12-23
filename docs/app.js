const WORKFLOW_FILE = "generate-ranking-short.yml";
const UPLOAD_WORKFLOW_FILE = "upload-youtube.yml";

const els = {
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
  chkYoutubeUnlisted: document.getElementById("chkYoutubeUnlisted"),
  ytTargetChannelLabel: document.getElementById("ytTargetChannelLabel"),
  ytCustomTitle: document.getElementById("ytCustomTitle"),
  ytCustomDesc: document.getElementById("ytCustomDesc"),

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
      saveChannelsList(payload.channels);
    }
    if (payload.watermark) {
      localStorage.setItem("rss_active_channel", String(payload.watermark).trim());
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

function loadSavedChannels() {
  try {
    const raw = JSON.parse(localStorage.getItem("rss_channels") || "[]");
    if (Array.isArray(raw) && raw.length) return raw;
  } catch {}
  return ["@TheRank_Pulse"];
}

function saveChannelsList(list) {
  localStorage.setItem("rss_channels", JSON.stringify(list));
}

function renderChannelPresets() {
  const list = loadSavedChannels();
  const current = els.watermark.value.trim();
  els.channelPresets.innerHTML = "";
  for (const ch of list) {
    const pill = document.createElement("span");
    pill.className = `ch-pill ${ch === current ? "active" : ""}`;
    pill.textContent = ch;
    pill.addEventListener("click", () => {
      els.watermark.value = ch;
      localStorage.setItem("rss_active_channel", ch);
      if (els.ytTargetChannelLabel) els.ytTargetChannelLabel.textContent = ch;
      renderChannelPresets();
      updatePreview();
    });
    if (ch !== "@TheRank_Pulse") {
      const rm = document.createElement("button");
      rm.type = "button";
      rm.textContent = "✕";
      rm.addEventListener("click", (e) => {
        e.stopPropagation();
        const next = loadSavedChannels().filter((x) => x !== ch);
        saveChannelsList(next.length ? next : ["@TheRank_Pulse"]);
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
  const savedChannel = localStorage.getItem("rss_active_channel");
  const savedTopic = localStorage.getItem("rss_studio_topic") || "";
  els.ghRepo.value = savedRepo;
  els.ghBranch.value = savedBranch;
  els.ghToken.value = savedToken;
  if (savedChannel !== null) els.watermark.value = savedChannel;
  if (els.ytTargetChannelLabel) {
    els.ytTargetChannelLabel.textContent = els.watermark.value.trim() || "@TheRank_Pulse";
  }
  if (els.topicTitle && savedTopic) els.topicTitle.value = savedTopic;
  loadStudioClips();
  renderSelectedClipsBox();
  renderChannelPresets();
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

function updatePreview() {
  const hasCustomTitle =
    els.titleWhite.value.trim() || els.titleAccent.value.trim() || els.titleCyan.value.trim();
  const topicWords = (els.topicTitle?.value || "").trim().toUpperCase().split(/\s+/).filter(Boolean);
  els.pvWhite.textContent = hasCustomTitle
    ? (els.titleWhite.value || "").toUpperCase()
    : topicWords[0] || "RANKING";
  els.pvRed.textContent = hasCustomTitle
    ? (els.titleAccent.value || "").toUpperCase()
    : topicWords[1] || "VIRAL";
  els.pvCyan.textContent = hasCustomTitle
    ? (els.titleCyan.value || "").toUpperCase()
    : topicWords.slice(2).join(" ") || "TOP MOMENTS";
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

function getThreeYouTubeChannels() {
  const saved = loadSavedChannels().filter((c) => c && c.trim());
  const defaults = ["@TheRank_Pulse", "@Channel2", "@Channel3"];
  const out = [];
  for (let i = 0; i < 3; i += 1) {
    out.push(saved[i] || defaults[i] || `@Channel${i + 1}`);
  }
  return out;
}

async function triggerYoutubeUploadForRun(runId, channelName, statusEl, onSuccess) {
  const repo = els.ghRepo.value.trim();
  const branch = els.ghBranch.value.trim() || "main";
  const token = els.ghToken.value.trim();
  if (!repo || !token) {
    els.setupPanel.classList.remove("hidden");
    alert("पहले GitHub Repository और PAT कनेक्ट करें।");
    return;
  }
  if (!runId) {
    if (statusEl) statusEl.textContent = "❌ Run ID नहीं मिला।";
    return;
  }

  const dispatchedAt = Date.now();
  if (statusEl) {
    statusEl.textContent = `⏳ '${channelName}' पर Unlisted अपलोड शुरू हो रहा है...`;
  }

  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${UPLOAD_WORKFLOW_FILE}/dispatches`,
      {
        method: "POST",
        headers: {
          ...getGhHeaders(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ref: branch,
          inputs: {
            run_id: String(runId),
            youtube_channel: channelName,
            youtube_title: els.ytCustomTitle ? els.ytCustomTitle.value.trim() : "",
            youtube_description: els.ytCustomDesc ? els.ytCustomDesc.value.trim() : "",
          },
        }),
      }
    );
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`HTTP ${res.status}: ${txt}`);
    }

    const startedAt = Date.now();
    const poll = async () => {
      if (Date.now() - startedAt > 8 * 60 * 1000) {
        if (statusEl) statusEl.textContent = "⚠️ Upload timeout — GitHub Actions में चेक करें।";
        return;
      }
      const rRes = await fetch(
        `https://api.github.com/repos/${repo}/actions/workflows/${UPLOAD_WORKFLOW_FILE}/runs?per_page=5&_=${Date.now()}`,
        { headers: getGhHeaders(), cache: "no-store" }
      );
      if (rRes.ok) {
        const rData = await rRes.json();
        const target = (rData.workflow_runs || []).find(
          (r) => new Date(r.created_at).getTime() >= dispatchedAt - 15000
        );
        if (target) {
          if (target.status !== "completed") {
            if (statusEl) statusEl.textContent = `⏳ YouTube (${channelName} · Unlisted) अपलोड हो रहा है... (${target.status})`;
          } else if (target.conclusion !== "success") {
            if (statusEl) statusEl.innerHTML = `❌ Upload failed (${esc(target.conclusion)}) · <a href="${esc(target.html_url)}" target="_blank" style="color:#fca5a5;">Log ↗</a>`;
            return;
          } else {
            const relInfo = await fetchReleaseForRun(repo, runId);
            const ytUpload = relInfo?.resultJson?.youtube_upload || {
              channel_name: channelName,
              privacy_status: "unlisted",
              watch_url: target.html_url,
            };
            if (statusEl) statusEl.textContent = `✅ YouTube (${ytUpload.channel_name || channelName} · Unlisted) पर सेव हो गया!`;
            if (onSuccess) onSuccess(ytUpload);
            return;
          }
        }
      }
      setTimeout(poll, 3500);
    };
    setTimeout(poll, 2500);
  } catch (err) {
    if (statusEl) statusEl.textContent = `❌ Upload failed: ${err.message}`;
  }
}

function createDownloadMenuElement({ mp4Url, outName, runId, onUploaded }) {
  const wrap = document.createElement("div");
  wrap.className = "dl-menu-wrap";

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "dl-trigger";
  trigger.innerHTML = `⬇️ Download ▾`;

  const dropdown = document.createElement("div");
  dropdown.className = "dl-dropdown hidden";

  const directLink = document.createElement("a");
  directLink.className = "dl-opt-btn direct";
  directLink.href = mp4Url;
  directLink.download = outName || "ranking_short.mp4";
  directLink.target = "_blank";
  directLink.rel = "noopener";
  directLink.innerHTML = `<span>⬇️ Direct Download</span><span class="hint">MP4</span>`;
  directLink.addEventListener("click", () => {
    dropdown.classList.add("hidden");
  });

  const uploadOptBtn = document.createElement("button");
  uploadOptBtn.type = "button";
  uploadOptBtn.className = "dl-opt-btn yt";
  uploadOptBtn.innerHTML = `<span>📺 Upload to YouTube</span><span class="hint">Unlisted ▾</span>`;

  const picker = document.createElement("div");
  picker.className = "yt-channel-picker hidden";

  const statusEl = document.createElement("div");
  statusEl.className = "yt-upload-status";

  const renderChannelsInPicker = () => {
    const channels = getThreeYouTubeChannels();
    picker.innerHTML = `
      <div class="yt-picker-head">
        <span>चैनल चुनें (Unlisted सेव होगा):</span>
        <button type="button" class="btn btn-secondary btn-sm" style="padding:2px 6px;font-size:10.5px;" data-edit-ch="1">✏️ Edit</button>
      </div>
      <div class="yt-edit-box hidden">
        <input type="text" data-ch-idx="0" value="${esc(channels[0])}" placeholder="Channel 1 (@handle)" />
        <input type="text" data-ch-idx="1" value="${esc(channels[1])}" placeholder="Channel 2 (@handle)" />
        <input type="text" data-ch-idx="2" value="${esc(channels[2])}" placeholder="Channel 3 (@handle)" />
        <button type="button" class="btn btn-primary btn-sm" data-save-ch="1">Save 3 Channels</button>
      </div>
    `;

    channels.forEach((ch, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "yt-ch-btn";
      btn.innerHTML = `<span>${idx + 1}. ${esc(ch)}</span><span class="yt-ch-badge">Unlisted</span>`;
      btn.addEventListener("click", () => {
        if (!runId) {
          statusEl.textContent = "❌ Run ID नहीं मिला — History से प्ले करें।";
          return;
        }
        picker.querySelectorAll(".yt-ch-btn").forEach((b) => { b.disabled = true; });
        triggerYoutubeUploadForRun(runId, ch, statusEl, (ytUpload) => {
          picker.querySelectorAll(".yt-ch-btn").forEach((b) => { b.disabled = false; });
          if (onUploaded) onUploaded(ytUpload);
        });
      });
      picker.appendChild(btn);
    });

    picker.appendChild(statusEl);

    const editBtn = picker.querySelector("[data-edit-ch]");
    const editBox = picker.querySelector(".yt-edit-box");
    const saveBtn = picker.querySelector("[data-save-ch]");
    editBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      editBox?.classList.toggle("hidden");
    });
    saveBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      const updated = [0, 1, 2].map((i) => {
        const val = picker.querySelector(`input[data-ch-idx="${i}"]`)?.value.trim();
        return val || `@Channel${i + 1}`;
      });
      saveChannelsList(updated);
      renderChannelPresets();
      renderChannelsInPicker();
    });
  };

  renderChannelsInPicker();

  uploadOptBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    picker.classList.toggle("hidden");
  });

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    document.querySelectorAll(".dl-dropdown").forEach((d) => {
      if (d !== dropdown) d.classList.add("hidden");
    });
    dropdown.classList.toggle("hidden");
  });

  dropdown.addEventListener("click", (e) => e.stopPropagation());
  dropdown.appendChild(directLink);
  dropdown.appendChild(uploadOptBtn);
  dropdown.appendChild(picker);
  wrap.appendChild(trigger);
  wrap.appendChild(dropdown);
  return wrap;
}

document.addEventListener("click", () => {
  document.querySelectorAll(".dl-dropdown").forEach((d) => d.classList.add("hidden"));
});

async function loadVideoIntoPlayer(mp4Url, outName, titleText, waitForPages = false, ytUpload = null, runId = null) {
  if (!mp4Url) return;
  if (previewPollTimer) {
    clearInterval(previewPollTimer);
    previewPollTimer = null;
  }
  setRightPanelMode("player");
  const renderActions = (ytInfo) => {
    els.playerActions.innerHTML = "";
    const dlMenu = createDownloadMenuElement({
      mp4Url,
      outName,
      runId,
      onUploaded: (newYt) => {
        renderActions(newYt);
        fetchRecentRuns();
      },
    });
    els.playerActions.appendChild(dlMenu);

    if (ytInfo?.watch_url) {
      const ytLabel = ytInfo.channel_name ? `YouTube (${ytInfo.channel_name} · Unlisted)` : "YouTube (Unlisted)";
      const a = document.createElement("a");
      a.className = "link-mp4";
      a.style.background = "#dc2626";
      a.style.color = "#fff";
      a.href = ytInfo.watch_url;
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = `📺 ${ytLabel} ↗`;
      els.playerActions.appendChild(a);
    }
    if (ytInfo?.studio_url) {
      const s = document.createElement("a");
      s.className = "link-gh";
      s.href = ytInfo.studio_url;
      s.target = "_blank";
      s.rel = "noopener";
      s.textContent = "✏️ Edit in Studio ↗";
      els.playerActions.appendChild(s);
    }
  };
  renderActions(ytUpload);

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
            const ytUpload = relInfo.resultJson?.youtube_upload || null;

            const playBtn = document.createElement("button");
            playBtn.type = "button";
            playBtn.className = "btn-play";
            playBtn.textContent = "▶ Play";
            playBtn.addEventListener("click", () => {
              loadVideoIntoPlayer(relInfo.mp4Url, outName, titleText, false, ytUpload, run.id);
              els.outputVideoPlayer.play().catch(() => {});
            });

            if (ytUpload?.watch_url) {
              const ytA = document.createElement("a");
              ytA.href = ytUpload.watch_url;
              ytA.target = "_blank";
              ytA.rel = "noopener";
              ytA.style.color = "#fca5a5";
              ytA.textContent = "📺 Unlisted ↗";
              linkBox.prepend(ytA);
            }

            const dlMenu = createDownloadMenuElement({
              mp4Url: relInfo.mp4Url,
              outName,
              runId: run.id,
              onUploaded: () => fetchRecentRuns(),
            });
            linkBox.prepend(dlMenu);
            linkBox.prepend(playBtn);

            if (!autoLoadedLatest && !els.outputVideoPlayer.src) {
              autoLoadedLatest = true;
              loadVideoIntoPlayer(relInfo.mp4Url, outName, titleText, false, ytUpload, run.id);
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
    const ytUpload = relInfo?.resultJson?.youtube_upload || null;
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
      <div class="hint" style="margin-top:4px;">फ़ाइल नाम: <code>${outName}</code></div>
      ${clipsUsed ? `<div class="gh-steps">${clipsUsed}</div>` : ""}
      <div id="liveLogBox" class="log-terminal"></div>
      <div id="activeOutputLinks" class="output-links">
        ${mp4Url ? `<button type="button" id="btnPlayLatest" class="btn btn-primary btn-sm">▶ Player में देखें</button>` : ""}
        ${ytUpload?.watch_url ? `<a class="link-mp4" style="background:#dc2626;color:#fff;" href="${esc(ytUpload.watch_url)}" target="_blank" rel="noopener">📺 YouTube (Unlisted) ↗</a>` : ""}
        <a class="link-gh" href="${target.html_url}" target="_blank" rel="noopener">GitHub Run ↗</a>
      </div>
    `;
    renderLogTerminal(liveLogs || "✅ Video ready!");
    if (mp4Url) {
      const activeLinksBox = document.getElementById("activeOutputLinks");
      if (activeLinksBox) {
        const dlMenu = createDownloadMenuElement({
          mp4Url,
          outName,
          runId: target.id,
          onUploaded: (newYt) => {
            loadVideoIntoPlayer(mp4Url, outName, titleText, false, newYt, target.id);
            fetchRecentRuns();
          },
        });
        activeLinksBox.insertBefore(dlMenu, activeLinksBox.children[1] || null);
      }
      loadVideoIntoPlayer(mp4Url, outName, titleText, true, ytUpload, target.id);
      document.getElementById("btnPlayLatest")?.addEventListener("click", () => {
        loadVideoIntoPlayer(mp4Url, outName, titleText, true, ytUpload, target.id);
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
  localStorage.setItem("rss_studio_topic", topic);

  const payload = {
    ref: branch,
    inputs: {
      clip_urls_json: JSON.stringify(validClips),
      topic_title: topic,
      hook_duration: String(els.hookDuration.value),
      title_white: els.titleWhite.value.trim(),
      title_accent: els.titleAccent.value.trim(),
      title_cyan: els.titleCyan.value.trim(),
      watermark: els.watermark.value.trim(),
      labels_json: JSON.stringify(getRankConfig()),
      upload_to_youtube: els.chkYoutubeUnlisted ? els.chkYoutubeUnlisted.checked : true,
      youtube_channel: els.watermark.value.trim(),
      youtube_title: els.ytCustomTitle ? els.ytCustomTitle.value.trim() : "",
      youtube_description: els.ytCustomDesc ? els.ytCustomDesc.value.trim() : "",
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
els.watermark?.addEventListener("input", () => {
  if (els.ytTargetChannelLabel) {
    els.ytTargetChannelLabel.textContent = els.watermark.value.trim() || "@TheRank_Pulse";
  }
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
});

els.hookDuration.addEventListener("input", () => {
  els.hookDurVal.textContent = `${parseFloat(els.hookDuration.value).toFixed(1)}s`;
});

[els.titleWhite, els.titleAccent, els.titleCyan, els.watermark].forEach((el) => {
  el.addEventListener("input", () => {
    if (el === els.watermark) {
      localStorage.setItem("rss_active_channel", els.watermark.value.trim());
      renderChannelPresets();
    }
    updatePreview();
  });
});

els.btnSaveChannel.addEventListener("click", () => {
  const name = els.watermark.value.trim();
  if (!name) return;
  const list = loadSavedChannels();
  if (!list.includes(name)) {
    list.push(name);
    saveChannelsList(list);
  }
  localStorage.setItem("rss_active_channel", name);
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

window.addEventListener("hashchange", () => bootStudio(true));
bootStudio(true);
