const WORKFLOW_FILE = "generate-ranking-short.yml";

const DEFAULT_RANKS = [
  { rank: 5, label: "", placeholder: "Auto from Video #5 filename", start: 0 },
  { rank: 4, label: "", placeholder: "Auto from Video #4 filename", start: 0 },
  { rank: 3, label: "", placeholder: "Auto from Video #3 filename", start: 0 },
  { rank: 2, label: "", placeholder: "Auto from Video #2 filename", start: 0 },
  { rank: 1, label: "", placeholder: "Auto from Video #1 filename", start: 0 },
];

const els = {
  setupPanel: document.getElementById("setupPanel"),
  btnToggleSetup: document.getElementById("btnToggleSetup"),
  connBadge: document.getElementById("connBadge"),
  ghRepo: document.getElementById("ghRepo"),
  ghBranch: document.getElementById("ghBranch"),
  ghToken: document.getElementById("ghToken"),
  btnVerifyGh: document.getElementById("btnVerifyGh"),
  ghCheckMsg: document.getElementById("ghCheckMsg"),

  inputDriveUrl: document.getElementById("inputDriveUrl"),
  inputDriveFeedback: document.getElementById("inputDriveFeedback"),
  outputDriveUrl: document.getElementById("outputDriveUrl"),
  hookDuration: document.getElementById("hookDuration"),
  hookDurVal: document.getElementById("hookDurVal"),

  titleWhite: document.getElementById("titleWhite"),
  titleAccent: document.getElementById("titleAccent"),
  titleCyan: document.getElementById("titleCyan"),
  watermark: document.getElementById("watermark"),
  rankRows: document.getElementById("rankRows"),

  btnGenerate: document.getElementById("btnGenerate"),
  btnRefreshRuns: document.getElementById("btnRefreshRuns"),
  activeRunBox: document.getElementById("activeRunBox"),
  runsHistory: document.getElementById("runsHistory"),

  previewTabs: document.getElementById("previewTabs"),
  pvBanner: document.getElementById("pvBanner"),
  pvWhite: document.getElementById("pvWhite"),
  pvRed: document.getElementById("pvRed"),
  pvCyan: document.getElementById("pvCyan"),
  pvLadder: document.getElementById("pvLadder"),
  pvWatermark: document.getElementById("pvWatermark"),
};

let activePreviewRank = 5;
let pollTimer = null;

function extractFolderId(raw) {
  const s = (raw || "").trim();
  if (!s) return null;
  const patterns = [
    /\/folders\/([a-zA-Z0-9_-]{10,})/,
    /[?&]id=([a-zA-Z0-9_-]{10,})/,
    /^([a-zA-Z0-9_-]{20,})$/,
  ];
  for (const p of patterns) {
    const m = s.match(p);
    if (m) return m[1];
  }
  return null;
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

function loadSettings() {
  const savedRepo = localStorage.getItem("rss_repo") || guessRepoFromPagesUrl();
  const savedBranch = localStorage.getItem("rss_branch") || "main";
  const savedToken = localStorage.getItem("rss_token") || "";
  const savedOutDrive = localStorage.getItem("rss_output_drive_url") || "";
  els.ghRepo.value = savedRepo;
  els.ghBranch.value = savedBranch;
  els.ghToken.value = savedToken;
  if (savedOutDrive) els.outputDriveUrl.value = savedOutDrive;
  if (savedRepo && savedToken) {
    els.setupPanel.classList.add("hidden");
  }
}

function saveSettings() {
  localStorage.setItem("rss_repo", els.ghRepo.value.trim());
  localStorage.setItem("rss_branch", els.ghBranch.value.trim() || "main");
  localStorage.setItem("rss_token", els.ghToken.value.trim());
  localStorage.setItem("rss_output_drive_url", els.outputDriveUrl.value.trim());
}

function getGhHeaders() {
  const token = els.ghToken.value.trim();
  const headers = { Accept: "application/vnd.github+json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function renderRankInputs() {
  els.rankRows.innerHTML = "";
  for (const item of DEFAULT_RANKS) {
    const row = document.createElement("div");
    row.className = "rank-row";
    row.innerHTML = `
      <div class="rank-num">${item.rank}.</div>
      <input type="text" class="rank-label-in" data-rank="${item.rank}" value="${item.label}" placeholder="${item.placeholder || `Rank #${item.rank}`}" />
      <label class="rank-start-wrap" title="Hook start offset in seconds">
        <span>Start</span>
        <input type="number" class="rank-start-in" data-rank="${item.rank}" value="${item.start}" min="0" step="0.5" />
      </label>
    `;
    els.rankRows.appendChild(row);
  }
  els.rankRows.querySelectorAll("input").forEach((inp) => {
    inp.addEventListener("input", updatePreview);
  });
}

function getRankConfig() {
  const cfg = {};
  const dur = parseFloat(els.hookDuration.value || "6.0");
  document.querySelectorAll(".rank-label-in").forEach((el) => {
    const r = Number(el.dataset.rank);
    const startEl = document.querySelector(`.rank-start-in[data-rank="${r}"]`);
    cfg[r] = {
      label: el.value.trim(),
      start: parseFloat(startEl?.value || "0") || 0,
      duration: dur,
    };
  });
  return cfg;
}

function updatePreview() {
  const hasCustomTitle =
    els.titleWhite.value.trim() || els.titleAccent.value.trim() || els.titleCyan.value.trim();
  els.pvWhite.textContent = hasCustomTitle
    ? (els.titleWhite.value || "").toUpperCase()
    : "AUTO FROM";
  els.pvRed.textContent = hasCustomTitle
    ? (els.titleAccent.value || "").toUpperCase()
    : "DRIVE FOLDER";
  els.pvCyan.textContent = hasCustomTitle
    ? (els.titleCyan.value || "").toUpperCase()
    : "FOLDER TITLE HERE";
  els.pvWatermark.textContent = els.watermark.value.trim();

  // Top banner visible only on Rank #5
  els.pvBanner.classList.toggle("hidden", activePreviewRank !== 5);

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
      pill.textContent = cfg[r]?.label || `Auto from Video #${r}`;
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

async function fetchReleaseForRun(repo, runId) {
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/tags/run-${runId}`, {
      headers: getGhHeaders(),
    });
    if (!res.ok) return null;
    const rel = await res.json();
    const resultJson = parseReleaseResultJson(rel.body);
    const mp4Asset = (rel.assets || []).find((a) => a.name.endsWith(".mp4"));
    return {
      resultJson,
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
      `https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=5`,
      { headers: getGhHeaders() }
    );
    if (!res.ok) return;
    const data = await res.json();
    const runs = data.workflow_runs || [];
    els.runsHistory.innerHTML = "";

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
          if (relInfo.resultJson?.drive_upload?.web_view_link) {
            const a = document.createElement("a");
            a.href = relInfo.resultJson.drive_upload.web_view_link;
            a.target = "_blank";
            a.rel = "noopener";
            a.textContent = "Drive Output ↗";
            linkBox.prepend(a);
          } else if (relInfo.mp4Url) {
            const a = document.createElement("a");
            a.href = relInfo.mp4Url;
            a.target = "_blank";
            a.rel = "noopener";
            a.textContent = "MP4 ↗";
            linkBox.prepend(a);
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
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/runs/${runId}/jobs`, {
      headers: getGhHeaders(),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const job = (data.jobs || [])[0];
    return job?.steps || [];
  } catch {
    return [];
  }
}

async function pollRunUntilDone(repo, dispatchedAtMs) {
  if (pollTimer) clearInterval(pollTimer);

  const check = async () => {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=5`,
      { headers: getGhHeaders() }
    );
    if (!res.ok) return;
    const data = await res.json();
    const runs = data.workflow_runs || [];
    const target = runs.find((r) => new Date(r.created_at).getTime() >= dispatchedAtMs - 15000);

    if (!target) {
      els.activeRunBox.className = "run-box";
      els.activeRunBox.innerHTML = "⏳ GitHub Actions रन क्यू में जा रहा है...";
      return;
    }

    const steps = await fetchRunSteps(repo, target.id);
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
        <div><strong>🔄 Processing Run #${target.run_number}</strong> — Status: <code>${target.status}</code></div>
        <div class="hint" style="margin-top:4px;">GitHub Runner पर Python ऐप चल रहा है...</div>
        ${stepsHtml ? `<div class="gh-steps">${stepsHtml}</div>` : ""}
        <div class="output-links">
          <a class="link-gh" href="${target.html_url}" target="_blank" rel="noopener">Live GitHub Logs देखें ↗</a>
        </div>
      `;
      return;
    }

    clearInterval(pollTimer);
    pollTimer = null;
    els.btnGenerate.disabled = false;

    if (target.conclusion !== "success") {
      els.activeRunBox.className = "run-box";
      els.activeRunBox.innerHTML = `
        <div><strong>❌ Run #${target.run_number} Failed (${target.conclusion})</strong></div>
        ${stepsHtml ? `<div class="gh-steps">${stepsHtml}</div>` : ""}
        <div class="output-links">
          <a class="link-gh" href="${target.html_url}" target="_blank" rel="noopener">Error Log देखें ↗</a>
        </div>
      `;
      fetchRecentRuns();
      return;
    }

    const relInfo = await fetchReleaseForRun(repo, target.id);
    const driveLink = relInfo?.resultJson?.drive_upload?.web_view_link;
    const mp4Url = relInfo?.mp4Url;
    const clipsUsed = (relInfo?.resultJson?.clips_used || [])
      .map((c) => `<div class="gh-step completed"><span><strong>#${c.rank}</strong> ${c.label}</span><span class="hint">${c.filename}</span></div>`)
      .join("");

    els.activeRunBox.className = "run-box";
    els.activeRunBox.innerHTML = `
      <div><strong>✅ Video Ready! (Run #${target.run_number})</strong></div>
      <div class="hint" style="margin-top:4px;">${relInfo?.resultJson?.output_filename || "Ranking Short सफलतापूर्वक बन गया है।"}</div>
      ${clipsUsed ? `<div class="gh-steps">${clipsUsed}</div>` : ""}
      <div class="output-links">
        ${driveLink ? `<a class="link-drive" href="${driveLink}" target="_blank" rel="noopener">📁 Open in Google Drive</a>` : ""}
        ${mp4Url ? `<a class="link-mp4" href="${mp4Url}" download="${relInfo?.resultJson?.output_filename || "ranking_short.mp4"}" target="_blank" rel="noopener">⬇️ Download MP4</a>` : ""}
        <a class="link-gh" href="${target.html_url}" target="_blank" rel="noopener">GitHub Run ↗</a>
      </div>
    `;
    fetchRecentRuns();
  };

  await check();
  pollTimer = setInterval(check, 5000);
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

  const folderId = extractFolderId(els.inputDriveUrl.value);
  if (!folderId) {
    els.inputDriveFeedback.className = "field-hint err";
    els.inputDriveFeedback.textContent = "सही Google Drive Folder URL या ID डालें।";
    els.inputDriveUrl.focus();
    return;
  }

  const outRaw = els.outputDriveUrl.value.trim();
  const outId = outRaw ? extractFolderId(outRaw) || outRaw : "";

  const payload = {
    ref: branch,
    inputs: {
      drive_folder_url: els.inputDriveUrl.value.trim(),
      output_folder_id: outId,
      hook_duration: String(els.hookDuration.value),
      title_white: els.titleWhite.value.trim(),
      title_accent: els.titleAccent.value.trim(),
      title_cyan: els.titleCyan.value.trim(),
      watermark: els.watermark.value.trim(),
      labels_json: JSON.stringify(getRankConfig()),
    },
  };

  els.btnGenerate.disabled = true;
  els.activeRunBox.className = "run-box";
  els.activeRunBox.innerHTML = "🚀 GitHub Workflow ट्रिगर हो रहा है...";

  const dispatchedAtMs = Date.now();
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
    els.btnGenerate.disabled = false;
    els.activeRunBox.innerHTML = `<strong>❌ Dispatch Failed:</strong> ${err.message}`;
  }
}

// Event Listeners
els.btnToggleSetup.addEventListener("click", () => {
  els.setupPanel.classList.toggle("hidden");
});
els.btnVerifyGh.addEventListener("click", () => verifyGithubConnection(false));
els.btnRefreshRuns.addEventListener("click", fetchRecentRuns);
els.btnGenerate.addEventListener("click", triggerGeneration);

els.inputDriveUrl.addEventListener("input", () => {
  const id = extractFolderId(els.inputDriveUrl.value);
  if (id) {
    els.inputDriveFeedback.className = "field-hint ok";
    els.inputDriveFeedback.textContent = `✓ Folder ID detected: ${id}`;
  } else {
    els.inputDriveFeedback.className = "field-hint";
    els.inputDriveFeedback.textContent = 'Public ("Anyone with link") या connected Drive folder दें';
  }
});

els.outputDriveUrl.addEventListener("input", () => {
  localStorage.setItem("rss_output_drive_url", els.outputDriveUrl.value.trim());
});

els.hookDuration.addEventListener("input", () => {
  els.hookDurVal.textContent = `${parseFloat(els.hookDuration.value).toFixed(1)}s`;
});

[els.titleWhite, els.titleAccent, els.titleCyan, els.watermark].forEach((el) => {
  el.addEventListener("input", updatePreview);
});

els.previewTabs.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    els.previewTabs.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activePreviewRank = Number(btn.dataset.rank);
    updatePreview();
  });
});

// Init
loadSettings();
renderRankInputs();
updatePreview();
if (els.ghRepo.value && els.ghToken.value) {
  verifyGithubConnection(true);
}
