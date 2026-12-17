import SafeFrame from './SafeFrame.jsx';
import { findMedia, localMedia } from './media-locator.mjs';
import MediaZoom from './MediaZoom.jsx';
export { findMedia, localMedia, fileUrl, detailPicture, tilePictures } from './media-locator.mjs';

export default function MediaPreview({ value }) {
  const media = [...findMedia(value), ...localMedia(value)];
  if (!media.length) return null;
  return <div className="media">
    {media.map((m, i) => {
      if (m.kind === 'image') return <MediaZoom key={i} src={m.src} label="Generated picture" className="media-zoom-thumb"><img src={m.src} alt="Generated result" /></MediaZoom>;
      if (m.kind === 'video') return <div key={i} className="media-video-preview"><video src={m.src} controls /><MediaZoom src={m.src} kind="video" label="Generated video" /></div>;
      if (m.kind === 'audio') return <audio key={i} src={m.src} controls />;
      return <SafeFrame key={i} title="Generated game" html={m.html} />;
    })}
  </div>;
}
