"""Make and pick stills for one shot (used by AnythingOFlow's "scene from shot list" flow).

Usage:
  shot_still.py make <shot-id> <refs> <prompt> <refs dir> <variants dir> [seed seed ...]
      Renders FLUX.2 variants with run_flux2.py (refs: comma-separated file names in <refs dir>, or full paths),
      saves a side-by-side sheet <variants dir>\\<shot-id>_variants.jpg and prints one variant path per line.
  shot_still.py pick <shot-id> <variants dir> <number> <stills dir>
      Copies variant <number> (1 = first seed) to <stills dir>\\<shot-id>.png and prints that path.
Run with a Python that has PIL (for the sheet).
"""
import glob, os, shutil, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))


def variants(shot, folder):
    return sorted(glob.glob(os.path.join(folder, f"{shot[6:]}_flux2_seed*_*.png")),
                  key=lambda p: int(os.path.basename(p).split("_seed")[1].split("_")[0]))


def make(shot, refs, prompt, refs_dir, out_dir, seeds):
    os.makedirs(out_dir, exist_ok=True)
    hold = os.path.join(out_dir, "HOLD")
    if os.path.exists(hold):  # a person paused the scene; delete HOLD to continue
        print(f"{shot}: paused - delete {hold} to continue", flush=True)
        while os.path.exists(hold):
            time.sleep(3)
    prompts = os.path.join(out_dir, f"{shot}_prompt.txt")
    with open(prompts, "w", encoding="utf-8") as f:
        f.write(f"{shot} | refs={refs} | {' '.join(prompt.split())}\n")
    code = subprocess.call([sys.executable, "-I", os.path.join(HERE, "run_flux2.py"), prompts, refs_dir, out_dir, *seeds])
    found = variants(shot, out_dir)
    if code or not found:
        sys.exit(f"run_flux2.py made no stills for {shot} (exit code {code}).")
    from PIL import Image, ImageDraw
    thumbs = []
    for i, path in enumerate(found, 1):
        im = Image.open(path).convert("RGB")
        im.thumbnail((960, 540))
        ImageDraw.Draw(im).text((12, 10), str(i), fill="yellow")
        thumbs.append(im)
    sheet = Image.new("RGB", (sum(t.width for t in thumbs), max(t.height for t in thumbs)))
    x = 0
    for t in thumbs:
        sheet.paste(t, (x, 0)); x += t.width
    sheet.save(os.path.join(out_dir, f"{shot}_variants.jpg"), quality=88)
    print("\n".join(found))


def pick(shot, out_dir, number, stills_dir):
    found = variants(shot, out_dir)
    index = int(number) - 1
    if not 0 <= index < len(found):
        sys.exit(f"Choose a variant between 1 and {len(found)} for {shot}.")
    os.makedirs(stills_dir, exist_ok=True)
    target = os.path.join(stills_dir, f"{shot}.png")
    shutil.copy2(found[index], target)
    print(target)


if __name__ == "__main__":
    if len(sys.argv) >= 7 and sys.argv[1] == "make":
        make(*sys.argv[2:7], sys.argv[7:] or ["101", "202"])
    elif len(sys.argv) == 6 and sys.argv[1] == "pick":
        pick(*sys.argv[2:6])
    else:
        sys.exit(__doc__)
