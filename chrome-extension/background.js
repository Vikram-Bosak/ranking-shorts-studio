// Background service worker for The Rank Pulse Chrome Extension

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error("sidePanel behavior error:", err));

const EMBED_BRIDGE = "https://vikram-bosak.github.io/ranking-shorts-studio/embed.html";

const PLATFORM_SEARCH_URLS = {
  tiktok: (q) => `https://www.tiktok.com/search/video?q=${encodeURIComponent(q)}`,
  instagram: (q) => `https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(q)}`,
  facebook: (q) => `https://www.facebook.com/watch/search/?q=${encodeURIComponent(q)}`,
  youtube: (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q + " #shorts")}`,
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

  // Standard search videoRenderer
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

  // Shorts reelItemRenderer / shortsLockupViewModel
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
  return out.slice(0, 18);
}

async function searchDailymotion(query, maxDur = 75) {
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

async function scanTabById(tabId) {
  try {
    const resp = await chrome.tabs.sendMessage(tabId, { type: "SCAN_PAGE_VIDEOS" });
    return resp?.videos || [];
  } catch {
    return [];
  }
}

async function scanAllPlatformTabs() {
  const tabs = await chrome.tabs.query({
    url: [
      "https://www.tiktok.com/*",
      "https://www.instagram.com/*",
      "https://www.facebook.com/*",
      "https://www.youtube.com/*",
    ],
  });
  const all = [];
  for (const tab of tabs) {
    if (!tab.id) continue;
    const vids = await scanTabById(tab.id);
    all.push(...vids);
  }
  return all;
}

async function openAndScanPlatforms(query, platforms) {
  const createdTabIds = [];
  for (const p of platforms) {
    const builder = PLATFORM_SEARCH_URLS[p];
    if (!builder) continue;
    const targetUrl = builder(query);
    const tab = await chrome.tabs.create({ url: targetUrl, active: false });
    if (tab.id) createdTabIds.push(tab.id);
  }
  return createdTabIds;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "SEARCH_INSTANT") {
    (async () => {
      const [yt, dm] = await Promise.allSettled([
        searchYoutubeHtml(msg.query),
        searchDailymotion(msg.query, msg.maxDuration || 75),
      ]);
      const videos = [
        ...(yt.status === "fulfilled" ? yt.value : []),
        ...(dm.status === "fulfilled" ? dm.value : []),
      ];
      sendResponse({ ok: true, videos });
    })().catch((err) => sendResponse({ ok: false, error: err.message, videos: [] }));
    return true;
  }

  if (msg.type === "OPEN_PLATFORM_TABS") {
    openAndScanPlatforms(msg.query, msg.platforms || [])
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

  if (msg.type === "PICK_SINGLE_VIDEO" && msg.clip) {
    chrome.storage.local.get(["rss_ext_picked"], (res) => {
      const list = Array.isArray(res.rss_ext_picked) ? res.rss_ext_picked : [];
      if (!list.some((x) => x.id === msg.clip.id) && list.length < 5) {
        list.push(msg.clip);
        chrome.storage.local.set({ rss_ext_picked: list }, () => {
          chrome.runtime.sendMessage({ type: "PICKED_UPDATED", picked: list }).catch(() => {});
        });
      }
      sendResponse({ ok: true, count: list.length });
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
