// Content script for YouTube, TikTok, and Instagram
// 1. Captures feed/search video cards + TikTok rehydration JSON + active watched video
// 2. Injects clickable "+ Pick" badges outside <a> tags so TikTok/IG never hijack clicks
// 3. Shows a floating "+ Pick This Video" bar whenever watching any TikTok/IG/YT video

(() => {
  if (window.__RANK_PULSE_LOADED__) return;
  window.__RANK_PULSE_LOADED__ = true;

  const HOST = location.hostname;
  const PICK_BAR_ATTR = "data-rank-pulse-bar";
  const PICK_BTN_ATTR = "data-rank-pulse-btn";
  const FLOAT_BAR_ID = "rank-pulse-floating-pick";
  const EMBED_BRIDGE = "https://vikram-bosak.github.io/ranking-shorts-studio/embed.html";
  let isExtEnabled = true;
  let pickedOrderMap = new Map();
  let pickedCount = 0;

  function syncButtonVisual(btn, clipId) {
    if (!btn) return;
    const orderNum = pickedOrderMap.get(clipId) || 0;
    const isPicked = orderNum > 0;
    if (btn.id === FLOAT_BAR_ID) {
      btn.textContent = isPicked
        ? `✓ #${orderNum} Picked (${pickedCount}/5)`
        : `+ Pick This ${btn.getAttribute("data-source-label") || "Video"}`;
      btn.style.background = isPicked
        ? "#22c55e"
        : "linear-gradient(135deg, #ff9f0a, #ff5e00)";
      btn.style.color = isPicked ? "#08140c" : "#111";
      return;
    }
    btn.textContent = isPicked ? `✓ #${orderNum} Picked` : "+ Pick";
    btn.style.background = isPicked ? "#22c55e" : "#ff9f0a";
    btn.style.color = isPicked ? "#08140c" : "#111";
  }

  function syncAllPickButtons() {
    document.querySelectorAll(`[${PICK_BTN_ATTR}]`).forEach((btn) => {
      syncButtonVisual(btn, btn.getAttribute(PICK_BTN_ATTR));
    });
    const bar = document.getElementById(FLOAT_BAR_ID);
    if (bar) syncButtonVisual(bar, bar.getAttribute("data-clip-id"));
  }

  function cleanupInjectedUI() {
    document.querySelectorAll(`[${PICK_BAR_ATTR}], [${PICK_BTN_ATTR}]`).forEach((el) => el.remove());
    const bar = document.getElementById(FLOAT_BAR_ID);
    if (bar) bar.remove();
  }

  function detectPlatform() {
    if (HOST.includes("tiktok.com")) return "tiktok";
    if (HOST.includes("instagram.com")) return "instagram";
    if (HOST.includes("youtube.com")) return "youtube";
    return "web";
  }

  function cleanUrl(href) {
    try {
      const u = new URL(href, location.origin);
      if (HOST.includes("tiktok.com") || HOST.includes("instagram.com")) {
        return `${u.origin}${u.pathname}`;
      }
      return u.toString();
    } catch {
      return href;
    }
  }

  function findYoutubeCard(anchor) {
    return anchor.closest(
      "ytd-video-renderer, ytd-reel-item-renderer, ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2, ytd-rich-item-renderer, yt-lockup-view-model, ytd-compact-video-renderer, ytd-grid-video-renderer"
    );
  }

  function findYoutubeBadgeHost(card, anchor) {
    if (!card) return findCardHost(anchor);
    const thumb = card.querySelector(
      "ytd-thumbnail, .shortsLockupViewModelHostThumbnailParentContainer, .yt-lockup-view-model__content-image"
    );
    if (thumb && thumb.tagName !== "A") return thumb;
    if (thumb && thumb.parentElement && thumb.parentElement.tagName !== "A") return thumb.parentElement;
    return card;
  }

  function findCardHost(anchor) {
    // Never place the button inside an <a> tag, otherwise TikTok/IG/YT router intercepts clicks
    let cur = anchor.tagName === "A" ? anchor.parentElement : anchor;
    for (let i = 0; i < 6 && cur && cur.parentElement; i++) {
      if (cur.tagName !== "A") {
        const rect = cur.getBoundingClientRect();
        if (rect.width >= 100 && rect.height >= 100 && rect.width <= 720) {
          return cur;
        }
      }
      cur = cur.parentElement;
    }
    return anchor.parentElement || anchor;
  }

  function extractMediaFromContainer(container) {
    const img = container.querySelector("img");
    const thumb = img?.src || img?.getAttribute("data-src") || "";
    const videoEl = container.querySelector("video");
    let directMp4 = "";
    if (videoEl) {
      const src = videoEl.currentSrc || videoEl.src || videoEl.querySelector("source")?.src || "";
      if (src && src.startsWith("http")) directMp4 = src;
    }
    const ytTitleEl = container.querySelector(
      "#video-title, .shortsLockupViewModelHostMetadataTitle, .yt-lockup-metadata-view-model__title, h3"
    );
    const rawText =
      ytTitleEl?.textContent ||
      img?.alt ||
      container.getAttribute("aria-label") ||
      container.innerText ||
      "";
    const title = rawText.replace(/\s+/g, " ").trim().slice(0, 110);
    return { thumb, directMp4, title };
  }

  function buildClipFromUrl(absUrl, container) {
    const platform = detectPlatform();
    const media = container
      ? extractMediaFromContainer(container)
      : {
          thumb: document.querySelector('meta[property="og:image"]')?.content || "",
          directMp4: document.querySelector('meta[property="og:video"]')?.content || "",
          title: document.title || "",
        };

    if (!media.directMp4) {
      const pageVideo = document.querySelector("video");
      const vSrc = pageVideo?.currentSrc || pageVideo?.src || "";
      if (vSrc && vSrc.startsWith("http")) media.directMp4 = vSrc;
    }

    if (platform === "tiktok") {
      const m = absUrl.match(/tiktok\.com\/(@[^/]+)\/video\/(\d+)/);
      if (!m) return null;
      return {
        id: `tt:${m[2]}`,
        source: "tiktok",
        source_label: "TikTok",
        title: media.title || `TikTok ${m[1]} (${m[2]})`,
        duration: null,
        thumbnail: media.thumb,
        url: absUrl,
        direct_mp4: media.directMp4,
        embed_url: `https://www.tiktok.com/embed/v2/${m[2]}`,
      };
    }

    if (platform === "instagram") {
      const m = absUrl.match(/instagram\.com\/(?:reel|reels|p)\/([A-Za-z0-9_-]+)/);
      if (!m) return null;
      return {
        id: `ig:${m[1]}`,
        source: "instagram",
        source_label: "Instagram",
        title: media.title || `Instagram ${m[1]}`,
        duration: null,
        thumbnail: media.thumb,
        url: absUrl,
        direct_mp4: media.directMp4,
        embed_url: "",
      };
    }

    if (platform === "youtube") {
      const mShort = absUrl.match(/youtube\.com\/shorts\/([A-Za-z0-9_-]{11})/);
      const mWatch = absUrl.match(/[?&]v=([A-Za-z0-9_-]{11})/);
      const vid = mShort?.[1] || mWatch?.[1];
      if (!vid) return null;
      const cleanYtUrl = mShort
        ? `https://www.youtube.com/shorts/${vid}`
        : `https://www.youtube.com/watch?v=${vid}`;
      return {
        id: `yt:${vid}`,
        source: "youtube",
        source_label: "YouTube Shorts",
        title: media.title || vid,
        duration: null,
        thumbnail: media.thumb || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        url: cleanYtUrl,
        direct_mp4: "",
        embed_url: `${EMBED_BRIDGE}?yt=${vid}`,
      };
    }

    return null;
  }

  function extractTikTokJsonItems() {
    if (detectPlatform() !== "tiktok") return [];
    const el = document.getElementById("__UNIVERSAL_DATA_FOR_REHYDRATION__");
    if (!el || !el.textContent) return [];
    const found = [];
    const seen = new Set();

    function walk(node) {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const x of node) walk(x);
        return;
      }
      if (node.id && node.video && node.author && node.author.uniqueId) {
        const vid = String(node.id);
        if (/^\d{10,}$/.test(vid) && !seen.has(vid)) {
          seen.add(vid);
          const author = node.author.uniqueId;
          const playUrl = node.video.playAddr || node.video.downloadAddr || "";
          found.push({
            id: `tt:${vid}`,
            source: "tiktok",
            source_label: "TikTok",
            title: (node.desc || `TikTok @${author}`).slice(0, 110),
            duration: node.video.duration ?? null,
            thumbnail: node.video.cover || node.video.originCover || "",
            url: `https://www.tiktok.com/@${author}/video/${vid}`,
            direct_mp4: typeof playUrl === "string" && playUrl.startsWith("http") ? playUrl : "",
            embed_url: `https://www.tiktok.com/embed/v2/${vid}`,
          });
        }
      }
      for (const val of Object.values(node)) {
        if (val && typeof val === "object") walk(val);
      }
    }

    try {
      walk(JSON.parse(el.textContent));
    } catch {}
    return found;
  }

  function getCandidateAnchors() {
    const platform = detectPlatform();
    if (platform === "tiktok") return [...document.querySelectorAll('a[href*="/video/"]')];
    if (platform === "instagram") {
      return [...document.querySelectorAll('a[href*="/reel/"], a[href*="/reels/"], a[href*="/p/"]')];
    }
    if (platform === "youtube") {
      return [
        ...document.querySelectorAll(
          'a[href*="/shorts/"], a#thumbnail[href*="v="], a#video-title[href*="v="], a.yt-lockup-view-model__content-image[href*="v="], a.yt-lockup-metadata-view-model__title[href*="v="]'
        ),
      ];
    }
    return [];
  }

  function extractAllVideos() {
    const map = new Map();

    // 1. Current active tab URL video (if watching a single video)
    const currentClip = buildClipFromUrl(cleanUrl(location.href), null);
    if (currentClip) {
      map.set(currentClip.id, currentClip);
    }

    // 2. Visible feed/search cards
    const isYt = detectPlatform() === "youtube";
    for (const a of getCandidateAnchors()) {
      const href = a.getAttribute("href") || "";
      const infoHost = isYt ? findYoutubeCard(a) || findCardHost(a) : findCardHost(a);
      const clip = buildClipFromUrl(cleanUrl(href), infoHost);
      if (clip && !map.has(clip.id)) {
        map.set(clip.id, clip);
      }
    }

    // 3. TikTok embedded JSON data fallback
    for (const item of extractTikTokJsonItems()) {
      if (!map.has(item.id)) map.set(item.id, item);
    }

    return [...map.values()];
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

  function pickBestVideoVersion(item) {
    const versions =
      item?.video_versions ||
      item?.carousel_media?.find((m) => Array.isArray(m?.video_versions))?.video_versions ||
      [];
    if (!Array.isArray(versions) || !versions.length) return "";
    const sorted = [...versions].sort((a, b) => (b?.width || 0) - (a?.width || 0));
    const url = sorted[0]?.url || "";
    return typeof url === "string" && url.startsWith("http") ? url : "";
  }

  async function resolveInstagramDirectMp4(igUrl) {
    try {
      const m = String(igUrl || "").match(/instagram\.com\/(?:reel|reels|p)\/([A-Za-z0-9_-]+)/);
      if (!m) return "";
      const shortcode = m[1];
      const mediaId = igShortcodeToMediaId(shortcode);

      if (mediaId) {
        try {
          const ctrl = new AbortController();
          const tid = setTimeout(() => ctrl.abort(), 2400);
          const resp = await fetch(`/api/v1/media/${mediaId}/info/`, {
            credentials: "include",
            signal: ctrl.signal,
            headers: {
              "X-IG-App-ID": "936619743392459",
              "X-Requested-With": "XMLHttpRequest",
            },
          });
          clearTimeout(tid);
          if (resp.ok) {
            const json = await resp.json();
            const mp4 = pickBestVideoVersion(json?.items?.[0]);
            if (mp4) return mp4;
          }
        } catch {
          // Fall through to webpage HTML fetch
        }
      }

      try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 2400);
        const pageResp = await fetch(`https://www.instagram.com/p/${shortcode}/`, {
          credentials: "include",
          signal: ctrl.signal,
        });
        clearTimeout(tid);
        if (pageResp.ok) {
          const html = await pageResp.text();
          const vMatch =
            html.match(/"video_versions":\[\{"[^]]*?"url":"(https:[^"]+)"/) ||
            html.match(/"video_url":"(https:[^"]+)"/);
          if (vMatch?.[1]) {
            const decoded = JSON.parse(`"${vMatch[1]}"`);
            if (decoded.startsWith("http") && decoded.length < 2500) return decoded;
          }
        }
      } catch {
        // Ignore fallback failure
      }
    } catch {
      // Ignore outer resolution error
    }
    return "";
  }

  function attachStopAndPick(btn, clip) {
    const swallow = (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    btn.addEventListener("pointerdown", swallow, true);
    btn.addEventListener("mousedown", swallow, true);
    btn.addEventListener("mouseup", swallow, true);
    btn.addEventListener(
      "click",
      async (e) => {
        swallow(e);
        const finalClip = { ...clip };
        if (finalClip.source === "instagram" && !finalClip.direct_mp4) {
          btn.textContent = "⏳...";
          const mp4 = await resolveInstagramDirectMp4(finalClip.url);
          if (mp4) finalClip.direct_mp4 = mp4;
        }
        chrome.runtime.sendMessage({ type: "PICK_SINGLE_VIDEO", clip: finalClip }, (resp) => {
          if (resp?.full) {
            btn.textContent = "⚠️ Full (5/5)";
            btn.style.background = "#ef4444";
            btn.style.color = "#fff";
            setTimeout(() => syncButtonVisual(btn, finalClip.id), 1500);
            return;
          }
          if (Array.isArray(resp?.picked)) {
            updatePickedCache(resp.picked);
          } else {
            if (!pickedOrderMap.has(finalClip.id)) {
              pickedOrderMap.set(finalClip.id, pickedOrderMap.size + 1);
            }
            pickedCount = resp?.count ?? pickedOrderMap.size;
            syncAllPickButtons();
          }
        });
      },
      true
    );
  }

  function attachWatchAction(btn, clip) {
    const swallow = (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    btn.addEventListener("pointerdown", swallow, true);
    btn.addEventListener("mousedown", swallow, true);
    btn.addEventListener("mouseup", swallow, true);
    btn.addEventListener(
      "click",
      (e) => {
        swallow(e);
        chrome.runtime.sendMessage({ type: "OPEN_WATCH_TAB", url: clip.url });
      },
      true
    );
  }

  function injectPickBadges() {
    if (!isExtEnabled) return;
    const isYt = detectPlatform() === "youtube";
    for (const a of getCandidateAnchors()) {
      const href = a.getAttribute("href") || "";
      const ytCard = isYt ? findYoutubeCard(a) : null;
      const infoHost = ytCard || findCardHost(a);
      const badgeHost = isYt ? findYoutubeBadgeHost(ytCard, a) : infoHost;
      const clip = buildClipFromUrl(cleanUrl(href), infoHost);
      if (!clip || !badgeHost) continue;
      const existingBars = [
        ...(ytCard ? ytCard.querySelectorAll(`[${PICK_BAR_ATTR}]`) : []),
        ...badgeHost.querySelectorAll(`[${PICK_BAR_ATTR}]`),
      ];
      if (existingBars.some((el) => el.getAttribute(PICK_BAR_ATTR) === clip.id)) {
        continue;
      }
      // Remove stale bars if YouTube SPA recycled this DOM card for a different video
      for (const stale of existingBars) {
        stale.remove();
      }

      const style = getComputedStyle(badgeHost);
      if (style.position === "static") {
        badgeHost.style.position = "relative";
      }

      const bar = document.createElement("div");
      bar.setAttribute(PICK_BAR_ATTR, clip.id);
      Object.assign(bar.style, {
        position: "absolute",
        top: "8px",
        right: "8px",
        zIndex: "2147483647",
        display: "flex",
        alignItems: "center",
        gap: "5px",
        pointerEvents: "auto",
      });

      const watchBtn = document.createElement("button");
      watchBtn.type = "button";
      watchBtn.textContent = "▶ Watch";
      watchBtn.title = "नए टैब में खोलकर देखें";
      Object.assign(watchBtn.style, {
        background: "rgba(15, 23, 42, 0.92)",
        color: "#ffffff",
        border: "2px solid #ffffff",
        borderRadius: "999px",
        padding: "5px 10px",
        fontSize: "11.5px",
        fontWeight: "700",
        cursor: "pointer",
        boxShadow: "0 3px 10px rgba(0,0,0,0.65)",
        pointerEvents: "auto",
      });
      attachWatchAction(watchBtn, clip);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute(PICK_BTN_ATTR, clip.id);
      Object.assign(btn.style, {
        background: "#ff9f0a",
        color: "#111",
        border: "2px solid #fff",
        borderRadius: "999px",
        padding: "5px 11px",
        fontSize: "11.5px",
        fontWeight: "800",
        cursor: "pointer",
        boxShadow: "0 3px 10px rgba(0,0,0,0.65)",
        pointerEvents: "auto",
      });

      syncButtonVisual(btn, clip.id);
      attachStopAndPick(btn, clip);
      bar.appendChild(watchBtn);
      bar.appendChild(btn);
      badgeHost.appendChild(bar);
    }
  }

  function updateFloatingVideoBar() {
    const existing = document.getElementById(FLOAT_BAR_ID);
    if (!isExtEnabled) {
      if (existing) existing.remove();
      return;
    }
    const currentClip = buildClipFromUrl(cleanUrl(location.href), null);
    if (!currentClip) {
      if (existing) existing.remove();
      return;
    }

    if (existing && existing.getAttribute("data-clip-id") === currentClip.id) {
      syncButtonVisual(existing, currentClip.id);
      return;
    }
    if (existing) existing.remove();

    const bar = document.createElement("button");
    bar.id = FLOAT_BAR_ID;
    bar.type = "button";
    bar.setAttribute("data-clip-id", currentClip.id);
    bar.setAttribute("data-source-label", `${currentClip.source_label} Video`);
    Object.assign(bar.style, {
      position: "fixed",
      top: "76px",
      right: "20px",
      zIndex: "2147483647",
      background: "linear-gradient(135deg, #ff9f0a, #ff5e00)",
      color: "#111",
      border: "2px solid #fff",
      borderRadius: "999px",
      padding: "10px 18px",
      fontSize: "13px",
      fontWeight: "800",
      cursor: "pointer",
      boxShadow: "0 8px 24px rgba(0,0,0,0.6)",
    });

    syncButtonVisual(bar, currentClip.id);
    attachStopAndPick(bar, currentClip);
    document.body.appendChild(bar);
  }

  function pushLiveVideos() {
    if (!isExtEnabled) return;
    const videos = extractAllVideos();
    if (videos.length) {
      chrome.runtime.sendMessage({ type: "PAGE_VIDEOS_FOUND", videos }).catch(() => {});
    }
  }

  function applyEnabledState(enabled) {
    isExtEnabled = enabled !== false;
    if (!isExtEnabled) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      cleanupInjectedUI();
    } else {
      injectPickBadges();
      updateFloatingVideoBar();
      pushLiveVideos();
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "SET_EXTENSION_ENABLED") {
      applyEnabledState(msg.enabled);
      sendResponse({ ok: true, enabled: isExtEnabled });
      return;
    }
    if (msg.type === "RESOLVE_IG_DIRECT_MP4" && msg.url) {
      resolveInstagramDirectMp4(msg.url)
        .then((directMp4) => sendResponse({ ok: Boolean(directMp4), direct_mp4: directMp4 }))
        .catch(() => sendResponse({ ok: false, direct_mp4: "" }));
      return true;
    }
    if (msg.type === "SCAN_PAGE_VIDEOS") {
      if (!isExtEnabled) {
        cleanupInjectedUI();
        sendResponse({ videos: [], platform: detectPlatform(), disabled: true });
        return;
      }
      injectPickBadges();
      updateFloatingVideoBar();
      sendResponse({ videos: extractAllVideos(), platform: detectPlatform() });
    }
  });

  function updatePickedCache(pickedList) {
    const arr = Array.isArray(pickedList) ? pickedList : [];
    pickedOrderMap = new Map();
    arr.forEach((x, idx) => {
      if (x?.id && !pickedOrderMap.has(x.id)) {
        pickedOrderMap.set(x.id, idx + 1);
      }
    });
    pickedCount = arr.length;
    syncAllPickButtons();
  }

  if (chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      if (changes.rss_ext_enabled) {
        applyEnabledState(changes.rss_ext_enabled.newValue);
      }
      if (changes.rss_ext_picked) {
        updatePickedCache(changes.rss_ext_picked.newValue);
      }
    });
  }

  let timer = null;
  let lastHref = location.href;
  const scheduleRefresh = () => {
    if (!isExtEnabled || timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (!isExtEnabled) return;
      injectPickBadges();
      updateFloatingVideoBar();
      pushLiveVideos();
    }, 1000);
  };

  setInterval(() => {
    if (!isExtEnabled) return;
    if (location.href !== lastHref) {
      lastHref = location.href;
      scheduleRefresh();
    }
  }, 900);

  const observer = new MutationObserver(() => {
    if (isExtEnabled) scheduleRefresh();
  });

  chrome.storage.local.get(["rss_ext_enabled", "rss_ext_picked"], (res) => {
    isExtEnabled = res.rss_ext_enabled !== false;
    updatePickedCache(res.rss_ext_picked);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    if (isExtEnabled) {
      setTimeout(() => {
        if (!isExtEnabled) return;
        injectPickBadges();
        updateFloatingVideoBar();
        pushLiveVideos();
      }, 1500);
    } else {
      cleanupInjectedUI();
    }
  });
})();
