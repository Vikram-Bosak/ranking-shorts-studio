"""Automatic folder-title extraction, unique 1-2 word bank matching, and 5->1 ranking."""

from __future__ import annotations

import json
import random
import re
from dataclasses import dataclass
from pathlib import Path

from video_engine import ClipSpec, probe_video

WORD_BANK_PATH = Path(__file__).resolve().parent.parent / "assets" / "word_bank.json"

TOPIC_RULES: list[tuple[tuple[str, ...], tuple[str, str, str, str]]] = [
    (
        ("demolition", "teardown", "explode", "blast"),
        ("demolition", "RANKING", "DEMOLITION", "CRAZY MOMENTS"),
    ),
    (
        ("construction", "building", "concrete", "excavator", "crane"),
        ("construction", "RANKING", "CONSTRUCTION", "CRAZY MOMENTS"),
    ),
    (
        ("dog", "cat", "pet", "puppy", "kitten", "medicine", "animal"),
        ("pets", "RANKING", "PETS", "FUNNIEST MOMENTS"),
    ),
    (
        ("car", "bike", "drift", "crash", "traffic", "road", "truck"),
        ("driving", "RANKING", "DRIVING", "CRAZY MOMENTS"),
    ),
    (
        ("fail", "gone_wrong", "prank", "funny", "meme", "haha"),
        ("fails", "RANKING", "VIRAL", "FUNNIEST FAILS"),
    ),
]


@dataclass(frozen=True)
class AutoPlan:
    title_white: str
    title_accent: str
    title_cyan: str
    clips: list[ClipSpec]


def _load_word_bank() -> dict:
    return json.loads(WORD_BANK_PATH.read_text(encoding="utf-8"))


def _base_word(tag: str) -> str:
    """Normalize a tag's alphabetic words for uniqueness checking (ignoring emoji/punctuation)."""
    alpha = re.sub(r"[^a-zA-Z0-9\s]", "", tag).strip().lower()
    return re.sub(r"\s+", " ", alpha)


def split_folder_title(folder_title: str) -> tuple[str, str, str]:
    """Split a Google Drive folder name into (Line1 White, Line1 Red, Line2 Cyan)."""
    cleaned = re.sub(r"\s+", " ", folder_title.strip())
    if not cleaned:
        return ("RANKING", "VIRAL", "CRAZY MOMENTS")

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

    if upper_words[0] in {"RANKING", "TOP", "BEST"}:
        split_idx = 3 if len(upper_words) >= 5 else max(2, len(upper_words) // 2 + 1)
        return (
            upper_words[0],
            " ".join(upper_words[1:split_idx]),
            " ".join(upper_words[split_idx:]),
        )

    mid = len(upper_words) // 2
    return (
        upper_words[0],
        " ".join(upper_words[1:mid]) or upper_words[0],
        " ".join(upper_words[mid:]),
    )


def _extract_explicit_rank(name: str) -> int | None:
    """Detect explicit rank prefixes like 1_, #5, rank3 in filename."""
    m = re.match(r"^\s*(?:rank[_\s-]*)?#?([1-5])[._\s-]", name.lower())
    if m:
        return int(m.group(1))
    return None


def _detect_topic_key(text: str) -> str:
    lower = text.lower()
    for keywords, (topic_key, _, _, _) in TOPIC_RULES:
        if any(kw in lower for kw in keywords):
            return topic_key
    return "generic"


def _pick_unique_word(
    filename: str,
    topic_key: str,
    rank: int,
    used_words: set[str],
    word_bank: dict,
    rng: random.Random | None = None,
) -> str:
    """Pick a randomized unique 1-2 word tag matching clip title & topic from word_bank.json."""
    rand = rng or random.Random()
    lower_name = filename.lower()

    # Build shuffled pools by priority so each video gets fresh random words from 200+ options
    kw_pool: list[str] = []
    clip_kw_map: dict[str, list[str]] = word_bank.get("clip_keywords", {})
    for kw, words in clip_kw_map.items():
        if kw in lower_name:
            kw_pool.extend(words)
    rand.shuffle(kw_pool)

    topics_map: dict[str, dict[str, list[str]]] = word_bank.get("topics", {})
    topic_pool = list(topics_map.get(topic_key, {}).get(str(rank), []))
    rand.shuffle(topic_pool)

    generic_map = topics_map.get("generic", {})
    generic_rank_pool = list(generic_map.get(str(rank), []))
    rand.shuffle(generic_rank_pool)

    other_generic_pool: list[str] = []
    for r in [5, 4, 3, 2, 1]:
        if r != rank:
            other_generic_pool.extend(generic_map.get(str(r), []))
    rand.shuffle(other_generic_pool)

    # Mix shuffled keyword matches, topic words, and generic rank words from the 200+ word bank
    mixed_primary = kw_pool[:2] + topic_pool[:4] + generic_rank_pool[:16]
    rand.shuffle(mixed_primary)
    candidates = mixed_primary + generic_rank_pool[16:] + kw_pool[2:] + topic_pool[4:] + other_generic_pool

    for cand in candidates:
        base = _base_word(cand)
        if base and base not in used_words:
            used_words.add(base)
            return cand

    fallback = f"Top#{rank} 🔥"
    used_words.add(_base_word(fallback))
    return fallback


def build_auto_plan(
    video_paths: list[Path],
    hook_duration: float = 6.0,
    folder_title: str = "",
    title_white: str = "",
    title_accent: str = "",
    title_cyan: str = "",
    custom_labels: dict[int, dict] | None = None,
) -> AutoPlan:
    """Extract top title from Drive folder name, pick unique 1-2 word rank tags, and rank 5->1."""
    if len(video_paths) < 5:
        raise ValueError(f"Need at least 5 videos, found {len(video_paths)}")

    selected = list(video_paths[:5])
    combined_text = f"{folder_title} " + " ".join(p.stem for p in selected)
    topic_key = _detect_topic_key(combined_text)

    # 1. Determine Top Banner Title: custom override > Drive folder title > topic rule
    if title_white.strip() or title_accent.strip() or title_cyan.strip():
        final_white = title_white.strip() or "RANKING"
        final_accent = title_accent.strip()
        final_cyan = title_cyan.strip()
    elif folder_title.strip():
        final_white, final_accent, final_cyan = split_folder_title(folder_title)
    else:
        final_white, final_accent, final_cyan = ("RANKING", "VIRAL", "CRAZY MOMENTS")
        for keywords, (_, w, a, c) in TOPIC_RULES:
            if any(kw in combined_text.lower() for kw in keywords):
                final_white, final_accent, final_cyan = (w, a, c)
                break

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

    # 3. Assign randomized unique 1-2 word tags from the 200+ word_bank.json store
    word_bank = _load_word_bank()
    rng = random.Random()
    used_words: set[str] = set()
    clips: list[ClipSpec] = []

    for rank in [5, 4, 3, 2, 1]:
        p = rank_to_path[rank]
        custom = (custom_labels or {}).get(rank)
        if custom and str(custom.get("label", "")).strip():
            label = str(custom["label"]).strip()
            used_words.add(_base_word(label))
            start_sec = float(custom.get("start", 0.0))
            dur_sec = float(custom.get("duration", hook_duration))
        else:
            label = _pick_unique_word(p.name, topic_key, rank, used_words, word_bank, rng=rng)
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
