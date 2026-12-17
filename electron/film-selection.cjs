const path = require('node:path');
// The film agents and the main side work on. #256: Studio re-reads the open film after every change (a run step, an
// agent's set_shot, the board refreshing), and each re-read used to empty the selection until it finished, so an
// agent's call arriving then got "Open a film in Studio first." with the film open. A failed re-read (the plan file
// caught mid-write) left it empty for good. Now a re-read of the same film keeps it; only opening another film or
// clearing empties it.
function normalizeTarget(value) {
  if (typeof value !== 'string' || !value) return '';
  const resolved = path.resolve(value);
  const dir = /\.(films|json)$/i.test(resolved) ? path.dirname(resolved) : resolved;
  return process.platform === 'win32' ? dir.toLowerCase() : dir;
}
function createFilmSelection() {
 let revision = 0, root = null;
 return {
  get root(){return root;},
  clear(){revision++; root=null;},
  async load(read, target){
   const current=++revision;
   const same = !!root && !!target && normalizeTarget(target) === normalizeTarget(root);
   if (!same) root=null; // another film: nothing may use the last one while this one opens
   const board=await read();
   if(current===revision) root=path.resolve(board.root);
   return board;
  }
 };
}
exports.createFilmSelection = createFilmSelection;
