#!/usr/bin/env bash
set -euo pipefail

# One-command setup & deploy script for GitHub + GitHub Pages + optional Hugging Face Space
REPO_NAME="${1:-ranking-shorts-studio}"

if ! gh auth status >/dev/null 2>&1; then
  echo "Please login to GitHub CLI first:"
  echo "  gh auth login"
  exit 1
fi

GH_USER="$(gh api user --jq .login)"

if ! gh repo view "$GH_USER/$REPO_NAME" >/dev/null 2>&1; then
  gh repo create "$GH_USER/$REPO_NAME" --public --source=. --remote=origin --push
else
  git remote remove origin 2>/dev/null || true
  git remote add origin "https://github.com/$GH_USER/$REPO_NAME.git"
  git push -u origin main
fi

# Enable GitHub Pages from GitHub Actions workflow
gh api --method POST "repos/$GH_USER/$REPO_NAME/pages" -f build_type=workflow 2>/dev/null || \
gh api --method PUT "repos/$GH_USER/$REPO_NAME/pages" -f build_type=workflow

# Trigger Pages deployment workflow
gh workflow run deploy-pages.yml --repo "$GH_USER/$REPO_NAME" || true

echo ""
echo "=========================================="
echo "GitHub Repo:  https://github.com/$GH_USER/$REPO_NAME"
echo "Web App URL:  https://$GH_USER.github.io/$REPO_NAME/"
echo "=========================================="
