// Background service worker for The Rank Pulse Chrome Extension (YouTube, TikTok, Instagram)

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error("sidePanel behavior error:", err));

const EMBED_BRIDGE = "https://vikram-bosak.github.io/ranking-shorts-studio/embed.html";
const STUDIO_BASE_URL = "https://vikram-bosak.github.io/ranking-shorts-studio/";

function encodeExtPayload(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function igShortcodeToMediaId(shortcode) {
  const alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let id = 0n;
  for (const ch of shortcode) {
    const idx = alpha.indexOf(ch);
    if (idx < 0) return "";
    id = id * 64n + BigInt(idx);
  }
  return id.toString();
}

async function resolveIgDirectMp4ViaBrowser(igUrl, igTabId = null) {
  const m = String(igUrl || "").match(/instagram\.com\/(?:reel|reels|p)\/([A-Za-z0-9_-]+)/);
  if (!m) return "";
  const shortcode = m[1];

  if (igTabId) {
    try {
      const resp = await chrome.tabs.sendMessage(igTabId, { type: "RESOLVE_IG_DIRECT_MP4", url: igUrl });
      if (resp?.direct_mp4) return resp.direct_mp4;
    } catch {
      // Fall through to service worker fetch
    }
  }

  const mediaId = igShortcodeToMediaId(shortcode);
  if (mediaId) {
    try {
      const resp = await fetch(`https://www.instagram.com/api/v1/media/${mediaId}/info/`, {
        credentials: "include",
        headers: {
          "X-IG-App-ID": "936619743392459",
          "X-Requested-With": "XMLHttpRequest",
        },
      });
      if (resp.ok) {
        const json = await resp.json();
        const item = json?.items?.[0];
        const versions =
          item?.video_versions ||
          item?.carousel_media?.find((x) => Array.isArray(x?.video_versions))?.video_versions ||
          [];
        if (Array.isArray(versions) && versions.length) {
          const best = [...versions].sort((a, b) => (b?.width || 0) - (a?.width || 0))[0];
          if (best?.url && best.url.startsWith("http") && best.url.length < 2500) {
            return best.url;
          }
        }
      }
    } catch {
      // Fall through to HTML fetch
    }
  }

  try {
    const resp = await fetch(`https://www.instagram.com/p/${shortcode}/`, { credentials: "include" });
    if (resp.ok) {
      const html = await resp.text();
      const vMatch =
        html.match(/"video_versions":\[\{"[^]]*?"url":"(https:[^"]+)"/) ||
        html.match(/"video_url":"(https:[^"]+)"/);
      if (vMatch?.[1]) {
        const decoded = JSON.parse(`"${vMatch[1]}"`);
        if (decoded.startsWith("http") && decoded.length < 2500) return decoded;
      }
    }
  } catch {
    // Ignore failure
  }
  return "";
}

async function enrichClipsWithDirectMp4(clips) {
  if (!Array.isArray(clips) || !clips.length) return [];
  const needIg = clips.some((c) => c?.source === "instagram" && !c?.direct_mp4);
  if (!needIg) return clips;

  let igTabId = null;
  try {
    const igTabs = await chrome.tabs.query({ url: ["https://www.instagram.com/*"] });
    igTabId = igTabs[0]?.id || null;
  } catch {
    igTabId = null;
  }

  return Promise.all(
    clips.map(async (c) => {
      if (c?.source === "instagram" && !c?.direct_mp4 && c?.url) {
        const mp4 = await resolveIgDirectMp4ViaBrowser(c.url, igTabId);
        if (mp4) return { ...c, direct_mp4: mp4 };
      }
      return c;
    })
  );
}

async function openOrFocusRankStudio(overrides = {}) {
  const res = await chrome.storage.local.get([
    "rss_repo",
    "rss_branch",
    "rss_token",
    "rss_ext_watermark",
    "rss_ext_channels",
    "rss_ext_topic",
    "rss_ext_picked",
  ]);
  const rawClips = overrides.clips || (Array.isArray(res.rss_ext_picked) ? res.rss_ext_picked : []);
  const enrichedClips = await enrichClipsWithDirectMp4(rawClips);
  const repo = overrides.repo || res.rss_repo || "Vikram-Bosak/ranking-shorts-studio";
  const topic =
    overrides.topic !== undefined && String(overrides.topic).trim() !== ""
      ? String(overrides.topic).trim()
      : String(res.rss_ext_topic || "").trim();
  const payload = {
    repo,
    branch: overrides.branch || res.rss_branch || "main",
    token: overrides.token || res.rss_token || "",
    watermark: overrides.watermark || res.rss_ext_watermark || "@TheRank_Pulse",
    channels: Array.isArray(res.rss_ext_channels) ? res.rss_ext_channels : ["@TheRank_Pulse"],
    topic,
    clips: enrichedClips,
    dispatchedAt: overrides.dispatchedAt || 0,
  };
  const owner = (repo.split("/")[0] || "vikram-bosak").toLowerCase();
  const repoName = repo.split("/")[1] || "ranking-shorts-studio";
  const baseUrl = `https://${owner}.github.io/${repoName}/`;
  const targetUrl = `${baseUrl}#ext_payload=${encodeURIComponent(encodeExtPayload(payload))}`;

  const existing = await chrome.tabs.query({ url: [`${baseUrl}*`, `${STUDIO_BASE_URL}*`] });
  if (existing.length && existing[0].id) {
    await chrome.tabs.update(existing[0].id, { url: targetUrl, active: true });
    if (existing[0].windowId) {
      chrome.windows.update(existing[0].windowId, { focused: true }).catch(() => {});
    }
    return existing[0].id;
  }
  const created = await chrome.tabs.create({ url: targetUrl, active: true });
  return created.id;
}

const PLATFORM_SEARCH_URLS = {
  youtube: (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q + " #shorts")}`,
  tiktok: (q) => `https://www.tiktok.com/search/video?q=${encodeURIComponent(q)}`,
  instagram: (q) => `https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(q)}`,
};

function parseDurationSeconds(text) {
  if (!text) return null;
  const parts = String(text).trim().split(":").map(Number);
  if (parts.some(Number.isNaN)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function walkYoutubeJson(node, out, seen) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walkYoutubeJson(item, out, seen);
    return;
  }

  if (node.videoRenderer && node.videoRenderer.videoId) {
    const vr = node.videoRenderer;
    const vid = vr.videoId;
    if (!seen.has(vid)) {
      seen.add(vid);
      const title =
        vr.title?.runs?.map((r) => r.text).join("") ||
        vr.title?.simpleText ||
        vid;
      const lenText = vr.lengthText?.simpleText || "";
      const dur = parseDurationSeconds(lenText);
      const navUrl = vr.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || "";
      const isShort = navUrl.includes("/shorts/") || (dur !== null && dur <= 70);
      if (isShort || dur === null) {
        out.push({
          id: `yt:${vid}`,
          source: "youtube",
          source_label: "YouTube Shorts",
          title,
          duration: dur,
          thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
          url: `https://www.youtube.com/watch?v=${vid}`,
          embed_url: `${EMBED_BRIDGE}?yt=${vid}`,
        });
      }
    }
  }

  if (node.reelItemRenderer && node.reelItemRenderer.videoId) {
    const rr = node.reelItemRenderer;
    const vid = rr.videoId;
    if (!seen.has(vid)) {
      seen.add(vid);
      const title = rr.headline?.simpleText || vid;
      out.push({
        id: `yt:${vid}`,
        source: "youtube",
        source_label: "YouTube Shorts",
        title,
        duration: 60,
        thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        url: `https://www.youtube.com/shorts/${vid}`,
        embed_url: `${EMBED_BRIDGE}?yt=${vid}`,
      });
    }
  }

  if (node.shortsLockupViewModel) {
    const sm = node.shortsLockupViewModel;
    const vid = sm.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId;
    if (vid && !seen.has(vid)) {
      seen.add(vid);
      const title =
        sm.overlayMetadata?.primaryText?.content ||
        sm.accessibilityText ||
        vid;
      out.push({
        id: `yt:${vid}`,
        source: "youtube",
        source_label: "YouTube Shorts",
        title,
        duration: 60,
        thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        url: `https://www.youtube.com/shorts/${vid}`,
        embed_url: `${EMBED_BRIDGE}?yt=${vid}`,
      });
    }
  }

  for (const val of Object.values(node)) {
    if (val && typeof val === "object") walkYoutubeJson(val, out, seen);
  }
}

async function searchYoutubeHtml(query) {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query + " #shorts")}`;
  const res = await fetch(url, { credentials: "include" });
  const html = await res.text();
  const match = html.match(/var ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
  if (!match) return [];
  const data = JSON.parse(match[1]);
  const out = [];
  walkYoutubeJson(data, out, new Set());
  return out.slice(0, 20);
}

async function scanTabById(tabId) {
  try {
    const resp = await chrome.tabs.sendMessage(tabId, { type: "SCAN_PAGE_VIDEOS" });
    return resp?.videos || [];
  } catch {
    // Inject content.js dynamically if tab was already open before extension reload
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
      const resp2 = await chrome.tabs.sendMessage(tabId, { type: "SCAN_PAGE_VIDEOS" });
      return resp2?.videos || [];
    } catch {
      return [];
    }
  }
}

const PLATFORM_URLS = [
  "https://www.tiktok.com/*",
  "https://www.instagram.com/*",
  "https://www.youtube.com/*",
];

async function isExtensionEnabled() {
  const res = await chrome.storage.local.get(["rss_ext_enabled"]);
  return res.rss_ext_enabled !== false;
}

async function broadcastEnabledState(enabled) {
  const tabs = await chrome.tabs.query({ url: PLATFORM_URLS });
  for (const tab of tabs) {
    if (!tab.id) continue;
    chrome.tabs.sendMessage(tab.id, { type: "SET_EXTENSION_ENABLED", enabled }).catch(() => {});
  }
}

async function scanAllPlatformTabs() {
  if (!(await isExtensionEnabled())) return [];
  const tabs = await chrome.tabs.query({
    url: PLATFORM_URLS,
  });
  const all = [];
  for (const tab of tabs) {
    if (!tab.id) continue;
    const vids = await scanTabById(tab.id);
    all.push(...vids);
  }
  return all;
}

async function openAndScanPlatforms(queriesOrSingle, platforms) {
  await chrome.storage.local.set({ rss_ext_enabled: true });
  await broadcastEnabledState(true);
  const rawList = Array.isArray(queriesOrSingle) ? queriesOrSingle : [queriesOrSingle];
  const queries = rawList.map((q) => String(q || "").trim()).filter(Boolean).slice(0, 5);

  const createdTabIds = [];
  for (let qi = 0; qi < queries.length; qi++) {
    const q = queries[qi];
    for (const p of platforms) {
      const builder = PLATFORM_SEARCH_URLS[p];
      if (!builder) continue;
      const targetUrl = builder(q);
      const tab = await chrome.tabs.create({ url: targetUrl, active: false });
      if (tab.id) createdTabIds.push(tab.id);
      if (queries.length > 1) {
        await new Promise((r) => setTimeout(r, 140));
      }
    }
  }
  return createdTabIds;
}

async function searchYoutubeMulti(queriesOrSingle) {
  const rawList = Array.isArray(queriesOrSingle) ? queriesOrSingle : [queriesOrSingle];
  const queries = rawList.map((q) => String(q || "").trim()).filter(Boolean).slice(0, 5);
  const settled = await Promise.allSettled(queries.map((q) => searchYoutubeHtml(q)));
  const byId = new Map();
  for (const r of settled) {
    if (r.status === "fulfilled") {
      for (const v of r.value) {
        if (v?.id && !byId.has(v.id)) byId.set(v.id, v);
      }
    }
  }
  return [...byId.values()];
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "SET_EXTENSION_ENABLED") {
    const enabled = msg.enabled !== false;
    chrome.storage.local.set({ rss_ext_enabled: enabled }, () => {
      broadcastEnabledState(enabled).finally(() => sendResponse({ ok: true, enabled }));
    });
    return true;
  }

  if (msg.type === "SEARCH_YOUTUBE") {
    searchYoutubeMulti(msg.queries || msg.query)
      .then((videos) => sendResponse({ ok: true, videos }))
      .catch((err) => sendResponse({ ok: false, error: err.message, videos: [] }));
    return true;
  }

  if (msg.type === "OPEN_PLATFORM_TABS") {
    openAndScanPlatforms(msg.queries || msg.query, msg.platforms || [])
      .then((tabIds) => sendResponse({ ok: true, tabIds }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === "SCAN_OPEN_TABS") {
    scanAllPlatformTabs()
      .then((videos) => sendResponse({ ok: true, videos }))
      .catch((err) => sendResponse({ ok: false, error: err.message, videos: [] }));
    return true;
  }

  if (msg.type === "PAGE_VIDEOS_FOUND" && Array.isArray(msg.videos)) {
    chrome.runtime.sendMessage({ type: "LIVE_TAB_VIDEOS", videos: msg.videos }).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "OPEN_WATCH_TAB" && msg.url) {
    chrome.tabs.create({ url: msg.url, active: true }, (tab) => {
      sendResponse({ ok: Boolean(tab?.id), tabId: tab?.id });
    });
    return true;
  }

  if (msg.type === "OPEN_RANK_STUDIO") {
    openOrFocusRankStudio({
      dispatchedAt: msg.dispatchedAt || 0,
      topic: msg.topic || "",
      watermark: msg.watermark || "",
      clips: msg.clips,
      repo: msg.repo,
      branch: msg.branch,
      token: msg.token,
    })
      .then((tabId) => sendResponse({ ok: true, tabId }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === "ENRICH_PICKED_CLIPS" && Array.isArray(msg.clips)) {
    enrichClipsWithDirectMp4(msg.clips)
      .then((clips) => sendResponse({ ok: true, clips }))
      .catch(() => sendResponse({ ok: false, clips: msg.clips }));
    return true;
  }

  if (msg.type === "RESOLVE_IG_DIRECT_MP4" && msg.url) {
    (async () => {
      let igTabId = null;
      try {
        const igTabs = await chrome.tabs.query({ url: ["https://www.instagram.com/*"] });
        igTabId = igTabs[0]?.id || null;
      } catch {}
      const directMp4 = await resolveIgDirectMp4ViaBrowser(msg.url, igTabId);
      sendResponse({ ok: Boolean(directMp4), direct_mp4: directMp4 });
    })();
    return true;
  }

  if (msg.type === "CLEAR_PICKED_VIDEOS") {
    chrome.storage.local.set({ rss_ext_picked: [] }, () => {
      chrome.runtime.sendMessage({ type: "PICKED_UPDATED", picked: [] }).catch(() => {});
      sendResponse({ ok: true, cleared: true, count: 0, picked: [] });
    });
    return true;
  }

  if (msg.type === "PICK_SINGLE_VIDEO" && msg.clip) {
    chrome.storage.local.get(["rss_ext_picked"], (res) => {
      const list = Array.isArray(res.rss_ext_picked) ? res.rss_ext_picked : [];
      const existingIdx = list.findIndex((x) => x.id === msg.clip.id);
      const shouldToggle = msg.toggle !== false;
      if (existingIdx >= 0) {
        if (shouldToggle) {
          list.splice(existingIdx, 1);
          chrome.storage.local.set({ rss_ext_picked: list }, () => {
            chrome.runtime.sendMessage({ type: "PICKED_UPDATED", picked: list }).catch(() => {});
            sendResponse({
              ok: true,
              added: false,
              removed: true,
              already: false,
              full: false,
              count: list.length,
              picked: list,
              redirected: false,
            });
          });
          return;
        }
        sendResponse({ ok: true, added: false, removed: false, already: true, full: false, count: list.length, picked: list, redirected: false });
        return;
      }

      const full = list.length >= 5;
      if (!full) {
        list.push(msg.clip);
        chrome.storage.local.set({ rss_ext_picked: list }, () => {
          chrome.runtime.sendMessage({ type: "PICKED_UPDATED", picked: list }).catch(() => {});
          const shouldRedirect = list.length === 5;
          if (shouldRedirect) {
            openOrFocusRankStudio({ clips: list }).catch(() => {});
          }
          sendResponse({
            ok: true,
            added: true,
            removed: false,
            already: false,
            full: false,
            count: list.length,
            picked: list,
            redirected: shouldRedirect,
          });
        });
        return;
      }
      sendResponse({
        ok: true,
        added: false,
        removed: false,
        already: false,
        full: true,
        count: list.length,
        picked: list,
        redirected: false,
      });
    });
    return true;
  }

  if (msg.type === "DOWNLOAD_DIRECT_URL" && msg.url) {
    chrome.downloads.download(
      {
        url: msg.url,
        filename: msg.filename || "short_clip.mp4",
        saveAs: false,
      },
      (downloadId) => {
        sendResponse({ ok: Boolean(downloadId), downloadId });
      }
    );
    return true;
  }
});
