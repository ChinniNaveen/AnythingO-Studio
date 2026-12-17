import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import Picklist from '../../src/Picklist.jsx';
import StudioPage from '../../src/StudioPage.jsx';
import '../../src/styles.css';
const desktop = {
  studioStatus: async () => ({ tools: [{ id:'comfy', name:'ComfyUI', url:'http://127.0.0.1:8188/', running:false, started:false, command:'python' }] }),
};
function Fixture() {
 const [value,setValue]=useState(''); const [opened,setOpened]=useState(false);
 return <div className="app film-ui dark"><label htmlFor="model-select">Model</label><Picklist id="model-select" value={value} onChange={(event)=>setValue(event.target.value)}>
  <option value="">Choose a model…</option><optgroup label="On this PC"><option value="qwen">Qwen local</option><option value="unavailable" disabled>Unavailable</option></optgroup><optgroup label="Online"><option value="api">Cloud API</option></optgroup>
 </Picklist><output data-testid="value">{value}</output>{location.search.includes("studio") && <StudioPage visible desktop={desktop} onClose={()=>{}} />}{opened && <span data-testid="movie-opened">Movie opened</span>}</div>;
}
createRoot(document.getElementById('root')).render(<Fixture />);