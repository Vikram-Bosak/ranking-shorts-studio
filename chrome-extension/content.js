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
  const FLOAT_CLEAR_ID = "rank-pulse-floating-clear";
  const HOVER_PREVIEW_ATTR = "data-rank-pulse-hover-preview";
  const HOVER_BOUND_ATTR = "data-rank-pulse-hover-bound";
  const HOVER_DURATION_MS = 6000;
  const HOVER_DEBOUNCE_MS = 180;
  const HOVER_MAX_LOAD_MS = 12000;
  const EMBED_BRIDGE = "https://vikram-bosak.github.io/ranking-shorts-studio/embed.html";
  let isExtEnabled = true;
  let isHoverPreviewEnabled = true;
  let pickedOrderMap = new Map();
  let pickedCount = 0;
  const tiktokMetaById = new Map();
  const igMp4Cache = new Map();
  const igMp4InFlight = new Map();
  let activeHoverState = null;
  let pendingHoverTimer = null;

  function syncButtonVisual(btn, clipId, isHovering = false) {
    if (!btn) return;
    const orderNum = pickedOrderMap.get(clipId) || 0;
    const isPicked = orderNum > 0;
    if (btn.id === FLOAT_BAR_ID) {
      if (isPicked) {
        btn.textContent = isHovering
          ? `✕ #${orderNum} Untick (${pickedCount}/5)`
          : `✓ #${orderNum} Picked (${pickedCount}/5)`;
        btn.style.background = isHovering ? "#ef4444" : "#22c55e";
        btn.style.color = isHovering ? "#fff" : "#08140c";
        btn.title = "क्लिक करके इस वीडियो को Untick / हटाएँ";
      } else {
        btn.textContent = `+ Pick This ${btn.getAttribute("data-source-label") || "Video"}`;
        btn.style.background = "linear-gradient(135deg, #ff9f0a, #ff5e00)";
        btn.style.color = "#111";
        btn.title =
          pickedCount >= 5
            ? "5/5 पूरे हो चुके हैं — Clear All दबाएँ या किसी चुने हुए वीडियो पर Untick करें"
            : "इस वीडियो को चुनें";
      }
      return;
    }
    if (isPicked) {
      btn.textContent = isHovering ? `✕ #${orderNum} Untick` : `✓ #${orderNum} Picked`;
      btn.style.background = isHovering ? "#ef4444" : "#22c55e";
      btn.style.color = isHovering ? "#fff" : "#08140c";
      btn.title = "क्लिक करके Untick / हटाएँ";
    } else {
      btn.textContent = "+ Pick";
      btn.style.background = "#ff9f0a";
      btn.style.color = "#111";
      btn.title =
        pickedCount >= 5
          ? "5/5 पूरे हो चुके हैं — Clear All दबाएँ या किसी चुने हुए वीडियो पर Untick करें"
          : "इस वीडियो को चुनें (+ Pick)";
    }
  }

  function syncAllPickButtons() {
    document.querySelectorAll(`[${PICK_BTN_ATTR}]`).forEach((btn) => {
      syncButtonVisual(btn, btn.getAttribute(PICK_BTN_ATTR));
    });
    const bar = document.getElementById(FLOAT_BAR_ID);
    if (bar) syncButtonVisual(bar, bar.getAttribute("data-clip-id"));
    updateFloatingClearBar();
  }

  function stopActiveHoverPreview() {
    if (pendingHoverTimer) {
      clearTimeout(pendingHoverTimer);
      pendingHoverTimer = null;
    }
    const st = activeHoverState;
    activeHoverState = null;
    if (!st) return;
    if (st.timerId) clearTimeout(st.timerId);
    if (st.tickId) clearInterval(st.tickId);
    if (st.loadTimeoutId) clearTimeout(st.loadTimeoutId);
    if (st.nativeWaitId) clearTimeout(st.nativeWaitId);
    if (st.nativePollId) clearInterval(st.nativePollId);
    if (st.nativeCleanup) {
      try { st.nativeCleanup(); } catch {}
    }
    if (st.ownedVideo) {
      try {
        st.ownedVideo.pause();
        st.ownedVideo.removeAttribute("src");
        st.ownedVideo.load();
      } catch {}
    }
    if (st.nativeVideo && st.pausedByUs) {
      try {
        st.nativeVideo.pause();
      } catch {}
    }
    if (st.overlayEl) {
      st.overlayEl.remove();
    }
  }

  function cleanupInjectedUI() {
    stopActiveHoverPreview();
    document.querySelectorAll(`[${PICK_BAR_ATTR}], [${PICK_BTN_ATTR}], [${HOVER_PREVIEW_ATTR}]`).forEach((el) => el.remove());
    const bar = document.getElementById(FLOAT_BAR_ID);
    if (bar) bar.remove();
    const clearBar = document.getElementById(FLOAT_CLEAR_ID);
    if (clearBar) clearBar.remove();
  }

  function flashFloatingClearBar() {
    updateFloatingClearBar();
    const clearBar = document.getElementById(FLOAT_CLEAR_ID);
    if (!clearBar) return;
    clearBar.style.transform = "scale(1.06)";
    clearBar.style.boxShadow = "0 0 0 3px rgba(239, 68, 68, 0.7), 0 8px 24px rgba(0,0,0,0.7)";
    setTimeout(() => {
      if (clearBar.isConnected) {
        clearBar.style.transform = "scale(1)";
        clearBar.style.boxShadow = "0 8px 24px rgba(0,0,0,0.6)";
      }
    }, 650);
  }

  function updateFloatingClearBar() {
    let clearBar = document.getElementById(FLOAT_CLEAR_ID);
    if (!isExtEnabled || pickedCount <= 0) {
      if (clearBar) clearBar.remove();
      return;
    }
    const hasPickBar = Boolean(document.getElementById(FLOAT_BAR_ID));
    const isFull = pickedCount >= 5;
    const topPos = hasPickBar ? "128px" : "76px";

    if (!clearBar) {
      clearBar = document.createElement("div");
      clearBar.id = FLOAT_CLEAR_ID;
      Object.assign(clearBar.style, {
        position: "fixed",
        right: "20px",
        zIndex: "2147483647",
        display: "flex",
        alignItems: "center",
        gap: "8px",
        borderRadius: "999px",
        padding: "6px 8px 6px 13px",
        fontSize: "12px",
        fontWeight: "700",
        fontFamily: "system-ui, -apple-system, sans-serif",
        boxShadow: "0 8px 24px rgba(0,0,0,0.6)",
        transition: "transform 0.18s ease, box-shadow 0.18s ease",
      });

      const label = document.createElement("span");
      label.setAttribute("data-rp-clear-label", "1");

      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "🗑 Clear All";
      btn.title = "सभी चुने हुए वीडियो हटाएँ / Unselect All";
      Object.assign(btn.style, {
        background: "#ef4444",
        color: "#ffffff",
        border: "1px solid rgba(255,255,255,0.6)",
        borderRadius: "999px",
        padding: "5px 10px",
        fontSize: "11.5px",
        fontWeight: "800",
        cursor: "pointer",
      });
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
          chrome.runtime.sendMessage({ type: "CLEAR_PICKED_VIDEOS" }, (resp) => {
            if (Array.isArray(resp?.picked)) {
              updatePickedCache(resp.picked);
            } else {
              updatePickedCache([]);
            }
          });
        },
        true
      );

      clearBar.appendChild(label);
      clearBar.appendChild(btn);
      document.body.appendChild(clearBar);
    }

    clearBar.style.top = topPos;
    clearBar.style.background = isFull ? "rgba(127, 29, 29, 0.96)" : "rgba(15, 23, 42, 0.94)";
    clearBar.style.color = isFull ? "#fecaca" : "#f8fafc";
    clearBar.style.border = isFull ? "2px solid #ef4444" : "1.5px solid rgba(255, 159, 10, 0.8)";
    const label = clearBar.querySelector("[data-rp-clear-label]");
    if (label) {
      label.textContent = isFull ? "⚠️ 5/5 Full" : `Picked ${pickedCount}/5`;
    }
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
    for (const item of found) {
      if (item?.id) tiktokMetaById.set(item.id, item);
    }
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
      const cacheKey = `ig:${shortcode}`;
      if (igMp4Cache.has(cacheKey)) return igMp4Cache.get(cacheKey);
      if (igMp4InFlight.has(cacheKey)) return await igMp4InFlight.get(cacheKey);

      const job = (async () => {
        const mediaId = igShortcodeToMediaId(shortcode);

        if (mediaId) {
          try {
            const ctrl = new AbortController();
            const tid = setTimeout(() => ctrl.abort(), 5000);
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
              if (mp4) {
                igMp4Cache.set(cacheKey, mp4);
                return mp4;
              }
            }
          } catch {
            // Fall through to webpage HTML fetch
          }
        }

        try {
          const ctrl = new AbortController();
          const tid = setTimeout(() => ctrl.abort(), 5000);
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
              if (decoded.startsWith("http") && decoded.length < 2500) {
                igMp4Cache.set(cacheKey, decoded);
                return decoded;
              }
            }
          }
        } catch {
          // Ignore fallback failure
        }
        return "";
      })();

      igMp4InFlight.set(cacheKey, job);
      try {
        return await job;
      } finally {
        igMp4InFlight.delete(cacheKey);
      }
    } catch {
      // Ignore outer resolution error
    }
    return "";
  }

  function createHoverOverlay(badgeHost, clipId) {
    const overlay = document.createElement("div");
    overlay.setAttribute(HOVER_PREVIEW_ATTR, clipId);
    Object.assign(overlay.style, {
      position: "absolute",
      inset: "0",
      zIndex: "2147483640",
      pointerEvents: "none",
      overflow: "hidden",
      borderRadius: "inherit",
      background: "transparent",
    });

    const pill = document.createElement("div");
    pill.textContent = "▶ 6s preview";
    Object.assign(pill.style, {
      position: "absolute",
      top: "8px",
      left: "8px",
      zIndex: "3",
      background: "rgba(15, 23, 42, 0.88)",
      color: "#ffcf70",
      border: "1px solid rgba(255, 159, 10, 0.75)",
      borderRadius: "999px",
      padding: "2px 8px",
      fontSize: "10.5px",
      fontWeight: "800",
      fontFamily: "system-ui, -apple-system, sans-serif",
      boxShadow: "0 2px 8px rgba(0,0,0,0.55)",
    });

    const track = document.createElement("div");
    Object.assign(track.style, {
      position: "absolute",
      left: "0",
      right: "0",
      bottom: "0",
      height: "4px",
      zIndex: "3",
      background: "rgba(255, 255, 255, 0.25)",
    });

    const fill = document.createElement("div");
    Object.assign(fill.style, {
      height: "100%",
      width: "0%",
      background: "linear-gradient(90deg, #ff9f0a, #ff5e00)",
      transition: "width 0.12s linear",
    });
    track.appendChild(fill);

    overlay.appendChild(pill);
    overlay.appendChild(track);
    badgeHost.appendChild(overlay);
    return { overlay, pill, fill };
  }

  function createPlaybackTimer(st, pill, fill, onDone) {
    let started = false;
    let finished = false;
    let buffering = false;
    let playedMs = 0;
    let lastResumeAt = 0;

    const updateUi = () => {
      if (activeHoverState !== st || finished) return;
      const elapsed = playedMs + (!buffering && lastResumeAt ? Date.now() - lastResumeAt : 0);
      const pct = Math.min(100, (elapsed / HOVER_DURATION_MS) * 100);
      fill.style.width = `${pct}%`;
      if (elapsed >= HOVER_DURATION_MS) {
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
        const rem = Math.max(1, Math.ceil((HOVER_DURATION_MS - elapsed) / 1000));
        pill.textContent = `▶ ${rem}s`;
      }
    };

    return {
      begin() {
        if (activeHoverState !== st || finished) return;
        if (st.loadTimeoutId) {
          clearTimeout(st.loadTimeoutId);
          st.loadTimeoutId = null;
        }
        if (!started) {
          started = true;
          buffering = false;
          lastResumeAt = Date.now();
          if (st.tickId) clearInterval(st.tickId);
          st.tickId = setInterval(updateUi, 120);
          updateUi();
        } else if (buffering) {
          buffering = false;
          lastResumeAt = Date.now();
          updateUi();
        }
      },
      pauseForBuffer() {
        if (activeHoverState !== st || finished || !started || buffering) return;
        playedMs += Math.max(0, Date.now() - lastResumeAt);
        lastResumeAt = 0;
        buffering = true;
        updateUi();
      },
      isStarted() {
        return started;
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
    };
  }

  function startHoverCountdown(st, pill, fill, onDone) {
    const t = createPlaybackTimer(st, pill, fill, onDone);
    t.begin();
    return t;
  }

  function armHoverLoadTimeout(st, pill, timer, msg = "Slow load — ▶ Watch") {
    if (st.loadTimeoutId) clearTimeout(st.loadTimeoutId);
    st.loadTimeoutId = setTimeout(() => {
      if (activeHoverState !== st || timer.isStarted()) return;
      timer.stop();
      pill.textContent = msg;
    }, HOVER_MAX_LOAD_MS);
  }

  function attachNativeVideoPreviewListeners(st, nativeV, pill, fill) {
    const timer = createPlaybackTimer(st, pill, fill, () => {
      try {
        nativeV.pause();
        st.pausedByUs = true;
      } catch {}
    });
    const onPlaying = () => {
      if (activeHoverState !== st) return;
      timer.begin();
    };
    const onTimeUpdate = () => {
      if (activeHoverState !== st) return;
      if (!timer.isStarted() && nativeV.currentTime > 0.02 && !nativeV.paused) {
        timer.begin();
      }
    };
    const onWaiting = () => {
      if (activeHoverState !== st) return;
      timer.pauseForBuffer();
    };
    nativeV.addEventListener("playing", onPlaying);
    nativeV.addEventListener("timeupdate", onTimeUpdate);
    nativeV.addEventListener("waiting", onWaiting);
    nativeV.addEventListener("stalled", onWaiting);
    st.nativeCleanup = () => {
      nativeV.removeEventListener("playing", onPlaying);
      nativeV.removeEventListener("timeupdate", onTimeUpdate);
      nativeV.removeEventListener("waiting", onWaiting);
      nativeV.removeEventListener("stalled", onWaiting);
    };

    if (!nativeV.paused && nativeV.readyState >= 2) {
      timer.begin();
    } else {
      pill.textContent = "⏳ Loading...";
      armHoverLoadTimeout(st, pill, timer);
    }
  }

  function mountHoverVideo(st, overlay, srcUrl, pill, fill) {
    const v = document.createElement("video");
    v.src = srcUrl;
    v.muted = true;
    v.playsInline = true;
    v.autoplay = true;
    v.loop = false;
    v.preload = "auto";
    Object.assign(v.style, {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      objectFit: "cover",
      zIndex: "1",
      background: "transparent",
      opacity: "0",
      transition: "opacity 0.18s ease",
      pointerEvents: "none",
    });

    const timer = createPlaybackTimer(st, pill, fill, () => {
      try {
        v.pause();
      } catch {}
    });

    const reveal = () => {
      if (activeHoverState !== st) return;
      v.style.opacity = "1";
    };

    v.addEventListener("loadeddata", reveal, { once: true });
    v.addEventListener("playing", () => {
      if (activeHoverState !== st) return;
      reveal();
      timer.begin();
    });
    v.addEventListener("timeupdate", () => {
      if (activeHoverState !== st) return;
      if (v.currentTime > 0.02 && !v.paused) {
        reveal();
        timer.begin();
      }
    });
    v.addEventListener("waiting", () => timer.pauseForBuffer());
    v.addEventListener("stalled", () => timer.pauseForBuffer());
    v.addEventListener("error", () => {
      if (activeHoverState !== st) return;
      timer.stop();
      pill.textContent = "No preview — ▶ Watch";
    });

    pill.textContent = "⏳ Loading...";
    armHoverLoadTimeout(st, pill, timer);
    overlay.insertBefore(v, overlay.firstChild);
    st.ownedVideo = v;
    try {
      v.load();
    } catch {}
    v.play().catch(() => {});
  }

  function mountHoverIframe(st, overlay, srcUrl, pill, fill) {
    const f = document.createElement("iframe");
    f.src = srcUrl;
    f.allow = "autoplay; encrypted-media; picture-in-picture";
    f.referrerPolicy = "strict-origin-when-cross-origin";
    f.setAttribute("tabindex", "-1");
    Object.assign(f.style, {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      border: "0",
      zIndex: "1",
      background: "transparent",
      opacity: "0",
      transition: "opacity 0.2s ease",
      pointerEvents: "none",
    });

    const timer = createPlaybackTimer(st, pill, fill, () => {
      try {
        f.remove();
        st.iframeEl = null;
      } catch {}
    });

    pill.textContent = "⏳ Loading video...";
    f.addEventListener(
      "load",
      () => {
        if (activeHoverState !== st) return;
        f.style.opacity = "1";
        // Give embedded player a brief boot moment so user actually gets the full 6s of video
        st.nativeWaitId = setTimeout(() => {
          if (activeHoverState !== st) return;
          timer.begin();
        }, 700);
      },
      { once: true }
    );
    f.addEventListener(
      "error",
      () => {
        if (activeHoverState !== st) return;
        timer.stop();
        pill.textContent = "No preview — ▶ Watch";
      },
      { once: true }
    );
    armHoverLoadTimeout(st, pill, timer);
    overlay.insertBefore(f, overlay.firstChild);
    st.iframeEl = f;
  }

  function startCardHoverPreview(badgeHost, infoHost, clip) {
    if (!isExtEnabled || !isHoverPreviewEnabled || !badgeHost?.isConnected) return;
    if (activeHoverState && activeHoverState.host === badgeHost && activeHoverState.clipId === clip.id) return;
    stopActiveHoverPreview();

    const style = getComputedStyle(badgeHost);
    if (style.position === "static") badgeHost.style.position = "relative";

    const { overlay, pill, fill } = createHoverOverlay(badgeHost, clip.id);
    const st = {
      host: badgeHost,
      clipId: clip.id,
      overlayEl: overlay,
      ownedVideo: null,
      nativeVideo: null,
      nativeCleanup: null,
      pausedByUs: false,
      iframeEl: null,
      timerId: null,
      tickId: null,
      loadTimeoutId: null,
      nativeWaitId: null,
      nativePollId: null,
      startedAt: 0,
    };
    activeHoverState = st;

    const findNativePlayingVideo = (requirePlaying) => {
      const candidates = [
        ...(badgeHost.querySelectorAll("video") || []),
        ...(infoHost && infoHost !== badgeHost ? infoHost.querySelectorAll("video") : []),
      ];
      if (clip.source === "youtube") {
        candidates.push(...document.querySelectorAll("ytd-video-preview video, #inline-preview-player video"));
      }
      for (const v of candidates) {
        if (v === st.ownedVideo) continue;
        const hasSrc = Boolean(v.currentSrc || v.src || v.querySelector("source")?.src);
        if (!hasSrc) continue;
        if (!requirePlaying || (!v.paused && v.readyState >= 2)) {
          return v;
        }
      }
      return null;
    };

    const platform = clip.source;
    if (platform === "youtube") {
      const vid = clip.id.replace(/^yt:/, "");
      pill.textContent = "⏳ Loading...";
      let waitedMs = 0;
      const pollIntervalMs = 120;
      const maxNativeWaitMs = 1250;
      const checkNative = () => {
        if (activeHoverState !== st) return false;
        const nativeV = findNativePlayingVideo(true);
        if (nativeV) {
          if (st.nativePollId) {
            clearInterval(st.nativePollId);
            st.nativePollId = null;
          }
          st.nativeVideo = nativeV;
          try {
            nativeV.muted = true;
            if (nativeV.currentTime > 1.2) nativeV.currentTime = 0;
          } catch {}
          attachNativeVideoPreviewListeners(st, nativeV, pill, fill);
          return true;
        }
        return false;
      };
      if (checkNative()) return;
      st.nativePollId = setInterval(() => {
        if (activeHoverState !== st) return;
        if (checkNative()) return;
        waitedMs += pollIntervalMs;
        if (waitedMs >= maxNativeWaitMs) {
          clearInterval(st.nativePollId);
          st.nativePollId = null;
          const embedUrl = `https://www.youtube.com/embed/${vid}?autoplay=1&mute=1&playsinline=1&rel=0&start=0&end=6&controls=0&modestbranding=1`;
          mountHoverIframe(st, overlay, embedUrl, pill, fill);
        }
      }, pollIntervalMs);
      return;
    }

    if (platform === "tiktok") {
      const ttId = clip.id.replace(/^tt:/, "");
      pill.textContent = "⏳ Loading...";
      st.nativeWaitId = setTimeout(() => {
        if (activeHoverState !== st) return;
        const nativeV = findNativePlayingVideo(false);
        if (nativeV) {
          st.nativeVideo = nativeV;
          try {
            nativeV.muted = true;
            if (nativeV.currentTime > 1.2) nativeV.currentTime = 0;
            nativeV.play().catch(() => {});
          } catch {}
          attachNativeVideoPreviewListeners(st, nativeV, pill, fill);
          return;
        }
        if (!tiktokMetaById.size) extractTikTokJsonItems();
        const mp4 = clip.direct_mp4 || tiktokMetaById.get(clip.id)?.direct_mp4 || "";
        if (mp4) {
          mountHoverVideo(st, overlay, mp4, pill, fill);
          return;
        }
        mountHoverIframe(st, overlay, `https://www.tiktok.com/embed/v2/${ttId}?autoplay=1&muted=1`, pill, fill);
      }, 160);
      return;
    }

    if (platform === "instagram") {
      pill.textContent = "⏳ Loading...";
      st.nativeWaitId = setTimeout(async () => {
        if (activeHoverState !== st) return;
        const nativeV = findNativePlayingVideo(false);
        if (nativeV) {
          st.nativeVideo = nativeV;
          try {
            nativeV.muted = true;
            if (nativeV.currentTime > 1.2) nativeV.currentTime = 0;
            nativeV.play().catch(() => {});
          } catch {}
          attachNativeVideoPreviewListeners(st, nativeV, pill, fill);
          return;
        }
        let mp4 = clip.direct_mp4 || igMp4Cache.get(clip.id) || "";
        if (!mp4) {
          mp4 = await resolveInstagramDirectMp4(clip.url);
        }
        if (activeHoverState !== st) return;
        if (mp4) {
          clip.direct_mp4 = mp4;
          mountHoverVideo(st, overlay, mp4, pill, fill);
        } else {
          pill.textContent = "No preview — ▶ Watch";
        }
      }, 80);
    }
  }

  function bindCardHoverPreview(badgeHost, infoHost, clip) {
    if (!badgeHost) return;
    if (badgeHost.__rpHoverClipRef) {
      badgeHost.__rpHoverClipRef.clip = clip;
      badgeHost.__rpHoverClipRef.infoHost = infoHost;
      badgeHost.setAttribute(HOVER_BOUND_ATTR, clip.id);
      return;
    }
    const ref = { clip, infoHost };
    badgeHost.__rpHoverClipRef = ref;
    badgeHost.setAttribute(HOVER_BOUND_ATTR, clip.id);

    badgeHost.addEventListener("mouseenter", () => {
      if (!isExtEnabled || !isHoverPreviewEnabled) return;
      // Prefetch Instagram MP4 URL immediately so it's ready right when debounce completes
      if (ref.clip?.source === "instagram" && !ref.clip.direct_mp4 && !igMp4Cache.has(ref.clip.id) && ref.clip.url) {
        resolveInstagramDirectMp4(ref.clip.url).then((mp4) => {
          if (mp4) ref.clip.direct_mp4 = mp4;
        }).catch(() => {});
      }
      if (pendingHoverTimer) clearTimeout(pendingHoverTimer);
      pendingHoverTimer = setTimeout(() => {
        pendingHoverTimer = null;
        startCardHoverPreview(badgeHost, ref.infoHost, ref.clip);
      }, HOVER_DEBOUNCE_MS);
    });
    badgeHost.addEventListener("mouseleave", () => {
      if (pendingHoverTimer) {
        clearTimeout(pendingHoverTimer);
        pendingHoverTimer = null;
      }
      if (activeHoverState && activeHoverState.host === badgeHost) {
        stopActiveHoverPreview();
      }
    });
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
    btn.addEventListener("mouseenter", () => syncButtonVisual(btn, clip.id, true));
    btn.addEventListener("mouseleave", () => syncButtonVisual(btn, clip.id, false));
    btn.addEventListener(
      "click",
      async (e) => {
        swallow(e);
        const alreadyPicked = pickedOrderMap.has(clip.id);
        const finalClip = { ...clip };
        if (!alreadyPicked && finalClip.source === "instagram" && !finalClip.direct_mp4) {
          const cached = igMp4Cache.get(finalClip.id);
          if (cached) {
            finalClip.direct_mp4 = cached;
          } else {
            btn.textContent = "⏳...";
            const mp4 = await resolveInstagramDirectMp4(finalClip.url);
            if (mp4) finalClip.direct_mp4 = mp4;
          }
        }
        chrome.runtime.sendMessage({ type: "PICK_SINGLE_VIDEO", clip: finalClip, toggle: true }, (resp) => {
          if (resp?.full) {
            btn.textContent = "⚠️ Full (5/5)";
            btn.style.background = "#ef4444";
            btn.style.color = "#fff";
            flashFloatingClearBar();
            setTimeout(() => syncButtonVisual(btn, finalClip.id), 1500);
            return;
          }
          if (Array.isArray(resp?.picked)) {
            updatePickedCache(resp.picked);
          } else if (resp?.removed) {
            pickedOrderMap.delete(finalClip.id);
            pickedCount = resp?.count ?? pickedOrderMap.size;
            syncAllPickButtons();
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
        bindCardHoverPreview(badgeHost, infoHost, clip);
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
      bindCardHoverPreview(badgeHost, infoHost, clip);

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
      updateFloatingClearBar();
      return;
    }
    const currentClip = buildClipFromUrl(cleanUrl(location.href), null);
    if (!currentClip) {
      if (existing) existing.remove();
      updateFloatingClearBar();
      return;
    }

    if (existing && existing.getAttribute("data-clip-id") === currentClip.id) {
      syncButtonVisual(existing, currentClip.id);
      updateFloatingClearBar();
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
    updateFloatingClearBar();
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
      if (changes.rss_ext_hover_preview) {
        isHoverPreviewEnabled = changes.rss_ext_hover_preview.newValue !== false;
        if (!isHoverPreviewEnabled) stopActiveHoverPreview();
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
      stopActiveHoverPreview();
      scheduleRefresh();
    }
  }, 900);

  const observer = new MutationObserver(() => {
    if (isExtEnabled) scheduleRefresh();
  });

  chrome.storage.local.get(["rss_ext_enabled", "rss_ext_hover_preview", "rss_ext_picked"], (res) => {
    isExtEnabled = res.rss_ext_enabled !== false;
    isHoverPreviewEnabled = res.rss_ext_hover_preview !== false;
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
