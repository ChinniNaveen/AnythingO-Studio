// Duplicate only selected steps and their internal connections.
export function duplicateSelection(nodes, edges, newId) {
  const selected = nodes.filter((node) => node.selected);
  if (!selected.length) throw new Error('Select at least one step to duplicate.');
  if (selected.some((node) => node.data.stepType === 'start')) throw new Error('A workflow can have only one Start step. Deselect Start before duplicating.');
  const ids = new Map(selected.map((node) => [node.id, newId()]));
  const copies = selected.map((node) => ({ id: ids.get(node.id), type: node.type,
    position: { x: node.position.x + 50, y: node.position.y + 50 }, selected: true,
    data: structuredClone(node.data) }));
  const copiedEdges = edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)).map((edge) => ({
    ...structuredClone(edge), id: newId(), source: ids.get(edge.source), target: ids.get(edge.target), selected: false,
  }));
  return { nodes: [...nodes.map((node) => ({ ...node, selected: false })), ...copies], edges: [...edges, ...copiedEdges] };
}

// Keep temporary run-time expansion from hiding neighboring steps. These are
// display positions only: the saved workflow keeps the user's original layout.
export function separateOverlappingSteps(nodes, gap = 20) {
  const placed = [];
  const positions = new Map();
  const sorted = [...nodes].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
  for (const node of sorted) {
    const width = node.measured?.width || node.width || 210;
    const height = node.measured?.height || node.height || 150;
    const x = node.position.x;
    let y = node.position.y;
    let collision;
    do {
      collision = placed.find((other) => x < other.x + other.width + gap && x + width + gap > other.x &&
        y < other.y + other.height + gap && y + height + gap > other.y);
      if (collision) y = collision.y + collision.height + gap;
    } while (collision);
    placed.push({ x, y, width, height });
    positions.set(node.id, { x, y });
  }
  return nodes.map((node) => ({ ...node, position: positions.get(node.id) }));
}
