import { useCallback, useEffect } from 'react';
import './steps-workspace.css';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  ControlButton,
  MiniMap,
  addEdge,
  applyNodeChanges,
  applyEdgeChanges,
  useReactFlow,
  MarkerType,
  useNodesInitialized,
} from '@xyflow/react';
import StepNode from './StepNode.jsx';

const nodeTypes = { step: StepNode };
const edgeDefaults = { markerEnd: { type: MarkerType.ArrowClosed }, animated: true };

function StepsFlowInner({
  renderedNodes,
  renderedEdges,
  nodes,
  edges,
  setNodes,
  setEdges,
  busy,
  runActiveRef,
  simple,
  fitPendingRef,
  screenToFlowRef,
  showPictures,
  setShowPictures,
  setInspectorOpen,
  onConnectValidated,
}) {
  const { screenToFlowPosition, fitView } = useReactFlow();
  const nodesMeasured = useNodesInitialized();

  useEffect(() => {
    if (screenToFlowRef) screenToFlowRef.current = screenToFlowPosition;
    return () => {
      if (screenToFlowRef && screenToFlowRef.current === screenToFlowPosition) {
        screenToFlowRef.current = null;
      }
    };
  }, [screenToFlowPosition, screenToFlowRef]);

  useEffect(() => {
    // The canvas has no size while the Make tab is showing, so the fit waits until Steps opens.
    if (!nodesMeasured || !fitPendingRef?.current || simple) return;
    fitPendingRef.current = false;
    requestAnimationFrame(() => fitView({ maxZoom: 1, minZoom: 0.05 }));
  }, [nodesMeasured, fitView, simple, fitPendingRef]);

  const handleNodesChange = useCallback((changes) => {
    const allowed = runActiveRef?.current
      ? changes.filter((change) => ['select', 'dimensions'].includes(change.type))
      : changes;
    if (allowed.length) setNodes((nds) => applyNodeChanges(allowed, nds));
  }, [runActiveRef, setNodes]);

  const handleEdgesChange = useCallback((changes) => {
    const allowed = runActiveRef?.current
      ? changes.filter((change) => change.type === 'select')
      : changes;
    if (allowed.length) setEdges((eds) => applyEdgeChanges(allowed, eds));
  }, [runActiveRef, setEdges]);

  const handleConnect = useCallback((connection) => {
    if (runActiveRef?.current) return;
    const next = addEdge({ ...connection, ...edgeDefaults }, edges);
    onConnectValidated(next);
  }, [runActiveRef, edges, onConnectValidated]);

  return (
    <ReactFlow
      nodes={renderedNodes}
      edges={renderedEdges}
      nodeTypes={nodeTypes}
      onNodeClick={() => setInspectorOpen(true)}
      onNodesChange={handleNodesChange}
      onEdgesChange={handleEdgesChange}
      onConnect={handleConnect}
      nodesDraggable={!busy}
      nodesConnectable={!busy}
      edgesReconnectable={!busy}
      defaultEdgeOptions={edgeDefaults}
      deleteKeyCode={busy ? null : ['Delete', 'Backspace']}
      selectionKeyCode="Shift"
      multiSelectionKeyCode={['Control', 'Meta']}
      fitView
      fitViewOptions={{ maxZoom: 1 }}
      minZoom={0.05}
      maxZoom={2}
    >
      <Background gap={20} />
      <Controls>
        <ControlButton
          onClick={() => setShowPictures((v) => !v)}
          title={showPictures ? 'Hide pictures on steps' : 'Show pictures on steps'}
          aria-label={showPictures ? 'Hide pictures on steps' : 'Show pictures on steps'}
          className={showPictures ? 'on' : ''}
        >
          🖼
        </ControlButton>
      </Controls>
      <MiniMap pannable zoomable />
    </ReactFlow>
  );
}

export default function StepsCanvas(props) {
  return (
    <ReactFlowProvider>
      <StepsFlowInner {...props} />
    </ReactFlowProvider>
  );
}
