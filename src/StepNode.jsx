import { useEffect, useRef, useState } from 'react';
import GenerationProgress from './GenerationProgress.jsx';
import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react';
import { typeInfo } from './stepTypes.js';
import { outputHandles } from './step-handles.mjs';
import { statusLabel } from './statusLabels.js';
import { tilePictures } from './MediaPreview.jsx';
import { SHOT_GROUPS, chosen, toggleShot } from './shot-style.mjs';
import { cardFields, isMissing } from './card-fields.mjs';
import FormField from './FormField.jsx';
import MediaZoom from './MediaZoom.jsx';

export { outputHandles };

export default function StepNode({ id, data, selected }) {
  const info = typeInfo(data.stepType);
  const status = data.runStatus === 'pending' ? '' : data.runStatus;
  const handles = outputHandles(data);
  const updateNodeInternals = useUpdateNodeInternals();
  const [tab, setTab] = useState('fill');
  const editable = !!data.onCardChange && !data.locked;
  const fields = data.onCardChange ? cardFields(data) : [];
  // A box stays on its tab while it is being typed in, even if what is typed looks like a path.
  const layoutKey = fields.map((f) => f.id).join('|');
  const layout = useRef(null);
  if (layout.current?.key !== layoutKey) layout.current = { key: layoutKey, advanced: new Set(fields.filter((f) => f.advanced).map((f) => f.id)) };
  const onAdvanced = (f) => layout.current.advanced.has(f.id);
  const fill = fields.filter((f) => !onAdvanced(f));
  const advanced = fields.filter(onAdvanced);
  // A card with nothing to fill in and only Notes behind it stays plain: no tabs at all.
  const hasSettings = advanced.some((f) => f.id !== 'description');
  const shown = tab === 'advanced' ? advanced : fill;
  const advancedLabel = <>Advanced{advanced.some(isMissing) && <span className="step-tab-needed" title="Something here is needed"> •</span>}</>;
  const promptBox = fill.find((f) => f.prompt);
  const setField = (fieldId, value) => data.onCardChange?.(id, fieldId, value);
  const handleKey = handles?.map((h) => h.id).join('|');
  useEffect(() => { updateNodeInternals(id); }, [id, handleKey, updateNodeInternals]);
  const pictures = data.showPictures ? tilePictures(data.files, data.runOutput, data.details) : [];
  const cover = pictures[0];
  return (
    <div className={`step step-${data.stepType} ${selected ? 'selected' : ''} ${data.runStatus ? `run-${data.runStatus}` : ''}`}>
      {data.stepType !== 'start' && <Handle type="target" position={Position.Left} />}
      {cover && <div className="step-cover">
        <MediaZoom src={cover.src} kind={cover.kind} label={cover.label || 'Step media'} className="media-zoom-thumb step-cover-preview">
          {cover.kind === 'video' ? <video src={`${cover.src}#t=0.1`} muted preload="metadata" title={cover.label} />
            : <img src={cover.src} alt="" loading="lazy" decoding="async" title={cover.label} />}
        </MediaZoom>
        {pictures.length > 1 && <span className="more">+{pictures.length - 1}</span>}
        {editable && data.onAddPicture && <button type="button" className="step-add nodrag" title="Add a picture" onClick={() => data.onAddPicture(id)}>+</button>}
      </div>}
      {!cover && data.showPictures && ['image', 'video', 'upscale', 'input'].includes(data.stepType) && <div className="step-drop">
        {editable && data.onAddPicture && <button type="button" className="step-add nodrag" title="Add a picture" onClick={() => data.onAddPicture(id)}>+</button>}
        <span>Drop a picture here{editable && data.onAddPicture ? ' or press +' : ''}</span>
      </div>}
      <div className="step-body">
        <div className="step-title">{data.order ? <span className="step-order" title="Runs in this order">{data.order}</span> : null}<span>{data.title || 'Untitled step'}</span></div>
        <div className="step-kind"><span className="step-dot" style={{ background: info.color }} />{info.plain || info.label}</div>
        {data.description && !fill.some((f) => f.value === data.description) && <div className="step-desc">{data.description}</div>}
        {fill.length > 0 ? <div className="step-tabs nodrag" role="tablist" aria-label="Card sections">
          <button type="button" role="tab" aria-selected={tab === 'fill'} className={tab === 'fill' ? 'on' : ''} onClick={() => setTab('fill')}>Fill in</button>
          <button type="button" role="tab" aria-selected={tab === 'advanced'} className={tab === 'advanced' ? 'on' : ''} onClick={() => setTab('advanced')}>{advancedLabel}</button>
        </div> : hasSettings && <button type="button" className="step-advanced nodrag" aria-expanded={tab === 'advanced'} onClick={() => setTab(tab === 'advanced' ? 'fill' : 'advanced')}>{advancedLabel}</button>}
        {shown.length > 0 && <fieldset className="step-fields nodrag nowheel" disabled={!editable} onKeyDown={(e) => e.stopPropagation()}>
          {shown.map((f) => <div className={`step-field${isMissing(f) ? ' needed' : ''}`} key={f.id}>
            <span className="step-field-label">{f.label}{isMissing(f) && <em> Needed</em>}</span>
            {f.type === 'chips'
              ? <div className="step-chips" role="group" aria-label={f.label}>{f.options.map(([label, value]) => <button type="button" key={value} className={String(f.value).replace(/\s/g, '') === value ? 'on' : ''}
                  onClick={() => setField(f.id, value)}>{label}</button>)}</div>
              : <FormField field={f} value={f.value} desktop={window.desktop} rows={2} textClass="step-text" onChange={(value) => setField(f.id, value)} />}
          </div>)}
          {tab === 'advanced' && <p className="step-fields-more">Everything else is in Step details.</p>}
          {tab === 'fill' && promptBox && ['image', 'video'].includes(data.stepType) && <details className="step-shot">
            <summary>Shot style</summary>
            {SHOT_GROUPS.filter((g) => !g.video || data.stepType === 'video').map((g) => <div className="step-chips" key={g.key}>
              <span className="step-chips-label">{g.label}</span>
              {g.options.map(([label, phrase]) => <button type="button" key={phrase} title={phrase} className={chosen(promptBox.raw, g) === phrase ? 'on' : ''}
                onClick={() => setField(promptBox.id, toggleShot(promptBox.raw, g, phrase))}>{label}</button>)}
            </div>)}
          </details>}
        </fieldset>}
        {data.runProgress && <><div className="step-progress">{data.runProgress}</div><GenerationProgress text={data.runProgress} /></>}
        {data.runOutcome && !data.runProgress && <div className="step-progress">{data.runOutcome}</div>}
        {status && <div className="step-meta"><span className={`status ${status}`} title="Status of the current or most recent run">{statusLabel(status)}</span></div>}
        {handles?.length > 0 && <div className="out-handles">
          {handles.map((h) => (
            <div key={h.id} className={`out-handle ${h.id}`}>
              {h.label}
              <Handle id={h.id} type="source" position={Position.Right} />
            </div>
          ))}
          {data.stepType === 'loop' && <div className="in-handle">
            <Handle id="next" type="target" position={Position.Left} />
            ↩ Next item
          </div>}
        </div>}
      </div>
      {!handles && <Handle type="source" position={Position.Right} />}
    </div>
  );
}
