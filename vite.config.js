import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Wait for initial cold dep pre-bundling and lazy workspace transforms before answering Playwright's webServer probe
// so parallel test workers never race cold esbuild / JSX compilation on first hit (dev-server-only, 0 build impact).
const DEV_PRETRANSFORM_ENTRIES = [
  '/src/SceneStudio.jsx',
  '/src/SceneViewport3D.jsx',
  '/src/MovieEditor.jsx',
  '/src/FilmBoard.jsx',
  '/src/PluginsPanel.jsx',
  '/src/VideoBreakdownModal.jsx',
  '/src/StudioPage.jsx',
  '/src/PictureEditor.jsx',
  '/src/StorageManagerModal.jsx',
];

function waitForColdDepsPlugin() {
  return {
    name: 'anythingo-wait-cold-deps',
    configureServer(server) {
      let ready = null;
      const ensureReady = () => {
        if (!ready) {
          ready = (async () => {
            try {
              const opt = server.environments?.client?.depsOptimizer;
              if (opt?.init) await opt.init();
              await server.transformRequest('/src/main.jsx');
              const pending = opt?.metadata?.depInfoList?.map((d) => d?.processing).filter(Boolean) || [];
              if (pending.length) await Promise.allSettled(pending);
              await Promise.allSettled(DEV_PRETRANSFORM_ENTRIES.map((p) => server.transformRequest(p)));
            } catch { /* non-fatal: dev server proceeds normally */ }
          })();
        }
        return ready;
      };
      server.httpServer?.once('listening', () => { ensureReady(); });
      server.middlewares.use((req, _res, next) => {
        if (req.url === '/tests/ui-fixtures/' && ready) {
          Promise.race([ready, new Promise((r) => setTimeout(r, 35000))]).then(() => next(), () => next());
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), waitForColdDepsPlugin()],
  base: './',
  // Pre-bundle all lazy-loaded workspace dependencies up front in dev so cold Playwright/dev runs never trigger
  // mid-session Vite dep re-optimization reloads (504 Outdated Optimize Dep) when 3D Studio or Steps opens first.
  optimizeDeps: {
    entries: ['index.html'],
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      'react/jsx-dev-runtime',
      '@radix-ui/react-select',
      '@xyflow/react',
      'three',
      'three/examples/jsm/controls/OrbitControls.js',
      'three/examples/jsm/controls/TransformControls.js',
      'three/examples/jsm/loaders/GLTFLoader.js',
      'zustand',
      'zustand/vanilla',
    ],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          const norm = id.replace(/\\/g, '/');
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(norm)) return 'vendor-react';
          if (/\/node_modules\/three\//.test(norm)) return 'vendor-three';
          if (/\/node_modules\/(@xyflow|d3-[a-z-]+)\//.test(norm)) return 'vendor-xyflow';
          if (/\/node_modules\/(@radix-ui|@floating-ui|aria-hidden|react-remove-scroll|react-style-singleton|use-callback-ref|use-sidecar|get-nonce|detect-node-es|zustand)\//.test(norm)) return 'vendor-ui';
          return undefined;
        },
      },
    },
  },
});
