"""One-time helper to generate YOUTUBE_REFRESH_TOKEN for Unlisted YouTube uploads."""

from __future__ import annotations

import argparse
from google_auth_oauthlib.flow import InstalledAppFlow

SCOPES = ["https://www.googleapis.com/auth/youtube.upload"]


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate OAuth2 Refresh Token for YouTube Unlisted Uploads"
    )
    parser.add_argument(
        "--client-secrets",
        required=True,
        help="Path to downloaded Google Cloud OAuth Desktop client_secret_*.json",
    )
    args = parser.parse_args()

    flow = InstalledAppFlow.from_client_secrets_file(args.client_secrets, SCOPES)
    creds = flow.run_local_server(port=0, access_type="offline", prompt="consent")

    print("\n=== Add these to GitHub Repository Secrets (or HF Space Secrets) ===")
    print(f"YOUTUBE_CLIENT_ID     = {creds.client_id}")
    print(f"YOUTUBE_CLIENT_SECRET = {creds.client_secret}")
    print(f"YOUTUBE_REFRESH_TOKEN = {creds.refresh_token}")


if __name__ == "__main__":
    main()
