import './help-page.css';
import { useRef, useState } from 'react';
import { REACH } from './automation-reach.mjs';
import { useModalDialog } from './useModalDialog.js';

const topics = [
  ['start', 'Getting started'], ['reach', 'What runs by itself'], ['films', 'Film workspace'], ['filmmaker', 'Filmmaker workflow'], ['run', 'Running and reviewing'], ['edit', 'Change a picture'],
  ['scene', '3D Studio'], ['local', 'Local video generation'], ['languages', 'Audio and languages'],
  ['editor', 'Editing your movie'], ['film-pipeline', 'Film scene pipeline'], ['plugins', 'Plugins & budget'], ['api', 'Connecting an API'], ['save', 'Saving your work'], ['credits', 'Credits & licences'],
];

export default function HelpPage({ onClose }) {
  const [topicSearch, setTopicSearch] = useState('');
  const dialogRef = useRef(null);
  useModalDialog(dialogRef, { onClose, keepHeaderInteractive: true });
  return <div ref={dialogRef} tabIndex={-1} className="help-page" role="dialog" aria-modal="true" aria-labelledby="help-title">
    <div className="help-header"><div><span className="help-kicker">GUIDE</span><h1 id="help-title">Learn how to use the app</h1></div>
      <button className="guide-close" type="button" aria-label="Close guide" title="Close guide" onClick={onClose}>×</button></div>
    <div className="help-layout">
      <nav className="help-nav" aria-label="Guide topics"><strong>Explore the guide</strong><input type="search" aria-label="Find guide topic" placeholder="Find a topic" value={topicSearch} onChange={e => setTopicSearch(e.target.value)} />{topics.filter(([, label]) => label.toLowerCase().includes(topicSearch.toLowerCase())).map(([id, label]) => <a key={id} href={`#help-${id}`}>{label}</a>)}</nav>
      <main className="help-content">
        <div className="help-welcome"><span className="help-kicker">WELCOME</span><h2>From an idea to a finished film</h2>
          <p>Choose the task you want to do first.</p>
          <div className="guide-entry-links">
            <a href="#help-start">Run my first workflow →</a>
            <a href="#help-films">Organize scenes and shots →</a>
            <a href="#help-edit">Edit a picture →</a>
            <a href="#help-editor">Assemble my film →</a>
          </div>
          <p className="help-info"><strong>Good to know:</strong> The guided preset helps you organize work and record approvals. Image generation, translation, editing and mixing happen in the external tools you choose unless you configure a working integration.</p></div>
        <section id="help-start"><h2>Getting started</h2><ol>
          <li>Choose <strong>Templates</strong> beside <strong>File</strong> for a ready-made workflow. In <strong>Make</strong>, use <strong>Open my own flow</strong> or choose a recent workflow.</li>
          <li>Open <strong>Steps</strong> to see how the workflow runs. Click a step to open its Inspector and change its instructions.</li>
          <li>Click <strong>Run</strong>. Follow the questions and review any outputs in the run panel.</li>
          <li>Choose <strong>File → Save</strong> to keep your workflow. Use <strong>Download results</strong> to keep a separate record of the run.</li>
        </ol><p className="help-info">Opening a preset replaces the workflow on the canvas. Save your current workflow first if you want to keep it.</p></section>
        <section id="help-updates"><h2>Updating Studio</h2><p>AnythingO Studio checks for new releases automatically and lets you update from <strong>About → Updates</strong>.</p><ol>
          <li>When an update is available, a notice at the top offers <strong>See details</strong> (or open <strong>About → Updates</strong>).</li>
          <li>The update card explains <strong>What's new</strong> and <strong>What happens</strong> before downloading and installing the update while keeping all your films, projects, settings, and API keys intact.</li>
          <li>Studio stays usable while preparing the update and only asks to close briefly to finish installing (waiting if a film run or local job started by Studio is still active, unless you choose to stop it).</li>
          <li>If anything goes wrong, your installed copy stays unchanged and you can copy the status log to share with support.</li>
        </ol><p className="help-info">Advanced users building directly from source can turn on <strong>Developer mode</strong> in Settings to point updates at a local release folder.</p></section>
        <section id="help-reach"><h2>What runs by itself, and what needs you</h2><p>An honest list, so you know what to expect in the morning.</p>{REACH.map((group) => <div key={group.level}><h3>{group.level}</h3><ul>{group.items.map((item) => <li key={item}>{item}</li>)}</ul></div>)}</section>
        <section id="help-best"><h2>For the best results</h2><p>Practical guidelines for reliable results across local and online generators.</p><ol><li>Approve the pictures of your characters and places before the shots. Everything is built on them.</li><li>Check the frames before making videos, because videos take far longer.</li><li>Approve voices before talking shots, because the mouth follows the voice.</li><li>Keep to one action in each 5 second clip.</li><li>Say where a turn stops, or the model turns too far.</li><li>Keep light and time of day in the scene boxes, and only the kind of film in the film look.</li><li>The video you render is the final one, so there is no low quality preview step.</li></ol></section>
        <section id="help-films"><h2>Film workspace</h2><p>Open Films and choose the film project folder in Storyboard. To open a .flow file, use Open my own flow on the start screen.</p><h3>Story and visual style</h3><p>In Story, describe an idea and choose a configured AI model to create a script. Review the draft, save it, and break a scene into shots. Add reviewed shots to the storyboard. Existing shot numbers are protected from replacement.</p><p>Look sets the shared film style. Use the arrow beside a scene in the left sidebar to edit its title, description, notes and scene look. Scene looks are included by the shot-card generation pipeline; other workflows may need their prompts configured separately.</p><h3>Scenes and shots</h3><p>Drag the dotted handle beside a scene in the left sidebar to move the whole scene. Its shots and progress travel with it, and its scene number stays the same. The plus tile after the last shot adds a shot with an automatic number. Drag cards to reorder them or move them into another scene. Counts, durations and progress update after the move. Delete scene is in scene details and keeps the media files.</p><p>Open a shot to rename it, choose or change its video from files, and choose, change or remove start and end images. The storyboard shows the current video. Selected media can live outside the film folder.</p><h3>Characters</h3><p>Characters contains picture-first profiles. Add or edit names, appearance, personality, emotions, story notes and voice recordings. The character strip in Storyboard filters shots.</p><h3>Locations</h3><p>Add, edit or remove locations in Locations. Keep each place's reference picture (from your files or made in Image), visual description, lighting and atmosphere, continuity notes, and optional 3D GLB set together. Open a scene in 3D from Storyboard and use Back to storyboard to return to that scene.</p><h3>Sound</h3><p>Open Sound in Films to place imported audio relative to the film, a scene, or a shot. Use Mix &amp; Review to hear saved cues against picture, or Edit in Studio Cut to put them in the Editor.</p><p><strong>Music</strong> makes music locally or with your configured tools. Make one piece for the whole film, or one for each scene with its own mood and join them into one track. Press Use in the film on the piece you want, and Finish the film plays it quietly under the dialogue.</p><h3>Edit and media</h3><p>Open <strong>Editor</strong> in the top bar. The open film's chosen takes are already on the timeline, and every shot with a clip is listed beside it. Add files from any folder too. See Turn your shots into a movie below. Films can generate with either <strong>local tools on this computer</strong> or <strong>online API keys</strong> configured under <strong>Plugins</strong>. The editor and 3D workspace open without starting generation.</p><h3>Saving</h3><p>Studio saves project details, notes, scene looks, review marks, and edit timelines automatically inside your film folder so projects stay organized and portable.</p></section>

        <section id="help-filmmaker"><h2>Filmmaker workflow</h2><div className="help-cards">
          <article><span>01</span><h3>Story & script</h3><p>Record the project, audience, original language, script and shot list.</p></article>
          <article><span>02</span><h3>Characters & scenes</h3><p>Keep approved character references, locations, storyboards and camera notes together.</p></article>
          <article><span>03</span><h3>Video & sound</h3><p>Record approved clips, your picture edit, dialogue, music and sound effects.</p></article>
          <article><span>04</span><h3>Languages & delivery</h3><p>Record and review a translated script, dialogue, subtitles and export for each language.</p></article>
        </div><p>Enter a file path or URL to remember where an asset is stored. Entering a path does not upload the file, check it exists, or create the media.</p></section>
        <section id="help-editor"><h2>Turn your shots into a movie</h2><ol>
          <li>Open <strong>Editor</strong> in the top bar. With a film open, its chosen takes are already on the timeline in board order, and every shot with a clip is in the list beside it.</li>
          <li>Add more with <strong>Add files</strong>, by dragging files from a folder onto the timeline, or with ＋ beside a shot.</li>
          <li>Drag a clip to move it, or drag its edges to trim. Split at the playhead, add dissolves, titles and captions, and change their words and look on the right.</li>
          <li>The picture shows the finished frame at the playhead. <strong>Export MP4</strong> makes the video next to the cut and plays it here.</li>
        </ol><p className="help-info">The cut is saved as you go inside the film's export folder (or your default Cuts folder when no film is open). Connected AI assistants and the built-in Chat panel can update the same cut live.</p></section>
        <section id="help-credits"><h2>Credits &amp; licences</h2><p>The Editor (Studio Cut) is AnythingO Studio's own. FFmpeg and FFprobe ship as separate programs under the GPL; their notices are in THIRD_PARTY_NOTICES.md.</p></section>
        <section id="help-film-pipeline"><h2>Film scene: shot cards to rough cut</h2><p>Choose the Film scene workflow, enter the project file and scene number, and optionally choose a mixed soundtrack file. The workflow builds and checks stills and video takes, then joins them into a rough cut. Without a soundtrack, the rough cut is silent.</p><p>Automatic checks can miss mistakes. Review the selected stills and clips before using them in a film. Stop cancels tracked ComfyUI jobs when the server supports targeted interruption; if the server cannot be reached, check its queue. Other scripts may submit untracked work.</p></section>
        <section id="help-run"><h2>Running and reviewing</h2><p>A <strong>Screen</strong> pauses the workflow for information. An <strong>Approve</strong> step pauses for review; rejecting it stops the current run so you can revise your work.</p>
          <p>The previous text is shown at the next screen when available. Use <strong>Copy text</strong> to take a prompt to another tool. The run panel shows steps, variables, logs and generated media. <strong>Stop run</strong> cancels the workflow.</p>
          <p className="help-info">A running workflow is not a saved project session. Save the workflow and download results when you need a separate record of your work.</p></section>
        <section id="help-edit"><h2>Change a picture by typing or talking</h2><ol>
          <li>Open <strong>Films</strong>, click the <strong>Image</strong> tab, and drop in a picture, or start from words.</li>
          <li>Type what should change, or press the microphone, talk, and press it again. Windows key + H also works in the box.</li>
          <li>With <strong>Change as I type</strong> on, a fast draft appears a moment after you stop typing. Press <strong>Enter</strong> to keep it as a new version.</li>
          <li>Click any version to carry on from it. <strong>Final quality</strong> repeats the chosen edit at 50 steps. Choose <strong>High detail</strong> for a slower 80-step pass at the same resolution. Use <strong>Open preview</strong> to inspect the version, then <strong>Save picture</strong> to keep it.</li></ol>
          <p className="help-info">Works either on this computer (with ComfyUI) or online using an API key in Plugins. Pick your generator under Pictures by. When using this computer, Studio starts ComfyUI automatically when needed; manage it under Plugins → On this PC.</p></section>
        <section id="help-scene"><h2>3D Studio: plan the shot</h2><ol>
          <li>Open the main <strong>3D Studio</strong> tab to resume the current scene. Use <strong>Make → Create 3D scene</strong> for a standalone plan, or use <strong>Create 3D scene</strong> on a scene in <strong>Films → Storyboard</strong>.</li>
          <li>For Topview, choose the CLI and an output folder; create a project or open an existing one, then select <strong>Open 3D Studio</strong>.</li>
          <li>Arrange characters, props and cameras in Topview. Save the Studio edits before selecting <strong>Render current frame</strong>.</li>
          <li>Alternatively, choose Blender and an output folder to make a simple blockout and storyboard.</li>
        </ol><p>Topview projects start with an empty set and a camera. Descriptions and reference images are saved as notes; they do not automatically become detailed 3D models.</p></section>
        <section id="help-local"><h2>Generate a local video test</h2><ol>
          <li>On the computer where it is installed, start ComfyUI and wait for <code>http://127.0.0.1:8188</code>.</li>
          <li>In <strong>Templates</strong>, choose <strong>Prompt to picture</strong> or <strong>Film scene</strong>, and pick ComfyUI on this PC as the generator.</li>
          <li>Run the workflow, review the prompt, and approve it. The model may take several minutes to load and render.</li>
          <li>Review the result. It is saved in ComfyUI's output folder and shown directly in Studio.</li>
        </ol><p className="help-info">This depends on the models installed in this computer's ComfyUI. The first run can take several minutes while a model loads.</p></section>
        <section id="help-languages"><h2>Audio and language versions</h2><ol>
          <li>Prepare and review the original picture edit and audio. Keep dialogue separate from music and effects.</li>
          <li>Enter each target language on its own line in the language planning screen.</li>
          <li>For each language, create and review the translated script, voice track, subtitles and export in your chosen tools. Enter their locations and approve the version.</li>
          <li>Check pronunciation, timing, subtitles and mix before publishing each version.</li>
        </ol><p>The preset records this work; it does not automatically translate, dub, lip-sync, mix or export a video.</p></section>
        <section id="help-plugins"><h2>Plugins, accounts and budget</h2><p>Studio can run completely online with your own API keys—no local GPU setup required—or locally with tools on your computer. Use <strong>Plugins</strong> to save encrypted API keys for supported services, pick a matching quick setup in an HTTP step, and verify your key with a request.</p>
          <p><strong>Continue with ChatGPT</strong> lets an eligible account approve plan usage for text requests. After connecting, load the available models in Plugins and copy a model slug into a <strong>ChatGPT account (text)</strong> step. Your plan usage is managed in ChatGPT, separately from API billing.</p><p><strong>Connect Google account</strong> uses a desktop OAuth client from a Google Cloud project with the Gemini API enabled. Select its downloaded client JSON when prompted, then complete browser sign-in. Select <strong>Gemini / Google account</strong> in the step; the Cloud project supplies billing and quota.</p>
          <p className="help-info">The optional USD cap tracks user-entered estimates for desktop HTTP calls, while recovery checks for interrupted <code>fal</code> jobs never double-charge the cap. It is not actual billing and cannot limit scripts, other applications or ChatGPT plan usage. Set provider-side limits too.</p></section>
        <section id="help-api"><h2>Connect an API</h2><p>Select a generation step, choose <strong>HTTP API request</strong>, and enter your provider's URL and request format. For services that return a job ID, configure the check address and result fields in the step's advanced settings.</p>
          <p>Enter an API token in the step's <strong>session-only</strong> token field. Local file paths are not automatically uploaded to providers. Check what image input format the provider accepts and test one request before a larger run.</p>
          <p className="help-info">The generic API example is a placeholder. A provider must be configured and tested before it can make real media; external services may charge for requests.</p></section>
        <section id="help-save"><h2>Saving and settings</h2><p><strong>Save</strong> creates a workflow file. In 3D Studio, use <strong>Save plan</strong> for the scene plan. Use <strong>Open</strong> to load a saved workflow.</p>
          <p>Under <strong>Settings → Appearance</strong>, choose Light or Dark. Under <strong>Saving</strong>, you can enable <strong>Auto-save recovery</strong> and <strong>Ask before exit</strong>. Auto-save keeps workflow, scene-plan, assembly and film-writing drafts on this device. Film ideas, script drafts and reviewed shots recover after restarting, and interrupted paid online <code>fal</code> renders can be collected from the recovery bar without paying twice; local runs do not restart automatically. Ask before exit also checks unsaved film drafts and active film writing. Save draft on this device keeps a film-writing draft even with auto-save off. Use Save script for a separate script file. Recovery is stored in the app data, not in the film folder.</p></section>
      </main>
    </div>
  </div>;
}
