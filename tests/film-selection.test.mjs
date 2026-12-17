import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve as full } from 'node:path'; // Windows: '/films/A' resolves to 'D:\\films\\A'
import { createFilmSelection } from '../electron/film-selection.cjs';
test('a late film load cannot replace the latest selected film', async () => {
 let finishA; const select=createFilmSelection();
 const a=select.load(()=>new Promise(resolve=>{finishA=resolve}));
 await select.load(async()=>({root:'B'})); finishA({root:'A'}); await a;
 assert.match(select.root, /B$/);
});
test('clearing a film invalidates reads already in flight', async()=>{
 let finish; const select=createFilmSelection();
 const pending=select.load(()=>new Promise(resolve=>{finish=resolve}));
 select.clear(); finish({root:'A'}); await pending; assert.equal(select.root,null);
});
// #256: "Open a film first" with a film open. Studio re-reads the open film after every change; an agent's call that
// arrived during the re-read found no film, and a re-read that failed left none at all.
test('an agent call during a re-read of the open film still finds the film', async () => {
 const select=createFilmSelection();
 await select.load(async()=>({root:'/films/A'}), '/films/A');
 let finish; const again=select.load(()=>new Promise(resolve=>{finish=resolve}), '/films/A');
 assert.equal(select.root, full('/films/A'), 'the film stays selected while it is read again');
 finish({root:'/films/A'}); await again; assert.equal(select.root, full('/films/A'));
});
test('a re-read of the open film that fails keeps the film; opening another film does not keep the old one', async () => {
 const select=createFilmSelection();
 await select.load(async()=>({root:'/films/A'}), '/films/A');
 await assert.rejects(select.load(async()=>{ throw new Error('half-written plan'); }, '/films/A'));
 assert.equal(select.root, full('/films/A'));
 let finish; const other=select.load(()=>new Promise(resolve=>{finish=resolve}), '/films/B');
 assert.equal(select.root, null, 'nothing uses film A while film B opens');
 finish({root:'/films/B'}); await other; assert.equal(select.root, full('/films/B'));
});
