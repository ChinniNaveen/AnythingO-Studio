import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import PanelBoundary from '../../src/PanelBoundary.jsx';
import '../../src/styles.css';

function BrokenPanel({ shouldThrow, label }) {
  if (shouldThrow) throw new Error(`${label} simulated render fault`);
  return <div className="panel-ok">{label} is working</div>;
}

function Harness() {
  const [tab, setTab] = useState('3d');
  const [fault3d, setFault3d] = useState(true);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatFault, setChatFault] = useState(true);
  const [closedCount, setClosedCount] = useState(0);

  return (
    <div className="app dark film-ui">
      <header className="app-shell-header">
        <div className="header-center">
          <button type="button" onClick={() => setTab('3d')}>Open 3D Studio</button>
          <button type="button" onClick={() => setTab('editor')}>Open Editor</button>
          <button type="button" onClick={() => setFault3d(false)}>Fix 3D fault</button>
          <button type="button" onClick={() => setChatOpen(true)}>Open Chat</button>
          <button type="button" onClick={() => setChatFault(false)}>Fix Chat fault</button>
          <span data-testid="closed-count">Closed: {closedCount}</span>
        </div>
      </header>

      <PanelBoundary
        name="3D Studio"
        visible={tab === '3d'}
        onClose={() => { setClosedCount((n) => n + 1); setTab('editor'); }}
      >
        <BrokenPanel shouldThrow={fault3d} label="3D Studio" />
      </PanelBoundary>

      <PanelBoundary name="Editor" visible={tab === 'editor'}>
        <div style={{ display: tab === 'editor' ? 'block' : 'none', paddingTop: 72 }}>
          <div data-testid="editor-alive">Editor stays alive</div>
        </div>
      </PanelBoundary>

      {chatOpen && (
        <PanelBoundary
          name="Chat"
          variant="drawer"
          visible={chatOpen}
          onClose={() => setChatOpen(false)}
        >
          <BrokenPanel shouldThrow={chatFault} label="Chat" />
        </PanelBoundary>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<Harness />);
