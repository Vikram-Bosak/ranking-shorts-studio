"""One-time helper to generate a permanent YouTube OAuth refresh token.

Run this script ONCE per YouTube channel on your local PC (browser login).
It uses your existing Google Cloud OAuth Desktop Client ID & Client Secret
(same project: ranking-shorts-studio-518518) with YouTube scopes ONLY.

Usage:
    set GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
    set GOOGLE_CLIENT_SECRET=your-client-secret
    python scripts/get_youtube_token.py

Or pass a downloaded OAuth JSON file:
    python scripts/get_youtube_token.py --client-file client_secret.json
"""

from __future__ import annotations

import argparse
import os
import sys

from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build

YOUTUBE_SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.readonly",
]


def load_client_config(client_file: str | None) -> dict:
    if client_file:
        import json
        from pathlib import Path

        data = json.loads(Path(client_file).read_text(encoding="utf-8"))
        if "installed" in data or "web" in data:
            return data
        raise ValueError("Client JSON must contain 'installed' or 'web' key.")

    client_id = (
        os.getenv("YOUTUBE_CLIENT_ID")
        or os.getenv("GOOGLE_CLIENT_ID")
        or os.getenv("GDRIVE_CLIENT_ID")
        or ""
    )
    client_secret = (
        os.getenv("YOUTUBE_CLIENT_SECRET")
        or os.getenv("GOOGLE_CLIENT_SECRET")
        or os.getenv("GDRIVE_CLIENT_SECRET")
        or ""
    )

    if not client_id.strip():
        client_id = input("Enter Google OAuth Client ID: ").strip()
    if not client_secret.strip():
        client_secret = input("Enter Google OAuth Client Secret: ").strip()

    if not client_id or not client_secret:
        raise ValueError("Both Client ID and Client Secret are required.")

    return {
        "installed": {
            "client_id": client_id.strip(),
            "client_secret": client_secret.strip(),
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
            "redirect_uris": ["http://localhost"],
        }
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Get YouTube OAuth refresh token for 1 channel.")
    parser.add_argument("--client-file", help="Path to OAuth client JSON file (optional).")
    parser.add_argument(
        "--port",
        type=int,
        default=0,
        help="Local callback port (0 = random free port).",
    )
    args = parser.parse_args()

    try:
        config = load_client_config(args.client_file)
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    print("\nOpening browser for Google sign-in...")
    print("IMPORTANT: Select the exact YouTube channel (Brand Account) you want to connect!\n")

    flow = InstalledAppFlow.from_client_config(config, scopes=YOUTUBE_SCOPES)
    creds = flow.run_local_server(
        port=args.port,
        access_type="offline",
        prompt="consent select_account",
    )

    if not creds.refresh_token:
        print(
            "ERROR: No refresh_token returned. Revoke old access at "
            "https://myaccount.google.com/permissions and try again.",
            file=sys.stderr,
        )
        return 1

    # Confirm which exact channel was authorized
    channel_label = "(could not fetch channel info)"
    channel_id = ""
    try:
        yt = build("youtube", "v3", credentials=creds, cache_discovery=False)
        resp = yt.channels().list(part="snippet", mine=True).execute()
        items = resp.get("items", [])
        if items:
            snippet = items[0].get("snippet", {})
            channel_id = items[0].get("id", "")
            title = snippet.get("title", "")
            custom_url = snippet.get("customUrl", "")
            channel_label = f"{title} ({custom_url}) [ID: {channel_id}]"
    except Exception as exc:
        channel_label = f"(channel lookup warning: {exc})"

    print("=" * 72)
    print(f"AUTHORIZED CHANNEL : {channel_label}")
    print("=" * 72)
    print("Save this refresh_token in GitHub Repo -> Settings -> Secrets -> Actions:")
    print("  • For @TheRank_Pulse       -> YT_REFRESH_TOKEN_THERANK_PULSE")
    print("  • For @ViralVibeShorts-f4d -> YT_REFRESH_TOKEN_VIRALVIBESHORTS")
    print("  • For @Channel3            -> YT_REFRESH_TOKEN_CHANNEL3")
    print("-" * 72)
    print("REFRESH TOKEN (keep private, NEVER commit to Git):")
    print(creds.refresh_token)
    print("=" * 72)
    print("\nTip: Run this script again to authorize your second YouTube channel.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
