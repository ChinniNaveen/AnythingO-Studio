"""Wan 2.2 I2V film pipeline: render -> (AI upscale | resize) to 1920x1080 -> RIFE 2x (32 fps).

Usage:
  run_film.py <prompts.txt> <out dir>                 render every scene line (skips scenes already done)
  run_film.py --post-test <in.mp4> <out dir>          compare upscale variants on an existing 16 fps clip

Prompt line: scene-NN | key=value | ... | prompt
  mode=hero  -> native 1280x720, 4 steps, no AI upscale (lanczos to 1080p)
  flf=1      -> first+last frame mode, the still is used as both frames
  seed=N, upscale=<model>, blend=<0-1, share of plain resize mixed in>
"""
import csv, json, os, shutil, subprocess, sys, threading, time, urllib.request, uuid

HOST = os.environ.get("FILM_COMFY_URL", "http://127.0.0.1:8188")
COMFY = os.environ["FILM_COMFY_DIR"]  # ComfyUI folder with input/ and output/, set from project.json
STILLS = os.environ.get("FILM_STILLS", "")  # default folder of scene stills
NEG = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "neg.txt"), encoding="utf-8-sig").read().strip()
OUT_W, OUT_H = 1920, 1080
DEFAULTS = {"seed": 20261026, "mode": "std", "flf": 0, "upscale": "4x-UltraSharp.safetensors", "blend": 0.5,
            "img": "", "len": 81, "steps": 0, "end": "", "neg": ""}
INTS = ("seed", "flf", "len", "steps")


def settings(o):
    s = dict(w=1280, h=720, steps=4, split=2) if o["mode"] == "hero" else dict(w=832, h=480, steps=8, split=4)
    if o["steps"]:
        s.update(steps=o["steps"], split=o["steps"] // 2)
    return s


def post_nodes(g, src, o, prefix, ai_upscale):
    """Add upscale/resize + RIFE + save nodes reading IMAGE from src; returns nothing."""
    if ai_upscale:
        g["p1"] = {"class_type": "UpscaleModelLoader", "inputs": {"model_name": o["upscale"]}}
        g["p2"] = {"class_type": "ImageUpscaleWithModel", "inputs": {"upscale_model": ["p1", 0], "image": src}}
        g["p3"] = {"class_type": "ImageScale", "inputs": {"image": ["p2", 0], "upscale_method": "lanczos",
                   "width": OUT_W, "height": OUT_H, "crop": "center"}}
        up = ["p3", 0]
        if o["blend"] > 0:
            g["p4"] = {"class_type": "ImageScale", "inputs": {"image": src, "upscale_method": "lanczos",
                       "width": OUT_W, "height": OUT_H, "crop": "center"}}
            g["p5"] = {"class_type": "ImageBlend", "inputs": {"image1": up, "image2": ["p4", 0],
                       "blend_factor": o["blend"], "blend_mode": "normal"}}
            up = ["p5", 0]
        g["p6"] = {"class_type": "RIFE VFI", "inputs": {"frames": up, "ckpt_name": "rife49.pth",
                   "clear_cache_after_n_frames": 10, "multiplier": 2, "fast_mode": True, "ensemble": True,
                   "scale_factor": 1.0, "dtype": "float32", "torch_compile": False, "batch_size": 1}}
        final = ["p6", 0]
    else:
        g["p6"] = {"class_type": "RIFE VFI", "inputs": {"frames": src, "ckpt_name": "rife49.pth",
                   "clear_cache_after_n_frames": 10, "multiplier": 2, "fast_mode": True, "ensemble": True,
                   "scale_factor": 1.0, "dtype": "float32", "torch_compile": False, "batch_size": 1}}
        g["p7"] = {"class_type": "ImageScale", "inputs": {"image": ["p6", 0], "upscale_method": "lanczos",
                   "width": OUT_W, "height": OUT_H, "crop": "center"}}
        final = ["p7", 0]
    g["p8"] = {"class_type": "CreateVideo", "inputs": {"images": final, "fps": 32}}
    g["p9"] = {"class_type": "SaveVideo", "inputs": {"video": ["p8", 0], "format": "mp4",
               "filename_prefix": f"film/{prefix}_1080p32"}}


def render_graph(scene, o, pos):
    s = settings(o)
    g = {
        "1": {"class_type": "LoadImage", "inputs": {"image": f"{scene}.png"}},
        "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": "umt5_xxl_fp8_e4m3fn_scaled.safetensors", "type": "wan"}},
        "3": {"class_type": "CLIPTextEncode", "inputs": {"clip": ["2", 0], "text": pos}},
        "4": {"class_type": "CLIPTextEncode", "inputs": {"clip": ["2", 0], "text": NEG + (f", {o['neg']}" if o["neg"] else "")}},
        "5": {"class_type": "VAELoader", "inputs": {"vae_name": "wan_2.1_vae.safetensors"}},
        "6": {"class_type": "UnetLoaderGGUF", "inputs": {"unet_name": "Wan2.2-I2V-A14B-HighNoise-Q5_K_M.gguf"}},
        "7": {"class_type": "UnetLoaderGGUF", "inputs": {"unet_name": "Wan2.2-I2V-A14B-LowNoise-Q5_K_M.gguf"}},
        "8": {"class_type": "LoraLoaderModelOnly", "inputs": {"model": ["6", 0], "strength_model": 1.0,
              "lora_name": "wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors"}},
        "9": {"class_type": "LoraLoaderModelOnly", "inputs": {"model": ["7", 0], "strength_model": 1.0,
              "lora_name": "wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors"}},
        "10": {"class_type": "ModelSamplingSD3", "inputs": {"model": ["8", 0], "shift": 5.0}},
        "11": {"class_type": "ModelSamplingSD3", "inputs": {"model": ["9", 0], "shift": 5.0}},
        "13": {"class_type": "KSamplerAdvanced", "inputs": {"model": ["10", 0], "add_noise": "enable", "noise_seed": o["seed"],
               "steps": s["steps"], "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple", "positive": ["12", 0],
               "negative": ["12", 1], "latent_image": ["12", 2], "start_at_step": 0, "end_at_step": s["split"],
               "return_with_leftover_noise": "enable"}},
        "14": {"class_type": "KSamplerAdvanced", "inputs": {"model": ["11", 0], "add_noise": "disable", "noise_seed": 0,
               "steps": s["steps"], "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple", "positive": ["12", 0],
               "negative": ["12", 1], "latent_image": ["13", 0], "start_at_step": s["split"], "end_at_step": 10000,
               "return_with_leftover_noise": "disable"}},
        "15": {"class_type": "VAEDecode", "inputs": {"samples": ["14", 0], "vae": ["5", 0]}},
        "16": {"class_type": "CreateVideo", "inputs": {"images": ["15", 0], "fps": 16}},
        "17": {"class_type": "SaveVideo", "inputs": {"video": ["16", 0], "format": "mp4",
               "filename_prefix": f"film/raw/{scene}_{s['w']}x{s['h']}_16fps"}},
    }
    i2v = {"positive": ["3", 0], "negative": ["4", 0], "vae": ["5", 0], "width": s["w"], "height": s["h"],
           "length": o["len"], "batch_size": 1, "start_image": ["1", 0]}
    if o["end"]:  # a separate end still: the clip moves from the start still to this pose
        g["1e"] = {"class_type": "LoadImage", "inputs": {"image": f"{scene}-end.png"}}
        g["12"] = {"class_type": "WanFirstLastFrameToVideo", "inputs": dict(i2v, end_image=["1e", 0])}
    elif o["flf"]:
        g["12"] = {"class_type": "WanFirstLastFrameToVideo", "inputs": dict(i2v, end_image=["1", 0])}
    else:
        g["12"] = {"class_type": "WanImageToVideo", "inputs": i2v}
    post_nodes(g, ["15", 0], o, scene, ai_upscale=o["mode"] != "hero")
    return g, s


peak = {"mib": 0}
def sample_vram():
    while True:
        try:
            v = subprocess.run(["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
                               capture_output=True, text=True).stdout.strip()
            peak["mib"] = max(peak["mib"], int(v))
        except Exception:
            pass
        time.sleep(1)


def run(g, out_dir):
    """Queue graph, wait, copy saved outputs to out_dir. Returns (status, seconds, files, error)."""
    peak["mib"] = 0
    t0 = time.time()
    try:
        source = open(os.path.join(COMFY, 'server.py'), encoding='utf-8').read()
        targeted = "json_data.get('prompt_id')" in source and "item[1] == prompt_id" in source and 'json_data.get("prompt_id")' in source
    except OSError:
        targeted = False
    body = {"prompt": g, "front": True} if os.environ.get("FILM_FRONT") == "1" else {"prompt": g}
    if targeted:
        body['prompt_id'] = str(uuid.uuid4())
        print('ANYTHINGOFLOW_COMFY_JOB ' + json.dumps({'url': HOST, 'id': body['prompt_id'], 'targeted': True}), flush=True)
    req = urllib.request.Request(HOST + "/prompt", json.dumps(body).encode(), {"Content-Type": "application/json"})
    pid = json.load(urllib.request.urlopen(req))["prompt_id"]
    print('ANYTHINGOFLOW_COMFY_JOB ' + json.dumps({'url': HOST, 'id': pid, 'targeted': targeted}), flush=True)
    while True:
        time.sleep(3)
        h = json.load(urllib.request.urlopen(f"{HOST}/history/{pid}"))
        if pid in h and (h[pid]["status"].get("completed") or h[pid]["status"].get("status_str") == "error"):
            break
    st, err, files = h[pid]["status"], "", []
    for m in st.get("messages", []):
        if m[0] == "execution_error":
            err = f"{m[1].get('node_type')}: {m[1].get('exception_message')}".replace("\n", " ")[:300]
    for node in h[pid]["outputs"].values():
        for item in node.get("images", []) + node.get("videos", []):
            if item.get("type") != "output":
                continue
            sub = item.get("subfolder", "")
            dst_dir = raw_dir(out_dir) if sub.replace("\\", "/").endswith("raw") else out_dir
            os.makedirs(dst_dir, exist_ok=True)
            dst = os.path.join(dst_dir, item["filename"])
            shutil.copy2(os.path.join(COMFY, "output", sub, item["filename"]), dst)
            files.append(dst)
    return st.get("status_str"), time.time() - t0, files, err


def raw_dir(out_dir):
    """06-video layout: clips/ keeps the finished clips, the 16 fps originals go to the sibling raw/."""
    if os.path.basename(os.path.normpath(out_dir)) == "clips":
        return os.path.join(os.path.dirname(os.path.normpath(out_dir)), "raw")
    return os.path.join(out_dir, "raw")


def log_path(out_dir):
    """06-video layout: the render log lives with the prompt files in the sibling prompts/."""
    prompts_dir = os.path.join(os.path.dirname(os.path.normpath(out_dir)), "prompts")
    if os.path.basename(os.path.normpath(out_dir)) == "clips" and os.path.isdir(prompts_dir):
        return os.path.join(prompts_dir, "render-log.csv")
    return os.path.join(out_dir, "render-log.csv")


def parse(path):
    jobs = []
    for line in open(path, encoding="utf-8-sig"):
        if line.startswith("scene-") and " | " in line:
            parts = [p.strip() for p in line.split(" | ")]
            o = dict(DEFAULTS)
            for kv in parts[1:-1]:
                k, v = kv.split("=", 1)
                o[k] = float(v) if k == "blend" else int(v) if k in INTS else v
            jobs.append((parts[0], o, parts[-1]))
    return jobs


def main():
    threading.Thread(target=sample_vram, daemon=True).start()
    if sys.argv[1] == "--post-test":
        src, out_dir = sys.argv[2], sys.argv[3]
        os.makedirs(out_dir, exist_ok=True)
        name = os.path.basename(src)
        shutil.copy2(src, os.path.join(COMFY, "input", name))
        for tag, model, blend in [("V1-UltraSharp", "4x-UltraSharp.safetensors", 0.0),
                                  ("V2-UltraSharp-50pc-blend", "4x-UltraSharp.safetensors", 0.5),
                                  ("V3-RealESRGAN", "RealESRGAN_x4plus.safetensors", 0.0)]:
            g = {"s1": {"class_type": "LoadVideo", "inputs": {"file": name}},
                 "s2": {"class_type": "GetVideoComponents", "inputs": {"video": ["s1", 0]}}}
            post_nodes(g, ["s2", 0], dict(DEFAULTS, upscale=model, blend=blend), f"posttest_{tag}", ai_upscale=True)
            status, secs, files, err = run(g, out_dir)
            print(f"{tag} status={status} seconds={secs:.0f} peak_vram_mib={peak['mib']} {err} files={files}", flush=True)
        return

    prompts, out_dir = sys.argv[1], sys.argv[2]
    os.makedirs(out_dir, exist_ok=True)
    log = log_path(out_dir)
    new_log = not os.path.exists(log)
    jobs = parse(prompts)
    for n, (scene, o, pos) in enumerate(jobs, 1):
        if any(f.startswith(f"{scene}_1080p32") and f.endswith(".mp4") for f in os.listdir(out_dir)):
            print(f"[{n}/{len(jobs)}] {scene} already done, skipping", flush=True)
            continue
        shutil.copy2(o["img"] or os.path.join(STILLS, scene + ".png"), os.path.join(COMFY, "input", scene + ".png"))
        if o["end"]:
            shutil.copy2(o["end"], os.path.join(COMFY, "input", scene + "-end.png"))
        g, s = render_graph(scene, o, pos)
        status, secs, files, err = run(g, out_dir)
        up = "lanczos" if o["mode"] == "hero" else o["upscale"] + (f" blend {o['blend']}" if o["blend"] else "")
        desc = (f"{s['w']}x{s['h']} {o['len']} frames {s['steps']} steps lightx2v seed={o['seed']}{' first+last frame' if o['flf'] else ''}"
                f"{' to end still ' + os.path.basename(o['end']) if o['end'] else ''}{' +avoid' if o['neg'] else ''}"
                f"{' from ' + os.path.basename(o['img']) if o['img'] else ''}"
                f" -> {up} 1920x1080 -> RIFE 4.9 x2 32fps")
        with open(log, "a", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            if new_log:
                w.writerow(["scene", "settings", "status", "seconds", "peak_vram_mib", "files", "error", "finished"])
                new_log = False
            w.writerow([scene, desc, status, f"{secs:.0f}", peak["mib"], " ; ".join(files), err, time.strftime("%Y-%m-%d %H:%M:%S")])
        print(f"[{n}/{len(jobs)}] {scene} status={status} seconds={secs:.0f} peak_vram_mib={peak['mib']} {err}", flush=True)
        if status != 'success' or not any(f.endswith('.mp4') and '_1080p32_' in os.path.basename(f) for f in files):
            sys.exit(f'{scene}: ComfyUI did not produce the finished video: {err or status}')


main()
