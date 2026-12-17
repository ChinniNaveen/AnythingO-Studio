"""Generate the portable, guided filmmaker workflow preset."""
import json
from pathlib import Path

def field(name, label, kind='text', value='', options=''):
    return {'name': name, 'label': label, 'type': kind, 'value': value, 'options': options}

def node(key, title, x, y, kind, execution, description=''):
    return {'id': key, 'position': {'x': x, 'y': y}, 'data': {'stepType': kind, 'title': title,
            'description': description, 'execution': execution}}

def screen(key, title, x, prompt, fields, description=''):
    return node(key, title, x, 120, 'screen', {'prompt': prompt, 'fields': fields}, description)

nodes = [
    node('start', 'Start production', 0, 120, 'start', {'variables': []}),
    screen('project', '1. Project and audience', 280,
        'Set your film or video brief. File paths and URLs are references; the workflow will not upload the files.', [
        field('project_title', 'Project title', value='My film'),
        field('story', 'Story, purpose and audience', 'long text'),
        field('primary_language', 'Original language', value='English'),
        field('format', 'Target format and aspect ratio', value='16:9, 1080p'),
        field('budget', 'Budget and delivery deadline', 'long text')]),
    screen('script', '2. Script and shot list', 560,
        'Write or attach your script and shot list in your chosen tool. Keep dialogue and narration separated by speaker.', [
        field('script_path', 'Approved script path or URL'),
        field('shot_list', 'Shot list path or URL'),
        field('story_notes', 'Story and continuity notes', 'long text')]),
    screen('visuals', '3. Characters and visual references', 840,
        'Create or select approved character references and scene stills. Keep names, versions and important visual details together.', [
        field('characters', 'Characters and approved references', 'long text'),
        field('visual_style', 'Visual style, lighting and continuity', 'long text'),
        field('visual_assets', 'Approved stills or asset folder path')]),
    screen('previs', '4. Scene layout and shots', 1120,
        'Use Scene Studio, Topview or Blender if helpful. Record the project and the selected camera frames for shot planning.', [
        field('scene_project', '3D scene project path or URL'),
        field('storyboard', 'Storyboard or camera frame path'),
        field('shot_direction', 'Shot timing, camera, movement and framing', 'long text')]),
    node('visual_review', 'Approve visual plan', 1400, 120, 'review', {'action': 'review'}, 'Check references, scene layout and shot continuity before making clips.'),
    screen('footage', '5. Video generation and edit', 1680,
        'Generate or reuse your shots in your selected local or API tool. Assemble a picture edit externally and save the approved takes.', [
        field('video_source', 'Generator or source of footage', value='Local Wan / chosen provider'),
        field('approved_clips', 'Approved clips folder or URLs', 'long text'),
        field('picture_edit', 'Picture edit or editor project path'),
        field('video_notes', 'Resolution, timing and continuity notes', 'long text')]),
    screen('audio', '6. Original audio and mix', 1960,
        'Produce or reuse dialogue, narration, ambience, sound effects and music in your audio tools. Keep dialogue separate from music and effects for dubbing.', [
        field('dialogue', 'Original dialogue and narration tracks'),
        field('music', 'Music, ambience and sound effects'),
        field('mix', 'Original-language mix or audio project'),
        field('audio_notes', 'Voice, synchronization and mix notes', 'long text')]),
    node('master_review', 'Approve original edit and audio', 2240, 120, 'review', {'action': 'review'}, 'Review picture, dialogue timing and the original-language mix.'),
    screen('language_plan', '7. Plan language versions', 2520,
        'Enter one target language per line, including the original language if you want it listed. Translations, dubbing and subtitle creation happen in your selected tools.', [
        field('language_lines', 'Languages, one per line', 'long text', 'English\nHindi'),
        field('translation_notes', 'Translation and pronunciation notes', 'long text')]),
    node('split_languages', 'Prepare language list', 2800, 120, 'assign', {'assignments': [
        {'variable': 'languages', 'op': 'split', 'value': '{{vars.language_lines}}'}]}),
    node('each_language', 'For each language', 3080, 120, 'loop', {'collection': '{{vars.languages}}'}, 'Record and review one language version at a time.'),
    node('language', '8. Create language version', 3360, -100, 'screen', {'prompt': 'Working on {{item}}. Prepare and review translated dialogue, voices and subtitles in your chosen tools. Match dialogue timing to the approved picture and check pronunciation.', 'fields': [
        field('language_name', 'Language', value='{{item}}'),
        field('translated_script', 'Reviewed translated script path'),
        field('dub_track', 'Dialogue or narration track path'),
        field('subtitle_track', 'Subtitle file path'),
        field('language_export', 'Finished language export path'),
        field('language_check', 'Review and synchronization notes', 'long text')]}),
    node('language_summary', 'Language handoff', 3640, -100, 'script', {'action': 'text', 'text':
        'Language: {{vars.language_name}}\nReviewed script: {{vars.translated_script}}\nDialogue: {{vars.dub_track}}\nSubtitles: {{vars.subtitle_track}}\nExport: {{vars.language_export}}\nReview notes: {{vars.language_check}}'}),
    node('language_review', 'Approve language version', 3920, -100, 'review', {'action': 'review'}, 'Reject stops the run; revise the version and run again.'),
    node('delivery', '9. Delivery package', 3360, 330, 'script', {'action': 'text', 'text':
        'PROJECT: {{vars.project_title}}\nStory and audience: {{vars.story}}\nPrimary language: {{vars.primary_language}}\nFormat: {{vars.format}}\nScript: {{vars.script_path}}\nShot list: {{vars.shot_list}}\nCharacters: {{vars.characters}}\nVisual style: {{vars.visual_style}}\nAsset folder: {{vars.visual_assets}}\n3D project: {{vars.scene_project}}\nStoryboard: {{vars.storyboard}}\nApproved clips: {{vars.approved_clips}}\nPicture edit: {{vars.picture_edit}}\nOriginal dialogue: {{vars.dialogue}}\nMusic and effects: {{vars.music}}\nOriginal mix: {{vars.mix}}\nTranslation notes: {{vars.translation_notes}}\n\nLANGUAGE VERSIONS:\n{{input}}'}),
    node('output', 'Collect and download handoff', 3640, 330, 'output', {'action': 'output'}),
    node('end', 'Finish', 3920, 330, 'end', {}),
]

links = [('start','project'),('project','script'),('script','visuals'),('visuals','previs'),
         ('previs','visual_review'),('visual_review','footage'),('footage','audio'),('audio','master_review'),
         ('master_review','language_plan'),('language_plan','split_languages'),('split_languages','each_language'),
         ('language','language_summary'),('language_summary','language_review'),('delivery','output'),('output','end')]
edges = [{'id': f'e{i}', 'source': a, 'target': b} for i, (a,b) in enumerate(links, 1)]
edges.extend([
    {'id':'language_each','source':'each_language','target':'language','sourceHandle':'each'},
    {'id':'language_next','source':'language_review','target':'each_language','targetHandle':'next'},
    {'id':'language_done','source':'each_language','target':'delivery','sourceHandle':'done'},
])
flow = {'app': 'AnythingOFlow', 'version': 1, 'name': 'Filmmaker — production and languages', 'nodes': nodes, 'edges': edges}
(Path(__file__).parent / 'filmmaker-standard.flow.json').write_text(json.dumps(flow, ensure_ascii=False, indent=2), encoding='utf-8')
