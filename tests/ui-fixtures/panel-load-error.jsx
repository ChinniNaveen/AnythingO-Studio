import { lazy, Suspense, useState } from 'react';
import { createRoot } from 'react-dom/client';
import PanelBoundary from '../../src/PanelBoundary.jsx';
import '../../src/styles.css';

const BrokenChunk = lazy(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/SceneStudio.js')));

function AlwaysBroken() {
  throw new Error('Persistent runtime fault');
}

function Harness() {
  const [tab, setTab] = useState('lazy');
  const [reloads, setReloads] = useState(0);

  return (
    <div className="app dark film-ui">
      <header className="app-shell-header">
        <div className="header-center">
          <button type="button" onClick={() => setTab('lazy')}>Open 3D Studio</button>
          <button type="button" onClick={() => setTab('repeat')}>Open Plugins</button>
          <button type="button" onClick={() => setTab('editor')}>Open Editor</button>
          <span data-testid="reloads">Reloads: {reloads}</span>
        </div>
      </header>

      <PanelBoundary
        name="3D Studio"
        visible={tab === 'lazy'}
        onReload={() => setReloads((n) => n + 1)}
        onClose={() => setTab('editor')}
      >
        <Suspense fallback={null}>
          <BrokenChunk />
        </Suspense>
      </PanelBoundary>

      {tab === 'repeat' && (
        <PanelBoundary
          name="Plugins"
          onReload={() => setReloads((n) => n + 1)}
          onClose={() => setTab('editor')}
        >
          <AlwaysBroken />
        </PanelBoundary>
      )}

      <div style={{ display: tab === 'editor' ? 'block' : 'none', paddingTop: 72 }}>
        <div data-testid="editor-ok">Editor is unaffected</div>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<Harness />);
