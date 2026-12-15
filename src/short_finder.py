"""Zero-API-key YouTube Shorts finder & multi-platform URL downloader (YouTube, TikTok, Instagram)."""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
from pathlib import Path
from typing import Any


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


def download_clips_from_urls(clips: list[dict[str, Any]], dest_dir: Path) -> list[Path]:
    """Download 5 user-selected YouTube / TikTok / Instagram URLs via yt-dlp."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    yt_cmd = shutil.which("yt-dlp")
    base = [yt_cmd] if yt_cmd else ["python3", "-m", "yt_dlp"]
    node_path = shutil.which("node")

    downloaded: list[Path] = []
    for idx, item in enumerate(clips[:5], start=1):
        url = str(item.get("url") or "").strip()
        if not url:
            raise ValueError(f"Clip #{idx} URL is empty")
        rank = int(item.get("rank") or (6 - idx))
        out_tmpl = str(dest_dir / f"{rank}_%(title).50s_%(id)s.%(ext)s")
        cmd = [
            *base,
            "--no-playlist",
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
        cmd.append(url)
        subprocess.run(cmd, check=True)

        matches = sorted(dest_dir.glob(f"{rank}_*.*"))
        if not matches:
            raise RuntimeError(f"Failed to locate downloaded file for rank {rank}: {url}")
        downloaded.append(matches[0])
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
