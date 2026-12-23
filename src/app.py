"""FastAPI Python Web Application with Background Job Queue for Ranking Shorts."""

from __future__ import annotations

import json
import os
import queue
import shutil
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, HTMLResponse
from pydantic import BaseModel, Field

from auto_ranker import build_auto_plan
from drive_io import (
    download_folder_videos,
    extract_folder_id,
    get_drive_folder_title,
    get_drive_service,
    upload_video_to_drive,
)
from pipeline import sanitize_filename
from overlays import OverlayConfig
from video_engine import render_ranking_short
from youtube_io import (
    build_youtube_metadata,
    is_youtube_configured,
    list_configured_youtube_channels,
    upload_video_to_youtube,
)

BASE_DIR = Path(__file__).resolve().parent.parent
JOBS_DIR = Path(os.getenv("JOBS_DIR", str(BASE_DIR / "jobs_data")))
WEB_DIR = Path(__file__).resolve().parent / "web"

app = FastAPI(title="Ranking Shorts Studio API", version="0.2.0")

_job_queue: queue.Queue[str] = queue.Queue()
_worker_started = False
_worker_lock = threading.Lock()
_yt_upload_lock = threading.Lock()


class CreateJobRequest(BaseModel):
    drive_folder_url: str = Field(..., min_length=5)
    output_folder_id: str = ""
    hook_duration: float = Field(default=6.0, ge=3.0, le=8.0)
    title_white: str = ""
    title_accent: str = ""
    title_cyan: str = ""
    watermark: str = "@TheRank_Pulse"
    labels: dict[str, dict[str, Any]] | None = None
    youtube_unlisted: bool = False
    youtube_channel: str = ""
    youtube_title: str = ""
    youtube_description: str = ""


class YoutubeUploadRequest(BaseModel):
    youtube_channel: str = ""
    youtube_title: str = ""
    youtube_description: str = ""


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _job_file(job_id: str) -> Path:
    return JOBS_DIR / job_id / "job.json"


def _read_job(job_id: str) -> dict[str, Any]:
    jf = _job_file(job_id)
    if not jf.exists():
        raise HTTPException(status_code=404, detail="Job not found")
    return json.loads(jf.read_text(encoding="utf-8"))


def _write_job(job_id: str, data: dict[str, Any]) -> None:
    jf = _job_file(job_id)
    jf.parent.mkdir(parents=True, exist_ok=True)
    data["updated_at"] = _now_iso()
    jf.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def _update_job(job_id: str, log: str | None = None, **fields: Any) -> dict[str, Any]:
    data = _read_job(job_id)
    data.update(fields)
    if log:
        stamp = datetime.now(timezone.utc).strftime("%H:%M:%S")
        logs = data.setdefault("logs", [])
        logs.append(f"[{stamp}] {log}")
        if len(logs) > 80:
            del logs[:-80]
    _write_job(job_id, data)
    return data


def _set_step(job_id: str, step_key: str, state: str, detail: str = "") -> None:
    data = _read_job(job_id)
    steps = data.get("steps", [])
    for st in steps:
        if st["key"] == step_key:
            st["state"] = state
            if detail:
                st["detail"] = detail
    _write_job(job_id, data)


def _upload_job_to_youtube(
    job_id: str,
    channel_name: str = "",
    custom_title: str = "",
    custom_description: str = "",
    force: bool = False,
) -> dict[str, Any] | None:
    """Upload a job's rendered MP4 to the target YouTube channel as Unlisted."""
    with _yt_upload_lock:
        job = _read_job(job_id)
        if not force and job.get("youtube_upload"):
            return job["youtube_upload"]
        req = job.get("request") or {}
        target_channel = (
            channel_name
            or req.get("youtube_channel")
            or req.get("watermark")
            or ""
        ).strip()
        if not is_youtube_configured(target_channel):
            return None

        out_path_str = job.get("output_path")
        if not out_path_str:
            raise RuntimeError("Rendered video path missing")
        out_mp4 = Path(out_path_str)
        if not out_mp4.exists():
            raise FileNotFoundError(f"Rendered video not found: {out_mp4}")

        raw_title = (job.get("title") or out_mp4.stem.replace("_", " ")).replace(" / ", " ").strip()
        clips = job.get("clips") or []
        yt_title, yt_desc = build_youtube_metadata(
            topic_title=raw_title,
            clips=clips,
            watermark=req.get("watermark", ""),
            custom_title=custom_title or req.get("youtube_title", ""),
            custom_description=custom_description or req.get("youtube_description", ""),
        )
        yt_res = upload_video_to_youtube(
            file_path=out_mp4,
            title=yt_title,
            description=yt_desc,
            tags=["shorts", "ranking", "top5"],
            channel_name=target_channel,
        )
        yt_info = {
            "video_id": yt_res.video_id,
            "title": yt_res.title,
            "privacy_status": yt_res.privacy_status,
            "channel_name": yt_res.channel_name,
            "watch_url": yt_res.watch_url,
            "studio_url": yt_res.studio_url,
        }
        _update_job(
            job_id,
            youtube_upload=yt_info,
            log=f"Saved to YouTube ({yt_res.channel_name or 'Unlisted'} · Unlisted): {yt_res.watch_url}",
        )
        return yt_info


def _process_job(job_id: str) -> None:
    job_dir = JOBS_DIR / job_id
    input_dir = job_dir / "inputs"
    work_dir = job_dir / "work"

    try:
        job = _read_job(job_id)
        req = job["request"]

        _set_step(job_id, "download", "running", "Drive फ़ोल्डर का नाम व 5 वीडियो पढ़े जा रहे हैं...")
        folder_title = get_drive_folder_title(req["drive_folder_url"]) or ""
        _update_job(
            job_id,
            status="downloading",
            progress=10,
            message="Google Drive से टाइटल और 5 वीडियो डाउनलोड हो रहे हैं...",
            log=f"Drive folder title: {folder_title or '(not found, will infer)'} | Downloading 5 clips...",
        )
        videos = download_folder_videos(req["drive_folder_url"], input_dir)
        _set_step(job_id, "download", "done", f"{len(videos)} वीडियो डाउनलोड हुए")
        _update_job(
            job_id,
            progress=30,
            log="Downloaded: " + ", ".join(v.name for v in videos),
        )

        _set_step(job_id, "rank", "running", "टाइटल व 5→1 रैंकिंग बन रही है...")
        _update_job(
            job_id,
            status="ranking",
            progress=38,
            message="फ़ोल्डर व फ़ाइल नाम से टाइटल निकालकर 5→1 रैंकिंग हो रही है...",
            log="Extracting top title from Drive folder name and ranking 5 clips...",
        )

        custom_labels: dict[int, dict] = {}
        if req.get("labels"):
            for k, v in req["labels"].items():
                try:
                    custom_labels[int(k)] = v
                except (ValueError, TypeError):
                    pass

        plan = build_auto_plan(
            video_paths=videos,
            hook_duration=float(req.get("hook_duration", 6.0)),
            folder_title=folder_title,
            title_white=req.get("title_white", ""),
            title_accent=req.get("title_accent", ""),
            title_cyan=req.get("title_cyan", ""),
            custom_labels=custom_labels or None,
        )
        _set_step(
            job_id,
            "rank",
            "done",
            f"{plan.title_white} {plan.title_accent} / {plan.title_cyan}",
        )

        _set_step(job_id, "render", "running", "5–6s हुक कट व ओवरले रेंडरिंग...")
        _update_job(
            job_id,
            status="rendering",
            progress=45,
            message="5–6s हुक कट और 1080×1920 60fps रेंडरिंग शुरू...",
            title=f"{plan.title_white} {plan.title_accent} / {plan.title_cyan}",
            clips=[
                {
                    "rank": c.rank,
                    "filename": c.path.name,
                    "label": c.label,
                    "start_sec": c.start_sec,
                    "duration_sec": c.duration_sec,
                }
                for c in plan.clips
            ],
            log="Assigned ranks 5→1: "
            + " | ".join(f"#{c.rank} {c.label} ({c.path.name})" for c in plan.clips),
        )

        raw_name = folder_title or f"{plan.title_white} {plan.title_accent} {plan.title_cyan}".strip()
        out_mp4 = job_dir / f"{sanitize_filename(raw_name)}.mp4"
        overlay_cfg = OverlayConfig(
            title_line1_white=plan.title_white,
            title_line1_accent=plan.title_accent,
            title_line2_cyan=plan.title_cyan,
            watermark=req.get("watermark", ""),
        )

        def on_ffmpeg_progress(frac: float, msg: str) -> None:
            pct = 45 + int(frac * 40)
            _set_step(job_id, "render", "running", msg)
            _update_job(job_id, progress=pct, message=msg, log=msg)

        render_ranking_short(
            clips=plan.clips,
            overlay_cfg=overlay_cfg,
            output_path=out_mp4,
            work_dir=work_dir,
            flash_transitions=True,
            progress_callback=on_ffmpeg_progress,
        )
        _set_step(job_id, "render", "done", out_mp4.name)

        target_out = (
            req.get("output_folder_id", "").strip()
            or os.getenv("GDRIVE_OUTPUT_FOLDER_ID", "").strip()
        )
        drive_upload_info = None
        if target_out and get_drive_service() is not None:
            _set_step(job_id, "upload", "running", "Google Drive पर अपलोड हो रहा है...")
            _update_job(
                job_id,
                status="uploading",
                progress=90,
                message="फ़ाइनल वीडियो Output Google Drive फ़ोल्डर में अपलोड हो रहा है...",
                log=f"Uploading {out_mp4.name} to Google Drive output folder...",
            )
            up = upload_video_to_drive(out_mp4, target_out)
            drive_upload_info = {
                "folder_id": extract_folder_id(target_out),
                "file_id": up.file_id,
                "name": up.name,
                "web_view_link": up.web_view_link,
                "web_content_link": up.web_content_link,
            }
            _set_step(job_id, "upload", "done", "Drive अपलोड पूरा हुआ")
            _update_job(job_id, log=f"Uploaded to Drive: {up.web_view_link}")
        else:
            _set_step(job_id, "upload", "skipped", "केवल लोकल/सर्वर आउटपुट")
            _update_job(job_id, log="Skipped Drive upload (not configured).")

        # Cleanup heavy raw input clips & intermediate overlays to save free-tier disk
        shutil.rmtree(input_dir, ignore_errors=True)
        shutil.rmtree(work_dir, ignore_errors=True)

        _update_job(job_id, output_filename=out_mp4.name, output_path=str(out_mp4))

        youtube_upload_info = None
        if req.get("youtube_unlisted", True) and is_youtube_configured():
            _set_step(job_id, "youtube", "running", "YouTube पर Unlisted सेव हो रहा है...")
            _update_job(
                job_id,
                status="uploading",
                progress=95,
                message="YouTube में Unlisted वीडियो सेव हो रहा है (पब्लिक नहीं होगा)...",
                log=f"Uploading {out_mp4.name} to YouTube as Unlisted...",
            )
            try:
                youtube_upload_info = _upload_job_to_youtube(job_id)
                _set_step(job_id, "youtube", "done", "YouTube Unlisted सेव हुआ")
            except Exception as yt_exc:
                _set_step(job_id, "youtube", "skipped", f"YouTube त्रुटि: {yt_exc}")
                _update_job(job_id, log=f"YouTube Unlisted upload failed (MP4 download still ready): {yt_exc}")
        else:
            _set_step(job_id, "youtube", "skipped", "YouTube क्रेडेंशियल सेट नहीं हैं")
            _update_job(job_id, log="Skipped YouTube Unlisted upload (not configured).")

        _set_step(job_id, "done", "done", "प्ले व डाउनलोड के लिए तैयार")
        _update_job(
            job_id,
            status="completed",
            progress=100,
            message="वीडियो तैयार है!",
            output_filename=out_mp4.name,
            output_path=str(out_mp4),
            drive_upload=drive_upload_info,
            youtube_upload=youtube_upload_info,
            log=f"Completed: {out_mp4.name}",
        )
    except Exception as exc:
        _update_job(
            job_id,
            status="failed",
            message=f"Error: {exc}",
            error=str(exc),
            log=f"FAILED: {exc}",
        )


def _worker_loop() -> None:
    while True:
        job_id = _job_queue.get()
        try:
            _process_job(job_id)
        finally:
            _job_queue.task_done()


def _ensure_worker() -> None:
    global _worker_started
    with _worker_lock:
        if not _worker_started:
            JOBS_DIR.mkdir(parents=True, exist_ok=True)
            t = threading.Thread(target=_worker_loop, daemon=True, name="render-worker")
            t.start()
            _worker_started = True


@app.on_event("startup")
def on_startup() -> None:
    _ensure_worker()


@app.get("/", response_class=HTMLResponse)
def index() -> HTMLResponse:
    html_file = WEB_DIR / "index.html"
    return HTMLResponse(html_file.read_text(encoding="utf-8"))


@app.get("/api/health")
def health() -> dict[str, Any]:
    _ensure_worker()
    return {
        "ok": True,
        "ffmpeg_available": shutil.which("ffmpeg") is not None,
        "drive_upload_configured": get_drive_service() is not None,
        "youtube_upload_configured": is_youtube_configured(),
        "youtube_channels": list_configured_youtube_channels(),
        "default_output_folder_configured": bool(
            os.getenv("GDRIVE_OUTPUT_FOLDER_ID", "").strip()
        ),
        "queue_size": _job_queue.qsize(),
    }


@app.post("/api/jobs")
def create_job(payload: CreateJobRequest) -> dict[str, Any]:
    _ensure_worker()
    try:
        folder_id = extract_folder_id(payload.drive_folder_url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    job_id = uuid.uuid4().hex[:10]
    job_data: dict[str, Any] = {
        "job_id": job_id,
        "folder_id": folder_id,
        "status": "queued",
        "progress": 5,
        "message": "जॉब क्यू में जोड़ा गया है...",
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
        "request": payload.model_dump(),
        "steps": [
            {"key": "download", "title": "1. Drive Download", "state": "pending", "detail": ""},
            {"key": "rank", "title": "2. Auto-Rank (5→1)", "state": "pending", "detail": ""},
            {"key": "render", "title": "3. Hook Cut & Render", "state": "pending", "detail": ""},
            {"key": "upload", "title": "4. Drive Upload", "state": "pending", "detail": ""},
            {"key": "youtube", "title": "5. YouTube (Unlisted)", "state": "pending", "detail": ""},
            {"key": "done", "title": "6. Video Ready", "state": "pending", "detail": ""},
        ],
        "logs": [f"[{datetime.now(timezone.utc).strftime('%H:%M:%S')}] Job {job_id} queued for folder {folder_id}"],
        "clips": [],
        "output_filename": None,
        "output_path": None,
        "drive_upload": None,
        "youtube_upload": None,
        "error": None,
    }
    _write_job(job_id, job_data)
    _job_queue.put(job_id)
    return job_data


@app.get("/api/jobs")
def list_jobs() -> list[dict[str, Any]]:
    JOBS_DIR.mkdir(parents=True, exist_ok=True)
    jobs: list[dict[str, Any]] = []
    for jf in JOBS_DIR.glob("*/job.json"):
        try:
            jobs.append(json.loads(jf.read_text(encoding="utf-8")))
        except Exception:
            continue
    jobs.sort(key=lambda j: j.get("created_at", ""), reverse=True)
    return jobs[:30]


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str) -> dict[str, Any]:
    return _read_job(job_id)


@app.get("/api/jobs/{job_id}/video")
def stream_job_video(job_id: str) -> FileResponse:
    job = _read_job(job_id)
    out_path = job.get("output_path")
    if not out_path or not Path(out_path).exists():
        raise HTTPException(status_code=404, detail="Rendered video not ready")
    return FileResponse(out_path, media_type="video/mp4")


@app.get("/api/jobs/{job_id}/download")
def download_job_video(job_id: str) -> FileResponse:
    job = _read_job(job_id)
    out_path = job.get("output_path")
    if not out_path or not Path(out_path).exists():
        raise HTTPException(status_code=404, detail="Rendered video not ready")

    return FileResponse(
        out_path,
        media_type="video/mp4",
        filename=job.get("output_filename") or f"ranking_short_{job_id}.mp4",
    )


@app.post("/api/jobs/{job_id}/youtube")
def upload_job_youtube_unlisted(
    job_id: str,
    payload: YoutubeUploadRequest | None = None,
) -> dict[str, Any]:
    """Upload a completed job's video to a selected YouTube channel as Unlisted."""
    target_channel = (payload.youtube_channel if payload else "").strip()
    if not is_youtube_configured(target_channel):
        raise HTTPException(
            status_code=400,
            detail="YouTube credentials not configured (YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, YOUTUBE_CHANNEL_1..3_TOKEN)",
        )
    yt_info = _upload_job_to_youtube(
        job_id,
        channel_name=target_channel,
        custom_title=(payload.youtube_title if payload else ""),
        custom_description=(payload.youtube_description if payload else ""),
        force=True,
    )
    return {"job_id": job_id, "youtube_upload": yt_info}


@app.delete("/api/jobs/{job_id}")
def delete_job(job_id: str) -> dict[str, Any]:
    job_dir = JOBS_DIR / job_id
    if not job_dir.exists():
        raise HTTPException(status_code=404, detail="Job not found")
    shutil.rmtree(job_dir, ignore_errors=True)
    return {"deleted": job_id}
