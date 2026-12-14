"""Automatic topic, rank-order, and label inference for 5 Drive video clips."""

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

DEFAULT_RANK_TAGS = {
    5: "Whoa! 😱",
    4: "Close Call 😬",
    3: "No Way! 💥",
    2: "Pure Chaos 🔥",
    1: "Top Moment 👑",
}


@dataclass(frozen=True)
class AutoPlan:
    title_white: str
    title_accent: str
    title_cyan: str
    clips: list[ClipSpec]


def _extract_explicit_rank(name: str) -> int | None:
    """Detect explicit rank prefixes like 1_, #5, rank3 in filename."""
    m = re.match(r"^\s*(?:rank[_\s-]*)?#?([1-5])[._\s-]", name.lower())
    if m:
        return int(m.group(1))
    return None


def _infer_label_from_filename(name: str, rank: int) -> str:
    lower = name.lower()
    if any(k in lower for k in ("demolition", "teardown", "explode", "blast")):
        return {
            5: "Big Drop 💥",
            4: "Timber! 🪵",
            3: "Gone Fast 💨",
            2: "Total Wreck 💣",
            1: "Boom Time! 🤯",
        }[rank]
    if any(k in lower for k in ("gone_wrong", "fail", "wrong", "oops")):
        return {
            5: "Oops! 😅",
            4: "Close Call 😬",
            3: "Bad Idea 🤦",
            2: "Pure Chaos 🔥",
            1: "Instant Regret 💀",
        }[rank]
    if any(k in lower for k in ("pet", "dog", "cat", "puppy")):
        return {
            5: "Wait What? 🐶",
            4: "Good Boy 🐾",
            3: "Tricked Me 😈",
            2: "So Dramatic 😂",
            1: "Top Pet 👑",
        }[rank]
    return DEFAULT_RANK_TAGS[rank]


def build_auto_plan(
    video_paths: list[Path],
    hook_duration: float = 6.0,
    title_white: str = "",
    title_accent: str = "",
    title_cyan: str = "",
    custom_labels: dict[int, dict] | None = None,
) -> AutoPlan:
    """Automatically rank 5 videos (5->1) and generate title/labels if left blank."""
    if len(video_paths) < 5:
        raise ValueError(f"Need at least 5 videos, found {len(video_paths)}")

    selected = list(video_paths[:5])
    combined_names = " ".join(p.stem.lower() for p in selected)

    # 1. Infer top banner title if user didn't override
    inferred_white, inferred_accent, inferred_cyan = ("RANKING", "VIRAL", "CRAZY MOMENTS")
    for keywords, triple in TOPIC_RULES:
        if any(kw in combined_names for kw in keywords):
            inferred_white, inferred_accent, inferred_cyan = triple
            break

    final_white = title_white.strip() or inferred_white
    final_accent = title_accent.strip() or inferred_accent
    final_cyan = title_cyan.strip() or inferred_cyan

    # 2. Order the 5 videos into ranks 5..1
    # Check if filenames have explicit 1..5 prefixes
    explicit_map: dict[int, Path] = {}
    for p in selected:
        r = _extract_explicit_rank(p.name)
        if r is not None and r not in explicit_map:
            explicit_map[r] = p

    if len(explicit_map) == 5:
        rank_to_path = explicit_map
    else:
        # Auto-rank by metadata richness / duration heuristic so shorter punchy clips sit near top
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

    # 3. Build ClipSpec list (5 -> 1)
    clips: list[ClipSpec] = []
    for rank in [5, 4, 3, 2, 1]:
        p = rank_to_path[rank]
        custom = (custom_labels or {}).get(rank)
        if custom and custom.get("label"):
            label = str(custom["label"]).strip()
            start_sec = float(custom.get("start", 0.0))
            dur_sec = float(custom.get("duration", hook_duration))
        else:
            label = _infer_label_from_filename(p.name, rank)
            start_sec = 0.0
            dur_sec = hook_duration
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
