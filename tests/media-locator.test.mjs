import test from 'node:test';
import assert from 'node:assert/strict';
import { inputMedia, findMedia, localMedia } from '../src/media-locator.mjs';

test('input previews recognize the Last Light stills and local videos without changing their paths', () => {
  const still = 'D:\\The-Last-Light-Project\\03-stills\\scenes\\scene-14-1d.png';
  assert.deepEqual(inputMedia(still), { kind: 'image', src: 'file:///D:/The-Last-Light-Project/03-stills/scenes/scene-14-1d.png' });
  assert.equal(inputMedia('D:\\Final shorts\\clip.mp4').kind, 'video');
  assert.equal(inputMedia('Use D:\\film\\still.png as reference'), null);
  assert.equal(inputMedia('https://example.test/clip.mp4?token=abc').kind, 'video');
  assert.deepEqual(inputMedia('https://example.test/assets/123', 'image'), { kind: 'image', src: 'https://example.test/assets/123' });
  assert.equal(inputMedia('https://example.test/assets/123'), null);
});
test('results find links inside text and extensionless URLs with media metadata', () => {
  assert.deepEqual(findMedia('Saved at https://example.test/output.png and https://example.test/clip.mp4.'), [
    { kind: 'image', src: 'https://example.test/output.png' }, { kind: 'video', src: 'https://example.test/clip.mp4' },
  ]);
  assert.deepEqual(findMedia({ image: { url: 'https://example.test/assets/123' }, video: { url: 'https://example.test/assets/456' } }), [
    { kind: 'image', src: 'https://example.test/assets/123' }, { kind: 'video', src: 'https://example.test/assets/456' },
  ]);
  assert.deepEqual(findMedia({ content_type: 'video/mp4', url: 'https://example.test/asset/1' }), [{ kind: 'video', src: 'https://example.test/asset/1' }]);
});
test('local audio remains playable from a program result', () => {
  assert.deepEqual(localMedia('Saved D:\\Voice\\take.wav'), [{kind: 'audio', src: 'file:///D:/Voice/take.wav'}]);
});