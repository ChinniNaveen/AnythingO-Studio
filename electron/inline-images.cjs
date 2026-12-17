const fs = require('fs');
const path = require('path');

// fal needs image URLs. A local picture path in a *_image_url field, or in a *_image_urls list, is sent inline as a
// data URI, so pictures on the PC work without uploading them first. Empty list entries (unused reference slots)
// are dropped.
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

function inlineOne(value) {
  if (typeof value !== 'string' || /^(https?|data):/i.test(value)) return value;
  const type = IMAGE_TYPES[path.extname(value).toLowerCase()];
  if (!type || !path.isAbsolute(value)) return value;
  if (!fs.existsSync(value)) throw new Error(`Picture not found: ${value}. Check the path in the step's details.`);
  if (fs.statSync(value).size > 10 * 1024 * 1024) throw new Error(`${path.basename(value)} is over 10 MB. Use a smaller picture.`);
  return `data:${type};base64,${fs.readFileSync(value).toString('base64')}`;
}

function inlineLocalImages(body) {
  if (typeof body !== 'string' || !body.trim()) return body;
  let data;
  try { data = JSON.parse(body); } catch { return body; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return body;
  for (const [field, value] of Object.entries(data)) {
    if (field.endsWith('image_url')) data[field] = inlineOne(value);
    else if (field.endsWith('image_urls') && Array.isArray(value)) {
      data[field] = value.filter((item) => typeof item !== 'string' || item.trim()).map((item) => inlineOne(typeof item === 'string' ? item.trim() : item));
    }
  }
  return JSON.stringify(data);
}

module.exports = { inlineLocalImages };
