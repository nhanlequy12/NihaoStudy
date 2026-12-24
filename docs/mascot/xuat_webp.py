"""PNG của render.mjs -> public/mascot/*.webp: cắt sát nhân vật, cạnh dài tối đa 1024px; assist thêm bản 256px.
python docs/mascot/xuat_webp.py <thư mục PNG>"""
import sys
from pathlib import Path
from PIL import Image

for f in sorted(Path(sys.argv[1]).glob("*.png")):
    im = Image.open(f).convert("RGBA")
    im = im.crop(im.getchannel("A").point(lambda a: 255 if a > 8 else 0).getbbox())
    im.thumbnail((1024, 1024), Image.LANCZOS)
    for name, size in [(f.stem, None)] + ([("assist-256", 256)] if f.stem == "assist" else []):
        o = im.copy()
        if size:
            o.thumbnail((size, size), Image.LANCZOS)
        out = Path("public/mascot") / f"{name}.webp"
        o.save(out, quality=80, alpha_quality=85, method=6)
        print(out.name, o.size, f"{out.stat().st_size // 1024}KB")
