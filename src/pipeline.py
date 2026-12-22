"""End-to-end CLI pipeline: 5 selected clip URLs -> 5-6s hook cut & ranking render."""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

from auto_ranker import build_auto_plan
from live_logger import LiveActivityLogger
from overlays import OverlayConfig
from short_finder import download_clips_from_urls
from video_engine import ClipSpec, render_ranking_short
from youtube_io import build_youtube_metadata, is_youtube_configured, upload_video_to_youtube


def sanitize_filename(name: str) -> str:
    """Turn a Drive folder title into a clean, cross-platform MP4 filename stem."""
    cleaned = re.sub(r'[\\/:*?"<>|]+', "", name).strip()
    cleaned = re.sub(r"\s+", "_", cleaned)
    cleaned = re.sub(r"_+", "_", cleaned).strip("._")
    return cleaned or f"ranking_short_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}"


def parse_labels_config(raw_json: str, default_duration: float) -> dict[int, dict] | None:
    """Parse labels_json accepting either {5: 'Label'} or {5: {'label': ..., 'start': 0, 'duration': 6}}."""
    if not raw_json.strip() or raw_json.strip() == "{}":
        return None
    data = json.loads(raw_json)
    parsed: dict[int, dict] = {}
    for rank in range(1, 6):
        entry = data.get(str(rank), data.get(rank))
        if isinstance(entry, dict) and str(entry.get("label", "")).strip():
            parsed[rank] = {
                "label": str(entry["label"]).strip(),
                "start": float(entry.get("start", 0.0)),
                "duration": float(entry.get("duration", default_duration)),
            }
        elif isinstance(entry, str) and entry.strip():
            parsed[rank] = {
                "label": entry.strip(),
                "start": 0.0,
                "duration": default_duration,
            }
    return parsed or None


def main() -> int:
    parser = argparse.ArgumentParser(description="Ranking Shorts Pipeline")
    parser.add_argument("--local-dir", default="", help="Optional local folder of 5 videos")
    parser.add_argument("--clip-urls-json", default="", help="JSON array of 5 selected clip URLs from Chrome Extension / Finder")
    parser.add_argument("--topic-title", default="", help="Topic title for header banner and output filename")
    parser.add_argument("--hook-duration", type=float, default=6.0, help="Hook clip length (5.0 - 6.0 sec)")
    parser.add_argument("--title-white", default="")
    parser.add_argument("--title-accent", default="")
    parser.add_argument("--title-cyan", default="")
    parser.add_argument("--watermark", default="@TheRank_Pulse")
    parser.add_argument("--labels-json", default="{}")
    parser.add_argument("--youtube-unlisted", default="auto", help="Upload output video to YouTube as Unlisted (auto/true/false)")
    parser.add_argument("--youtube-channel", default="", help="Target YouTube channel name/handle (defaults to --watermark)")
    parser.add_argument("--youtube-title", default="", help="Optional custom YouTube title")
    parser.add_argument("--youtube-description", default="", help="Optional custom YouTube description")
    parser.add_argument("--output-dir", default="output")
    args = parser.parse_args()

    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    work_dir = out_dir / "work"
    input_dir = work_dir / "inputs"

    hook_dur = min(max(args.hook_duration, 3.0), 8.0)
    logger = LiveActivityLogger()
    logger.log("🚀 Cloud machine started. Initializing Ranking Shorts pipeline...", force_flush=True)

    try:
        folder_title = args.topic_title.strip()
        clip_urls_raw = (args.clip_urls_json or os.getenv("CLIP_URLS_JSON", "")).strip()
        if args.local_dir:
            local_path = Path(args.local_dir)
            logger.log(f"📂 Scanning local folder: {local_path}", force_flush=True)
            videos = sorted(
                [p for p in local_path.iterdir() if p.is_file() and p.suffix.lower() in {".mp4", ".mov", ".mkv", ".webm", ".m4v"}],
                key=lambda p: p.name.lower(),
            )[:5]
            if len(videos) < 5:
                raise RuntimeError(f"Expected 5 videos in {local_path}, found {len(videos)}")
        elif clip_urls_raw:
            selected_clips = json.loads(clip_urls_raw)
            if not isinstance(selected_clips, list) or len(selected_clips) < 5:
                raise RuntimeError(f"Expected 5 selected clip URLs, got {len(selected_clips) if isinstance(selected_clips, list) else 0}")
            logger.log("🌐 Downloading 5 selected clips from Chrome Extension...", force_flush=True)
            videos = download_clips_from_urls(
                selected_clips,
                input_dir,
                log_fn=lambda msg: logger.log(msg, force_flush=True),
            )
            sizes_txt = ", ".join(f"{v.name} ({v.stat().st_size / (1024*1024):.1f} MB)" for v in videos)
            logger.log(f"✅ Downloaded 5/5 selected clips: {sizes_txt}", force_flush=True)
        else:
            raise ValueError("Provide --clip-urls-json (or CLIP_URLS_JSON) or --local-dir")

        custom_labels = parse_labels_config(args.labels_json, hook_dur)
        plan = build_auto_plan(
            video_paths=videos,
            hook_duration=hook_dur,
            folder_title=folder_title,
            title_white=args.title_white,
            title_accent=args.title_accent,
            title_cyan=args.title_cyan,
            custom_labels=custom_labels,
        )
        clips: list[ClipSpec] = plan.clips

        logger.log(
            f"🏷️ Header Title: {plan.title_white} {plan.title_accent} / {plan.title_cyan} | Logo: {args.watermark or '(none)'}",
            force_flush=True,
        )
        for c in clips:
            logger.log(f"🎯 Rank #{c.rank}: {c.label} ← {c.path.name} ({c.duration_sec:.1f}s hook)")
        logger.flush()

        raw_name = folder_title or f"{plan.title_white} {plan.title_accent} {plan.title_cyan}".strip()
        out_stem = sanitize_filename(raw_name)
        out_mp4 = out_dir / f"{out_stem}.mp4"

        overlay_cfg = OverlayConfig(
            title_line1_white=plan.title_white,
            title_line1_accent=plan.title_accent,
            title_line2_cyan=plan.title_cyan,
            watermark=args.watermark,
        )

        logger.log(f"🎬 Starting 1080×1920 60fps FFmpeg render -> {out_mp4.name}", force_flush=True)
        render_ranking_short(
            clips=clips,
            overlay_cfg=overlay_cfg,
            output_path=out_mp4,
            work_dir=work_dir,
            flash_transitions=True,
            progress_callback=lambda _frac, msg: logger.log(f"⚙️ {msg}"),
        )

        mb_size = out_mp4.stat().st_size / (1024 * 1024)
        logger.log(f"✅ Render complete! {out_mp4.name} ({mb_size:.1f} MB)", force_flush=True)

        yt_mode = str(args.youtube_unlisted or "auto").strip().lower()
        should_upload_yt = yt_mode not in {"0", "false", "no", "off"}
        target_yt_channel = (args.youtube_channel or args.watermark or "").strip()
        youtube_upload_info = None
        youtube_error = None
        if should_upload_yt and is_youtube_configured(target_yt_channel):
            try:
                logger.log(
                    f"📺 Uploading video to YouTube ({target_yt_channel or 'Default'}) as Unlisted...",
                    force_flush=True,
                )
                yt_title, yt_desc = build_youtube_metadata(
                    topic_title=raw_name,
                    clips=clips,
                    watermark=args.watermark,
                    custom_title=args.youtube_title,
                    custom_description=args.youtube_description,
                )
                yt_res = upload_video_to_youtube(
                    file_path=out_mp4,
                    title=yt_title,
                    description=yt_desc,
                    tags=["shorts", "ranking", "top5"],
                    channel_name=target_yt_channel,
                )
                youtube_upload_info = {
                    "video_id": yt_res.video_id,
                    "title": yt_res.title,
                    "privacy_status": yt_res.privacy_status,
                    "channel_name": yt_res.channel_name,
                    "watch_url": yt_res.watch_url,
                    "studio_url": yt_res.studio_url,
                }
                logger.log(
                    f"✅ Saved to YouTube ({yt_res.channel_name or 'Unlisted'} · Unlisted): {yt_res.watch_url}",
                    force_flush=True,
                )
            except Exception as yt_exc:
                youtube_error = str(yt_exc)
                logger.log(f"⚠️ YouTube Unlisted upload failed (MP4 download still available): {yt_exc}", force_flush=True)
        elif should_upload_yt:
            logger.log("⏭️ YouTube Unlisted upload skipped (YOUTUBE_* secrets not configured).", force_flush=True)

        result: dict = {
            "status": "rendered",
            "folder_title": folder_title,
            "output_filename": out_mp4.name,
            "output_path": str(out_mp4),
            "preview_path": f"previews/{out_mp4.name}",
            "hook_duration": hook_dur,
            "title": f"{plan.title_white} {plan.title_accent} / {plan.title_cyan}".strip(),
            "youtube_upload": youtube_upload_info,
            "youtube_error": youtube_error,
            "clips_used": [
                {
                    "rank": c.rank,
                    "filename": c.path.name,
                    "label": c.label,
                    "start_sec": c.start_sec,
                    "duration_sec": c.duration_sec,
                }
                for c in clips
            ],
        }

        (out_dir / "result.json").write_text(
            json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8"
        )
        (out_dir / "live_logs.txt").write_text(logger.get_logs_text(), encoding="utf-8")
        print(json.dumps(result, indent=2, ensure_ascii=False))
        return 0
    except Exception as exc:
        logger.log(f"❌ Pipeline failed: {exc}", force_flush=True)
        (out_dir / "live_logs.txt").write_text(logger.get_logs_text(), encoding="utf-8")
        raise


if __name__ == "__main__":
    sys.exit(main())
