// Content script for TikTok, Instagram, Facebook, and YouTube
// Extracts visible short video cards from the user's logged-in session and injects "+ Pick" badges.

(() => {
  const HOST = location.hostname;
  const PICK_BTN_ATTR = "data-rank-pulse-btn";

  function detectPlatform() {
    if (HOST.includes("tiktok.com")) return "tiktok";
    if (HOST.includes("instagram.com")) return "instagram";
    if (HOST.includes("facebook.com")) return "facebook";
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

  function findCardContainer(el) {
    let cur = el;
    for (let i = 0; i < 6 && cur && cur.parentElement; i++) {
      const rect = cur.getBoundingClientRect();
      if (rect.width >= 120 && rect.height >= 120 && rect.width <= 680) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return el.parentElement || el;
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
    const rawText =
      img?.alt ||
      container.getAttribute("aria-label") ||
      container.innerText ||
      "";
    const title = rawText.replace(/\s+/g, " ").trim().slice(0, 110);
    return { thumb, directMp4, title };
  }

  function buildClipFromAnchor(anchor) {
    const platform = detectPlatform();
    const href = anchor.getAttribute("href") || "";
    const absUrl = cleanUrl(href);

    if (platform === "tiktok") {
      const m = absUrl.match(/tiktok\.com\/(@[^/]+)\/video\/(\d+)/);
      if (!m) return null;
      const container = findCardContainer(anchor);
      const { thumb, directMp4, title } = extractMediaFromContainer(container);
      return {
        id: `tt:${m[2]}`,
        source: "tiktok",
        source_label: "TikTok",
        title: title || `TikTok ${m[1]} (${m[2]})`,
        duration: null,
        thumbnail: thumb,
        url: absUrl,
        direct_mp4: directMp4,
        embed_url: `https://www.tiktok.com/embed/v2/${m[2]}`,
      };
    }

    if (platform === "instagram") {
      const m = absUrl.match(/instagram\.com\/(?:reel|reels)\/([A-Za-z0-9_-]+)/);
      if (!m) return null;
      const container = findCardContainer(anchor);
      const { thumb, directMp4, title } = extractMediaFromContainer(container);
      return {
        id: `ig:${m[1]}`,
        source: "instagram",
        source_label: "Instagram Reels",
        title: title || `Instagram Reel ${m[1]}`,
        duration: null,
        thumbnail: thumb,
        url: absUrl,
        direct_mp4: directMp4,
        embed_url: "",
      };
    }

    if (platform === "facebook") {
      const mReel = absUrl.match(/facebook\.com\/reel\/(\d+)/);
      const mWatch = absUrl.match(/[?&]v=(\d+)/) || absUrl.match(/facebook\.com\/[^/]+\/videos\/(\d+)/);
      const vid = mReel?.[1] || mWatch?.[1];
      if (!vid) return null;
      const container = findCardContainer(anchor);
      const { thumb, directMp4, title } = extractMediaFromContainer(container);
      return {
        id: `fb:${vid}`,
        source: "facebook",
        source_label: "Facebook Reels",
        title: title || `Facebook Video ${vid}`,
        duration: null,
        thumbnail: thumb,
        url: absUrl,
        direct_mp4: directMp4,
        embed_url: "",
      };
    }

    if (platform === "youtube") {
      const mShort = absUrl.match(/youtube\.com\/shorts\/([A-Za-z0-9_-]{11})/);
      const mWatch = absUrl.match(/[?&]v=([A-Za-z0-9_-]{11})/);
      const vid = mShort?.[1] || mWatch?.[1];
      if (!vid) return null;
      const container = findCardContainer(anchor);
      const { thumb, title } = extractMediaFromContainer(container);
      return {
        id: `yt:${vid}`,
        source: "youtube",
        source_label: "YouTube Shorts",
        title: title || anchor.textContent?.trim() || vid,
        duration: null,
        thumbnail: thumb || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        url: absUrl,
        direct_mp4: "",
        embed_url: `https://www.youtube.com/embed/${vid}?autoplay=1&rel=0`,
      };
    }

    return null;
  }

  function getCandidateAnchors() {
    const platform = detectPlatform();
    if (platform === "tiktok") return [...document.querySelectorAll('a[href*="/video/"]')];
    if (platform === "instagram") return [...document.querySelectorAll('a[href*="/reel/"], a[href*="/reels/"]')];
    if (platform === "facebook") return [...document.querySelectorAll('a[href*="/reel/"], a[href*="/videos/"], a[href*="/watch/"]')];
    if (platform === "youtube") return [...document.querySelectorAll('a[href*="/shorts/"], a#video-title[href*="v="]')];
    return [];
  }

  function extractAllVideos() {
    const map = new Map();
    for (const a of getCandidateAnchors()) {
      const clip = buildClipFromAnchor(a);
      if (clip && !map.has(clip.id)) {
        map.set(clip.id, clip);
      }
    }
    return [...map.values()];
  }

  function injectPickBadges() {
    for (const a of getCandidateAnchors()) {
      const clip = buildClipFromAnchor(a);
      if (!clip) continue;
      const container = findCardContainer(a);
      if (!container || container.querySelector(`[${PICK_BTN_ATTR}]`)) continue;

      const style = getComputedStyle(container);
      if (style.position === "static") {
        container.style.position = "relative";
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute(PICK_BTN_ATTR, clip.id);
      btn.textContent = "+ Pick";
      Object.assign(btn.style, {
        position: "absolute",
        top: "8px",
        right: "8px",
        zIndex: "9999",
        background: "#ff9f0a",
        color: "#111",
        border: "1px solid #fff",
        borderRadius: "999px",
        padding: "4px 10px",
        fontSize: "11px",
        fontWeight: "700",
        cursor: "pointer",
        boxShadow: "0 2px 8px rgba(0,0,0,0.45)",
      });

      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        chrome.runtime.sendMessage({ type: "PICK_SINGLE_VIDEO", clip }, (resp) => {
          btn.textContent = `✓ (${resp?.count || 1}/5)`;
          btn.style.background = "#22c55e";
          btn.style.color = "#08140c";
        });
      });

      container.appendChild(btn);
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "SCAN_PAGE_VIDEOS") {
      injectPickBadges();
      sendResponse({ videos: extractAllVideos(), platform: detectPlatform() });
    }
  });

  // Periodically attach + Pick badges as user scrolls feeds
  let timer = null;
  const scheduleInject = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      injectPickBadges();
    }, 1000);
  };

  const observer = new MutationObserver(scheduleInject);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(injectPickBadges, 1500);
})();
