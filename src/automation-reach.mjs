// What Studio can do with nobody there, and what still needs a person. Keep this honest: change a line only when the code
// or a real run has changed what is true.
export const REACH = [
  { level: 'Runs by itself', items: [
    'Character and place pictures, frames, voices, videos and lip sync, one at a time, in Make it overnight',
    'One more try when a step fails, then it moves on and says so in the morning report',
    'One more try when a clip hardly moves or jumps. Both clips stay on disk',
    'A picture check of every frame before it becomes a video: a small vision model in Ollama counts the people and looks at the eyes. A wrong frame is made again, up to 2 times',
    'Working in phases: every first frame, the check, every later frame, the check again, the voices, then the videos, so one model stays loaded',
    'Carrying on from the last saved file after a restart, if you ticked the box and Studio could open',
    'Keeping the PC awake during the run',
    'Tall 9:16 films (Shape: Tall) as well as wide ones',
  ] },
  { level: 'Decides by itself, then tells you', items: [
    'Who is on the left in a two-person talking shot. The report asks you to check it',
    'Which model each step uses, when Made with is set to Auto. It only spends credits if you ticked the box',
  ] },
  { level: 'Stops and waits for you', items: [
    'The approval stops in a recipe: the shot list and the stills',
    'A paid model started from Claude Code or Codex, until you agree an amount',
    'A missing model or ComfyUI not starting. The run stops and the report says what is missing',
    'A talking shot with more than two people. The run skips it and reports it',
    'A frame that still fails the picture check after 2 re-makes. The shot goes on the re-make list with its reason and gets no video until you press Re-make',
    'A camera or end position that fights the action. The plan check lists it; over-the-shoulder with one person and "no X" wording are fixed by themselves',
  ] },
  { level: 'Needs a person', items: [
    'Judging the acting, faces and story. The picture check counts people and looks at eyes; the clip check only sees frozen or jumping clips',
    'Choosing the best take, and Finish the film or sending it to an editor',
    'Adding keys, signing in, and paying for credits',
    'Opening Studio. Claude Code and Codex can only drive a Studio that is already open',
    'Publishing anything',
  ] },
  { level: 'Not ready yet', items: [
    'Restore and FFGO, which are not finished or tested',
    'Copying acting from a video',
    'Sending film jobs to fal, Seedance or Replicate with your own keys',
    'Knowing a shutdown is coming. This PC has shut down during GPU jobs, so try a short scene with someone there first',
  ] },
];
