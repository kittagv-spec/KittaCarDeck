"""Build theme background images and the KittaCarDeck launcher icon.

Run from the project root:  python scripts/make-art.py
Needs Pillow and NumPy (already installed on this machine).
"""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "client", "public", "assets")
RES = os.path.join(ROOT, "android", "app", "src", "main", "res")
SRC_BG = os.path.join(ASSETS, "swift-dzire-dashboard.png")


def to_f(img):
    return np.asarray(img).astype(np.float32) / 255.0


def to_img(arr):
    return Image.fromarray(np.clip(arr * 255.0, 0, 255).astype(np.uint8))


def find_sun(img):
    w, h = img.size
    smooth = np.asarray(img.filter(ImageFilter.GaussianBlur(12))).astype(np.float32).sum(axis=2)
    top = smooth[: int(h * 0.42), :]
    y, x = np.unravel_index(np.argmax(top), top.shape)
    return int(x), int(y)


def make_night():
    img = Image.open(SRC_BG).convert("RGB")
    w, h = img.size
    a = to_f(img)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b

    # Darken, then turn warm sunset sky colours into cool blue night tones.
    base = np.power(a, 1.45) * 0.62
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    warm = np.clip((r - b) * 2.0, 0.0, 1.0)
    sky = np.clip((0.50 - yy / h) / 0.10, 0.0, 1.0)
    cool_lum = np.power(np.clip(lum, 0.0, 1.0), 1.45) * 0.72
    cool_target = cool_lum[..., None] * np.array([0.42, 0.62, 1.05], dtype=np.float32)
    mix = (warm * sky * 0.95)[..., None]
    base = base * (1.0 - mix) + cool_target * mix

    t = np.clip(lum, 0.0, 1.0)[..., None]
    shadow_tint = np.array([0.62, 0.74, 1.00], dtype=np.float32)
    light_tint = np.array([0.84, 0.93, 1.05], dtype=np.float32)
    base *= shadow_tint * (1.0 - t) + light_tint * t

    dx = (xx - w / 2.0) / (w / 2.0)
    dy = (yy - h / 2.0) / (h / 2.0)
    vignette = 1.0 - 0.36 * np.clip(dx * dx * 0.65 + dy * dy * 0.9, 0.0, 1.4)
    base *= vignette[..., None]

    # Replace the low sun with a pale moon and a soft blue halo.
    sx, sy = find_sun(img)
    dist = np.sqrt((xx - sx) ** 2 + (yy - sy) ** 2)
    halo = np.exp(-(dist / 175.0) ** 2)
    base = np.clip(base + halo[..., None] * np.array([0.24, 0.36, 0.56], dtype=np.float32) * 0.70, 0.0, 1.0)
    moon_radius = max(16.0, w * 0.018)
    disc = np.clip((moon_radius - dist) / 2.2, 0.0, 1.0)
    base = base * (1.0 - disc[..., None]) + np.array([0.87, 0.94, 1.0], dtype=np.float32) * disc[..., None]

    # Add stars only in dark, non-green (sky) pixels away from the moon.
    rng = np.random.default_rng(7)
    placed = 0
    tries = 0
    while placed < 460 and tries < 6000:
        tries += 1
        x = int(rng.integers(0, w))
        y = int(rng.integers(0, int(h * 0.42)))
        if np.hypot(x - sx, y - sy) < 160:
            continue
        pr, pg, pb = a[y, x]
        if pg > pr * 1.06 and pg > pb * 0.95:  # trees
            continue
        if max(pr, pg, pb) > 0.72:
            continue
        bright = float(rng.uniform(0.25, 1.0) ** 1.9)
        size = int(rng.choice([0, 0, 0, 1, 1]))
        for oy in range(-size, size + 1):
            for ox in range(-size, size + 1):
                if ox * ox + oy * oy > size * size + 0.5:
                    continue
                y2, x2 = y + oy, x + ox
                if 0 <= y2 < h and 0 <= x2 < w:
                    base[y2, x2] = np.maximum(base[y2, x2], np.array([0.78 * bright, 0.88 * bright, 1.0 * bright], dtype=np.float32))
        placed += 1

    out = to_img(base).filter(ImageFilter.GaussianBlur(0.35))
    path = os.path.join(ASSETS, "dashboard-night.jpg")
    out.save(path, quality=90, optimize=True)
    print("wrote", path, out.size)


def make_day():
    img = Image.open(SRC_BG).convert("RGB")
    w, h = img.size
    a = to_f(img)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)

    # Daylight exposure first.
    day = np.power(a, 0.72) * 1.10
    lum = 0.2126 * day[..., 0] + 0.7152 * day[..., 1] + 0.0722 * day[..., 2]
    warm = np.clip((r - b) * 2.2, 0.0, 1.0)
    sky = np.clip((0.50 - yy / h) / 0.10, 0.0, 1.0)

    # Sky: mix warm sunrise pixels straight to a bright blue (no hue rotation,
    # which would pass through green). Keep the very bright sun white-yellow.
    sun_keep = np.clip((lum - 0.80) / 0.15, 0.0, 1.0)
    w_sky = (warm * sky * (1.0 - 0.85 * sun_keep) * 0.92)[..., None]
    sky_target = (np.power(np.clip(lum, 0.0, 1.0), 0.85))[..., None] * np.array([0.70, 0.86, 1.08], dtype=np.float32)
    day = day * (1.0 - w_sky) + sky_target * w_sky

    # Ground: soften warm road reflections to a neutral sheen. Keep some red.
    w_ground = (warm * (1.0 - sky) * 0.55)[..., None]
    lum_g = 0.2126 * day[..., 0] + 0.7152 * day[..., 1] + 0.0722 * day[..., 2]
    neutral = lum_g[..., None] * np.array([1.0, 1.0, 1.05], dtype=np.float32)
    day = day * (1.0 - w_ground) + neutral * w_ground

    # Fresh daylight greens.
    green = np.clip((g - r) * 3.0, 0.0, 1.0) * np.clip((g - b) * 1.2, 0.0, 1.0)
    day[..., 1] = np.clip(day[..., 1] * (1.0 + 0.10 * green), 0.0, 1.0)

    day *= np.array([1.02, 1.03, 1.06], dtype=np.float32)
    day = np.clip(day, 0.0, 1.0)
    day = day * day * (3.0 - 2.0 * day) * 0.25 + day * 0.75  # gentle contrast
    out = to_img(day)
    path = os.path.join(ASSETS, "dashboard-day.jpg")
    out.save(path, quality=90, optimize=True)
    print("wrote", path, out.size)


def load_font(size):
    for name in ("ariblk.ttf", "arialbd.ttf", "seguibl.ttf", "seguisb.ttf"):
        path = os.path.join("C:/Windows/Fonts", name)
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def emblem_layer(size, scale=1.0):
    """Speed dial + silver italic S on a transparent square canvas."""
    s = size
    k = s / 1024.0 * scale
    cx, cy = s / 2.0, s * 0.5
    layer = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)

    radius = 292.0 * k
    stroke = 46.0 * k
    start, blue_end, end = 140.0, 368.0, 400.0
    bbox = [cx - radius, cy - radius, cx + radius, cy + radius]

    # Soft cyan glow under the arc.
    glow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glow)
    gdraw.arc(bbox, start=start, end=end, fill=(30, 160, 255, 190), width=int(stroke))
    glow = glow.filter(ImageFilter.GaussianBlur(16.0 * k))
    layer = Image.alpha_composite(layer, glow)
    draw = ImageDraw.Draw(layer)

    # Dial track.
    draw.arc(bbox, start=start, end=end, fill=(28, 68, 120, 110), width=int(stroke))

    # Cyan main arc, drawn in small steps for a smooth colour gradient.
    steps = 76
    for i in range(steps):
        t0 = start + (blue_end - start) * i / steps
        t1 = start + (blue_end - start) * (i + 1) / steps + 1.0
        c0 = np.array([54, 224, 255], dtype=np.float32)
        c1 = np.array([28, 140, 255], dtype=np.float32)
        mix = i / (steps - 1)
        colour = tuple(int(v) for v in (c0 * (1 - mix) + c1 * mix))
        draw.arc(bbox, start=t0, end=t1, fill=colour + (255,), width=int(stroke))
    # Amber end segment.
    draw.arc(bbox, start=blue_end, end=end, fill=(255, 179, 71, 255), width=int(stroke))
    # Round caps.
    for angle, colour in ((start, (54, 224, 255)), (blue_end, (28, 140, 255)), (end, (255, 179, 71))):
        a = np.deg2rad(angle)
        px, py = cx + (radius + stroke / 2) * np.cos(a), cy + (radius + stroke / 2) * np.sin(a)
        draw.ellipse([px - stroke / 2, py - stroke / 2, px + stroke / 2, py + stroke / 2], fill=colour + (255,))

    # Tick marks inside the dial.
    for i, angle in enumerate(np.arange(150.0, 391.0, 15.0)):
        a = np.deg2rad(float(angle))
        major = i % 4 == 0
        r_out = radius - stroke * 0.95
        r_in = r_out - (40.0 if major else 24.0) * k
        width = 8 if major else 5
        colour = (236, 249, 255, 255) if major else (140, 215, 255, 180)
        draw.line([cx + r_in * np.cos(a), cy + r_in * np.sin(a), cx + r_out * np.cos(a), cy + r_out * np.sin(a)], fill=colour, width=max(1, int(width * k)))

    # Silver italic "S" brand mark.
    font = load_font(max(8, int(470 * k)))
    text_layer = Image.new("L", (s, s), 0)
    tdraw = ImageDraw.Draw(text_layer)
    tdraw.text((cx, cy + 6 * k), "S", font=font, fill=255, anchor="mm")
    shear = 0.17
    text_layer = text_layer.transform((s, s), Image.AFFINE, (1, shear, -shear * (cy + 6 * k), 0, 1, 0), resample=Image.BICUBIC)

    # Cyan rim glow behind the letter.
    rim = Image.new("RGBA", (s, s), (26, 150, 255, 0))
    rim.putalpha(text_layer.filter(ImageFilter.GaussianBlur(9.0 * k)).point(lambda v: int(v * 0.55)))
    layer = Image.alpha_composite(layer, rim)

    arr = np.zeros((s, s, 4), dtype=np.float32)
    top = np.array([255, 255, 255], dtype=np.float32)
    bottom = np.array([158, 186, 222], dtype=np.float32)
    grad = np.clip((np.arange(s, dtype=np.float32)[:, None] - (cy - 180 * k)) / (360 * k), 0.0, 1.0)[..., None]
    rgb = top * (1.0 - grad) + bottom * grad
    arr[..., :3] = np.broadcast_to(rgb, (s, s, 3))
    arr[..., 3] = np.asarray(text_layer, dtype=np.float32)
    layer = Image.alpha_composite(layer, Image.fromarray(arr.astype(np.uint8), mode="RGBA"))
    return layer


def monochrome_layer(size, scale=1.0):
    """Single-colour white silhouette (dial arc + ticks + S) for Android 13+ themed icons."""
    s = size
    k = s / 1024.0 * scale
    cx, cy = s / 2.0, s * 0.5
    layer = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)

    radius = 292.0 * k
    stroke = 46.0 * k
    start, end = 140.0, 400.0
    bbox = [cx - radius, cy - radius, cx + radius, cy + radius]
    white = (255, 255, 255, 255)
    draw.arc(bbox, start=start, end=end, fill=white, width=int(stroke))
    for angle in (start, end):
        a = np.deg2rad(angle)
        px, py = cx + (radius + stroke / 2) * np.cos(a), cy + (radius + stroke / 2) * np.sin(a)
        draw.ellipse([px - stroke / 2, py - stroke / 2, px + stroke / 2, py + stroke / 2], fill=white)

    for i, angle in enumerate(np.arange(150.0, 391.0, 15.0)):
        a = np.deg2rad(float(angle))
        major = i % 4 == 0
        r_out = radius - stroke * 0.95
        r_in = r_out - (40.0 if major else 24.0) * k
        width = max(1, int((8 if major else 5) * k))
        draw.line([cx + r_in * np.cos(a), cy + r_in * np.sin(a), cx + r_out * np.cos(a), cy + r_out * np.sin(a)], fill=white, width=width)

    font = load_font(max(8, int(470 * k)))
    text_layer = Image.new("L", (s, s), 0)
    ImageDraw.Draw(text_layer).text((cx, cy + 6 * k), "S", font=font, fill=255, anchor="mm")
    shear = 0.17
    text_layer = text_layer.transform((s, s), Image.AFFINE, (1, shear, -shear * (cy + 6 * k), 0, 1, 0), resample=Image.BICUBIC)
    letter = Image.new("RGBA", (s, s), white)
    letter.putalpha(text_layer)
    return Image.alpha_composite(layer, letter)


def make_icons():
    s = 1024
    ss = 2048  # supersample for smooth edges
    yy, xx = np.mgrid[0:ss, 0:ss].astype(np.float32)
    u, v = xx / ss, yy / ss

    # Diagonal navy gradient with a soft blue glow.
    t = np.clip(u * 0.55 + v * 0.75, 0.0, 1.0)[..., None]
    c1 = np.array([0.027, 0.078, 0.165], dtype=np.float32)
    c2 = np.array([0.055, 0.220, 0.460], dtype=np.float32)
    bg = c1 * (1.0 - t) + c2 * t
    d = np.sqrt((xx - ss * 0.5) ** 2 + (yy - ss * 0.58) ** 2) / (ss * 0.55)
    glow = np.exp(-(d * 1.8) ** 2)
    bg = np.clip(bg + glow[..., None] * np.array([0.04, 0.28, 0.52], dtype=np.float32) * 0.55, 0.0, 1.0)
    icon = Image.fromarray((bg * 255.0).astype(np.uint8)).convert("RGBA")
    mask = Image.new("L", (ss, ss), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, ss - 1, ss - 1], radius=int(ss * 0.225), fill=255)
    icon.putalpha(mask)

    emb = emblem_layer(ss, scale=1.0)
    icon = Image.alpha_composite(icon, emb)
    # Subtle inner highlight border.
    border = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))
    ImageDraw.Draw(border).rounded_rectangle([6, 6, ss - 7, ss - 7], radius=int(ss * 0.22), outline=(190, 230, 255, 40), width=8)
    icon = Image.alpha_composite(icon, border)
    icon = icon.resize((s, s), Image.Resampling.LANCZOS)

    app_icon = os.path.join(ASSETS, "app-icon.png")
    icon.save(app_icon, optimize=True)
    print("wrote", app_icon, icon.size)

    # Adaptive foreground: emblem only, kept inside the 66% safe zone.
    fg_ss = 1024
    fg = emblem_layer(fg_ss, scale=0.80)
    # Recentre the emblem group vertically on the canvas.
    fg = fg.resize((s, s), Image.Resampling.LANCZOS)

    densities_legacy = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    densities_adaptive = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}
    for density, px in densities_legacy.items():
        folder = os.path.join(RES, f"mipmap-{density}")
        os.makedirs(folder, exist_ok=True)
        icon.resize((px, px), Image.Resampling.LANCZOS).save(os.path.join(folder, "ic_launcher.png"), optimize=True)
    mono = monochrome_layer(fg_ss, scale=0.80).resize((s, s), Image.Resampling.LANCZOS)
    for density, px in densities_adaptive.items():
        folder = os.path.join(RES, f"mipmap-{density}")
        os.makedirs(folder, exist_ok=True)
        fg.resize((px, px), Image.Resampling.LANCZOS).save(os.path.join(folder, "ic_launcher_foreground.png"), optimize=True)
        mono.resize((px, px), Image.Resampling.LANCZOS).save(os.path.join(folder, "ic_launcher_monochrome.png"), optimize=True)

    anydpi = os.path.join(RES, "mipmap-anydpi-v26")
    os.makedirs(anydpi, exist_ok=True)
    with open(os.path.join(anydpi, "ic_launcher.xml"), "w", encoding="utf-8") as f:
        f.write(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
            '    <background android:drawable="@color/ic_launcher_background"/>\n'
            '    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n'
            '    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>\n'
            '</adaptive-icon>\n'
        )
    values = os.path.join(RES, "values")
    os.makedirs(values, exist_ok=True)
    with open(os.path.join(values, "colors.xml"), "w", encoding="utf-8") as f:
        f.write(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            '<resources>\n'
            '    <color name="ic_launcher_background">#081A33</color>\n'
            '</resources>\n'
        )
    print("wrote Android launcher icons into", RES)


if __name__ == "__main__":
    make_night()
    make_day()
    make_icons()
