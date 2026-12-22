"""YouTube Data API v3 upload helper (always saves videos as Unlisted)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload

YOUTUBE_UPLOAD_SCOPE = "https://www.googleapis.com/auth/youtube.upload"
SCOPES = [YOUTUBE_UPLOAD_SCOPE]


@dataclass(frozen=True)
class YouTubeUploadResult:
    video_id: str
    title: str
    privacy_status: str
    watch_url: str
    studio_url: str


def _resolve_youtube_oauth_env() -> tuple[str, str, str]:
    client_id = (
        os.getenv("YOUTUBE_CLIENT_ID", "").strip()
        or os.getenv("GDRIVE_CLIENT_ID", "").strip()
    )
    client_secret = (
        os.getenv("YOUTUBE_CLIENT_SECRET", "").strip()
        or os.getenv("GDRIVE_CLIENT_SECRET", "").strip()
    )
    refresh_token = os.getenv("YOUTUBE_REFRESH_TOKEN", "").strip()
    return client_id, client_secret, refresh_token


def is_youtube_configured() -> bool:
    """Return True if YouTube OAuth2 credentials are present in environment."""
    client_id, client_secret, refresh_token = _resolve_youtube_oauth_env()
    return bool(client_id and client_secret and refresh_token)


def get_youtube_service():
    """Build an authenticated YouTube Data API v3 service if credentials exist in env."""
    client_id, client_secret, refresh_token = _resolve_youtube_oauth_env()
    if not (client_id and client_secret and refresh_token):
        return None

    creds = Credentials(
        token=None,
        refresh_token=refresh_token,
        token_uri="https://oauth2.googleapis.com/token",
        client_id=client_id,
        client_secret=client_secret,
        scopes=SCOPES,
    )
    creds.refresh(Request())
    return build("youtube", "v3", credentials=creds, cache_discovery=False)


def _normalize_youtube_title(title: str, fallback: str = "Ranking Short") -> str:
    clean = " ".join((title or "").split()).strip()
    if not clean:
        clean = fallback
    # YouTube titles have a 100-character limit
    return clean[:100]


def upload_video_to_youtube(
    file_path: Path,
    title: str = "",
    description: str = "",
    tags: list[str] | None = None,
    category_id: str = "24",
    progress_callback: Callable[[float, str], None] | None = None,
) -> YouTubeUploadResult:
    """Upload rendered MP4 to YouTube strictly as Unlisted (never public)."""
    service = get_youtube_service()
    if service is None:
        raise RuntimeError(
            "YouTube upload credentials are missing. Configure YOUTUBE_CLIENT_ID, "
            "YOUTUBE_CLIENT_SECRET, and YOUTUBE_REFRESH_TOKEN."
        )

    if not file_path.exists():
        raise FileNotFoundError(f"Video file not found for YouTube upload: {file_path}")

    safe_title = _normalize_youtube_title(title, fallback=file_path.stem.replace("_", " "))
    safe_desc = (description or "Created with Ranking Shorts Studio").strip()[:5000]
    safe_tags = [t.strip() for t in (tags or ["shorts", "ranking"]) if t and t.strip()][:30]

    body = {
        "snippet": {
            "title": safe_title,
            "description": safe_desc,
            "tags": safe_tags,
            "categoryId": category_id,
        },
        "status": {
            # Enforce unlisted so videos are never published publicly by accident
            "privacyStatus": "unlisted",
            "selfDeclaredMadeForKids": False,
        },
    }

    media = MediaFileUpload(
        str(file_path),
        mimetype="video/mp4",
        chunksize=4 * 1024 * 1024,
        resumable=True,
    )
    request = service.videos().insert(
        part="snippet,status",
        body=body,
        media_body=media,
    )

    response = None
    while response is None:
        status, response = request.next_chunk()
        if status and progress_callback:
            pct = float(status.progress())
            progress_callback(pct, f"YouTube Unlisted अपलोड: {int(pct * 100)}%")

    video_id = response["id"]
    return YouTubeUploadResult(
        video_id=video_id,
        title=safe_title,
        privacy_status="unlisted",
        watch_url=f"https://youtu.be/{video_id}",
        studio_url=f"https://studio.youtube.com/video/{video_id}/edit",
    )
