"""YouTube Data API v3 multi-channel upload helper (always saves videos as Unlisted)."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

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
    channel_name: str = ""


def _norm_channel(name: str) -> str:
    return (name or "").strip().lstrip("@").lower()


def _base_oauth_client() -> tuple[str, str]:
    client_id = (
        os.getenv("YOUTUBE_CLIENT_ID", "").strip()
        or os.getenv("GDRIVE_CLIENT_ID", "").strip()
    )
    client_secret = (
        os.getenv("YOUTUBE_CLIENT_SECRET", "").strip()
        or os.getenv("GDRIVE_CLIENT_SECRET", "").strip()
    )
    return client_id, client_secret


def _load_channel_entries() -> list[dict[str, str]]:
    """Collect configured YouTube channel credentials from env vars (supports 3+ channels)."""
    base_id, base_secret = _base_oauth_client()
    entries: list[dict[str, str]] = []

    raw_json = os.getenv("YOUTUBE_CHANNELS_JSON", "").strip()
    if raw_json:
        try:
            parsed = json.loads(raw_json)
            if isinstance(parsed, dict):
                for ch_name, val in parsed.items():
                    if isinstance(val, str) and val.strip():
                        entries.append({
                            "name": str(ch_name).strip(),
                            "client_id": base_id,
                            "client_secret": base_secret,
                            "refresh_token": val.strip(),
                        })
                    elif isinstance(val, dict) and str(val.get("refresh_token", "")).strip():
                        entries.append({
                            "name": str(ch_name).strip(),
                            "client_id": str(val.get("client_id") or base_id).strip(),
                            "client_secret": str(val.get("client_secret") or base_secret).strip(),
                            "refresh_token": str(val["refresh_token"]).strip(),
                        })
        except Exception as exc:
            print(f"[youtube_io] Invalid YOUTUBE_CHANNELS_JSON: {exc}")

    # Support numbered channel env vars: YOUTUBE_CHANNEL_1_NAME / YOUTUBE_CHANNEL_1_TOKEN ... up to 10
    for idx in range(1, 11):
        tok = os.getenv(f"YOUTUBE_CHANNEL_{idx}_TOKEN", "").strip()
        if not tok:
            continue
        ch_name = os.getenv(f"YOUTUBE_CHANNEL_{idx}_NAME", "").strip() or f"Channel {idx}"
        cid = os.getenv(f"YOUTUBE_CHANNEL_{idx}_CLIENT_ID", "").strip() or base_id
        csec = os.getenv(f"YOUTUBE_CHANNEL_{idx}_CLIENT_SECRET", "").strip() or base_secret
        entries.append({
            "name": ch_name,
            "client_id": cid,
            "client_secret": csec,
            "refresh_token": tok,
        })

    # Fallback single-channel token
    default_tok = os.getenv("YOUTUBE_REFRESH_TOKEN", "").strip()
    if default_tok:
        default_name = os.getenv("YOUTUBE_CHANNEL_NAME", "").strip() or "Default Channel"
        entries.append({
            "name": default_name,
            "client_id": base_id,
            "client_secret": base_secret,
            "refresh_token": default_tok,
        })

    return [e for e in entries if e["client_id"] and e["client_secret"] and e["refresh_token"]]


def list_configured_youtube_channels() -> list[str]:
    """Return display names of all configured YouTube channels."""
    seen: set[str] = set()
    names: list[str] = []
    for entry in _load_channel_entries():
        norm = _norm_channel(entry["name"])
        if norm not in seen:
            seen.add(norm)
            names.append(entry["name"])
    return names


def resolve_youtube_credentials(channel_name: str = "") -> tuple[str, str, str, str]:
    """Resolve (client_id, client_secret, refresh_token, matched_channel_name) for a channel."""
    entries = _load_channel_entries()
    if not entries:
        return "", "", "", ""

    target = _norm_channel(channel_name)
    if target:
        for entry in entries:
            if _norm_channel(entry["name"]) == target:
                return (
                    entry["client_id"],
                    entry["client_secret"],
                    entry["refresh_token"],
                    entry["name"],
                )
        for entry in entries:
            norm_e = _norm_channel(entry["name"])
            if norm_e and (target in norm_e or norm_e in target):
                return (
                    entry["client_id"],
                    entry["client_secret"],
                    entry["refresh_token"],
                    entry["name"],
                )

    first = entries[0]
    return first["client_id"], first["client_secret"], first["refresh_token"], first["name"]


def is_youtube_configured(channel_name: str = "") -> bool:
    """Return True if YouTube OAuth2 credentials are present for the target/default channel."""
    cid, csec, rtok, _ = resolve_youtube_credentials(channel_name)
    return bool(cid and csec and rtok)


def get_youtube_service(channel_name: str = ""):
    """Build an authenticated YouTube Data API v3 service for the target channel."""
    client_id, client_secret, refresh_token, matched_name = resolve_youtube_credentials(channel_name)
    if not (client_id and client_secret and refresh_token):
        return None, ""

    creds = Credentials(
        token=None,
        refresh_token=refresh_token,
        token_uri="https://oauth2.googleapis.com/token",
        client_id=client_id,
        client_secret=client_secret,
        scopes=SCOPES,
    )
    creds.refresh(Request())
    return build("youtube", "v3", credentials=creds, cache_discovery=False), matched_name


def _normalize_youtube_title(title: str, fallback: str = "Ranking Short") -> str:
    clean = " ".join((title or "").split()).strip()
    if not clean:
        clean = fallback
    return clean[:100]


def build_youtube_metadata(
    topic_title: str,
    clips: list[Any],
    watermark: str = "",
    custom_title: str = "",
    custom_description: str = "",
) -> tuple[str, str]:
    """Generate clean YouTube Shorts title and description from topic + 5->1 ranking."""
    base_title = " ".join((custom_title or topic_title or "Ranking Shorts").split()).strip()
    if "#shorts" not in base_title.lower():
        candidate = f"{base_title} #shorts"
        yt_title = candidate if len(candidate) <= 100 else base_title[:100]
    else:
        yt_title = base_title[:100]

    if custom_description and custom_description.strip():
        yt_desc = custom_description.strip()[:5000]
    else:
        rank_lines: list[str] = []
        for c in clips or []:
            rank = c.get("rank") if isinstance(c, dict) else getattr(c, "rank", "")
            label = c.get("label") if isinstance(c, dict) else getattr(c, "label", "")
            if rank and label:
                rank_lines.append(f"#{rank} {label}")

        desc_parts = [base_title]
        if rank_lines:
            desc_parts.append("")
            desc_parts.append("Top 5→1 Ranking:")
            desc_parts.extend(rank_lines)
        if watermark and watermark.strip():
            desc_parts.append("")
            desc_parts.append(f"Channel: {watermark.strip()}")
        desc_parts.append("")
        desc_parts.append("#shorts #ranking #top5 #viral")
        yt_desc = "\n".join(desc_parts)[:5000]

    return yt_title, yt_desc


def upload_video_to_youtube(
    file_path: Path,
    title: str = "",
    description: str = "",
    tags: list[str] | None = None,
    category_id: str = "24",
    channel_name: str = "",
    progress_callback: Callable[[float, str], None] | None = None,
) -> YouTubeUploadResult:
    """Upload rendered MP4 to the specified YouTube channel strictly as Unlisted."""
    service, matched_channel = get_youtube_service(channel_name)
    if service is None:
        raise RuntimeError(
            "YouTube upload credentials are missing. Configure YOUTUBE_CHANNELS_JSON or "
            "YOUTUBE_CHANNEL_1_TOKEN..3_TOKEN / YOUTUBE_REFRESH_TOKEN."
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
            progress_callback(pct, f"YouTube ({matched_channel}) Unlisted अपलोड: {int(pct * 100)}%")

    video_id = response["id"]
    return YouTubeUploadResult(
        video_id=video_id,
        title=safe_title,
        privacy_status="unlisted",
        watch_url=f"https://youtu.be/{video_id}",
        studio_url=f"https://studio.youtube.com/video/{video_id}/edit",
        channel_name=matched_channel or channel_name,
    )
