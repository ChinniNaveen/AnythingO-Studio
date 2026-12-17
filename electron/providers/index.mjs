// Default AnythingO Studio Provider Adapter Registry instance & helpers.
import { createProviderRegistry, validateAdapter } from './registry.mjs';
import {
  BUILTIN_ADAPTERS,
  PICTURE_SIZES,
  QWEN_2512_GGUF,
  buildQwen21FirstFrameGraph,
  buildQwen2512CommercialGraph,
  buildQwenEdit2511Graph,
  buildWan22ClipGraph,
  pollComfyGraph,
  progressTracker,
  submitComfyGraph,
} from './adapters.mjs';

export const defaultProviderRegistry = createProviderRegistry(BUILTIN_ADAPTERS);

/** Summarizes the active image & video providers resolved for a film board's `makers` settings (defaults to "On this PC"). */
export function describeBoardProviders(makers = {}, { registry = defaultProviderRegistry } = {}) {
  const commercial = makers?.pictures === 'commercial' || makers?.image === 'qwen-2512' || makers?.image === 'local-qwen-2512' || !makers?.image;
  const imageAdapter = registry.resolve({
    kind: 'image',
    mode: 'first',
    maker: makers?.image || '',
    commercial,
  });
  const videoAdapter = registry.resolve({
    kind: 'video',
    maker: makers?.video || '',
    h3Mode: makers?.h3 ? 'ref2va' : '',
  });
  return {
    image: imageAdapter ? {
      id: imageAdapter.id,
      name: imageAdapter.name,
      local: imageAdapter.local,
      commercial: imageAdapter.commercial,
      costUsd: registry.estimateCost(imageAdapter.id, { kind: 'image' }),
      capabilities: imageAdapter.capabilities,
    } : null,
    video: videoAdapter ? {
      id: videoAdapter.id,
      name: videoAdapter.name,
      local: videoAdapter.local,
      commercial: videoAdapter.commercial,
      licenceGate: videoAdapter.licenceGate,
      costUsd: registry.estimateCost(videoAdapter.id, { kind: 'video' }),
      capabilities: videoAdapter.capabilities,
    } : null,
  };
}

export {
  BUILTIN_ADAPTERS,
  PICTURE_SIZES,
  QWEN_2512_GGUF,
  buildQwen21FirstFrameGraph,
  buildQwen2512CommercialGraph,
  buildQwenEdit2511Graph,
  buildWan22ClipGraph,
  createProviderRegistry,
  pollComfyGraph,
  progressTracker,
  submitComfyGraph,
  validateAdapter,
};
