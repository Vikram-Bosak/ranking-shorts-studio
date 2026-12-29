"""Google Drive -> YouTube (Unlisted) Automated Uploader Agent.

Features:
- Runs strictly inside the configured IST window (default 12:00 AM - 6:00 AM IST)
  for scheduled runs, with optional random jitter so uploads look natural.
- Picks 1 random unprocessed video per enabled channel (configurable).
- Uploads to YouTube as `unlisted` using resumable upload + retry backoff.
- Moves each successfully uploaded video into an `Uploaded` subfolder in Drive
  so it is never uploaded again (also tracked in docs/data/state.json).
- Enforces per-channel daily upload limit (IST date).
- Writes live tracking data to docs/data/status.json, history.json, state.json
  for the GitHub Pages dashboard (docs/uploader.html).
"""

from __future__ import annotations

import argparse
import io
import json
import os
import random
import re
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

VIDEO_EXTENSIONS = {".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi"}
DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive"]
YOUTUBE_SCOPES = ["https://www.googleapis.com/auth/youtube.upload"]
RETRIABLE_STATUS_CODES = {408, 429, 500, 502, 503, 504}
TOKEN_URI = "https://oauth2.googleapis.com/token"
SLOT_TIMES_IST = ["00:05", "01:15", "02:25", "03:35", "04:45"]

ROOT_DIR = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT_DIR / "config" / "channels.json"
DATA_DIR = ROOT_DIR / "docs" / "data"
STATUS_PATH = DATA_DIR / "status.json"
HISTORY_PATH = DATA_DIR / "history.json"
STATE_PATH = DATA_DIR / "state.json"


def now_ist(tz: ZoneInfo) -> datetime:
    return datetime.now(tz)


def iso_ist(dt: datetime) -> str:
    return dt.isoformat(timespec="seconds")


def fmt_ist(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%d %I:%M:%S %p IST")


def read_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def write_json_atomic(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    tmp_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp_path.replace(path)


def compute_next_slot_ist(current: datetime, start_hour: int, end_hour: int) -> str:
    """Return the next approximate scheduled slot string in IST."""
    today = current.date()
    candidates: list[datetime] = []
    for day_offset in (0, 1):
        d = today + timedelta(days=day_offset)
        for hm in SLOT_TIMES_IST:
            hh, mm = map(int, hm.split(":"))
            if start_hour <= hh < end_hour:
                dt = datetime(d.year, d.month, d.day, hh, mm, tzinfo=current.tzinfo)
                if dt > current:
                    candidates.append(dt)
    if not candidates:
        return f"Next window {start_hour:02d}:00–{end_hour:02d}:00 IST"
    return fmt_ist(min(candidates))


def sanitize_title(filename: str, append_shorts: bool) -> str:
    stem = Path(filename).stem
    # Remove duplicate separators and extra whitespace
    cleaned = re.sub(r"[_\-]+", " ", stem)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if not cleaned:
        cleaned = "Ranking Short"
    if append_shorts and "#short" not in cleaned.lower():
        if len(cleaned) + 8 <= 100:
            cleaned = f"{cleaned} #Shorts"
    return cleaned[:100].strip()


def build_description(title: str, config: dict[str, Any]) -> str:
    parts = [title]
    footer = str(config.get("default_description_footer", "")).strip()
    if footer:
        parts.append(footer)
    return "\n\n".join(parts)[:5000]


def count_today_uploads(history: list[dict[str, Any]], channel_id: str, today_ist_str: str) -> int:
    count = 0
    for entry in history:
        if (
            entry.get("channel_id") == channel_id
            and entry.get("status") == "uploaded"
            and str(entry.get("date_ist", "")) == today_ist_str
        ):
            count += 1
    return count


def count_total_uploads(history: list[dict[str, Any]], channel_id: str) -> int:
    return sum(
        1
        for entry in history
        if entry.get("channel_id") == channel_id and entry.get("status") == "uploaded"
    )


def get_run_url() -> str:
    server = os.getenv("GITHUB_SERVER_URL", "").strip()
    repo = os.getenv("GITHUB_REPOSITORY", "").strip()
    run_id = os.getenv("GITHUB_RUN_ID", "").strip()
    if server and repo and run_id:
        return f"{server}/{repo}/actions/runs/{run_id}"
    return ""


def escape_drive_query_value(value: str) -> str:
    return value.replace("\\", "\\\\").replace("'", "\\'")


def is_video_file(file_meta: dict[str, Any]) -> bool:
    mime = str(file_meta.get("mimeType", "")).lower()
    if mime == "application/vnd.google-apps.folder":
        return False
    if mime.startswith("video/"):
        return True
    name = str(file_meta.get("name", ""))
    return Path(name).suffix.lower() in VIDEO_EXTENSIONS


def build_drive_service():
    from google.auth.transport.requests import Request
    from google.oauth2.credentials import Credentials
    from googleapiclient.discovery import build

    client_id = os.getenv("GDRIVE_CLIENT_ID", "").strip()
    client_secret = os.getenv("GDRIVE_CLIENT_SECRET", "").strip()
    refresh_token = os.getenv("GDRIVE_REFRESH_TOKEN", "").strip()

    missing = [
        name
        for name, val in [
            ("GDRIVE_CLIENT_ID", client_id),
            ("GDRIVE_CLIENT_SECRET", client_secret),
            ("GDRIVE_REFRESH_TOKEN", refresh_token),
        ]
        if not val
    ]
    if missing:
        raise RuntimeError(f"Missing Google Drive environment secret(s): {', '.join(missing)}")

    creds = Credentials(
        token=None,
        refresh_token=refresh_token,
        token_uri=TOKEN_URI,
        client_id=client_id,
        client_secret=client_secret,
        scopes=DRIVE_SCOPES,
    )
    creds.refresh(Request())
    return build("drive", "v3", credentials=creds, cache_discovery=False)


def build_youtube_service(refresh_token_env: str):
    from google.auth.transport.requests import Request
    from google.oauth2.credentials import Credentials
    from googleapiclient.discovery import build

    # Prefer GDRIVE_CLIENT_ID/SECRET (ranking-shorts-studio-518518) which issued
    # both the Drive and YouTube uploader refresh tokens; allow explicit override.
    client_id = (
        os.getenv("YT_UPLOADER_CLIENT_ID")
        or os.getenv("GDRIVE_CLIENT_ID")
        or os.getenv("YOUTUBE_CLIENT_ID")
        or ""
    ).strip()
    client_secret = (
        os.getenv("YT_UPLOADER_CLIENT_SECRET")
        or os.getenv("GDRIVE_CLIENT_SECRET")
        or os.getenv("YOUTUBE_CLIENT_SECRET")
        or ""
    ).strip()
    refresh_token = os.getenv(refresh_token_env, "").strip()

    missing = []
    if not client_id:
        missing.append("GDRIVE_CLIENT_ID / YOUTUBE_CLIENT_ID")
    if not client_secret:
        missing.append("GDRIVE_CLIENT_SECRET / YOUTUBE_CLIENT_SECRET")
    if not refresh_token:
        missing.append(refresh_token_env)
    if missing:
        raise RuntimeError(f"Missing YouTube environment secret(s): {', '.join(missing)}")

    creds = Credentials(
        token=None,
        refresh_token=refresh_token,
        token_uri=TOKEN_URI,
        client_id=client_id,
        client_secret=client_secret,
        scopes=YOUTUBE_SCOPES,
    )
    creds.refresh(Request())
    return build("youtube", "v3", credentials=creds, cache_discovery=False)


def list_pending_videos(drive, folder_id: str, uploaded_ids: set[str]) -> list[dict[str, Any]]:
    query = f"'{escape_drive_query_value(folder_id)}' in parents and trashed = false"
    files: list[dict[str, Any]] = []
    page_token: str | None = None

    while True:
        resp = (
            drive.files()
            .list(
                q=query,
                fields="nextPageToken, files(id, name, mimeType, size, createdTime, parents)",
                pageSize=100,
                pageToken=page_token,
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            )
            .execute()
        )
        for item in resp.get("files", []):
            if is_video_file(item) and item["id"] not in uploaded_ids:
                files.append(item)
        page_token = resp.get("nextPageToken")
        if not page_token:
            break
    return files


def get_or_create_uploaded_folder(drive, parent_folder_id: str, subfolder_name: str) -> str:
    safe_parent = escape_drive_query_value(parent_folder_id)
    safe_name = escape_drive_query_value(subfolder_name)
    query = (
        f"'{safe_parent}' in parents "
        f"and mimeType = 'application/vnd.google-apps.folder' "
        f"and name = '{safe_name}' "
        f"and trashed = false"
    )
    resp = (
        drive.files()
        .list(
            q=query,
            fields="files(id, name)",
            pageSize=10,
            supportsAllDrives=True,
            includeItemsFromAllDrives=True,
        )
        .execute()
    )
    existing = resp.get("files", [])
    if existing:
        return existing[0]["id"]

    created = (
        drive.files()
        .create(
            body={
                "name": subfolder_name,
                "mimeType": "application/vnd.google-apps.folder",
                "parents": [parent_folder_id],
            },
            fields="id, name",
            supportsAllDrives=True,
        )
        .execute()
    )
    return created["id"]


def move_file_to_folder(drive, file_id: str, source_folder_id: str, target_folder_id: str) -> None:
    drive.files().update(
        fileId=file_id,
        addParents=target_folder_id,
        removeParents=source_folder_id,
        fields="id, parents",
        supportsAllDrives=True,
    ).execute()


def download_drive_file(drive, file_id: str, dest_path: Path) -> None:
    from googleapiclient.http import MediaIoBaseDownload

    request = drive.files().get_media(fileId=file_id, supportsAllDrives=True)
    with dest_path.open("wb") as fh:
        downloader = MediaIoBaseDownload(fh, request, chunksize=8 * 1024 * 1024)
        done = False
        while not done:
            _, done = downloader.next_chunk()


def upload_video_to_youtube(
    youtube,
    video_path: Path,
    title: str,
    description: str,
    privacy_status: str,
    tags: list[str],
    category_id: str,
    made_for_kids: bool,
) -> dict[str, Any]:
    from googleapiclient.errors import HttpError
    from googleapiclient.http import MediaFileUpload

    body = {
        "snippet": {
            "title": title,
            "description": description,
            "tags": tags,
            "categoryId": category_id,
        },
        "status": {
            "privacyStatus": privacy_status,
            "selfDeclaredMadeForKids": made_for_kids,
        },
    }
    media = MediaFileUpload(str(video_path), chunksize=8 * 1024 * 1024, resumable=True)
    request = youtube.videos().insert(part="snippet,status", body=body, media_body=media)

    response = None
    retry = 0
    max_retries = 5

    while response is None:
        try:
            _, response = request.next_chunk()
        except HttpError as err:
            if err.resp.status in RETRIABLE_STATUS_CODES and retry < max_retries:
                retry += 1
                time.sleep(min(2**retry + random.uniform(0, 1), 30))
                continue
            raise
        except (OSError, TimeoutError) as err:
            if retry < max_retries:
                retry += 1
                time.sleep(min(2**retry + random.uniform(0, 1), 30))
                continue
            raise RuntimeError(f"Network error during YouTube upload: {err}") from err

    return response


class Tracker:
    def __init__(self, tz: ZoneInfo, config: dict[str, Any], trigger: str) -> None:
        self.tz = tz
        self.config = config
        self.trigger = trigger
        self.started_at = now_ist(tz)
        self.logs: list[dict[str, str]] = []
        self.history: list[dict[str, Any]] = read_json(HISTORY_PATH, [])
        if not isinstance(self.history, list):
            self.history = []
        self.state: dict[str, Any] = read_json(STATE_PATH, {"uploaded_files": {}})
        if not isinstance(self.state, dict) or not isinstance(self.state.get("uploaded_files"), dict):
            self.state = {"uploaded_files": {}}
        prev_status = read_json(STATUS_PATH, {})
        self.prev_channels: dict[str, Any] = (
            prev_status.get("channels", {}) if isinstance(prev_status, dict) else {}
        )
        self.channels_status: dict[str, Any] = dict(self.prev_channels)

    def log(self, step: str, message: str, level: str = "info") -> None:
        ts = now_ist(self.tz)
        entry = {
            "time_ist": fmt_ist(ts),
            "timestamp": iso_ist(ts),
            "step": step,
            "level": level,
            "message": message,
        }
        self.logs.append(entry)
        print(f"[{entry['time_ist']}] [{step}] {message}", flush=True)

    def save_status(
        self,
        overall_state: str,
        current_step: str,
        active_channel: str = "",
        active_video: str = "",
        last_error: str = "",
        live_push: bool = False,
    ) -> None:
        ts = now_ist(self.tz)
        today_str = ts.strftime("%Y-%m-%d")
        start_h = int(self.config.get("window_start_hour_ist", 0))
        end_h = int(self.config.get("window_end_hour_ist", 6))

        total_uploaded_today = 0
        total_uploaded_all = sum(1 for e in self.history if e.get("status") == "uploaded")
        total_failed_all = sum(1 for e in self.history if e.get("status") == "failed")
        total_pending = 0
        alerts: list[dict[str, str]] = []

        for ch in self.config.get("channels", []):
            ch_id = ch["id"]
            up_today = count_today_uploads(self.history, ch_id, today_str)
            up_total = count_total_uploads(self.history, ch_id)
            prev = self.channels_status.get(ch_id, {})
            pending_val = prev.get("pending_count", None)
            if ch.get("enabled") and isinstance(pending_val, int):
                total_pending += pending_val
            if ch.get("enabled"):
                total_uploaded_today += up_today
                if isinstance(pending_val, int) and pending_val == 0:
                    alerts.append(
                        {
                            "channel_id": ch_id,
                            "channel_name": ch["name"],
                            "level": "warning",
                            "code": "NO_VIDEOS_AVAILABLE",
                            "message": f"{ch['name']} के Google Drive folder में कोई video उपलब्ध नहीं है! कृपया नई वीडियो डालें।",
                            "drive_folder_url": ch.get("drive_folder_url", ""),
                        }
                    )
            self.channels_status[ch_id] = {
                "id": ch_id,
                "name": ch["name"],
                "enabled": bool(ch.get("enabled", False)),
                "youtube_url": ch.get("youtube_url", ""),
                "drive_folder_id": ch.get("drive_folder_id", ""),
                "drive_folder_url": ch.get("drive_folder_url", ""),
                "privacy_status": ch.get("privacy_status", self.config.get("default_privacy_status", "unlisted")),
                "daily_limit": int(ch.get("daily_limit", 5)),
                "uploaded_today": up_today,
                "total_uploaded": up_total,
                "pending_count": pending_val,
                "last_video_title": prev.get("last_video_title", ""),
                "last_youtube_url": prev.get("last_youtube_url", ""),
                "last_uploaded_at_ist": prev.get("last_uploaded_at_ist", ""),
                "last_status": prev.get("last_status", "idle"),
                "last_error": prev.get("last_error", ""),
            }

        payload = {
            "state": overall_state,
            "current_step": current_step,
            "active_channel": active_channel,
            "active_video": active_video,
            "trigger": self.trigger,
            "run_url": get_run_url(),
            "timezone": self.config.get("timezone", "Asia/Kolkata"),
            "window_label": f"{start_h:02d}:00–{end_h:02d}:00 IST (US Target: ~1:30–7:30 PM EST)",
            "started_at_ist": fmt_ist(self.started_at),
            "updated_at_ist": fmt_ist(ts),
            "updated_at_iso": iso_ist(ts),
            "today_ist": today_str,
            "next_scheduled_ist": compute_next_slot_ist(ts, start_h, end_h),
            "summary": {
                "uploaded_today": total_uploaded_today,
                "total_uploaded": total_uploaded_all,
                "total_failed": total_failed_all,
                "total_pending": total_pending,
                "privacy_mode": str(self.config.get("default_privacy_status", "unlisted")),
                "alert_count": len(alerts),
            },
            "alerts": alerts,
            "last_error": last_error,
            "channels": self.channels_status,
            "logs": self.logs[-80:],
        }
        write_json_atomic(STATUS_PATH, payload)
        if live_push:
            self._push_status_live()

    def _push_status_live(self) -> None:
        """Best-effort commit & push of docs/data/status.json for real-time tracking."""
        import subprocess

        branch = os.getenv("GITHUB_REF_NAME", "main").strip() or "main"
        try:
            subprocess.run(
                ["git", "config", "user.name", "youtube-uploader-bot"],
                cwd=ROOT_DIR,
                check=False,
                capture_output=True,
            )
            subprocess.run(
                ["git", "config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com"],
                cwd=ROOT_DIR,
                check=False,
                capture_output=True,
            )
            subprocess.run(
                ["git", "add", "docs/data/status.json"],
                cwd=ROOT_DIR,
                check=False,
                capture_output=True,
            )
            diff = subprocess.run(
                ["git", "diff", "--cached", "--quiet"],
                cwd=ROOT_DIR,
                check=False,
                capture_output=True,
            )
            if diff.returncode == 0:
                return
            subprocess.run(
                ["git", "commit", "-m", "chore(live): update uploader step"],
                cwd=ROOT_DIR,
                check=False,
                capture_output=True,
            )
            subprocess.run(
                ["git", "push", "origin", f"HEAD:{branch}"],
                cwd=ROOT_DIR,
                check=False,
                capture_output=True,
                timeout=20,
            )
        except Exception:
            pass

    def add_history(self, entry: dict[str, Any]) -> None:
        max_entries = int(self.config.get("max_history_entries", 500))
        self.history.insert(0, entry)
        self.history = self.history[:max_entries]
        write_json_atomic(HISTORY_PATH, self.history)

    def mark_uploaded(self, file_id: str, meta: dict[str, Any]) -> None:
        self.state["uploaded_files"][file_id] = meta
        write_json_atomic(STATE_PATH, self.state)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Drive -> YouTube (Unlisted) Uploader Agent")
    parser.add_argument("--dry-run", action="store_true", help="Do not upload or move files.")
    parser.add_argument("--trigger", default="manual", help="Trigger source (schedule/manual).")
    parser.add_argument(
        "--max-jitter-minutes",
        type=int,
        default=0,
        help="Random sleep before run (0..N minutes) for scheduled runs.",
    )
    parser.add_argument(
        "--channel-filter",
        default="all",
        help="Channel name or id to run, or 'all'.",
    )
    parser.add_argument(
        "--max-per-channel",
        type=int,
        default=1,
        help="Maximum videos to upload per channel in this single run.",
    )
    parser.add_argument(
        "--enforce-window",
        action="store_true",
        help="Skip run if current IST time is outside configured upload window.",
    )
    parser.add_argument(
        "--write-running-only",
        action="store_true",
        help="Only write initial RUNNING status.json and exit (for live tracking commit).",
    )
    parser.add_argument(
        "--live-push",
        action="store_true",
        help="Push status.json to Git after each major upload step for real-time dashboard updates.",
    )
    parser.add_argument(
        "--channel-gap-min",
        type=int,
        default=0,
        help="Minimum random delay (minutes) between consecutive channel uploads.",
    )
    parser.add_argument(
        "--channel-gap-max",
        type=int,
        default=0,
        help="Maximum random delay (minutes) between consecutive channel uploads.",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    config = read_json(CONFIG_PATH, {})
    tz = ZoneInfo(str(config.get("timezone", "Asia/Kolkata")))
    tracker = Tracker(tz, config, args.trigger)

    if args.write_running_only:
        tracker.log("START", f"GitHub Actions run started (trigger: {args.trigger}).")
        tracker.save_status("RUNNING", "Initializing runner & checking schedule window...")
        return 0

    start_h = int(config.get("window_start_hour_ist", 0))
    end_h = int(config.get("window_end_hour_ist", 6))
    current = now_ist(tz)

    # 1. Strict IST time window check (scheduled runs only)
    if args.enforce_window and not (start_h <= current.hour < end_h):
        msg = (
            f"Current time {fmt_ist(current)} is outside upload window "
            f"{start_h:02d}:00–{end_h:02d}:00 IST. Skipping Drive scan."
        )
        tracker.log("WINDOW_CHECK", msg, level="warn")
        tracker.save_status("SKIPPED_OUTSIDE_WINDOW", msg)
        return 0

    # 2. Random jitter delay for natural random timing inside 12 AM - 6 AM IST
    if args.max_jitter_minutes > 0 and not args.dry_run:
        # Never let jitter push us past end_h - 15 min
        deadline = current.replace(hour=end_h, minute=0, second=0, microsecond=0)
        if deadline <= current:
            deadline += timedelta(days=1)
        safe_remaining_sec = max(0, int((deadline - current).total_seconds()) - 900)
        max_sleep_sec = min(args.max_jitter_minutes * 60, safe_remaining_sec)
        if max_sleep_sec > 30:
            sleep_sec = random.randint(0, max_sleep_sec)
            target_time = fmt_ist(current + timedelta(seconds=sleep_sec))
            tracker.log(
                "JITTER_WAIT",
                f"Random delay selected: {sleep_sec // 60}m {sleep_sec % 60}s (will start at {target_time}).",
            )
            tracker.save_status("WAITING_JITTER", f"Waiting random delay until {target_time}")
            time.sleep(sleep_sec)

    # 3. Connect Google Drive
    tracker.log("DRIVE_AUTH", "Connecting to Google Drive API...")
    tracker.save_status("CHECKING_DRIVE", "Connecting to Google Drive...")
    try:
        drive = build_drive_service()
    except Exception as exc:
        err_msg = str(exc)
        tracker.log("DRIVE_AUTH", f"Drive authentication failed: {err_msg}", level="error")
        tracker.save_status("FAILED", "Google Drive authentication failed", last_error=err_msg)
        return 1 if not args.dry_run else 0

    uploaded_ids = set(tracker.state.get("uploaded_files", {}).keys())
    subfolder_name = str(config.get("uploaded_subfolder_name", "Uploaded")).strip() or "Uploaded"
    errors: list[str] = []
    uploads_done = 0

    channels = list(config.get("channels", []))
    if not args.dry_run and len(channels) > 1:
        random.shuffle(channels)
    active_processed = 0
    for ch in channels:
        ch_id = ch["id"]
        ch_name = ch["name"]
        if not ch.get("enabled", False):
            tracker.log("CHANNEL_SKIP", f"{ch_name} is disabled in config/channels.json.")
            continue
        if args.channel_filter != "all" and args.channel_filter not in {ch_id, ch_name}:
            continue

        # Human-like staggered gap between channels (never upload both channels at the same second)
        if (
            active_processed > 0
            and not args.dry_run
            and args.channel_gap_max > 0
        ):
            gap_min_sec = max(0, args.channel_gap_min * 60)
            gap_max_sec = max(gap_min_sec, args.channel_gap_max * 60)
            now_cur = now_ist(tz)
            deadline = now_cur.replace(hour=end_h, minute=0, second=0, microsecond=0)
            if deadline <= now_cur:
                deadline += timedelta(days=1)
            safe_left = max(0, int((deadline - now_cur).total_seconds()) - 600)
            effective_max = min(gap_max_sec, safe_left)
            if effective_max >= 60:
                effective_min = min(gap_min_sec, effective_max)
                gap_sec = random.randint(effective_min, effective_max)
                next_at = fmt_ist(now_cur + timedelta(seconds=gap_sec))
                tracker.log(
                    "HUMAN_GAP",
                    f"⏳ Human-like spacing: {ch_name} के लिए {gap_sec // 60}m {gap_sec % 60}s wait (starts at {next_at})।",
                )
                tracker.save_status(
                    "WAITING_CHANNEL_GAP",
                    f"⏳ Human-like wait before {ch_name} ({gap_sec // 60}m {gap_sec % 60}s → {next_at})",
                    active_channel=ch_name,
                    live_push=args.live_push,
                )
                time.sleep(gap_sec)

        folder_id = ch["drive_folder_id"]
        daily_limit = int(ch.get("daily_limit", 5))
        privacy_status = str(ch.get("privacy_status", config.get("default_privacy_status", "unlisted"))).lower()
        today_str = now_ist(tz).strftime("%Y-%m-%d")
        done_today = count_today_uploads(tracker.history, ch_id, today_str)

        tracker.log("SCAN_DRIVE", f"Scanning Drive folder for {ch_name} ({folder_id})...")
        tracker.save_status("CHECKING_DRIVE", f"Scanning Drive folder for {ch_name}", active_channel=ch_name)

        try:
            pending = list_pending_videos(drive, folder_id, uploaded_ids)
        except Exception as exc:
            err_msg = f"{ch_name}: Drive scan failed - {exc}"
            errors.append(err_msg)
            tracker.channels_status.setdefault(ch_id, {})["last_status"] = "error"
            tracker.channels_status[ch_id]["last_error"] = str(exc)
            tracker.log("SCAN_DRIVE", err_msg, level="error")
            continue

        tracker.channels_status.setdefault(ch_id, {})["pending_count"] = len(pending)
        tracker.log("SCAN_DRIVE", f"{ch_name}: {len(pending)} pending video(s) found | Uploaded today: {done_today}/{daily_limit}.")

        if done_today >= daily_limit:
            tracker.log("LIMIT_REACHED", f"{ch_name}: Daily limit ({daily_limit}) reached for {today_str}.")
            tracker.channels_status[ch_id]["last_status"] = "daily_limit_reached"
            continue

        if not pending:
            tracker.log("ALERT_NO_VIDEO", f"⚠️ ALERT: {ch_name} के Drive folder में कोई video उपलब्ध नहीं है!", level="warn")
            tracker.channels_status[ch_id]["last_status"] = "no_pending_videos"
            tracker.save_status(
                "CHECK_NO_VIDEOS",
                f"⚠️ {ch_name}: Folder में कोई video उपलब्ध नहीं है",
                active_channel=ch_name,
                live_push=args.live_push,
            )
            continue

        remaining_quota = max(0, daily_limit - done_today)
        batch_count = min(args.max_per_channel, remaining_quota, len(pending))
        chosen_files = random.sample(pending, k=batch_count)

        if args.dry_run:
            names = ", ".join(f["name"] for f in chosen_files)
            tracker.log("DRY_RUN", f"{ch_name}: Would upload {batch_count} video(s) as '{privacy_status}': {names}")
            tracker.channels_status[ch_id]["last_status"] = "dry_run_ok"
            continue

        # Connect YouTube only for this channel
        tracker.log("YT_AUTH", f"{ch_name}: YouTube API से connect हो रहा है...")
        try:
            youtube = build_youtube_service(ch["youtube_refresh_token_env"])
            tracker.log("YT_AUTH", f"{ch_name}: YouTube connection ready ✅")
        except Exception as exc:
            err_msg = f"{ch_name}: YouTube auth failed - {exc}"
            errors.append(err_msg)
            tracker.channels_status[ch_id]["last_status"] = "error"
            tracker.channels_status[ch_id]["last_error"] = str(exc)
            tracker.log("YT_AUTH", err_msg, level="error")
            tracker.add_history(
                {
                    "timestamp_iso": iso_ist(now_ist(tz)),
                    "time_ist": fmt_ist(now_ist(tz)),
                    "date_ist": today_str,
                    "channel_id": ch_id,
                    "channel_name": ch_name,
                    "drive_file_id": "",
                    "drive_file_name": "",
                    "title": "",
                    "size_mb": 0,
                    "privacy_status": privacy_status,
                    "youtube_id": "",
                    "youtube_url": "",
                    "moved_to_uploaded": False,
                    "duration_sec": 0,
                    "trigger": args.trigger,
                    "status": "failed",
                    "error": f"YouTube auth failed: {exc}",
                }
            )
            continue

        uploaded_folder_id: str | None = None
        for file_meta in chosen_files:
            file_id = file_meta["id"]
            file_name = file_meta["name"]
            size_bytes = int(file_meta.get("size") or 0)
            size_mb = round(size_bytes / (1024 * 1024), 2) if size_bytes else 0.0
            title = sanitize_title(file_name, bool(config.get("append_shorts_hashtag", True)))
            description = build_description(title, config)
            tags = list(config.get("default_tags", ["shorts", "ranking"]))
            category_id = str(config.get("default_category_id", "22"))
            made_for_kids = bool(config.get("made_for_kids", False))
            t0 = time.monotonic()

            try:
                with tempfile.TemporaryDirectory(prefix="yt_up_") as tmpdir:
                    suffix = Path(file_name).suffix or ".mp4"
                    local_path = Path(tmpdir) / f"video{suffix}"

                    tracker.log("PICK_VIDEO", f"🎲 {ch_name}: Random video चुनी गई → '{file_name}' ({size_mb} MB)")
                    tracker.log("PREPARE_TITLE", f"✍️ Title तैयार हो रहा है → \"{title}\"")
                    tracker.log("PREPARE_DESC", f"📝 Description, tags ({', '.join(tags)}) और privacy='{privacy_status}' सेट किए गए")
                    tracker.log("DOWNLOAD", f"⬇️ Google Drive से '{file_name}' ({size_mb} MB) download शुरू...")
                    tracker.save_status(
                        "DOWNLOADING",
                        f"⬇️ {ch_name}: Downloading '{file_name}' → Title: \"{title}\"",
                        active_channel=ch_name,
                        active_video=file_name,
                        live_push=args.live_push,
                    )
                    download_drive_file(drive, file_id, local_path)
                    tracker.log("DOWNLOAD_DONE", f"✅ Download पूरा हुआ: '{file_name}'")

                    tracker.log("UPLOAD", f"📤 YouTube ({ch_name}) पर '{privacy_status}' upload शुरू...")
                    tracker.save_status(
                        "UPLOADING",
                        f"📤 {ch_name}: YouTube पर '{privacy_status}' upload हो रहा है — \"{title}\"",
                        active_channel=ch_name,
                        active_video=title,
                        live_push=args.live_push,
                    )
                    yt_resp = upload_video_to_youtube(
                        youtube=youtube,
                        video_path=local_path,
                        title=title,
                        description=description,
                        privacy_status=privacy_status,
                        tags=tags,
                        category_id=category_id,
                        made_for_kids=made_for_kids,
                    )

                yt_id = yt_resp.get("id", "")
                yt_url = f"https://www.youtube.com/watch?v={yt_id}" if yt_id else ""
                actual_privacy = yt_resp.get("status", {}).get("privacyStatus", privacy_status)
                tracker.log("UPLOAD_DONE", f"✅ Upload सफल! {yt_url} (privacy: {actual_privacy})")

                # Mark uploaded immediately in state.json to guarantee no duplicates
                finish_dt = now_ist(tz)
                tracker.mark_uploaded(
                    file_id,
                    {
                        "channel_id": ch_id,
                        "channel_name": ch_name,
                        "file_name": file_name,
                        "youtube_id": yt_id,
                        "youtube_url": yt_url,
                        "privacy_status": actual_privacy,
                        "uploaded_at_ist": fmt_ist(finish_dt),
                    },
                )
                uploaded_ids.add(file_id)

                # Move file to 'Uploaded' subfolder inside channel folder
                moved = False
                move_error = ""
                try:
                    tracker.log("MOVE_FILE", f"📁 '{file_name}' को Drive के '{subfolder_name}/' folder में move कर रहा है...")
                    tracker.save_status(
                        "MOVING_FILE",
                        f"📁 Moving '{file_name}' → '{subfolder_name}/'...",
                        active_channel=ch_name,
                        active_video=file_name,
                        live_push=args.live_push,
                    )
                    if uploaded_folder_id is None:
                        uploaded_folder_id = get_or_create_uploaded_folder(drive, folder_id, subfolder_name)
                    move_file_to_folder(drive, file_id, folder_id, uploaded_folder_id)
                    moved = True
                    tracker.channels_status[ch_id]["pending_count"] = max(
                        0, int(tracker.channels_status[ch_id].get("pending_count", 1)) - 1
                    )
                    tracker.log("MOVE_DONE", f"✅ '{file_name}' → '{subfolder_name}/' move हो गई!")
                except Exception as move_exc:
                    move_error = str(move_exc)
                    tracker.log("MOVE_FILE", f"{ch_name}: Move warning (state.json still protects against duplicates): {move_error}", level="warn")

                duration_sec = round(time.monotonic() - t0, 1)
                tracker.add_history(
                    {
                        "timestamp_iso": iso_ist(finish_dt),
                        "time_ist": fmt_ist(finish_dt),
                        "date_ist": finish_dt.strftime("%Y-%m-%d"),
                        "channel_id": ch_id,
                        "channel_name": ch_name,
                        "drive_file_id": file_id,
                        "drive_file_name": file_name,
                        "title": title,
                        "size_mb": size_mb,
                        "privacy_status": actual_privacy,
                        "youtube_id": yt_id,
                        "youtube_url": yt_url,
                        "moved_to_uploaded": moved,
                        "duration_sec": duration_sec,
                        "trigger": args.trigger,
                        "status": "uploaded",
                        "error": f"Move warning: {move_error}" if move_error else "",
                    }
                )
                tracker.channels_status[ch_id].update(
                    {
                        "last_video_title": title,
                        "last_youtube_url": yt_url,
                        "last_uploaded_at_ist": fmt_ist(finish_dt),
                        "last_status": "uploaded",
                        "last_error": "",
                    }
                )
                uploads_done += 1
                active_processed += 1

            except Exception as exc:
                err_msg = f"{ch_name}: Failed uploading '{file_name}' - {exc}"
                errors.append(err_msg)
                fail_dt = now_ist(tz)
                tracker.log("UPLOAD_ERROR", err_msg, level="error")
                tracker.channels_status[ch_id]["last_status"] = "error"
                tracker.channels_status[ch_id]["last_error"] = str(exc)
                tracker.add_history(
                    {
                        "timestamp_iso": iso_ist(fail_dt),
                        "time_ist": fmt_ist(fail_dt),
                        "date_ist": fail_dt.strftime("%Y-%m-%d"),
                        "channel_id": ch_id,
                        "channel_name": ch_name,
                        "drive_file_id": file_id,
                        "drive_file_name": file_name,
                        "title": title,
                        "size_mb": size_mb,
                        "privacy_status": privacy_status,
                        "youtube_id": "",
                        "youtube_url": "",
                        "moved_to_uploaded": False,
                        "duration_sec": round(time.monotonic() - t0, 1),
                        "trigger": args.trigger,
                        "status": "failed",
                        "error": str(exc),
                    }
                )

    if errors and uploads_done > 0:
        tracker.save_status(
            "PARTIAL_ERROR",
            f"Completed {uploads_done} upload(s) with {len(errors)} error(s).",
            last_error=" | ".join(errors),
        )
        return 1
    if errors:
        tracker.save_status(
            "FAILED",
            f"Run finished with {len(errors)} error(s).",
            last_error=" | ".join(errors),
        )
        return 1

    final_state = "DRY_RUN_OK" if args.dry_run else "COMPLETED"
    final_msg = (
        f"Dry run complete — Drive scan OK."
        if args.dry_run
        else f"Run complete — {uploads_done} video(s) uploaded as unlisted."
    )
    tracker.log("DONE", final_msg)
    tracker.save_status(final_state, final_msg)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
