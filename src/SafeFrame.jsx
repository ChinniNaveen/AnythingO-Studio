import { useEffect, useState } from 'react';

/** Shows generated HTML on its own address, cut off from Flows. Flows' own rules would stop its scripts inside a plain frame. */
export default function SafeFrame({ html, title }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let live = true;
    setSrc('');
    if (window.desktop?.previewPut) window.desktop.previewPut(html).then((url) => { if (live) setSrc(url); }).catch(() => {});
    return () => { live = false; };
  }, [html]);
  if (!window.desktop?.previewPut) return <iframe title={title} sandbox="allow-scripts" srcDoc={html} />;
  return src ? <iframe title={title} sandbox="allow-scripts" src={src} /> : null;
}
