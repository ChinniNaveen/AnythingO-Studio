export default function GenerationProgress({ text }) {
  const match = /^Making it: step (\d+) of (\d+) \((\d+)%\)$/.exec(text || '');
  if (!match) return null;
  const value = Math.min(100, Math.max(0, Number(match[3])));
  return <div className="generation-progress">
    <div className="generation-progress-label"><span>Generation stage</span><strong>{value}%</strong></div>
    <progress value={value} max="100" aria-label="Current generation stage progress" />
    <small>Current stage only; loading and saving may take longer.</small>
  </div>;
}