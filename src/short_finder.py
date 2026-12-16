"""Zero-API-key YouTube Shorts finder & multi-platform URL downloader (YouTube, TikTok, Instagram)."""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import urllib.request
from pathlib import Path
from typing import Any, Callable


def search_youtube_shorts(query: str, max_duration: int = 70, limit: int = 20) -> list[dict[str, Any]]:
    """Search YouTube Shorts via yt-dlp without requiring any YouTube API key."""
    yt_cmd = shutil.which("yt-dlp")
    base = [yt_cmd] if yt_cmd else ["python3", "-m", "yt_dlp"]
    search_expr = f"ytsearch{limit * 2}:{query} #shorts"
    cmd = [*base, "--flat-playlist", "--dump-single-json", "--no-warnings", search_expr]
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=30, check=True)
        data = json.loads(res.stdout)
    except Exception as exc:
        print(f"[short_finder] YouTube search error: {exc}")
        return []

    results: list[dict[str, Any]] = []
    for entry in data.get("entries", []):
        vid = entry.get("id")
        if not vid:
            continue
        dur = entry.get("duration")
        if dur is not None and dur > max_duration:
            continue
        thumbs = entry.get("thumbnails") or []
        thumb = thumbs[-1].get("url") if thumbs else f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
        results.append(
            {
                "id": f"yt:{vid}",
                "source": "youtube",
                "source_label": "YouTube Shorts",
                "title": entry.get("title") or vid,
                "duration": int(dur) if dur is not None else None,
                "thumbnail": thumb,
                "url": f"https://www.youtube.com/watch?v={vid}",
                "embed_url": f"https://www.youtube.com/embed/{vid}?autoplay=1&rel=0",
                "downloadable": True,
            }
        )
        if len(results) >= limit:
            break
    return results


def search_all_sources(query: str, max_duration: int = 70) -> dict[str, Any]:
    """Search YouTube Shorts without requiring any API key."""
    yt_items = search_youtube_shorts(query, max_duration=max_duration, limit=20)
    return {
        "query": query,
        "max_duration": max_duration,
        "counts": {
            "youtube": len(yt_items),
            "total": len(yt_items),
        },
        "results": yt_items,
    }


def _try_direct_mp4_download(direct_url: str, out_path: Path) -> bool:
    if not direct_url or not direct_url.startswith("http"):
        return False
    try:
        req = urllib.request.Request(
            direct_url,
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                "Referer": "https://www.instagram.com/",
            },
        )
        with urllib.request.urlopen(req, timeout=25) as resp, out_path.open("wb") as fh:
            shutil.copyfileobj(resp, fh)
        return out_path.exists() and out_path.stat().st_size > 20_000
    except Exception:
        if out_path.exists():
            out_path.unlink(missing_ok=True)
        return False


def _run_ytdlp_attempt(
    base: list[str],
    url: str,
    out_tmpl: str,
    node_path: str | None,
    cookies_file: Path | None,
    extra_args: list[str] | None = None,
) -> tuple[bool, str]:
    cmd = [
        *base,
        "--no-playlist",
        "--no-warnings",
        "-f",
        "bv*[height<=1080]+ba/b[height<=1080]/b",
        "--merge-output-format",
        "mp4",
        "--restrict-filenames",
        "-o",
        out_tmpl,
    ]
    if node_path:
        cmd.extend(["--js-runtimes", f"node:{node_path}"])
    if cookies_file and cookies_file.exists():
        cmd.extend(["--cookies", str(cookies_file)])
    if extra_args:
        cmd.extend(extra_args)
    cmd.append(url)
    proc = subprocess.run(cmd, capture_output=True, text=True)
    err_lines = [ln.strip() for ln in (proc.stderr or proc.stdout or "").splitlines() if ln.strip()]
    err_msg = err_lines[-1] if err_lines else f"exit code {proc.returncode}"
    return proc.returncode == 0, err_msg


def _friendly_fail_reason(raw_err: str, url: str) -> str:
    low = raw_err.lower()
    if "available to everyone" in low or "certain audiences" in low or "login" in low or "cookies" in low:
        return "Instagram restricted/private/18+ post (needs login — replace this clip with another public Reel/TikTok/YouTube URL)"
    if "no video could be found" in low or "there is no video" in low:
        return "Photo-only post (no video found — pick a Reel/Video instead)"
    if "unavailable" in low or "removed" in low:
        return "Video removed or unavailable — replace this clip"
    return raw_err[:180]


def download_clips_from_urls(
    clips: list[dict[str, Any]],
    dest_dir: Path,
    log_fn: Callable[[str], None] | None = None,
) -> list[Path]:
    """Download 5 user-selected YouTube / TikTok / Instagram URLs with retries & detailed errors."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    yt_cmd = shutil.which("yt-dlp")
    base = [yt_cmd] if yt_cmd else ["python3", "-m", "yt_dlp"]
    node_path = shutil.which("node")

    cookies_file: Path | None = None
    cookies_txt = (os.getenv("YTDLP_COOKIES_TXT") or os.getenv("IG_COOKIES_TXT") or "").strip()
    if cookies_txt:
        cookies_file = dest_dir.parent / "cookies.txt"
        cookies_file.write_text(cookies_txt + "\n", encoding="utf-8")

    downloaded: list[Path] = []
    failures: list[str] = []

    for idx, item in enumerate(clips[:5], start=1):
        url = str(item.get("url") or "").strip()
        if not url:
            failures.append(f"Rank #{6 - idx}: Empty URL")
            continue
        rank = int(item.get("rank") or (6 - idx))
        if log_fn:
            log_fn(f"⬇️ Downloading Rank #{rank}: {url}")

        out_tmpl = str(dest_dir / f"{rank}_%(title).50s_%(id)s.%(ext)s")
        ok, err_msg = _run_ytdlp_attempt(base, url, out_tmpl, node_path, cookies_file)

        # Fallback 1: Instagram /p/CODE/ -> /reel/CODE/ + mobile User-Agent
        if not ok and "instagram.com/p/" in url:
            reel_url = re.sub(r"instagram\.com/p/", "instagram.com/reel/", url)
            ok, err_msg = _run_ytdlp_attempt(
                base,
                reel_url,
                out_tmpl,
                node_path,
                cookies_file,
                extra_args=["--user-agent", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15"],
            )

        # Fallback 2: direct_mp4 URL captured by Chrome Extension (if non-blob)
        direct_mp4 = str(item.get("direct_mp4") or "").strip()
        if not ok and direct_mp4:
            direct_path = dest_dir / f"{rank}_direct_clip.mp4"
            if _try_direct_mp4_download(direct_mp4, direct_path):
                ok = True

        matches = sorted(dest_dir.glob(f"{rank}_*.*"))
        if ok and matches:
            downloaded.append(matches[0])
            if log_fn:
                mb = matches[0].stat().st_size / (1024 * 1024)
                log_fn(f"  ✓ Rank #{rank} ready ({mb:.1f} MB)")
        else:
            reason = _friendly_fail_reason(err_msg, url)
            msg = f"❌ Rank #{rank} failed ({url}) -> {reason}"
            failures.append(msg)
            if log_fn:
                log_fn(msg)

    if cookies_file and cookies_file.exists():
        cookies_file.unlink(missing_ok=True)

    if failures:
        raise RuntimeError("Some clips could not be downloaded:\n" + "\n".join(failures))
    return downloaded


def main() -> int:
    parser = argparse.ArgumentParser(description="YouTube Shorts finder")
    parser.add_argument("--query", required=True)
    parser.add_argument("--max-duration", type=int, default=70)
    parser.add_argument("--output", default="search_results.json")
    args = parser.parse_args()

    payload = search_all_sources(args.query, max_duration=args.max_duration)
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(payload["counts"], ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
