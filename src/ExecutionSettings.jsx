import './template-gallery.css';
import Picklist from './Picklist.jsx';
import { actionsFor, ASSIGN_OPS, CONDITION_OPS, FIELD_TYPES, executionConfig } from './workflow.mjs';
import { typeInfo } from './stepTypes.js';
import { AGENT_MODEL_SUGGESTIONS, AGENT_TOOL_OPTIONS } from './agent.mjs';
import { MOTION_FORMATS, MOTION_WRITERS, writerCostText } from './motion-short.mjs';
import { MUSIC_CHOICES, VOICE_CHOICES, soundCostText } from './motion-sound.mjs';
import { CAPTION_CHOICES } from './motion-check.mjs';
import { PRESETS, PRESET_PROVIDERS, configuredProviders, detailsUsed, presetBody, presetForUrl, presetsFor } from './presets.js';
import { useEffect, useRef, useState } from 'react';
import { localOllamaModels, ollamaModelFromBody, withOllamaModel } from './ollama-models.mjs';

// Suggestions shown while typing in one-line value fields: only values that exist for this step.
const VALUES_LIST = 'step-values';

// "Insert a value" picker for longer text: lists only values that exist for this step and inserts one at the cursor.
function InsertValue({ values, field, text, onChange }) {
  if (!values?.length) return null;
  const groups = [...new Set(values.map((v) => v.group))];
  const insert = (value) => {
    const el = field.current;
    const at = el && typeof el.selectionStart === 'number' ? el.selectionStart : text.length;
    const end = el && typeof el.selectionEnd === 'number' ? el.selectionEnd : at;
    onChange(text.slice(0, at) + value + text.slice(end));
    requestAnimationFrame(() => { if (el) { el.focus(); el.selectionStart = el.selectionEnd = at + value.length; } });
  };
  return <Picklist className="insert-value" value="" aria-label="Insert a value" onChange={(e) => e.target.value && insert(e.target.value)}>
    <option value="">＋ Insert a value…</option>
    {groups.map((g) => <optgroup key={g} label={g}>
      {values.filter((v) => v.group === g).map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
    </optgroup>)}
  </Picklist>;
}

// A text area with its label and an "Insert a value" picker.
function TemplateArea({ label, value, onChange, values, rows = 4, placeholder, code = false }) {
  const field = useRef(null);
  return <div className="template-field">
    <div className="field-head"><span>{label}</span><InsertValue values={values} field={field} text={value} onChange={onChange} /></div>
    <textarea ref={field} className={code ? 'code-input' : ''} rows={rows} value={value} placeholder={placeholder} aria-label={label}
      onChange={(e) => onChange(e.target.value)} />
  </div>;
}

// A small editable table: one row per item, with a remove button and an add button.
// A column can be shown only for some rows (`when`), offer row-specific choices (`optionsFor`),
// or suggest the step's values while typing (`values`).
// A row's one-line summary: [title, detail] shows the title, with the detail in small grey text below it.
function SummaryText({ value }) {
  const [title, detail] = Array.isArray(value) ? value : [value];
  return <span className="row-summary-text"><span className="row-summary-title">{title}</span>{detail && <small>{detail}</small>}</span>;
}

const slugName = (text) => String(text ?? '').toLowerCase().replace(/\([^)]*\)/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, '_$1').slice(0, 40);

function Rows({ items, columns, onChange, addLabel, blank, summary }) {
  const set = (index, patch) => onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  // With a summary, long lists show one line per row; click a row to edit it. Short lists start open.
  const [open, setOpen] = useState(() => new Set(summary && items.length > 2 ? [] : items.map((_, i) => i)));
  const toggle = (index) => setOpen((current) => { const next = new Set(current); if (next.has(index)) next.delete(index); else next.add(index); return next; });
  const remove = (index) => {
    setOpen((current) => new Set([...current].filter((i) => i !== index).map((i) => i > index ? i - 1 : i)));
    onChange(items.filter((_, i) => i !== index));
  };
  return <div className="rows">
    {items.map((item, index) => summary && !open.has(index)
      ? <div className="row-card row-collapsed" key={index}>
        <button className="row-summary" aria-expanded="false" onClick={() => toggle(index)}><SummaryText value={summary(item)} /><span aria-hidden="true">▾</span></button>
      </div>
      : (
      <div className="row-card" key={index}>
        {summary && <button className="row-summary open" aria-expanded="true" onClick={() => toggle(index)}><SummaryText value={summary(item)} /><span aria-hidden="true">▴</span></button>}
        {columns.filter((col) => !col.when || col.when(item)).map((col) => {
          const options = col.options || col.optionsFor?.(item);
          const current = item[col.key] ?? '';
          return <label key={col.key} className={`in-box${col.wide ? ' wide' : ''}`}><span className="cap">{col.label}</span>
            {options
              ? <Picklist value={current} onChange={(e) => set(index, { [col.key]: e.target.value })}>
                  {col.optionsFor && !options.some((o) => (o.value ?? o) === current) && <option value={current}>{current || 'Choose…'}</option>}
                  {options.map((o) => <option key={o.value ?? o} value={o.value ?? o}>{o.label ?? o}</option>)}
                </Picklist>
              : <input value={current} placeholder={col.placeholderFor?.(item) ?? col.placeholder} list={col.values ? VALUES_LIST : undefined} onChange={(e) => set(index, { [col.key]: e.target.value })} />}
          </label>;
        })}
        <button type="button" className="link-button" aria-label={`Remove item ${index + 1}`} onClick={() => remove(index)}>Remove</button>
      </div>
    ))}
    <button onClick={() => { setOpen((current) => new Set([...current, items.length])); onChange([...items, blank()]); }}>{addLabel}</button>
  </div>;
}

// Settings of the AI Agent step: its goal, the model that thinks, what it may do, and a step limit.
function AgentSettings({ config, update, connections, chatgpt, values }) {
  // Only offer models that can run here: Ollama, plus online services set up in Plugins (all of them in the browser preview).
  const usable = (value) => {
    const provider = value.split(':')[0];
    if (provider === 'ollama' || !window.desktop) return true;
    return provider === 'chatgpt' ? chatgpt : connections.some((c) => c.id === provider);
  };
  const models = AGENT_MODEL_SUGGESTIONS.filter((m) => usable(m.value) && !/:YOUR_/.test(m.value));
  const tools = new Set(String(config.agentTools).split(',').map((t) => t.trim()).filter(Boolean));
  const toggle = (value, on) => {
    const next = new Set(tools);
    if (on) next.add(value); else next.delete(value);
    update({ agentTools: [...next].join(',') });
  };
  return <>
    <TemplateArea label="Goal" value={config.prompt} values={values} onChange={(prompt) => update({ prompt })}
      placeholder="What should the agent achieve? For example: Write a logline about the topic." />
    <label>AI model
      <Picklist value={models.some((m) => m.value === config.agentModel) ? config.agentModel : 'other'}
        onChange={(e) => update({ agentModel: e.target.value === 'other' ? '' : e.target.value })}>
        {models.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        <option value="other">Another model…</option>
      </Picklist>
    </label>
    {!models.some((m) => m.value === config.agentModel) && <label>Model name
      <input value={config.agentModel} placeholder="ollama:llama3.2 or openai:gpt-4o" onChange={(e) => update({ agentModel: e.target.value })} />
      <span className="hint">Start with ollama:, openai:, sarvam:, claude:, gemini: or chatgpt:.</span>
    </label>}
    <p className="hint">Models on this PC are free. Online ones use the keys saved in Plugins and count against your budget.</p>
    <div className="agent-tools" role="group" aria-label="What the agent may do">
      <strong>The agent may</strong>
      <span className="hint">Always: use the steps connected to its <b>Tools</b> dot. It reads each step's description to know what it does.</span>
      {AGENT_TOOL_OPTIONS.map((t) => <label key={t.value} className="check">
        <input type="checkbox" checked={tools.has(t.value)} onChange={(e) => toggle(t.value, e.target.checked)} />
        <span>{t.label}<small>{t.hint}</small></span>
      </label>)}
    </div>
    {tools.has('programs') && <label>Folder programs run in<input value={config.cwd} placeholder="D:\My Film" onChange={(e) => update({ cwd: e.target.value })} /></label>}
    <label>Maximum steps
      <input type="number" min={1} max={30} value={config.agentMaxSteps} onChange={(e) => update({ agentMaxSteps: Number(e.target.value) })} />
      <span className="hint">The agent stops if it is not done after this many thinking steps. Follow its thinking in the run panel's Log.</span>
    </label>
  </>;
}

const TEMPLATE_HELP = <details className="hint template-help">
  <summary>Use results from other steps</summary>
  Use <code>{'{{input}}'}</code> for the previous step's result, <code>{'{{vars.name}}'}</code> for a variable,
  {' '}<code>{'{{item}}'}</code> / <code>{'{{index}}'}</code> inside a Loop, <code>{'{{input.text}}'}</code> for a field,
  {' '}and <code>{'{{details.prompt}}'}</code> for a detail.
</details>;

export default function ExecutionSettings({ data, onChange, token, onTokenChange, values = [] }) {
  const config = executionConfig(data);
  const info = typeInfo(data.stepType);
  const [chatgptModels, setChatgptModels] = useState([]);
  const [modelError, setModelError] = useState('');
  const [connections, setConnections] = useState([]);
  const [connectionError, setConnectionError] = useState('');
  const [chatgptConnected, setChatgptConnected] = useState(false);
  const [localModels, setLocalModels] = useState([]);
  const [localModelsMessage, setLocalModelsMessage] = useState('Checking models on this PC…');
  const [modelsRefresh, setModelsRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    if (!window.desktop?.executeHttp) { setLocalModelsMessage('Open the desktop app to discover local models.'); return () => { active = false; }; }
    setLocalModelsMessage('Checking models on this PC…');
    window.desktop.executeHttp(crypto.randomUUID(), { method: 'GET', url: 'http://127.0.0.1:11434/api/tags', headers: {}, timeout: 12, token: '' })
      .then((response) => { if (!active) return; const models = localOllamaModels(response); setLocalModels(models); setLocalModelsMessage(models.length ? '' : 'No text models found. Add a model in Ollama and refresh.'); })
      .catch(() => { if (active) { setLocalModels([]); setLocalModelsMessage('Ollama is unavailable. Start it and refresh.'); } });
    return () => { active = false; };
  }, [modelsRefresh]);
  const stepType = data.stepType;
  useEffect(() => {
    let active = true;
    if (!window.desktop?.pluginStatus) return;
    Promise.all([window.desktop.pluginStatus(), window.desktop.googleStatus(), window.desktop.chatgptStatus?.().catch(() => null)]).then(([status, google, chatgpt]) => {
      if (!active) return;
      setConnections([...configuredProviders(status.providers), ...(google.connected && status.providers.some((p) => p.id === 'gemini' && p.enabled)
        ? [{ id: 'gemini-account', name: 'Gemini / Google account' }] : [])]);
      setChatgptConnected(!!chatgpt?.connected);
    }).catch(() => { if (active) setConnectionError('Could not load connections. Open Plugins to check your settings.'); });
    return () => { active = false; };
  }, [stepType]);
  useEffect(() => {
    let active = true;
    if (config.action !== 'chatgpt' || !window.desktop?.chatgptModels) return () => { active = false; };
    window.desktop.chatgptModels().then((models) => { if (active) { setChatgptModels(models); setModelError(''); } })
      .catch(() => { if (active) { setChatgptModels([]); setModelError('Connect your ChatGPT account in Plugins to load available models.'); } });
    return () => { active = false; };
  }, [config.action]);
  const update = (patch) => onChange({ execution: { ...(data.execution || {}), ...patch } });
  const valuesList = <datalist id={VALUES_LIST}>{values.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}</datalist>;

  if (info.control) {
    return <section className="execution-settings">
      {valuesList}
      {config.action !== 'end' && <h4>What this step does</h4>}
      {info.hint && <p className="hint">{info.hint}</p>}
      {config.action === 'start' && <>
        <Rows items={config.variables} addLabel="+ Add variable" blank={() => ({ name: '', value: '' })} onChange={(variables) => update({ variables })}
          summary={(v) => [v.name || 'New variable', v.value ? `Starts as ${v.value}` : 'No starting value']}
          columns={[{ key: 'name', label: 'Name', placeholder: 'e.g. topic' }, { key: 'value', label: 'Starting value', placeholder: 'e.g. robots, or ["a","b"]' }]} />
        <p className="hint">Use them later as <code>{'{{vars.topic}}'}</code>. A value like <code>["a","b"]</code> is a list you can Loop over.</p>
      </>}
      {config.action === 'screen' && <>
        <label>Message shown on the screen<textarea rows={2} value={config.prompt} onChange={(e) => update({ prompt: e.target.value })} /></label>
        <Rows items={config.fields} addLabel="+ Add question" blank={() => ({ name: '', label: '', type: 'text', options: '', value: '' })} onChange={(fields) => update({ fields: fields.map((f, i) => {
            // The name used in other steps follows the question until it is changed by hand.
            const before = config.fields[i];
            const auto = !f.name || (before && f.name === slugName(before.label));
            return auto && f.label ? { ...f, name: slugName(f.label) } : f;
          }) })}
          summary={(f) => [f.label || 'New question', f.type === 'choice' ? `Choice${f.source ? ': voice models on this PC' : f.options ? `: ${f.options}` : ''}` : ({ text: 'Short text', 'long text': 'Long text', number: 'Number', picture: 'Picture' }[f.type] ?? f.type)]}
          columns={[{ key: 'label', label: 'Question', placeholder: 'e.g. Which scene should we make?', wide: true }, { key: 'name', label: 'Short name', placeholder: 'filled in from the question' },
            { key: 'type', label: 'Answer type', options: FIELD_TYPES.map((t) => ({ value: t, label: { text: 'Short text', 'long text': 'Long text', number: 'Number', choice: 'Pick from a list', picture: 'Picture (pick a file)' }[t] ?? t })) },
            { key: 'source', label: 'Choices', when: (f) => f.type === 'choice', options: [{ value: '', label: 'Typed below' }, { value: 'voice-models', label: 'Voice models on this PC' }] },
            { key: 'options', label: 'Choices (comma separated)', placeholder: 'image, video, audio', wide: true, when: (f) => f.type === 'choice' && !f.source },
            { key: 'value', label: 'Default answer (optional)', wide: true, placeholderFor: (f) => f.type === 'number' ? 'e.g. 14' : f.type === 'choice' ? 'one of the choices' : 'leave empty, or type an answer' }]} />
      </>}
      {config.action === 'assign' && <Rows items={config.assignments} addLabel="+ Add assignment"
        blank={() => ({ variable: '', op: 'set', value: '' })} onChange={(assignments) => update({ assignments })}
        summary={(a) => [a.variable || 'New assignment', `${ASSIGN_OPS.find((o) => o.value === a.op)?.label ?? a.op} ${a.value || '…'}`]}
        columns={[{ key: 'variable', label: 'Variable', placeholder: 'e.g. count' }, { key: 'op', label: 'Operator', options: ASSIGN_OPS },
          { key: 'value', label: 'Value', placeholder: 'pick a value or type one', values: true, wide: true }]} />}
      {config.action === 'decision' && <>
        <p className="hint">Outcomes are checked from top to bottom. The first one that matches is the path taken; if none match, the flow goes to <b>Otherwise</b>.</p>
        <Rows items={config.outcomes} addLabel="+ Add outcome"
          blank={() => ({ id: `outcome-${crypto.randomUUID().slice(0, 8)}`, label: 'New outcome', left: values[0]?.value ?? '{{input}}', op: 'equals', right: '' })}
          onChange={(outcomes) => update({ outcomes })}
          summary={(o) => [o.label || 'Outcome', `When ${values.find((v) => v.value === String(o.left).trim())?.label?.replace(/ \(from .*\)$/, '') ?? o.left} ${CONDITION_OPS.find((c) => c.value === o.op)?.label ?? o.op}${['empty', 'not_empty'].includes(o.op) ? '' : ` ${o.right || '…'}`}`]}
          columns={[{ key: 'label', label: 'Outcome name' },
            { key: 'left', label: 'When this value', placeholder: 'pick a value', values: true, optionsFor: () => values.length ? values : undefined },
            { key: 'op', label: 'Condition', options: CONDITION_OPS },
            { key: 'right', label: 'Compared to', placeholder: 'video', when: (o) => !['empty', 'not_empty'].includes(o.op),
              // Comparing an answer to a question with fixed choices: offer exactly those choices.
              optionsFor: (o) => ['equals', 'not_equals'].includes(o.op) ? values.find((v) => v.value === String(o.left).trim())?.choices : undefined }]} />
      </>}
      {config.action === 'loop' && <>
        <label>List to loop over<input value={config.collection} list={VALUES_LIST} placeholder="pick a list" onChange={(e) => update({ collection: e.target.value })} /></label>
        <p className="hint">A list variable, text with one item per line, or a number (like 3 for three times).
          Connect <b>For each item</b> to the steps to repeat, and connect the last of those back to <b>Next item</b>. Inside, use <code>{'{{item}}'}</code>.
          <b> After last item</b> continues with all the results.</p>
      </>}
      {config.action === 'agent' && <AgentSettings config={config} update={update} connections={connections} chatgpt={chatgptConnected} values={values} />}
      {['assign', 'decision', 'loop', 'agent'].includes(config.action) && !values.length && TEMPLATE_HELP}
    </section>;
  }

  const applyPreset = (key) => {
    const preset = PRESETS.find((p) => p.key === key);
    if (!preset) return;
    const settings = preset.config(data.stepType);
    // Keep the prompt the user already wrote (e.g. {{vars.idea}}) in the new request body.
    const prompt = config.action === 'demo' && config.text.trim() ? config.text.trim() : '{{input}}';
    const provider = PRESET_PROVIDERS[key] || '';
    const requestBody = presetBody(settings.body, prompt);
    update({ action: 'http', provider: window.desktop ? provider : '', checkUrl: '', readyPath: '', resultTemplate: '', ...settings, body: key === 'ollama' ? withOllamaModel(requestBody, localModels[0] || '') : requestBody });
  };

  const actions = actionsFor(stepType, config.action, { desktop: !!window.desktop, chatgpt: chatgptConnected });
  // In the desktop app only set-up services are offered; the browser preview cannot check, so it lists all that fit.
  const generators = presetsFor(stepType, window.desktop ? connections : null);
  const local = (p) => ['ollama', 'comfyui'].includes(PRESET_PROVIDERS[p.key]);
  // A step made from a ready-made generator shows plain words; the address and request body move to Developer settings.
  const readyMade = config.action === 'http' ? presetForUrl(config.url) : null;
  const pictures = readyMade ? detailsUsed(config.body) : [];
  const otherApi = (p) => !PRESET_PROVIDERS[p.key];

  return (
    <section className="execution-settings">
      {valuesList}
      {(actions.length > 1 || !['review', 'output'].includes(config.action)) && <h4>What this step does</h4>}
      {actions.length > 1 ? <label>Action
        <Picklist value={config.action} onChange={(event) => update({ action: event.target.value,
          ...(event.target.value === 'run' && Number(config.timeout) <= 600 ? { timeout: 3600 } : {}) })}>
          {actions.map((action) => <option key={action.value} value={action.value}>{action.label}</option>)}
        </Picklist>
      </label> : !['review', 'output'].includes(config.action) && <p className="action-label-fixed">{actions[0]?.label}</p>}
      {config.action === 'demo' && <>
        <TemplateArea label="Prompt" value={config.text} values={values} rows={3} onChange={(text) => update({ text })} placeholder="Describe what to make" />
        <p className="hint">Makes a sample {info.label.toLowerCase()} so you can try the flow for free. Pick a generator below to make real ones.</p>
      </>}
      {config.action === 'text' && <TemplateArea label="Text" value={config.text} values={values} rows={5} onChange={(text) => update({ text })}
        placeholder="Write the text. Use Insert a value to add results from earlier steps." />}
      {config.action === 'chatgpt' && <>
        {chatgptModels.length > 0 && <label>Available ChatGPT models<Picklist value={chatgptModels.some((model) => model.slug === config.chatgptModel) ? config.chatgptModel : ''} onChange={(e) => update({ chatgptModel: e.target.value })}>
          <option value="">Choose a model…</option>{chatgptModels.map((model) => <option key={model.slug} value={model.slug}>{model.name}</option>)}</Picklist></label>}
        <label>ChatGPT model slug<input value={config.chatgptModel} placeholder="Choose a model or enter its slug" onChange={(e) => update({ chatgptModel: e.target.value })} /></label>
        {modelError && <p className="hint">{modelError}</p>}
        <TemplateArea label="Prompt" value={config.text} values={values} onChange={(text) => update({ text })} />
        <p className="hint">Uses your connected ChatGPT plan for eligible text requests. Manage its usage in ChatGPT; the estimated API budget does not apply.</p>
      </>}
      {config.action === 'motion' && <>
        <TemplateArea label="Idea" value={config.text} values={values} rows={3} onChange={(text) => update({ text })}
          placeholder="One line is enough, for example: a falling star dives into the sea and comes back up as a whale made of stars" />
        <label>Written by
          <Picklist value={MOTION_WRITERS.some((w) => w.value === config.motionWriter) ? config.motionWriter : 'other'}
            onChange={(e) => update({ motionWriter: e.target.value === 'other' ? '' : e.target.value })}>
            {MOTION_WRITERS.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
            <option value="other">Another model…</option>
          </Picklist>
        </label>
        {(!MOTION_WRITERS.some((w) => w.value === config.motionWriter) || /:YOUR_/.test(config.motionWriter)) && <label>Model name
          <input value={/:YOUR_/.test(config.motionWriter) ? config.motionWriter.split(':')[0] + ':' : config.motionWriter} placeholder="claude:, openrouter:, gemini:, openai:, sarvam:, ollama: or chatgpt: and the model"
            onChange={(e) => update({ motionWriter: e.target.value })} />
        </label>}
        <p className="hint" role="status">{writerCostText(config.motionWriter, config.motionSeconds, config.motionCheck)}</p>
        <label>Length (seconds)
          <input type="number" min={15} max={60} value={config.motionSeconds} onChange={(e) => update({ motionSeconds: Number(e.target.value) })} />
        </label>
        <label>Shape
          <Picklist value={config.motionFormat} onChange={(e) => update({ motionFormat: e.target.value })}>
            {MOTION_FORMATS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </Picklist>
        </label>
        <label>Voiceover
          <Picklist value={VOICE_CHOICES.some((v) => v.value === config.motionVoice) ? config.motionVoice : 'other'}
            onChange={(e) => update({ motionVoice: e.target.value === 'other' ? 'openai:' : e.target.value })}>
            {VOICE_CHOICES.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
            <option value="other">Another voice model…</option>
          </Picklist>
        </label>
        {!VOICE_CHOICES.some((v) => v.value === config.motionVoice) && <label>Voice (company:model:voice)
          <input value={config.motionVoice} placeholder="openai:, elevenlabs:, gemini:, sarvam: or chatterbox: then model:voice"
            onChange={(e) => update({ motionVoice: e.target.value })} />
        </label>}
        <label>Music
          <Picklist value={MUSIC_CHOICES.some((m) => m.value === config.motionMusic) ? config.motionMusic : 'other'}
            onChange={(e) => update({ motionMusic: e.target.value === 'other' ? 'replicate:' : e.target.value })}>
            {MUSIC_CHOICES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            <option value="other">Another music model…</option>
          </Picklist>
        </label>
        {(!MUSIC_CHOICES.some((m) => m.value === config.motionMusic) || /:YOUR_/.test(config.motionMusic)) && <label>Music model (company:model)
          <input value={/:YOUR_/.test(config.motionMusic) ? config.motionMusic.split(':')[0] + ':' : config.motionMusic} placeholder="replicate:owner/model, elevenlabs:music_v1 or ace-step:local"
            onChange={(e) => update({ motionMusic: e.target.value })} />
        </label>}
        {(config.motionVoice || config.motionMusic) && <p className="hint" role="status">{soundCostText(config.motionVoice, config.motionMusic, config.motionSeconds)}</p>}
        <label>Captions
          <Picklist value={CAPTION_CHOICES.some((c) => c.value === config.motionCaptions) ? config.motionCaptions : 'other'}
            onChange={(e) => update({ motionCaptions: e.target.value === 'other' ? 'English + ' : e.target.value })}>
            {CAPTION_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            <option value="other">Other languages…</option>
          </Picklist>
        </label>
        {!CAPTION_CHOICES.some((c) => c.value === config.motionCaptions) && <label>Caption languages (up to 3, joined with +)
          <input value={config.motionCaptions} placeholder="English + Tamil" onChange={(e) => update({ motionCaptions: e.target.value })} />
        </label>}
        <label>Your logo at the end (optional)
          <span className="row">
            <input value={config.motionLogo} placeholder="A PNG, JPG or WebP of your logo" onChange={(e) => update({ motionLogo: e.target.value })} />
            {window.desktop?.pickFiles && <button type="button" onClick={async () => { const [picked] = await window.desktop.pickFiles('picture'); if (picked) update({ motionLogo: picked.path }); }}>Choose…</button>}
            {config.motionLogo && <button type="button" onClick={() => update({ motionLogo: '' })}>Remove</button>}
          </span>
        </label>
        <label>Look check
          <Picklist value={String(config.motionCheck ?? 2)} onChange={(e) => update({ motionCheck: Number(e.target.value) })}>
            <option value="2">On: the writer checks its Short and fixes it, up to 2 rounds</option>
            <option value="1">One round only</option>
            <option value="0">Off (only the flashing check)</option>
          </Picklist>
        </label>
        <label>Save in folder
          <span className="row">
            <input value={config.motionFolder} placeholder="Choose a folder for your finished Shorts" onChange={(e) => update({ motionFolder: e.target.value })} />
            {window.desktop?.pickFolder && <button type="button" onClick={async () => { const picked = await window.desktop.pickFolder('Where should the Short be saved?', config.motionFolder); if (picked) update({ motionFolder: picked }); }}>Choose…</button>}
          </span>
        </label>
        <label>File name (optional)<input value={config.motionName} placeholder="Made from the idea" onChange={(e) => update({ motionName: e.target.value })} /></label>
        <p className="hint">The writer makes a story and a page that draws every frame and its sound in code. Studio renders it on this PC with no graphics card, in a locked page with no internet. A page that doesn't work goes back to the writer once. A voiceover and music, if chosen, are added after the picture, and the music gets quieter while the voice speaks. Every Short is checked for flashing, looked at by the writer and fixed, and comes with a thumbnail and post.json (title, description, hashtags, tags) in its folder.</p>
      </>}
      {['demo', 'http'].includes(config.action) && <label>{config.action === 'http' ? 'Switch generator' : 'Generator'}
        <Picklist value="" onChange={(e) => applyPreset(e.target.value)}>
          <option value="">Choose a generator…</option>
          {[['On this PC (free)', generators.filter(local)], ['Online services', generators.filter((p) => !local(p) && !otherApi(p))],
            ['Other', generators.filter(otherApi)]].map(([group, items]) => items.length > 0 && <optgroup label={group} key={group}>
            {items.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </optgroup>)}
        </Picklist>
        {window.desktop && generators.every(otherApi) && <span className="hint">No generator for this step is set up yet. Add ComfyUI, Ollama or an online service in Plugins.</span>}
      </label>}
      {config.action === 'http' && readyMade?.key === 'ollama' && <div className="local-model-picker">
        <label>Model on this PC<Picklist value={ollamaModelFromBody(config.body)} onChange={(event) => { try { update({ body: withOllamaModel(config.body, event.target.value) }); } catch { setLocalModelsMessage('Fix the request body in Request details before choosing a model.'); } }}>
          <option value="">Choose an installed model…</option>
          {ollamaModelFromBody(config.body) && !localModels.includes(ollamaModelFromBody(config.body)) && <option value={ollamaModelFromBody(config.body)} disabled>{ollamaModelFromBody(config.body)} — not found on this PC</option>}
          {localModels.map((name) => <option key={name} value={name}>{name}</option>)}
        </Picklist></label>
        <button type="button" onClick={() => setModelsRefresh((n) => n + 1)}>Refresh models</button>
        {localModelsMessage && <p className="hint" role="status">{localModelsMessage}</p>}
      </div>}
      {config.action === 'http' && readyMade && <div className="generator-summary">
        <p><strong>{readyMade.label}</strong></p>
        <p>Sends {config.body.includes('{{input}}') ? 'the prompt from the step before' : 'the prompt written in this step'}
          {pictures.length > 0 && <> and these pictures from <b>Details</b>: {pictures.map((name) => <code key={name}>{name}</code>).reduce((all, item, i) => i ? [...all, ', ', item] : [item], [])}</>}.
          The finished result comes back automatically.</p>
        {pictures.length > 0 && <p className="hint">Put a picture's path (or web address) in each of those details. Empty ones are skipped.</p>}
      </div>}
      {config.action === 'http' && readyMade && config.provider && !['ollama', 'comfyui'].includes(config.provider) && <>
        <label>Estimated cost per request (USD)<input type="number" min="0" step="0.000001" placeholder="Needed when the budget limit is on" value={config.estimateUsd} onChange={(e) => update({ estimateUsd: e.target.value })} /></label>
      </>}
      {config.action === 'http' && <details className="advanced developer" open={!readyMade && !config.url}>
        <summary>{readyMade ? 'Request details (to check: address, method, body)' : 'Request details'}</summary>
        <label>Service<Picklist value={config.provider} onChange={(e) => update({ provider: e.target.value })}>
          <option value="">None (no key needed)</option>
          {config.provider && !connections.some((p) => p.id === config.provider) && <option value={config.provider} disabled>{config.provider} — configure in Plugins</option>}
          {['API services', 'On this computer'].map((group) => <optgroup label={group} key={group}>
            {connections.filter((p) => group === 'On this computer' ? p.local : !p.local).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </optgroup>)}
        </Picklist></label>
        <p className="hint">Lists only services that are turned on in Plugins with a saved key, and tools on this PC.</p>
        {connectionError && <p className="error-text" role="status">{connectionError}</p>}
        {config.provider === 'sarvam' && <p className="hint">Speech uses Bulbul; chat uses Sarvam 105B. For speech, use en-IN for English or te-IN for Telugu. Pace changes speed; temperature varies expression. These controls do not guarantee shouting.</p>}
        {!readyMade && config.provider && !['ollama', 'comfyui'].includes(config.provider) && <>
          <label>Estimated cost per request (USD)<input type="number" min="0" step="0.000001" placeholder="Needed when the budget limit is on" value={config.estimateUsd} onChange={(e) => update({ estimateUsd: e.target.value })} /></label>
          <p className="hint">Counted against your budget for each request, including status checks. The real bill may differ.</p>
        </>}
        <label>API URL<input type="url" value={config.url} placeholder="https://your-service.example/api" onChange={(event) => update({ url: event.target.value })} /></label>
        <label>Method<Picklist value={config.method} onChange={(event) => update({ method: event.target.value })}>
          {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((method) => <option key={method}>{method}</option>)}
        </Picklist></label>
        {config.method !== 'GET' && <TemplateArea label="JSON request body" code rows={7} value={config.body} values={values} onChange={(body) => update({ body })} />}
        {!config.provider && <label>Bearer token (this session only)
          <input type="password" autoComplete="off" value={token || ''} placeholder="Optional API token" onChange={(event) => onTokenChange(event.target.value)} />
        </label>}
        <label>Timeout (seconds)<input type="number" min="1" max="600" value={config.timeout} onChange={(event) => update({ timeout: Number(event.target.value) })} /></label>
        <h5>Wait for the result (slow services)</h5>
          <p className="hint">Many image and video services answer "started" first. Give a check address and the app keeps checking until the result is there.</p>
          <label>Check address (optional)<input value={config.checkUrl} placeholder="https://service/jobs/{{response.id}}" onChange={(e) => update({ checkUrl: e.target.value })} /></label>
          <label>Ready when this field has a value<input value={config.readyPath} placeholder="output" onChange={(e) => update({ readyPath: e.target.value })} /></label>
          <div className="two-col">
            <label>Check every (s)<input type="number" min="1" max="60" value={config.checkEvery} onChange={(e) => update({ checkEvery: Number(e.target.value) })} /></label>
            <label>Give up after (s)<input type="number" min="1" max="3600" value={config.maxWait} onChange={(e) => update({ maxWait: Number(e.target.value) })} /></label>
          </div>
          <label>Result (optional)<input value={config.resultTemplate} placeholder="{{response.data.0.url}}" onChange={(e) => update({ resultTemplate: e.target.value })} /></label>
          <p className="hint">Use <code>{'{{response}}'}</code> for the first answer and <code>{'{{ready}}'}</code> for the finished value.</p>
      </details>}
      {config.action === 'run' && <>
        <label>Program<input value={config.command} placeholder="python" onChange={(e) => update({ command: e.target.value })} /></label>
        <TemplateArea label="Arguments (one per line)" code rows={5} value={config.args} values={values} onChange={(args) => update({ args })}
          placeholder={'-I\nrun_film.py\nprompts-full.txt'} />
        <details className="advanced">
          <summary>More program settings{config.cwd ? ` (runs in ${config.cwd})` : ''}</summary>
          <label>Run in folder<input value={config.cwd} placeholder="D:\My-Project" onChange={(e) => update({ cwd: e.target.value })} /></label>
          <label>Time limit (seconds)<input type="number" min="1" max="86400" value={config.timeout} onChange={(e) => update({ timeout: Number(e.target.value) })} /></label>
          <label>Result to keep<input value={config.resultTemplate} placeholder="{{result.stdout}} (empty keeps what it prints)" onChange={(e) => update({ resultTemplate: e.target.value })} /></label>
        </details>
        <p className="hint">Runs the program on this PC and waits for it to finish. Stop ends it. Programs that started ComfyUI jobs may leave them in the ComfyUI queue.</p>
      </>}
      {['text', 'http', 'demo', 'run', 'chatgpt'].includes(config.action) && !values.length && TEMPLATE_HELP}
      {config.action === 'review' && <p className="hint">Pauses the run and shows incoming output for approval. Approve forwards it; Reject stops the run.</p>}
      {config.action === 'output' && <p className="hint">Collects incoming outputs for viewing and downloading from the run panel.</p>}
    </section>
  );
}
