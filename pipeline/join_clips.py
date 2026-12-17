"""Join clips in order into one H.264 video, optionally adding one soundtrack.

Usage: join_clips.py <out.mp4> <flash before> <clip> [clip ...]
  flash before: 1-based clip number that gets a 3-frame blue-white flash cut in front of it, or 0 for none.
  A clip argument may also be program output or a JSON list of outputs (as AnythingOFlow passes a loop's
  results); the last .mp4 path in each output is used.
All clips are scaled to the first clip's size and frame rate. Run with ComfyUI's Python (needs av, numpy).
"""
import json, os, subprocess, sys, tempfile
from fractions import Fraction
import av
import numpy as np


def clip_paths(arg):
    try:
        items = json.loads(arg)
    except ValueError:
        items = [arg]
    if not isinstance(items, list):
        items = [items]
    paths = []
    for item in items:
        lines = [line.strip() for line in str(item).splitlines() if line.strip().lower().endswith(".mp4")]
        if lines:
            paths.append(lines[-1])
    return paths


if len(sys.argv) < 4:
    sys.exit(__doc__)
out_path, flash_before = sys.argv[1], int(sys.argv[2])
args = sys.argv[3:]
soundtrack, ffmpeg = None, 'ffmpeg'
while args and args[0] in ('--audio', '--ffmpeg'):
    if len(args) < 2: sys.exit('Missing value after ' + args[0])
    if args[0] == '--audio': soundtrack = args[1]
    else: ffmpeg = args[1]
    args = args[2:]
clips = [p for arg in args for p in clip_paths(arg)]
if not clips:
    sys.exit("No .mp4 clips given.")
first = av.open(clips[0]).streams.video[0]
W, H, fps = first.codec_context.width, first.codec_context.height, Fraction(first.average_rate).limit_denominator(1000)
if soundtrack and not os.path.isfile(soundtrack):
    sys.exit('Soundtrack not found: ' + soundtrack)
# Keep the existing rough cut intact if encoding or audio muxing fails.
work_dir = os.path.dirname(os.path.abspath(out_path))
temp = tempfile.TemporaryDirectory(prefix='.rough-cut-', dir=work_dir)
video_path = os.path.join(temp.name, 'picture.mp4')
out = av.open(video_path, "w")
vs = out.add_stream("libx264", rate=fps)
vs.width, vs.height, vs.pix_fmt = W, H, "yuv420p"
vs.options = {"crf": "18", "preset": "medium"}
count = 0


def write(img):
    global count
    frame = av.VideoFrame.from_ndarray(img, format="rgb24")
    for packet in vs.encode(frame):
        out.mux(packet)
    count += 1


for n, path in enumerate(clips, 1):
    if n == flash_before:
        for level in (1.0, 0.75, 0.4):
            write(np.full((H, W, 3), (int(200 * level + 55), int(225 * level + 30), 255), dtype=np.uint8))
    with av.open(path) as c:
        for frame in c.decode(video=0):
            write(frame.reformat(width=W, height=H, format="rgb24").to_ndarray())
for packet in vs.encode():
    out.mux(packet)
out.close()
if soundtrack:
    final = os.path.join(temp.name, 'with-audio.mp4')
    subprocess.run([ffmpeg, '-y', '-v', 'error', '-i', video_path, '-i', soundtrack,
                    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac',
                    '-af', 'apad', '-shortest', final], check=True)
else:
    final = video_path
os.replace(final, out_path)
temp.cleanup()
print(f"{out_path}: {len(clips)} clips, {count} frames, {count / fps:.1f} s at {float(fps):.0f} fps")
