# AnythingO Studio & ComfyUI Setup Guide

AnythingO Studio connects to any local or network [ComfyUI](https://comfy.org/download/) instance over HTTP (`http://127.0.0.1:8188` by default) to generate character sheets, stills, image edits, and AI video clips locally on your GPU.

## 1. Install ComfyUI
1. Download **ComfyUI Desktop** or the portable package from [comfy.org/download](https://comfy.org/download/).
2. Start ComfyUI and confirm it answers at `http://127.0.0.1:8188` (or configure your custom address in **Plugins → On this PC → ComfyUI**).
3. In AnythingO Studio, open **Settings → Set up this computer** (or **Plugins → On this PC**) and click **Locate folder…** if you want Studio to manage starting/stopping your local ComfyUI install.

## 2. Recommended Commercial-Safe Local Models (12 GB VRAM / 32 GB RAM)
- **Images (Apache-2.0):** `Qwen-Image 2512` (`diffusion_models`, `text_encoders`, `vae`)
- **Image Editing (Apache-2.0):** `Qwen-Image Edit 2511` (`GGUF Q4_K_M` + Lightning 8-step LoRA)
- **Video (Apache-2.0):** `Wan 2.2 I2V A14B` (`GGUF Q4_K_S` / `Q5_K_M` + 4-step LightX2V LoRAs + `umt5_xxl` + `wan_2.1_vae`)
- **Optional Local LLM:** [Ollama](https://ollama.com/download) (`http://127.0.0.1:11434`) for local story/prompt assistance.

> **Important:** Always verify each model's license before commercial or public distribution. Studio displays each model's license and disk requirements before download inside **Plugins → Models**.

## 3. Sharing Model Folders (`extra_model_paths.yaml`)
To keep large weights out of your ComfyUI install directory, configure `ComfyUI/extra_model_paths.yaml` pointing to your dedicated model storage folder (`diffusion_models`, `loras`, `text_encoders`, `vae`, `upscale_models`).

## 4. Common Troubleshooting
| Symptom | Fix |
| :--- | :--- |
| **"ComfyUI isn't running"** | Start ComfyUI (or click **Start** in **Plugins → On this PC → ComfyUI**) and verify port `8188`. |
| **Solid black Qwen-Image Edit output** | Run ComfyUI **without** `--use-sage-attention` when generating Qwen-Image Edit stills (SageAttention can produce NaN black frames on 16-channel edit passes). |
| **Out of VRAM / RAM** | Close heavy background apps, run one GPU job at a time, use `Free GPU memory` in **Plugins → On this PC**, or switch that shot to a bring-your-own-key online model. |
| **HTTP 400 from ComfyUI** | Check that the model filename configured in the workflow matches a file actually present in ComfyUI's model list. |
