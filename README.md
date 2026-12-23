---
title: Ranking Shorts Studio
emoji: 🎬
colorFrom: yellow
colorTo: red
sdk: docker
app_port: 7860
---

# Ranking Shorts Studio (Python Background App + Auto-Ranker)

Automated 9:16 Ranking Shorts Python Web App (`1080×1920`, `60 fps`):
- **Paste 1 Google Drive Folder Link** containing 5 videos.
- Python backend (`FastAPI` + background worker queue) **automatically selects, downloads, ranks (`5 → 1`), and cuts the starting 5–6 second hooks**.
- Applies the ranking layout: top header banner (first `5–6s` only), permanent `1.–5.` orange/white numbers, active dark pill + color emoji, flash transitions, and `-18 LUFS` audio normalization.
- Plays & downloads the output right in the dashboard **and** uploads it to your connected **Output Google Drive Folder**.

---

## Free Cloud Hosting Setup (Recommended: Hugging Face Spaces — 100% Free, 16 GB RAM, 2 vCPU)

Video rendering (`1080×1920` FFmpeg) needs ~2+ GB RAM, so **Hugging Face Spaces (Docker SDK)** is the best completely free platform (no credit card required, 16 GB RAM, 50 GB disk).

### Option A: Auto-Deploy from GitHub → Hugging Face Spaces
1. Push this repository to GitHub (`main` branch).
2. Create a free Space on [huggingface.co/new-space](https://huggingface.co/new-space):
   - **Space SDK:** `Docker` (Blank)
3. In your **GitHub Repo → Settings → Secrets and variables → Actions**:
   - **Variables:** `HF_SPACE_REPO` = `<hf-username>/<space-name>`
   - **Secrets:** `HF_TOKEN` = `<your Hugging Face Write Access Token>`
4. Every push to GitHub automatically deploys the live Python app to `https://<hf-username>-<space-name>.hf.space`!

### Option B: Connect Output Google Drive Folder in the Hosted App
In your Hugging Face Space → **Settings → Variables and secrets**, add:
- `GDRIVE_OUTPUT_FOLDER_ID` = `<your output Google Drive folder ID>`
- `GDRIVE_CLIENT_ID` = `<from scripts/get_drive_token.py>`
- `GDRIVE_CLIENT_SECRET` = `<from scripts/get_drive_token.py>`
- `GDRIVE_REFRESH_TOKEN` = `<from scripts/get_drive_token.py>`

### Studio: 3 Channel-wise Google Drive Folders (no YouTube upload code)
The Studio UI (`docs/`) shows **3 separate Google Drive folders named after your 3 channels**.
- Click **✏️ Edit 3 Folders** and paste each channel's Google Drive folder link + name.
- Click any folder card to open that Drive folder directly and pick its video for manual YouTube upload.
- Select **✓ Target** on the folder where the rendered MP4 should be auto-saved.

For auto-save from GitHub Actions, add these **GitHub Repo → Settings → Secrets and variables → Actions** secrets
(generated once with `python3 scripts/get_drive_token.py --client-secrets client_secret_*.json`):
- `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET`, `GDRIVE_REFRESH_TOKEN`
- `GDRIVE_SERVICE_ACCOUNT_JSON` (alternative to OAuth refresh token)
- `GDRIVE_OUTPUT_FOLDER_ID` (fallback folder)

---

## Run Locally
```bash
pip install -r requirements.txt
PYTHONPATH=src uvicorn app:app --host 0.0.0.0 --port 7860
# Open http://localhost:7860
```
