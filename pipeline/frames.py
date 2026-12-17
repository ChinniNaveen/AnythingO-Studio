"""Small images for the automatic checks, and the last frame of a clip for the next shot.

Usage:
  frames.py still <image> <out.jpg>            resized copy (768 px wide) for the vision model
  frames.py clip <clip.mp4> <out dir> <name>   <name>-start/-mid/-end.jpg (768 px) and <name>-last.png (full size)
Needs PIL and av.
"""
import os, sys
from PIL import Image

WIDTH = 768


def small(im, path):
    im = im.convert("RGB")
    im.thumbnail((WIDTH, WIDTH))
    im.save(path, quality=88)
    print(path)


if len(sys.argv) == 4 and sys.argv[1] == "still":
    small(Image.open(sys.argv[2]), sys.argv[3])
elif len(sys.argv) == 5 and sys.argv[1] == "clip":
    import av
    clip, out_dir, name = sys.argv[2:5]
    os.makedirs(out_dir, exist_ok=True)
    with av.open(clip) as c:
        frames = [f.to_image() for f in c.decode(video=0)]
    if not frames:
        sys.exit(f"No frames in {clip}")
    for label, i in (("start", 0), ("mid", len(frames) // 2), ("end", len(frames) - 1)):
        small(frames[i], os.path.join(out_dir, f"{name}-{label}.jpg"))
    last = os.path.join(out_dir, f"{name}-last.png")
    frames[-1].save(last)
    print(last)
else:
    sys.exit(__doc__)
