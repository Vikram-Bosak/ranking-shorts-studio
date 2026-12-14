"""Automatic folder-title extraction, filename cleaning, and 5->1 ranking."""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from video_engine import ClipSpec, probe_video

TOPIC_RULES: list[tuple[tuple[str, ...], tuple[str, str, str]]] = [
    (
        ("construction", "demolition", "building", "concrete", "excavator", "crane"),
        ("RANKING", "CONSTRUCTION", "CRAZY MOMENTS"),
    ),
    (
        ("dog", "cat", "pet", "puppy", "kitten", "medicine", "animal"),
        ("RANKING", "PETS", "FUNNIEST MOMENTS"),
    ),
    (
        ("car", "bike", "drift", "crash", "traffic", "road", "truck"),
        ("RANKING", "DRIVING", "CRAZY MOMENTS"),
    ),
    (
        ("fail", "gone_wrong", "prank", "funny", "meme", "haha"),
        ("RANKING", "VIRAL", "FUNNIEST FAILS"),
    ),
    (
        ("satisfying", "oddlysatisfying", "teardown", "satisfying"),
        ("RANKING", "SATISFYING", "TOP MOMENTS"),
    ),
]

SPAM_TAGS = {
    "funny",
    "funnyvideo",
    "funnyvideos",
    "funnytikto",
    "funnytiktok",
    "fyp",
    "foryou",
    "foryoupage",
    "viral",
    "viralvideo",
    "viralvideos",
    "tiktok",
    "tikto",
    "ti",
    "usa",
    "haha",
    "fail",
    "fails",
    "teardown",
    "satisfying",
    "oddlysatisfying",
    "oddlysa",
    "shorts",
    "reels",
    "trending",
    "explore",
    "comedy",
    "meme",
    "memes",
}

RANK_EMOJIS = {
    5: "😱",
    4: "😬",
    3: "💥",
    2: "🔥",
    1: "👑",
}


@dataclass(frozen=True)
class AutoPlan:
    title_white: str
    title_accent: str
    title_cyan: str
    clips: list[ClipSpec]


def split_folder_title(folder_title: str) -> tuple[str, str, str]:
    """Split a Google Drive folder name into (Line1 White, Line1 Red, Line2 Cyan)."""
    cleaned = re.sub(r"\s+", " ", folder_title.strip())
    if not cleaned:
        return ("RANKING", "VIRAL", "CRAZY MOMENTS")

    # Explicit delimiter support: "RANKING PETS | TAKING MEDICINE"
    if "|" in cleaned or "/" in cleaned:
        parts = re.split(r"\s*[|/]\s*", cleaned, maxsplit=1)
        l1_words = parts[0].split()
        l2 = parts[1].upper() if len(parts) > 1 else "MOMENTS"
        if len(l1_words) >= 2:
            return (l1_words[0].upper(), " ".join(l1_words[1:]).upper(), l2)
        return ("RANKING", parts[0].upper(), l2)

    words = cleaned.split()
    upper_words = [w.upper() for w in words]

    if len(upper_words) == 1:
        return ("RANKING", upper_words[0], "TOP MOMENTS")
    if len(upper_words) == 2:
        return ("RANKING", upper_words[0], upper_words[1])
    if len(upper_words) == 3:
        return (upper_words[0], upper_words[1], upper_words[2])

    # 4+ words: put first word white, middle-first red, remaining words on cyan line 2
    if upper_words[0] in {"RANKING", "TOP", "BEST"}:
        split_idx = max(2, len(upper_words) // 2 + 1)
        # Keep line 2 balanced (2-3 words)
        if len(upper_words) >= 5:
            split_idx = 3
        line1_white = upper_words[0]
        line1_red = " ".join(upper_words[1:split_idx])
        line2_cyan = " ".join(upper_words[split_idx:])
        return (line1_white, line1_red, line2_cyan)

    mid = len(upper_words) // 2
    return (upper_words[0], " ".join(upper_words[1:mid]) or upper_words[0], " ".join(upper_words[mid:]))


def _extract_explicit_rank(name: str) -> int | None:
    """Detect explicit rank prefixes like 1_, #5, rank3 in filename."""
    m = re.match(r"^\s*(?:rank[_\s-]*)?#?([1-5])[._\s-]", name.lower())
    if m:
        return int(m.group(1))
    return None


def _pick_emoji(name: str, rank: int) -> str:
    lower = name.lower()
    if any(k in lower for k in ("demolition", "explode", "blast")):
        return "💥" if rank != 1 else "🤯"
    if any(k in lower for k in ("wrong", "fail", "oops")):
        return "😱" if rank >= 4 else "💀"
    if any(k in lower for k in ("love", "best", "top")):
        return "🔥" if rank != 1 else "👑"
    return RANK_EMOJIS[rank]


def _clean_clip_title(filename: str, rank: int, used_titles: set[str]) -> str:
    """Extract a clean human title from a video filename (stripping hashtag spam)."""
    stem = Path(filename).stem
    # Remove trailing ellipsis / dots from truncated Drive names
    stem = re.sub(r"\.{2,}$", "", stem).strip()
    # If there's a sentence dot followed by tag words, take text before first dot
    if "." in stem:
        before_dot = stem.split(".", 1)[0].strip()
        if len(before_dot) >= 5:
            stem = before_dot

    raw_tokens = re.split(r"[_\s-]+", stem)
    kept: list[str] = []
    for tok in raw_tokens:
        clean_tok = re.sub(r"[^a-zA-Z0-9']", "", tok)
        if not clean_tok:
            continue
        if clean_tok.lower() in SPAM_TAGS:
            # Stop at hashtag spam block once we already have a meaningful phrase
            if len(kept) >= 2:
                break
            continue
        kept.append(clean_tok)

    if not kept:
        base = f"Rank {rank} Clip"
    else:
        # Capitalize cleanly and cap to fit nicely in the pill without mid-word slicing
        words = [
            w.capitalize() if w.lower() not in {"of", "the", "a", "in", "on"} or i == 0 else w.lower()
            for i, w in enumerate(kept)
        ]
        if len(" ".join(words)) > 24:
            words = [w for i, w in enumerate(words) if i == 0 or w.lower() not in {"of", "the", "a"}]
        while len(" ".join(words)) > 26 and len(words) > 2:
            words.pop()
        base = " ".join(words)
        if len(base) > 26:
            base = base[:26].rstrip()

    # Ensure distinct pills cleanly on word boundary if two files share the same prefix
    candidate = base
    if candidate.lower() in used_titles:
        alt_suffix = {5: "Pt 1", 4: "Pt 2", 3: "Drop", 2: "Chaos", 1: "Final"}[rank]
        trimmed_words = base.split()
        while len(" ".join(trimmed_words) + f" ({alt_suffix})") > 26 and len(trimmed_words) > 1:
            trimmed_words.pop()
        while len(trimmed_words) > 1 and trimmed_words[-1].lower() in {"of", "the", "a", "in", "on"}:
            trimmed_words.pop()
        candidate = f"{' '.join(trimmed_words)} ({alt_suffix})"
    used_titles.add(candidate.lower())

    return f"{candidate} {_pick_emoji(filename, rank)}"


def build_auto_plan(
    video_paths: list[Path],
    hook_duration: float = 6.0,
    folder_title: str = "",
    title_white: str = "",
    title_accent: str = "",
    title_cyan: str = "",
    custom_labels: dict[int, dict] | None = None,
) -> AutoPlan:
    """Extract top title from Drive folder name, clean clip titles, and rank 5->1."""
    if len(video_paths) < 5:
        raise ValueError(f"Need at least 5 videos, found {len(video_paths)}")

    selected = list(video_paths[:5])
    combined_names = " ".join(p.stem.lower() for p in selected)

    # 1. Determine Top Banner Title: custom override > Drive folder title > filename keywords
    if title_white.strip() or title_accent.strip() or title_cyan.strip():
        final_white = title_white.strip() or "RANKING"
        final_accent = title_accent.strip()
        final_cyan = title_cyan.strip()
    elif folder_title.strip():
        final_white, final_accent, final_cyan = split_folder_title(folder_title)
    else:
        inferred_white, inferred_accent, inferred_cyan = ("RANKING", "VIRAL", "CRAZY MOMENTS")
        for keywords, triple in TOPIC_RULES:
            if any(kw in combined_names for kw in keywords):
                inferred_white, inferred_accent, inferred_cyan = triple
                break
        final_white, final_accent, final_cyan = inferred_white, inferred_accent, inferred_cyan

    # 2. Order the 5 videos into ranks 5..1
    explicit_map: dict[int, Path] = {}
    for p in selected:
        r = _extract_explicit_rank(p.name)
        if r is not None and r not in explicit_map:
            explicit_map[r] = p

    if len(explicit_map) == 5:
        rank_to_path = explicit_map
    else:
        probed = []
        for idx, p in enumerate(selected):
            try:
                meta = probe_video(p)
                score = (1 if meta.has_audio else 0, -abs(meta.duration - 60.0), -idx)
            except Exception:
                score = (0, 0.0, -idx)
            probed.append((score, p))
        probed.sort(key=lambda item: item[0])
        rank_to_path = {
            rank: item[1]
            for rank, item in zip([5, 4, 3, 2, 1], probed)
        }

    # 3. Build ClipSpec list (5 -> 1) using cleaned video filenames as labels
    clips: list[ClipSpec] = []
    used_titles: set[str] = set()
    for rank in [5, 4, 3, 2, 1]:
        p = rank_to_path[rank]
        custom = (custom_labels or {}).get(rank)
        if custom and str(custom.get("label", "")).strip():
            label = str(custom["label"]).strip()
            start_sec = float(custom.get("start", 0.0))
            dur_sec = float(custom.get("duration", hook_duration))
        else:
            label = _clean_clip_title(p.name, rank, used_titles)
            start_sec = float(custom.get("start", 0.0)) if custom else 0.0
            dur_sec = float(custom.get("duration", hook_duration)) if custom else hook_duration
        clips.append(
            ClipSpec(
                rank=rank,
                path=p,
                label=label,
                start_sec=start_sec,
                duration_sec=dur_sec,
            )
        )

    return AutoPlan(
        title_white=final_white,
        title_accent=final_accent,
        title_cyan=final_cyan,
        clips=clips,
    )
