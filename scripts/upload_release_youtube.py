"""Upload a rendered MP4 from a GitHub Release to a selected YouTube channel as Unlisted."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

SRC_DIR = Path(__file__).resolve().parent.parent / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from youtube_io import (  # noqa: E402
    build_youtube_metadata,
    is_youtube_configured,
    list_configured_youtube_channels,
    upload_video_to_youtube,
)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Upload a rendered ranking short MP4 to YouTube as Unlisted."
    )
    parser.add_argument("--mp4", required=True, help="Path to rendered MP4 file")
    parser.add_argument("--result-json", default="", help="Optional path to result.json")
    parser.add_argument("--channel", default="", help="Target YouTube channel name/handle")
    parser.add_argument("--title", default="", help="Optional custom YouTube title")
    parser.add_argument("--description", default="", help="Optional custom YouTube description")
    args = parser.parse_args()

    mp4_path = Path(args.mp4)
    if not mp4_path.exists():
        raise FileNotFoundError(f"MP4 file not found: {mp4_path}")

    target_channel = args.channel.strip()
    if not is_youtube_configured(target_channel):
        configured = list_configured_youtube_channels()
        raise RuntimeError(
            f"YouTube credentials not configured for '{target_channel or 'default'}'. "
            f"Configured channels: {configured or 'none'}"
        )

    result_data: dict = {}
    result_path = Path(args.result_json) if args.result_json else None
    if result_path and result_path.exists():
        try:
            result_data = json.loads(result_path.read_text(encoding="utf-8"))
        except Exception:
            result_data = {}

    topic_title = (
        result_data.get("folder_title")
        or result_data.get("title")
        or mp4_path.stem.replace("_", " ")
    )
    clips = result_data.get("clips_used") or []
    watermark = result_data.get("watermark") or target_channel

    yt_title, yt_desc = build_youtube_metadata(
        topic_title=str(topic_title),
        clips=clips,
        watermark=str(watermark),
        custom_title=args.title,
        custom_description=args.description,
    )

    print(f"Uploading '{mp4_path.name}' to YouTube ({target_channel or 'Default'} · Unlisted)...")
    res = upload_video_to_youtube(
        file_path=mp4_path,
        title=yt_title,
        description=yt_desc,
        tags=["shorts", "ranking", "top5"],
        channel_name=target_channel,
    )

    yt_info = {
        "video_id": res.video_id,
        "title": res.title,
        "privacy_status": res.privacy_status,
        "channel_name": res.channel_name,
        "watch_url": res.watch_url,
        "studio_url": res.studio_url,
    }
    print(f"Uploaded to YouTube (Unlisted): {res.watch_url}")
    print(f"YouTube Studio Edit Link: {res.studio_url}")

    if result_path:
        result_data["youtube_upload"] = yt_info
        uploads = result_data.get("youtube_uploads")
        if not isinstance(uploads, list):
            uploads = []
        uploads.append(yt_info)
        result_data["youtube_uploads"] = uploads
        result_path.write_text(
            json.dumps(result_data, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )


if __name__ == "__main__":
    main()
