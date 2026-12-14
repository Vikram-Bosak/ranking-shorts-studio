"""Google Drive folder download (input) & output folder upload helpers."""

from __future__ import annotations

import html
import io
import json
import os
import re
import urllib.request
from dataclasses import dataclass
from pathlib import Path

import gdown
from google.auth.transport.requests import Request
from google.oauth2 import service_account
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload, MediaIoBaseDownload

VIDEO_EXTENSIONS = {".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi"}
SCOPES = ["https://www.googleapis.com/auth/drive"]


@dataclass(frozen=True)
class DriveUploadResult:
    file_id: str
    name: str
    web_view_link: str
    web_content_link: str


def extract_folder_id(url_or_id: str) -> str:
    """Extract a Google Drive folder ID from a share URL or raw ID."""
    raw = url_or_id.strip()
    if not raw:
        raise ValueError("Google Drive folder URL or ID cannot be empty.")

    patterns = [
        r"/folders/([a-zA-Z0-9_-]{10,})",
        r"[?&]id=([a-zA-Z0-9_-]{10,})",
        r"^([a-zA-Z0-9_-]{20,})$",
    ]
    for pat in patterns:
        match = re.search(pat, raw)
        if match:
            return match.group(1)
    raise ValueError(f"Could not extract Google Drive folder ID from: {url_or_id}")


def _natural_sort_key(path: Path) -> list[int | str]:
    parts = re.split(r"(\d+)", path.name.lower())
    return [int(p) if p.isdigit() else p for p in parts]


def get_drive_service():
    """Build an authenticated Google Drive v3 service if credentials exist in env."""
    client_id = os.getenv("GDRIVE_CLIENT_ID", "").strip()
    client_secret = os.getenv("GDRIVE_CLIENT_SECRET", "").strip()
    refresh_token = os.getenv("GDRIVE_REFRESH_TOKEN", "").strip()

    if client_id and client_secret and refresh_token:
        creds = Credentials(
            token=None,
            refresh_token=refresh_token,
            token_uri="https://oauth2.googleapis.com/token",
            client_id=client_id,
            client_secret=client_secret,
            scopes=SCOPES,
        )
        creds.refresh(Request())
        return build("drive", "v3", credentials=creds, cache_discovery=False)

    sa_json = os.getenv("GDRIVE_SERVICE_ACCOUNT_JSON", "").strip()
    if sa_json:
        info = json.loads(sa_json) if sa_json.startswith("{") else json.loads(Path(sa_json).read_text())
        creds = service_account.Credentials.from_service_account_info(info, scopes=SCOPES)
        return build("drive", "v3", credentials=creds, cache_discovery=False)

    return None


def _download_via_drive_api(service, folder_id: str, dest_dir: Path) -> list[Path]:
    query = f"'{folder_id}' in parents and trashed = false"
    results = (
        service.files()
        .list(
            q=query,
            fields="files(id, name, mimeType)",
            pageSize=50,
            supportsAllDrives=True,
            includeItemsFromAllDrives=True,
        )
        .execute()
    )
    items = results.get("files", [])
    video_items = [
        item
        for item in items
        if (
            item.get("mimeType", "").startswith("video/")
            or Path(item["name"]).suffix.lower() in VIDEO_EXTENSIONS
        )
    ]
    video_items.sort(key=lambda x: _natural_sort_key(Path(x["name"])))

    downloaded: list[Path] = []
    for item in video_items[:5]:
        out_file = dest_dir / item["name"]
        request = service.files().get_media(fileId=item["id"], supportsAllDrives=True)
        with io.FileIO(out_file, "wb") as fh:
            downloader = MediaIoBaseDownload(fh, request)
            done = False
            while not done:
                _, done = downloader.next_chunk()
        downloaded.append(out_file)
    return downloaded


def get_drive_folder_title(folder_url_or_id: str) -> str | None:
    """Fetch the Google Drive folder name via Drive API or public folder HTML."""
    folder_id = extract_folder_id(folder_url_or_id)
    service = get_drive_service()
    if service is not None:
        try:
            meta = (
                service.files()
                .get(fileId=folder_id, fields="name", supportsAllDrives=True)
                .execute()
            )
            name = str(meta.get("name", "")).strip()
            if name:
                return name
        except Exception as exc:
            print(f"[drive_io] Drive API folder title lookup fallback: {exc}")

    try:
        url = f"https://drive.google.com/drive/folders/{folder_id}"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        body = urllib.request.urlopen(req, timeout=15).read().decode("utf-8", errors="ignore")
        match = re.search(r"<title>(.*?)</title>", body, re.S | re.I)
        if match:
            raw = html.unescape(match.group(1)).strip()
            raw = re.sub(r"\s*-\s*Google Drive\s*$", "", raw, flags=re.I).strip()
            if raw and raw.lower() != "google drive":
                return raw
    except Exception as exc:
        print(f"[drive_io] Public folder title lookup failed: {exc}")
    return None


def download_folder_videos(folder_url_or_id: str, dest_dir: Path) -> list[Path]:
    """Download up to 5 video files from a Google Drive folder."""
    folder_id = extract_folder_id(folder_url_or_id)
    dest_dir.mkdir(parents=True, exist_ok=True)

    service = get_drive_service()
    if service is not None:
        try:
            files = _download_via_drive_api(service, folder_id, dest_dir)
            if len(files) >= 5:
                return files[:5]
        except Exception as exc:
            print(f"[drive_io] Drive API folder download fallback to gdown: {exc}")

    # Public folder download via gdown
    folder_url = f"https://drive.google.com/drive/folders/{folder_id}"
    gdown.download_folder(
        url=folder_url,
        output=str(dest_dir),
        quiet=False,
        use_cookies=False,
        resume=True,
    )

    videos = [
        p
        for p in dest_dir.rglob("*")
        if p.is_file() and p.suffix.lower() in VIDEO_EXTENSIONS
    ]
    videos.sort(key=_natural_sort_key)
    if len(videos) < 5:
        raise RuntimeError(
            f"Expected 5 video files in Google Drive folder {folder_id}, found {len(videos)}: "
            f"{[v.name for v in videos]}"
        )
    return videos[:5]


def upload_video_to_drive(
    file_path: Path,
    output_folder_url_or_id: str,
    make_public: bool = True,
) -> DriveUploadResult:
    """Upload rendered MP4 to the target Google Drive folder."""
    service = get_drive_service()
    if service is None:
        raise RuntimeError(
            "Google Drive upload credentials are missing. Configure either "
            "(GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET, GDRIVE_REFRESH_TOKEN) "
            "or GDRIVE_SERVICE_ACCOUNT_JSON in GitHub Secrets."
        )

    folder_id = extract_folder_id(output_folder_url_or_id)
    file_metadata = {
        "name": file_path.name,
        "parents": [folder_id],
    }
    media = MediaFileUpload(str(file_path), mimetype="video/mp4", resumable=True)
    uploaded = (
        service.files()
        .create(
            body=file_metadata,
            media_body=media,
            fields="id, name, webViewLink, webContentLink",
            supportsAllDrives=True,
        )
        .execute()
    )
    file_id = uploaded["id"]

    if make_public:
        try:
            service.permissions().create(
                fileId=file_id,
                body={"type": "anyone", "role": "reader"},
                supportsAllDrives=True,
            ).execute()
            uploaded = (
                service.files()
                .get(
                    fileId=file_id,
                    fields="id, name, webViewLink, webContentLink",
                    supportsAllDrives=True,
                )
                .execute()
            )
        except Exception as exc:
            print(f"[drive_io] Note: could not set public viewer permission: {exc}")

    return DriveUploadResult(
        file_id=file_id,
        name=uploaded.get("name", file_path.name),
        web_view_link=uploaded.get(
            "webViewLink", f"https://drive.google.com/file/d/{file_id}/view"
        ),
        web_content_link=uploaded.get(
            "webContentLink", f"https://drive.google.com/uc?id={file_id}&export=download"
        ),
    )
