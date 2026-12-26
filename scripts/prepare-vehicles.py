"""Prepare the supplied rear-view vehicle PNGs for the KittaCarDeck gallery.

Run from the project root:  python scripts/prepare-vehicles.py
Needs Pillow and NumPy.

Source images are in scripts/vehicle-source/. Each source image is:
- reduced to its main car (stray edge fragments removed),
- cleaned of the white background halo,
- patched to remove brand badges,
- scaled to a common 840x640 transparent canvas with the same ground line.

The canvas matches the dashboard overlay position, so every car sits in the
same place on the highway background.
"""
import os
from collections import deque
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "scripts", "vehicle-source")
OUT = os.path.join(ROOT, "client", "public", "assets", "vehicles")
W, H = 840, 640
CX = 420
GROUND_Y = 628
MAX_W, MAX_H = 790, 600

# Native source coordinates (x0, y0, x1, y1) of visible brand badges to remove.
BADGES = {
    "generic_hatchback": [(119, 89, 141, 113)],
    "generic_sedan": [],
    "generic_suv": [],
    "hyundai_creta": [(140, 95, 164, 112)],
    "hyundai_i20": [(140, 91, 168, 111), (146, 110, 169, 128)],
    "kia_carens": [],
    "mahindra_xuv700": [(137, 91, 165, 111)],
    "maruti_baleno": [],
    "maruti_brezza": [(138, 86, 169, 113)],
    "maruti_swift": [(139, 83, 167, 108)],
    "maruti_swift_dzire": [(136, 79, 170, 107)],
    "tata_nexon": [],
    "tata_punch": [(135, 89, 167, 113)],
    "toyota_innova": [(133, 87, 167, 118)],
}

# Output file keys, display names, and short dashboard brand names.
VEHICLES = [
    ("maruti_swift_dzire", "dzire", "Maruti Swift Dzire", "SWIFT DZIRE"),
    ("maruti_swift", "swift", "Maruti Swift", "SWIFT"),
    ("hyundai_creta", "creta", "Hyundai Creta", "CRETA"),
    ("tata_nexon", "nexon", "Tata Nexon", "NEXON"),
    ("maruti_baleno", "baleno", "Maruti Baleno", "BALENO"),
    ("maruti_brezza", "brezza", "Maruti Brezza", "BREZZA"),
    ("hyundai_i20", "i20", "Hyundai i20", "i20"),
    ("kia_carens", "carens", "Kia Carens", "CARENS"),
    ("mahindra_xuv700", "xuv700", "Mahindra XUV700", "XUV700"),
    ("tata_punch", "punch", "Tata Punch", "PUNCH"),
    ("toyota_innova", "innova", "Toyota Innova", "INNOVA"),
    ("generic_hatchback", "hatchback", "Hatchback", "HATCHBACK"),
    ("generic_sedan", "sedan", "Sedan", "SEDAN"),
    ("generic_suv", "suv", "SUV", "SUV"),
]


def keep_largest_component(alpha):
    """Zero out small stray alpha fragments, keeping only the main car."""
    mask = alpha > 16
    h, w = mask.shape
    seen = np.zeros_like(mask, dtype=bool)
    best = []
    for y in range(h):
        for x in range(w):
            if not mask[y, x] or seen[y, x]:
                continue
            comp = []
            q = deque([(y, x)])
            seen[y, x] = True
            while q:
                cy, cx = q.popleft()
                comp.append((cy, cx))
                for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                    if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        q.append((ny, nx))
            if len(comp) > len(best):
                best = comp
    out = np.zeros_like(alpha)
    ys = np.array([p[0] for p in best])
    xs = np.array([p[1] for p in best])
    out[ys, xs] = alpha[ys, xs]
    return out


def patch_badge(im, box):
    """Fill a badge rectangle by interpolating the surrounding body colour."""
    x0, y0, x1, y1 = box
    arr = np.asarray(im).astype(np.float32)
    h, w = arr.shape[:2]
    for y in range(max(0, y0), min(h, y1 + 1)):
        lx0, lx1 = max(0, x0 - 4), max(1, x0)
        rx0, rx1 = min(w - 1, x1), min(w, x1 + 4)
        left = arr[y, lx0:lx1, :3].mean(axis=0)
        right = arr[y, rx0:rx1, :3].mean(axis=0)
        span = max(1, x1 - x0)
        for x in range(max(0, x0), min(w, x1 + 1)):
            t = (x - x0) / span
            arr[y, x, :3] = left * (1 - t) + right * t
            arr[y, x, 3] = 255.0
    # Soften the patch border a little.
    patch = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")
    region = patch.crop((max(0, x0 - 2), max(0, y0 - 2), min(w, x1 + 3), min(h, y1 + 3)))
    region = region.filter(ImageFilter.GaussianBlur(0.6))
    patch.paste(region, (max(0, x0 - 2), max(0, y0 - 2)))
    # Keep pixels outside the patch untouched.
    orig = np.asarray(im).astype(np.uint8)
    out = np.asarray(patch).astype(np.uint8)
    orig[max(0, y0 - 2):min(h, y1 + 3), max(0, x0 - 2):min(w, x1 + 3)] = out[max(0, y0 - 2):min(h, y1 + 3), max(0, x0 - 2):min(w, x1 + 3)]
    return Image.fromarray(orig, "RGBA")


def clean_alpha(im, radius=1):
    """Remove the white outline around the car by flooding in from outside.

    The supplied PNGs have transparent corners, but the car sits on an opaque
    white blob. Flood fill from the transparent border through near-white,
    low-saturation pixels removes that blob and leaves the car body.
    """
    arr = np.asarray(im).astype(np.uint8).copy()
    h, w = arr.shape[:2]
    rgb = arr[..., :3].astype(np.int16)
    alpha = arr[..., 3]
    mn = rgb.min(axis=2)
    mx = rgb.max(axis=2)
    whiteish = (mn >= 214) & ((mx - mn) <= 24)
    outside = alpha < 30
    removable = outside | whiteish
    bg = np.zeros((h, w), dtype=bool)
    q = deque()
    for x in range(w):
        for y in (0, h - 1):
            if removable[y, x] and not bg[y, x]:
                bg[y, x] = True
                q.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if removable[y, x] and not bg[y, x]:
                bg[y, x] = True
                q.append((y, x))
    while q:
        cy, cx = q.popleft()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and removable[ny, nx] and not bg[ny, nx]:
                bg[ny, nx] = True
                q.append((ny, nx))
    alpha = np.where(bg, 0, alpha)
    alpha = keep_largest_component(alpha)
    arr[..., 3] = alpha
    if radius > 0:
        mask = Image.fromarray(((alpha > 40) * 255).astype(np.uint8), "L")
        eroded = mask.filter(ImageFilter.MinFilter(radius * 2 + 1))
        new_alpha = Image.composite(Image.fromarray(alpha, "L"), Image.new("L", (w, h), 0), eroded)
    else:
        new_alpha = Image.fromarray(alpha, "L")
    # Feather the edge and drop faint fringe alpha.
    new_alpha = new_alpha.filter(ImageFilter.GaussianBlur(0.55))
    a = np.asarray(new_alpha).astype(np.float32)
    a[a < 24] = 0
    arr[..., 3] = np.clip(a, 0, 255).astype(np.uint8)
    return Image.fromarray(arr, "RGBA")


def build(source_name, key):
    im = Image.open(os.path.join(SRC, source_name + ".png")).convert("RGBA")
    for box in BADGES.get(source_name, []):
        im = patch_badge(im, box)
    im = clean_alpha(im)
    bbox = im.getbbox()
    if bbox:
        im = im.crop(bbox)
    scale = min(MAX_W / im.width, MAX_H / im.height)
    nw, nh = max(1, round(im.width * scale)), max(1, round(im.height * scale))
    im = im.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    x = CX - nw // 2
    y = GROUND_Y - nh
    canvas.alpha_composite(im, (x, y))
    path = os.path.join(OUT, f"vehicle-{key}.png")
    canvas.save(path, optimize=True)
    print(key, canvas.size, "car box", (x, y, nw, nh))
    return path


def main():
    os.makedirs(OUT, exist_ok=True)
    # Remove old vehicle graphics that are no longer part of the set.
    wanted = {f"vehicle-{key}.png" for _, key, _, _ in VEHICLES}
    for name in os.listdir(OUT):
        if name.startswith("vehicle-") and name not in wanted:
            os.remove(os.path.join(OUT, name))
    for source_name, key, _label, _brand in VEHICLES:
        build(source_name, key)
    sheet = Image.new("RGB", (W, H), (34, 48, 66))
    for i, (_s, key, _l, _b) in enumerate(VEHICLES):
        tile = Image.open(os.path.join(OUT, f"vehicle-{key}.png")).convert("RGBA")
        bg = Image.new("RGBA", (W, H), (34, 48, 66, 255))
        if i == 0:
            sheet = bg.resize((W * 2, H * 2)).convert("RGB")
        bg.alpha_composite(tile)
    print("wrote", len(VEHICLES), "vehicle graphics to", OUT)


if __name__ == "__main__":
    main()
