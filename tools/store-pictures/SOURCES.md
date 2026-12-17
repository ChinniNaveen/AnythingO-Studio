# Store pictures: the files we upload to our pictures folder

Each file here is uploaded with `node tools/publish-pictures.mjs tools/store-pictures/<file>` to the bucket `flows`,
folder `pictures/`, where Studio reads it (`PICTURE_BASE`). A file already online is never replaced unless `--replace` is given.

| File | Kind | Used on | Taken from (18 Nov 2026) |
|---|---|---|---|
| qwen-image.webp | logo | Qwen-Image 2.1, Qwen-Image for Mac | The Qwen-Image 2.1 logo on huggingface.co/Qwen/Qwen-Image-2.1 |
| qwen-image-edit.webp | logo | Qwen-Image Edit 2511 and its lighter and Mac versions | qwen_image_edit_logo.png, linked from Qwen's Edit page |
| wan.webp | logo | Wan 2.2, its lighter versions, Wan 2.2 VACE Fun | assets/logo.png in github.com/Wan-Video/Wan2.2 |
| infinitetalk.webp | logo | InfiniteTalk | assets/logo2.jpg in github.com/MeiGen-AI/InfiniteTalk |

Logos are shown unchanged (trimmed and scaled to 640 wide), only to name the maker's model.
