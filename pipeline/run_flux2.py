"""Generate stills with FLUX.2 dev using character reference images (official template layout).

Usage: run_flux2.py <prompts.txt> <refs dir> <out dir> [seed seed ...]
Line format: shot | refs=a.png,b.png[,c.png] | prompt   (same file format as run_qwen.py)
"""
import json, os, shutil, sys, time, urllib.request, uuid

HOST = os.environ.get("FILM_COMFY_URL", "http://127.0.0.1:8188")
COMFY = os.environ["FILM_COMFY_DIR"]  # ComfyUI folder with input/ and output/, set from project.json
prompts, refs_dir, out_dir = sys.argv[1:4]
seeds = [int(s) for s in sys.argv[4:]] or [101, 202]
W = int(os.environ.get("FLUX_W", 1344))            # 16:9-ish, multiples of 16
H = int(os.environ.get("FLUX_H", 768))
STEPS = int(os.environ.get("FLUX_STEPS", 8))
GUIDANCE = 4.0
TAG = os.environ.get("FLUX_TAG", "")
LORA = os.environ.get("FLUX_LORA", "1") == "1"           # 0 = full-quality sampling without the Turbo LoRA
REFINE = float(os.environ.get("FLUX_REFINE", "0"))       # >0: img2img refine pass at this denoise


def graph(refs, pos, seed, prefix):
    g = {
        "1": {"class_type": "UnetLoaderGGUF", "inputs": {"unet_name": "flux2-dev-Q4_K_M.gguf"}},
        "2": {"class_type": "LoraLoaderModelOnly", "inputs": {"model": ["1", 0], "strength_model": 1.0,
              "lora_name": "Flux2TurboComfyv2.safetensors"}},
        "3": {"class_type": "CLIPLoader", "inputs": {"clip_name": "mistral_3_small_flux2_fp8.safetensors", "type": "flux2"}},
        "4": {"class_type": "VAELoader", "inputs": {"vae_name": "flux2-vae.safetensors"}},
        "5": {"class_type": "CLIPTextEncode", "inputs": {"clip": ["3", 0], "text": pos}},
    }
    cond = ["5", 0]
    for i, r in enumerate(refs, 1):
        g[f"r{i}"] = {"class_type": "LoadImage", "inputs": {"image": r}}
        g[f"s{i}"] = {"class_type": "ImageScaleToTotalPixels", "inputs": {"image": [f"r{i}", 0], "upscale_method": "area",
                      "megapixels": 1.0, "resolution_steps": 1}}
        g[f"e{i}"] = {"class_type": "VAEEncode", "inputs": {"pixels": [f"s{i}", 0], "vae": ["4", 0]}}
        g[f"l{i}"] = {"class_type": "ReferenceLatent", "inputs": {"conditioning": cond, "latent": [f"e{i}", 0]}}
        cond = [f"l{i}", 0]
    g["6"] = {"class_type": "FluxGuidance", "inputs": {"conditioning": cond, "guidance": GUIDANCE}}
    model = ["2", 0] if LORA else ["1", 0]
    if not LORA:
        del g["2"]
    g["7"] = {"class_type": "BasicGuider", "inputs": {"model": model, "conditioning": ["6", 0]}}
    g["8"] = {"class_type": "RandomNoise", "inputs": {"noise_seed": seed}}
    g["9"] = {"class_type": "KSamplerSelect", "inputs": {"sampler_name": "euler"}}
    g["10"] = {"class_type": "Flux2Scheduler", "inputs": {"steps": STEPS, "width": W, "height": H}}
    g["11"] = {"class_type": "EmptyFlux2LatentImage", "inputs": {"width": W, "height": H, "batch_size": 1}}
    g["12"] = {"class_type": "SamplerCustomAdvanced", "inputs": {"noise": ["8", 0], "guider": ["7", 0], "sampler": ["9", 0],
               "sigmas": ["10", 0], "latent_image": ["11", 0]}}
    latent = ["12", 0]
    if REFINE > 0:
        # second pass over the finished latent at low denoise: sharpens skin, hair, fabric and wet surfaces
        g["20"] = {"class_type": "KSampler", "inputs": {"model": model, "seed": seed + 1, "steps": STEPS, "cfg": 1.0,
                   "sampler_name": "euler", "scheduler": "simple", "positive": ["6", 0], "negative": ["6", 0],
                   "latent_image": latent, "denoise": REFINE}}
        latent = ["20", 0]
    g["13"] = {"class_type": "VAEDecode", "inputs": {"samples": latent, "vae": ["4", 0]}}
    g["14"] = {"class_type": "SaveImage", "inputs": {"images": ["13", 0], "filename_prefix": f"newstills-flux2/{prefix}"}}
    return g


def submit(g):
    """Queue at the front so stills run ahead of any video jobs."""
    try:
        source = open(os.path.join(COMFY, 'server.py'), encoding='utf-8').read()
        targeted = "json_data.get('prompt_id')" in source and "item[1] == prompt_id" in source and 'json_data.get("prompt_id")' in source
    except OSError:
        targeted = False
    body = {"prompt": g, "front": True}
    if targeted:
        body['prompt_id'] = str(uuid.uuid4())
        print('ANYTHINGOFLOW_COMFY_JOB ' + json.dumps({'url': HOST, 'id': body['prompt_id'], 'targeted': True}), flush=True)
    req = urllib.request.Request(HOST + "/prompt", json.dumps(body).encode(), {"Content-Type": "application/json"})
    pid = json.load(urllib.request.urlopen(req))["prompt_id"]
    print('ANYTHINGOFLOW_COMFY_JOB ' + json.dumps({'url': HOST, 'id': pid, 'targeted': targeted}), flush=True)
    return pid


def wait(pid, t0):
    while True:
        time.sleep(3)
        h = json.load(urllib.request.urlopen(f"{HOST}/history/{pid}"))
        if pid in h and (h[pid]["status"].get("completed") or h[pid]["status"].get("status_str") == "error"):
            break
    st, files, err = h[pid]["status"], [], ""
    for m in st.get("messages", []):
        if m[0] == "execution_error":
            err = f"{m[1].get('node_type')}: {m[1].get('exception_message')}".replace("\n", " ")[:300]
    for node in h[pid]["outputs"].values():
        for item in node.get("images", []):
            if item.get("type") == "output":
                dst = os.path.join(out_dir, item["filename"])
                shutil.copy2(os.path.join(COMFY, "output", item.get("subfolder", ""), item["filename"]), dst)
                files.append(dst)
    return st.get("status_str"), time.time() - t0, files, err


os.makedirs(out_dir, exist_ok=True)
jobs = []
for line in open(prompts, encoding="utf-8-sig"):
    if not line.startswith("scene-"):
        continue
    shot, refs, pos = [p.strip() for p in line.split(" | ", 2)]
    paths = refs[5:].split(",")
    refs = [os.path.basename(p) for p in paths]
    for p, r in zip(paths, refs):
        shutil.copy2(os.path.join(refs_dir, p), os.path.join(COMFY, "input", r))
    for seed in seeds:
        prefix = f"{shot[6:]}_flux2{TAG}_seed{seed}"
        if any(f.startswith(prefix + "_") for f in os.listdir(out_dir)):
            print(f"{shot} seed={seed} already done, skipping", flush=True)
            continue
        jobs.append((shot, seed, graph(refs, pos, seed, prefix)))
# "front" puts each job at the head of the queue, so submit in reverse to keep story order
t0 = time.time()
pids = {id(g): submit(g) for _, _, g in reversed(jobs)}
for shot, seed, g in jobs:
    status, secs, files, err = wait(pids[id(g)], t0)
    print(f"{shot} seed={seed} status={status} done_at={secs:.0f}s {err} {files}", flush=True)
    if status != 'success' or not files:
        sys.exit(f'{shot} seed={seed}: ComfyUI did not produce a still: {err or status}')
