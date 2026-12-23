"""Generate 1080x1920 RGBA overlay PNGs matching the reference ranking Short style."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

from PIL import Image, ImageDraw, ImageFilter, ImageFont
from pilmoji import Pilmoji

WIDTH = 1080
HEIGHT = 1920

# Vertical Y centers for ranks 1..5 on the left ladder (matching reference layout)
RANK_X = 54
RANK_Y_POSITIONS = {
    1: 430,
    2: 695,
    3: 960,
    4: 1225,
    5: 1490,
}

ASSETS_FONTS_DIR = Path(__file__).resolve().parent.parent / "assets" / "fonts"


@dataclass(frozen=True)
class OverlayConfig:
    title_line1_white: str = "RANKING"
    title_line1_accent: str = "CONSTRUCTION"
    title_line2_cyan: str = "CRAZY MOMENTS"
    watermark: str = ""
    # Mapping rank number (1..5) -> label text (with optional emoji)
    rank_labels: dict[int, str] | None = None


def _load_font(filename: str, size: int) -> ImageFont.FreeTypeFont:
    font_path = ASSETS_FONTS_DIR / filename
    if font_path.exists():
        return ImageFont.truetype(str(font_path), size)
    fallback = "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf"
    if Path(fallback).exists():
        return ImageFont.truetype(fallback, size)
    return ImageFont.load_default()


def _fit_condensed_font(
    text: str, filename: str, start_size: int, max_width: int, min_size: int = 44
) -> ImageFont.FreeTypeFont:
    size = start_size
    dummy = Image.new("RGBA", (10, 10))
    while size >= min_size:
        font = _load_font(filename, size)
        if _banner_text_width(text, font) <= max_width:
            return font
        size -= 4
    return _load_font(filename, min_size)


def _banner_text_width(text: str, font) -> int:
    """Measure text width with emoji support (falls back to PIL textbbox)."""
    probe = Image.new("RGBA", (10, 10))
    try:
        with Pilmoji(probe) as p:
            return int(p.getsize(text, font=font)[0])
    except Exception:
        bbox = ImageDraw.Draw(probe).textbbox((0, 0), text, font=font, stroke_width=5)
        return bbox[2] - bbox[0]


def _draw_banner_text(img: Image.Image, x: int, y: int, text: str, font, fill: tuple) -> None:
    """Draw header text with color emoji support and black outline."""
    try:
        with Pilmoji(img) as p:
            p.text(
                (x, y),
                text,
                font=font,
                fill=fill,
                stroke_width=5,
                stroke_fill=(0, 0, 0, 255),
            )
    except Exception:
        ImageDraw.Draw(img).text(
            (x, y),
            text,
            font=font,
            fill=fill,
            stroke_width=5,
            stroke_fill=(0, 0, 0, 255),
        )


def render_top_banner(cfg: OverlayConfig, out_path: Path) -> Path:
    """Render top header box shown across the entire video (start to finish)."""
    img = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))

    # Semi-transparent dark banner box near top (x: 28..1052, y: 42..368)
    box_layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    box_draw = ImageDraw.Draw(box_layer)
    box_draw.rounded_rectangle(
        [(28, 42), (WIDTH - 28, 368)],
        radius=20,
        fill=(0, 0, 0, 165),
    )
    box_layer = box_layer.filter(ImageFilter.GaussianBlur(radius=1.5))
    img = Image.alpha_composite(img, box_layer)

    draw = ImageDraw.Draw(img)

    w_word = cfg.title_line1_white.strip().upper()
    a_word = cfg.title_line1_accent.strip().upper()
    line1_full = f"{w_word} {a_word}".strip()
    font1 = _fit_condensed_font(line1_full, "Anton-Regular.ttf", 84, WIDTH - 110)

    # Measure widths to center the two-color line (emoji-aware)
    if w_word and a_word:
        space_w = _banner_text_width(" ", font1)
        w_w = _banner_text_width(w_word, font1)
        a_w = _banner_text_width(a_word, font1)
        total_w = w_w + space_w + a_w
        start_x = (WIDTH - total_w) // 2
        y1 = 76
        _draw_banner_text(img, start_x, y1, w_word, font1, (255, 255, 255, 255))
        _draw_banner_text(img, start_x + w_w + space_w, y1, a_word, font1, (255, 42, 42, 255))
    elif line1_full:
        x1 = (WIDTH - _banner_text_width(line1_full, font1)) // 2
        _draw_banner_text(img, x1, 76, line1_full, font1, (255, 255, 255, 255))

    line2 = cfg.title_line2_cyan.strip().upper()
    if line2:
        font2 = _fit_condensed_font(line2, "Anton-Regular.ttf", 84, WIDTH - 110)
        x2 = (WIDTH - _banner_text_width(line2, font2)) // 2
        _draw_banner_text(img, x2, 206, line2, font2, (38, 224, 255, 255))

    img.save(out_path, "PNG")
    return out_path


def render_static_hud(cfg: OverlayConfig, out_path: Path) -> Path:
    """Render permanent left-side numbers (1. through 5.) and optional watermark."""
    img = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    shadow_layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    shadow_draw = ImageDraw.Draw(shadow_layer)

    num_font = _load_font("Poppins-Bold.ttf", 88)

    # Draw shadow first
    for rank in range(1, 6):
        y = RANK_Y_POSITIONS[rank]
        text = f"{rank}."
        shadow_draw.text(
            (RANK_X + 4, y + 6),
            text,
            font=num_font,
            fill=(0, 0, 0, 190),
            stroke_width=5,
            stroke_fill=(0, 0, 0, 190),
        )

    shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=4))
    img = Image.alpha_composite(img, shadow_layer)

    draw = ImageDraw.Draw(img)
    for rank in range(1, 6):
        y = RANK_Y_POSITIONS[rank]
        text = f"{rank}."
        # Outer white border + orange/gold fill matching reference
        draw.text(
            (RANK_X, y),
            text,
            font=num_font,
            fill=(255, 165, 10, 255),
            stroke_width=4,
            stroke_fill=(255, 255, 255, 255),
        )

    wm = cfg.watermark.strip()
    if wm:
        wm_font = _load_font("Poppins-SemiBold.ttf", 36)
        bbox = draw.textbbox((0, 0), wm, font=wm_font)
        wm_w = bbox[2] - bbox[0]
        wm_h = bbox[3] - bbox[1]

        pad_x = 28
        pad_y = 14
        pill_w = wm_w + pad_x * 2
        pill_h = wm_h + pad_y * 2
        pill_x = (WIDTH - pill_w) // 2
        pill_y = 1325

        # Soft outer shadow under glass pill
        wm_shadow = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
        wm_sdraw = ImageDraw.Draw(wm_shadow)
        wm_sdraw.rounded_rectangle(
            [(pill_x + 2, pill_y + 6), (pill_x + pill_w + 2, pill_y + pill_h + 6)],
            radius=pill_h // 2,
            fill=(0, 0, 0, 110),
        )
        wm_shadow = wm_shadow.filter(ImageFilter.GaussianBlur(radius=8))
        img = Image.alpha_composite(img, wm_shadow)

        # Frosted glass pill body + top specular sheen + crisp glass border
        glass_layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
        gdraw = ImageDraw.Draw(glass_layer)
        gdraw.rounded_rectangle(
            [(pill_x, pill_y), (pill_x + pill_w, pill_y + pill_h)],
            radius=pill_h // 2,
            fill=(255, 255, 255, 42),
            outline=(255, 255, 255, 130),
            width=2,
        )
        # Subtle inner specular highlight along upper half for authentic glass look
        gdraw.rounded_rectangle(
            [(pill_x + 3, pill_y + 2), (pill_x + pill_w - 3, pill_y + pill_h // 2)],
            radius=(pill_h // 2) - 2,
            fill=(255, 255, 255, 26),
        )
        img = Image.alpha_composite(img, glass_layer)

        # Crisp translucent white watermark text centered inside glass pill
        draw = ImageDraw.Draw(img)
        text_x = pill_x + pad_x - bbox[0]
        text_y = pill_y + (pill_h - wm_h) // 2 - bbox[1]
        draw.text(
            (text_x, text_y),
            wm,
            font=wm_font,
            fill=(255, 255, 255, 225),
            stroke_width=2,
            stroke_fill=(0, 0, 0, 115),
        )

    img.save(out_path, "PNG")
    return out_path


def render_rank_pill(rank: int, label: str, out_path: Path, dimmed: bool = False) -> Path:
    """Render a rank pill next to the rank number; dimmed=True blurs and fades past clips."""
    img = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    clean_label = label.strip()
    if not clean_label:
        img.save(out_path, "PNG")
        return out_path

    pill_x = 175
    num_y = RANK_Y_POSITIONS[rank]
    # Vertically align pill with the rank number center
    pill_center_y = num_y + 52

    font_size = 44
    max_text_w = WIDTH - pill_x - 80
    font = _load_font("Poppins-SemiBold.ttf", font_size)

    # Measure text size with Pilmoji
    probe = Image.new("RGBA", (WIDTH, 160), (0, 0, 0, 0))
    with Pilmoji(probe) as p:
        text_w, text_h = p.getsize(clean_label, font=font)
        while text_w > max_text_w and font_size > 26:
            font_size -= 3
            font = _load_font("Poppins-SemiBold.ttf", font_size)
            text_w, text_h = p.getsize(clean_label, font=font)

    pad_x = 30
    pad_y = 18
    pill_w = text_w + pad_x * 2 + 6
    pill_h = max(text_h + pad_y * 2 + 6, 82)
    pill_top = int(pill_center_y - pill_h / 2)
    pill_bottom = pill_top + pill_h
    pill_right = pill_x + pill_w

    pill_layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    pill_draw = ImageDraw.Draw(pill_layer)
    pill_draw.rounded_rectangle(
        [(pill_x, pill_top), (pill_right, pill_bottom)],
        radius=18,
        fill=(18, 18, 18, 150),
        outline=(255, 255, 255, 40),
        width=2,
    )
    img = Image.alpha_composite(img, pill_layer)

    text_x = pill_x + pad_x
    text_y = pill_top + (pill_h - text_h) // 2 - 6
    with Pilmoji(img) as pilmoji:
        pilmoji.text(
            (text_x, text_y),
            clean_label,
            fill=(255, 255, 255, 255),
            font=font,
            emoji_scale_factor=1.0,
        )

    if dimmed:
        # Soft blur + low opacity so finished rank words stay visible faintly in the background
        img = img.filter(ImageFilter.GaussianBlur(radius=2.2))
        r_ch, g_ch, b_ch, a_ch = img.split()
        a_ch = a_ch.point(lambda a: int(a * 0.34))
        img = Image.merge("RGBA", (r_ch, g_ch, b_ch, a_ch))

    img.save(out_path, "PNG")
    return out_path


def generate_all_overlays(cfg: OverlayConfig, work_dir: Path) -> dict[str, Path]:
    """Generate pre-composited per-rank overlay PNGs (seg_5..seg_1) for fast single-pass FFmpeg."""
    work_dir.mkdir(parents=True, exist_ok=True)
    paths: dict[str, Path] = {}
    banner_path = render_top_banner(cfg, work_dir / "banner.png")
    hud_path = render_static_hud(cfg, work_dir / "static_hud.png")
    paths["banner"] = banner_path
    paths["hud"] = hud_path

    banner_img = Image.open(banner_path).convert("RGBA")
    hud_img = Image.open(hud_path).convert("RGBA")
    # Header stays visible from start to end of video
    base_hud = Image.alpha_composite(hud_img, banner_img)

    labels = cfg.rank_labels or {}
    default_labels = {
        5: "Whoa! 😱",
        4: "Close Call 😬",
        3: "No Way! 💥",
        2: "Pure Chaos 🔥",
        1: "Top Moment 👑",
    }

    active_pills: dict[int, Image.Image] = {}
    dimmed_pills: dict[int, Image.Image] = {}
    for rank in range(1, 6):
        lbl = labels.get(rank, default_labels[rank])
        pill_path = render_rank_pill(rank, lbl, work_dir / f"pill_{rank}.png", dimmed=False)
        dim_path = render_rank_pill(rank, lbl, work_dir / f"pill_{rank}_dim.png", dimmed=True)
        paths[f"pill_{rank}"] = pill_path
        paths[f"pill_{rank}_dim"] = dim_path
        active_pills[rank] = Image.open(pill_path).convert("RGBA")
        dimmed_pills[rank] = Image.open(dim_path).convert("RGBA")

    # Video plays bottom-up: rank 5 -> 4 -> 3 -> 2 -> 1.
    # For each active rank, all higher-number (previously played) ranks stay dimmed & blurred.
    for active_rank in range(1, 6):
        composed = base_hud.copy()
        for prev_rank in range(5, active_rank, -1):
            composed = Image.alpha_composite(composed, dimmed_pills[prev_rank])
        composed = Image.alpha_composite(composed, active_pills[active_rank])
        seg_path = work_dir / f"seg_{active_rank}.png"
        composed.save(seg_path, "PNG")
        paths[f"seg_{active_rank}"] = seg_path
    return paths
