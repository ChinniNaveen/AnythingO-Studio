import LineIcon from './LineIcon.jsx';
import { STUDIO_STYLES, DEFAULT_STUDIO_STYLE } from './studio-styles.mjs';

export default function SaveSettings({
  autoSave,
  diskAutoSave = false,
  askBeforeExit,
  onAutoSave,
  onDiskAutoSave,
  onAskBeforeExit,
  open,
  setOpen,
  darkMode,
  onThemeChange,
  artStyle = DEFAULT_STUDIO_STYLE,
  onArtStyleChange,
  onDefaultFolders,
  onStorageManager,
  onBrandKits,
  onSetUp,
  devMode = false,
  onDevModeChange,
}) {
  return <div className="save-settings">
    <button type="button" className="settings-btn" aria-expanded={open} aria-label="Settings" title="Settings: style, light or dark, folders and saving" onClick={() => setOpen(!open)}><LineIcon name="gear" size={18} /></button>
    {open && <div className="save-settings-menu" role="group" aria-label="Settings">
      <div className="settings-heading"><strong>Appearance</strong></div>
      <div className="theme-options" role="group" aria-label="Color theme">
        <button type="button" aria-pressed={!darkMode} onClick={() => onThemeChange(false)}><LineIcon name="sun" size={16} />Light</button>
        <button type="button" aria-pressed={darkMode} onClick={() => onThemeChange(true)}><LineIcon name="moon" size={16} />Dark</button>
      </div>
      {onArtStyleChange && <>
        <div className="settings-heading"><strong>Style</strong></div>
        <div className="style-options" role="group" aria-label="Studio style">
          {STUDIO_STYLES.map((style) => (
            <button
              key={style.id}
              type="button"
              className={`style-chip ${artStyle === style.id ? 'active' : ''}`}
              aria-pressed={artStyle === style.id}
              title={style.note}
              onClick={() => onArtStyleChange(style.id)}
            >
              <span className="style-swatches" aria-hidden="true">
                {style.swatches.map((hex) => <i key={hex} style={{ background: hex }} />)}
              </span>
              <span className="style-chip-label">{style.label}</span>
            </button>
          ))}
        </div>
      </>}
      <div className="settings-heading"><strong>Saving</strong></div>
      <label><input type="checkbox" checked={autoSave} onChange={(event) => onAutoSave(event.target.checked)} />
        <span><strong>Crash &amp; reload recovery (local draft)</strong><small>Keeps an in-app draft of workflows, scene plans and film notes so nothing is lost on reload.</small></span>
      </label>
      {onDiskAutoSave && <label><input type="checkbox" checked={diskAutoSave} onChange={(event) => onDiskAutoSave(event.target.checked)} />
        <span><strong>Auto-save saved projects to disk every 2 min</strong><small>Writes changes back to your open project file automatically (off by default).</small></span>
      </label>}
      <label><input type="checkbox" checked={askBeforeExit} onChange={(event) => onAskBeforeExit(event.target.checked)} />
        <span><strong>Ask before exit</strong><small>Offer to save changed work before closing the app.</small></span>
      </label>
      <p>Use Save project (Ctrl+S) or Save plan any time to write straight to disk.</p>
      {(onDefaultFolders || onStorageManager || onBrandKits || onSetUp || onDevModeChange) && <>
        <div className="settings-heading"><strong>This computer</strong></div>
        {onDefaultFolders && <button type="button" className="settings-setup" onClick={onDefaultFolders}>Default folders<small>Where new projects, films, pictures, videos, sounds and models are saved.</small></button>}
        {onBrandKits && <button type="button" className="settings-setup" onClick={onBrandKits}>Brand Kits…<small>Reusable colours, fonts, logos and caption styles for Editor and thumbnails.</small></button>}
        {onStorageManager && <button type="button" className="settings-setup" onClick={onStorageManager}>Storage &amp; cleanup<small>Clean safe caches, recycle unpicked takes, and inspect local AI model space.</small></button>}
        {onSetUp && <button type="button" className="settings-setup" onClick={onSetUp}>Set up this computer<small>What it can make here, and the free tools or online models for the rest.</small></button>}
        {onDevModeChange && <label><input type="checkbox" checked={devMode} onChange={(event) => onDevModeChange(event.target.checked)} />
          <span><strong>Developer mode</strong><small>Show GitHub source-build updates and local build folder controls in About.</small></span>
        </label>}
      </>}
    </div>}
  </div>;
}
