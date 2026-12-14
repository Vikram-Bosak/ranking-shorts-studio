"""End-to-end CLI pipeline: Drive folder -> 5-6s hook cut & ranking render -> Drive upload."""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

from auto_ranker import build_auto_plan
from drive_io import (
    download_folder_videos,
    extract_folder_id,
    get_drive_folder_title,
    upload_video_to_drive,
)
from overlays import OverlayConfig
from video_engine import ClipSpec, render_ranking_short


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
    parser.add_argument("--drive-folder", default="", help="Input Google Drive folder URL or ID")
    parser.add_argument("--local-dir", default="", help="Optional local folder of 5 videos (skips Drive download)")
    parser.add_argument("--output-folder", default="", help="Output Google Drive folder URL or ID")
    parser.add_argument("--hook-duration", type=float, default=6.0, help="Hook clip length (5.0 - 6.0 sec)")
    parser.add_argument("--title-white", default="RANKING")
    parser.add_argument("--title-accent", default="CONSTRUCTION")
    parser.add_argument("--title-cyan", default="CRAZY MOMENTS")
    parser.add_argument("--watermark", default="")
    parser.add_argument("--labels-json", default="{}")
    parser.add_argument("--output-dir", default="output")
    parser.add_argument("--skip-upload", action="store_true")
    args = parser.parse_args()

    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    work_dir = out_dir / "work"
    input_dir = work_dir / "inputs"

    hook_dur = min(max(args.hook_duration, 3.0), 8.0)

    folder_title = ""
    if args.local_dir:
        local_path = Path(args.local_dir)
        videos = sorted(
            [p for p in local_path.iterdir() if p.is_file() and p.suffix.lower() in {".mp4", ".mov", ".mkv", ".webm", ".m4v"}],
            key=lambda p: p.name.lower(),
        )[:5]
        if len(videos) < 5:
            raise RuntimeError(f"Expected 5 videos in {local_path}, found {len(videos)}")
    elif args.drive_folder:
        folder_title = get_drive_folder_title(args.drive_folder) or ""
        print(f"[pipeline] Drive folder title: {folder_title or '(auto-from-clips)'}")
        print(f"[pipeline] Downloading 5 videos from Drive folder: {args.drive_folder}")
        videos = download_folder_videos(args.drive_folder, input_dir)
    else:
        raise ValueError("Provide either --drive-folder or --local-dir")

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

    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    out_mp4 = out_dir / f"ranking_short_{stamp}.mp4"

    overlay_cfg = OverlayConfig(
        title_line1_white=plan.title_white,
        title_line1_accent=plan.title_accent,
        title_line2_cyan=plan.title_cyan,
        watermark=args.watermark,
    )

    print("[pipeline] Rendering 1080x1920 60fps Ranking Short...")
    render_ranking_short(
        clips=clips,
        overlay_cfg=overlay_cfg,
        output_path=out_mp4,
        work_dir=work_dir,
        flash_transitions=True,
    )

    result: dict = {
        "status": "rendered",
        "output_filename": out_mp4.name,
        "output_path": str(out_mp4),
        "hook_duration": hook_dur,
        "title": f"{plan.title_white} {plan.title_accent} / {plan.title_cyan}".strip(),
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
        "drive_upload": None,
    }

    target_output_folder = (args.output_folder or os.getenv("GDRIVE_OUTPUT_FOLDER_ID", "")).strip()
    if not args.skip_upload and target_output_folder:
        print(f"[pipeline] Uploading {out_mp4.name} to Google Drive folder {target_output_folder}...")
        upload_res = upload_video_to_drive(out_mp4, target_output_folder)
        result["status"] = "uploaded"
        result["drive_upload"] = {
            "folder_id": extract_folder_id(target_output_folder),
            "file_id": upload_res.file_id,
            "name": upload_res.name,
            "web_view_link": upload_res.web_view_link,
            "web_content_link": upload_res.web_content_link,
        }
        print(f"[pipeline] Uploaded to Drive: {upload_res.web_view_link}")
    else:
        print("[pipeline] Skipping Drive upload (no output folder configured or --skip-upload set).")

    result_file = out_dir / "result.json"
    result_file.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
