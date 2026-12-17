// At most `size` jobs at once; the rest wait their turn in order. turn() resolves with release(), to call when the job ends.
function createLimiter(size) {
  let running = 0;
  const waiting = [];
  const turn = () => new Promise((resolve) => {
    const go = () => { running += 1; let done = false; resolve(() => { if (done) return; done = true; running -= 1; waiting.shift()?.(); }); };
    if (running < size) go(); else waiting.push(go);
  });
  return { turn, running: () => running, waiting: () => waiting.length };
}
module.exports = { createLimiter };
