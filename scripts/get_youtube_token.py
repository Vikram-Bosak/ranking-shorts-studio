"""One-time helper to generate OAuth2 Refresh Tokens for 1 or more YouTube channels (Unlisted uploads)."""

from __future__ import annotations

import argparse
import json
from google_auth_oauthlib.flow import InstalledAppFlow

SCOPES = ["https://www.googleapis.com/auth/youtube.upload"]


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate OAuth2 Refresh Token for YouTube Unlisted Uploads (Multi-Channel)"
    )
    parser.add_argument(
        "--client-secrets",
        required=True,
        help="Path to downloaded Google Cloud OAuth Desktop client_secret_*.json",
    )
    parser.add_argument(
        "--channel-name",
        default="@TheRank_Pulse",
        help="Channel handle/name you are signing into (e.g. @TheRank_Pulse, @Channel2, @Channel3)",
    )
    parser.add_argument(
        "--slot",
        type=int,
        default=1,
        choices=[1, 2, 3],
        help="Channel slot number (1, 2, or 3) for GitHub Secrets",
    )
    args = parser.parse_args()

    print(f"\n👉 Browser खुलने पर कृपया अपने Google Email से Sign in करें और '{args.channel_name}' चैनल चुनें (एक ही Email से तीनों चैनल बारी-बारी --slot 1, 2, 3 में लिंक हो जाते हैं)...")
    flow = InstalledAppFlow.from_client_secrets_file(args.client_secrets, SCOPES)
    creds = flow.run_local_server(port=0, access_type="offline", prompt="consent")

    print("\n=== Add these to GitHub Repository Secrets (or HF Space Secrets) ===")
    print(f"YOUTUBE_CLIENT_ID           = {creds.client_id}")
    print(f"YOUTUBE_CLIENT_SECRET       = {creds.client_secret}")
    print(f"YOUTUBE_CHANNEL_{args.slot}_NAME  = {args.channel_name}")
    print(f"YOUTUBE_CHANNEL_{args.slot}_TOKEN = {creds.refresh_token}")
    print("\n--- OR combine all 3 channels into YOUTUBE_CHANNELS_JSON ---")
    print(json.dumps({args.channel_name: creds.refresh_token}, indent=2))


if __name__ == "__main__":
    main()
