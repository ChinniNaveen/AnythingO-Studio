// A film's shape (#125): Wide 16:9 (the default, as before) or Tall 9:16 for Shorts and vertical music videos.
// Every size the film runner uses comes from here, so a tall film is tall from the first picture to the export.
export const SHAPES = ['wide', 'tall'];
export const filmShape = (value) => (value === 'tall' ? 'tall' : 'wide');

const SIZES = {
  // work: pictures and Wan clips (12 GB works at this size); final: after RIFE + lanczos; talk: InfiniteTalk.
  wide: { work: { width: 1280, height: 720 }, final: { width: 1920, height: 1080 }, talk: { width: 960, height: 544 }, ratio: '16:9', words: 'wide 16:9' },
  tall: { work: { width: 720, height: 1280 }, final: { width: 1080, height: 1920 }, talk: { width: 544, height: 960 }, ratio: '9:16', words: 'tall 9:16' },
};
export const shapeSizes = (shape) => SIZES[filmShape(shape)];

/** The look line says the film's real shape: "16:9" in a tall film's style text becomes "9:16". A wide film's text is kept as written. */
export function lookWithShape(text, shape) {
  const said = String(text || '');
  if (filmShape(shape) !== 'tall') return said;
  return said.replace(/\b16\s*:\s*9\b/g, '9:16').replace(/\bwide(screen)? frame\b/gi, 'tall frame');
}

/** What a tall film's Storyboard says under Shape, before anything is spent: what each maker does with the shape. */
export function shapeNote(makers = {}) {
  const local = 'This PC makes pictures and clips at 720x1280 and finishes them at 1080x1920.';
  const image = String(makers.image || '');
  const video = String(makers.video || '');
  const onlineImage = /^(fal-|flows-online)/.test(image);
  // Auto with paid steps allowed may pick an online video maker, so it is told the same.
  const onlineVideo = (video && !['local-wan', 'auto'].includes(video)) || (video === 'auto' && makers.autoPaid === 'yes');
  return [
    onlineImage ? 'Online pictures are asked for 9:16.' : '',
    onlineVideo ? 'The online video maker has no shape setting: it follows the start picture, so a tall start picture gives a tall clip. Look at the first clip before making the rest.' : '',
    !onlineImage || !onlineVideo ? local : '',
  ].filter(Boolean).join(' ');
}
