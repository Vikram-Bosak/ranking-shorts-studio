"""Zero-API-key multi-source short video finder (YouTube Shorts, Dailymotion, Archive.org)."""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any


def search_youtube_shorts(query: str, max_duration: int = 70, limit: int = 15) -> list[dict[str, Any]]:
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


def search_dailymotion(query: str, max_duration: int = 75, limit: int = 12) -> list[dict[str, Any]]:
    """Search Dailymotion public API (zero API key required)."""
    params = urllib.parse.urlencode(
        {
            "search": query,
            "shorter_than": max_duration,
            "longer_than": 4,
            "fields": "id,title,duration,thumbnail_480_url,url,embed_url",
            "limit": limit,
        }
    )
    url = f"https://api.dailymotion.com/videos?{params}"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=12) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="ignore"))
    except Exception as exc:
        print(f"[short_finder] Dailymotion search error: {exc}")
        return []

    results: list[dict[str, Any]] = []
    for item in data.get("list", []):
        vid = item.get("id")
        if not vid:
            continue
        results.append(
            {
                "id": f"dm:{vid}",
                "source": "dailymotion",
                "source_label": "Dailymotion",
                "title": item.get("title") or vid,
                "duration": int(item["duration"]) if item.get("duration") is not None else None,
                "thumbnail": item.get("thumbnail_480_url") or "",
                "url": item.get("url") or f"https://www.dailymotion.com/video/{vid}",
                "embed_url": item.get("embed_url") or f"https://www.dailymotion.com/embed/video/{vid}?autoplay=1",
                "downloadable": True,
            }
        )
    return results


def search_archive(query: str, limit: int = 8) -> list[dict[str, Any]]:
    """Search Internet Archive public video collection."""
    q = urllib.parse.quote(f"({query}) AND mediatype:movies")
    url = (
        f"https://archive.org/advancedsearch.php?q={q}"
        f"&fl[]=identifier,title&rows={limit}&output=json"
    )
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=12) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="ignore"))
    except Exception as exc:
        print(f"[short_finder] Archive.org search error: {exc}")
        return []

    results: list[dict[str, Any]] = []
    for doc in data.get("response", {}).get("docs", []):
        ident = doc.get("identifier")
        if not ident:
            continue
        results.append(
            {
                "id": f"ia:{ident}",
                "source": "archive",
                "source_label": "Internet Archive",
                "title": doc.get("title") or ident,
                "duration": None,
                "thumbnail": f"https://archive.org/services/img/{ident}",
                "url": f"https://archive.org/details/{ident}",
                "embed_url": f"https://archive.org/embed/{ident}",
                "downloadable": True,
            }
        )
    return results


def search_all_sources(query: str, max_duration: int = 70) -> dict[str, Any]:
    """Run all zero-API-key video searches concurrently."""
    with ThreadPoolExecutor(max_workers=3) as pool:
        f_yt = pool.submit(search_youtube_shorts, query, max_duration, 15)
        f_dm = pool.submit(search_dailymotion, query, max_duration, 12)
        f_ia = pool.submit(search_archive, query, 6)
        yt_items = f_yt.result()
        dm_items = f_dm.result()
        ia_items = f_ia.result()

    combined = yt_items + dm_items + ia_items
    return {
        "query": query,
        "max_duration": max_duration,
        "counts": {
            "youtube": len(yt_items),
            "dailymotion": len(dm_items),
            "archive": len(ia_items),
            "total": len(combined),
        },
        "results": combined,
    }


def download_clips_from_urls(clips: list[dict[str, Any]], dest_dir: Path) -> list[Path]:
    """Download 5 user-selected video URLs (ordered 5->1 or list order) via yt-dlp."""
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
    parser = argparse.ArgumentParser(description="Multi-source short video finder")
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
