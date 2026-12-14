"""One-time helper to generate GDRIVE_REFRESH_TOKEN for personal Google Drive uploads."""

from __future__ import annotations

import argparse
from google_auth_oauthlib.flow import InstalledAppFlow

SCOPES = ["https://www.googleapis.com/auth/drive"]


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate OAuth2 Refresh Token for Google Drive")
    parser.add_argument(
        "--client-secrets",
        required=True,
        help="Path to downloaded Google Cloud OAuth Desktop client_secret_*.json",
    )
    args = parser.parse_args()

    flow = InstalledAppFlow.from_client_secrets_file(args.client_secrets, SCOPES)
    creds = flow.run_local_server(port=0, access_type="offline", prompt="consent")

    print("\n=== Add these to GitHub Repository Secrets ===")
    print(f"GDRIVE_CLIENT_ID     = {creds.client_id}")
    print(f"GDRIVE_CLIENT_SECRET = {creds.client_secret}")
    print(f"GDRIVE_REFRESH_TOKEN = {creds.refresh_token}")


if __name__ == "__main__":
    main()
