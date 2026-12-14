"""FFmpeg-based 9:16 Ranking Shorts video assembly engine."""

from __future__ import annotations

import json
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from overlays import OverlayConfig, generate_all_overlays


@dataclass(frozen=True)
class ClipSpec:
    rank: int  # 5 down to 1
    path: Path
    label: str
    start_sec: float = 0.0
    duration_sec: float = 6.0


@dataclass(frozen=True)
class VideoMetadata:
    duration: float
    has_audio: bool
    width: int
    height: int


def probe_video(path: Path) -> VideoMetadata:
    """Probe duration, dimensions, and audio presence using ffprobe."""
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    data = json.loads(res.stdout)

    duration = float(data.get("format", {}).get("duration", 0.0) or 0.0)
    has_audio = False
    width = 1080
    height = 1920

    for stream in data.get("streams", []):
        stype = stream.get("codec_type")
        if stype == "video":
            width = int(stream.get("width", width) or width)
            height = int(stream.get("height", height) or height)
            if duration <= 0.0 and stream.get("duration"):
                duration = float(stream["duration"])
        elif stype == "audio":
            has_audio = True

    return VideoMetadata(
        duration=max(duration, 0.5),
        has_audio=has_audio,
        width=width,
        height=height,
    )


def render_ranking_short(
    clips: list[ClipSpec],
    overlay_cfg: OverlayConfig,
    output_path: Path,
    work_dir: Path,
    flash_transitions: bool = True,
    progress_callback: Callable[[float, str], None] | None = None,
) -> Path:
    """Trim 5-6s hooks, add flash transitions, overlays, and export 1080x1920 60fps MP4."""
    if len(clips) != 5:
        raise ValueError(f"Exactly 5 clips are required, got {len(clips)}")

    # Sort bottom-up: 5 -> 4 -> 3 -> 2 -> 1
    ordered = sorted(clips, key=lambda c: c.rank, reverse=True)
    expected_ranks = [5, 4, 3, 2, 1]
    if [c.rank for c in ordered] != expected_ranks:
        raise ValueError(f"Clips must cover ranks 5..1, got {[c.rank for c in ordered]}")

    work_dir.mkdir(parents=True, exist_ok=True)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    # Generate transparent PNG overlays
    labels_map = {c.rank: c.label for c in ordered}
    full_cfg = OverlayConfig(
        title_line1_white=overlay_cfg.title_line1_white,
        title_line1_accent=overlay_cfg.title_line1_accent,
        title_line2_cyan=overlay_cfg.title_line2_cyan,
        watermark=overlay_cfg.watermark,
        rank_labels=labels_map,
    )
    overlays = generate_all_overlays(full_cfg, work_dir / "overlays")

    metas = [probe_video(c.path) for c in ordered]

    # Compute clamped start/duration for each clip and cumulative timeline windows
    timings: list[tuple[float, float]] = []
    windows: list[tuple[int, float, float]] = []
    cursor = 0.0
    for clip, meta in zip(ordered, metas):
        req_start = max(0.0, clip.start_sec)
        if req_start >= meta.duration - 0.5:
            req_start = 0.0
        avail = max(0.5, meta.duration - req_start)
        dur = min(max(1.0, clip.duration_sec), avail)
        timings.append((req_start, dur))
        windows.append((clip.rank, cursor, cursor + dur))
        cursor += dur

    # Build FFmpeg command
    # Inputs 0..4: trimmed clips
    # Inputs 5..9: pre-composited overlays seg_5..seg_1 (single overlay pass per clip!)
    cmd: list[str] = ["ffmpeg", "-y"]
    for clip, (start_s, dur_s) in zip(ordered, timings):
        cmd.extend(["-ss", f"{start_s:.3f}", "-t", f"{dur_s:.3f}", "-i", str(clip.path)])

    overlay_inputs = [overlays[f"seg_{clip.rank}"] for clip in ordered]
    for ov in overlay_inputs:
        cmd.extend(["-i", str(ov)])

    filter_parts: list[str] = []
    concat_refs: list[str] = []

    for idx, (clip, meta, (_, dur_s)) in enumerate(zip(ordered, metas, timings)):
        ov_idx = 5 + idx
        v_chain = (
            f"[{idx}:v]"
            "scale=1080:1920:force_original_aspect_ratio=increase,"
            "crop=1080:1920,"
            "fps=60,"
            "setsar=1,"
            "format=yuv420p"
        )
        if flash_transitions:
            if idx == 0:
                v_chain += ",fade=t=in:st=0:d=0.06:color=black"
            else:
                v_chain += ",fade=t=in:st=0:d=0.04:color=black"
            if idx < 4 and dur_s > 0.2:
                v_chain += f",fade=t=out:st={dur_s - 0.08:.3f}:d=0.08:color=white"
        v_chain += f"[vb{idx}];"
        v_chain += f"[vb{idx}][{ov_idx}:v]overlay=0:0:format=auto:eof_action=repeat[v{idx}]"
        filter_parts.append(v_chain)

        if meta.has_audio:
            a_chain = (
                f"[{idx}:a]"
                "aresample=48000,"
                "aformat=sample_fmts=fltp:channel_layouts=stereo,"
                "loudnorm=I=-18:TP=-0.5:LRA=11"
                f"[a{idx}]"
            )
        else:
            a_chain = (
                f"anullsrc=r=48000:cl=stereo:d={dur_s:.3f}[a{idx}]"
            )
        filter_parts.append(a_chain)
        concat_refs.append(f"[v{idx}][a{idx}]")

    # Concatenate all 5 segments
    filter_parts.append(
        f"{''.join(concat_refs)}concat=n=5:v=1:a=1[vout][acat]"
    )

    filter_complex = ";\n".join(filter_parts)
    filter_script = work_dir / "filter_complex.txt"
    filter_script.write_text(filter_complex, encoding="utf-8")

    cmd.extend(
        [
            "-filter_complex_script",
            str(filter_script),
            "-map",
            "[vout]",
            "-map",
            "[acat]",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "19",
            "-pix_fmt",
            "yuv420p",
            "-r",
            "60",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-ar",
            "48000",
            "-movflags",
            "+faststart",
            str(output_path),
        ]
    )

    total_duration = max(cursor, 1.0)
    if progress_callback is None:
        subprocess.run(cmd, check=True)
        return output_path

    # Stream live FFmpeg progress (-progress pipe:1)
    prog_cmd = cmd[:-1] + ["-progress", "pipe:1", "-nostats", cmd[-1]]
    proc = subprocess.Popen(
        prog_cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
    )
    last_emit = 0.0
    cur_speed = ""
    tail_lines: list[str] = []
    assert proc.stdout is not None
    for line in proc.stdout:
        s = line.strip()
        if not s:
            continue
        tail_lines.append(s)
        if len(tail_lines) > 30:
            tail_lines.pop(0)
        if s.startswith("speed="):
            cur_speed = s.split("=", 1)[1].strip()
        elif s.startswith("out_time_us="):
            try:
                sec = int(s.split("=", 1)[1]) / 1_000_000.0
            except ValueError:
                continue
            pct = min(max(sec / total_duration, 0.0), 1.0)
            now = time.monotonic()
            if now - last_emit >= 1.5 or pct >= 0.99:
                last_emit = now
                speed_txt = f" | speed {cur_speed}" if cur_speed else ""
                progress_callback(
                    pct,
                    f"FFmpeg rendering: {int(pct * 100)}% ({sec:.1f}s / {total_duration:.1f}s{speed_txt})",
                )
    ret = proc.wait()
    if ret != 0:
        raise RuntimeError(f"FFmpeg failed (code {ret}): " + " | ".join(tail_lines[-8:]))
    return output_path
