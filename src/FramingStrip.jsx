/**
 * The start, middle and end frames of a shot side by side, with the questions to ask before making video
 * (issue #192; checklist from the knowledge base 3d-sets/skills/blender-film-shot).
 * frames: [{ label, frame, src }]. With onOk/onFix it is a gate: the person confirms before anything is made.
 */
export default function FramingStrip({ frames, title = 'Framing check', note, onOk, onFix, okLabel = 'Looks right, make it' }) {
  return <div className="ss-framing" role="group" aria-label={title}>
    <b>{title}</b>
    <div className="ss-framing-row">{frames.map(({ label, frame, src }) =>
      <figure key={label}>{src ? <img src={src} alt={`${label} frame`} /> : <span className="ss-framing-empty">No picture</span>}
        <figcaption>{label}<small>frame {frame + 1}</small></figcaption></figure>)}</div>
    <ul className="ss-framing-ask">
      <li>Is the camera on the right side of the subject?</li>
      <li>Is the action inside the frame at the start, middle and end?</li>
      <li>Does anything that should move or fall stay still, or leave the frame?</li>
    </ul>
    {note && <p className="hint">{note}</p>}
    {(onOk || onFix) && <div className="ss-row">
      {onOk && <button type="button" className="primary" onClick={onOk}>{okLabel}</button>}
      {onFix && <button type="button" onClick={onFix}>Fix the camera</button>}
    </div>}
  </div>;
}
