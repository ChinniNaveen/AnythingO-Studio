import test from 'node:test';
import assert from 'node:assert/strict';
import { createFilmSession, FILM_DRAFT_KEY } from '../src/film-session.mjs';
const memory = () => { const data = new Map(); return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)}; };
test('drafts recover separately by film, without resurrecting jobs',()=>{
 const storage=memory(); storage.setItem('anythingoflow-autosave-enabled','true');
 const a=createFilmSession(storage);
 a.set('story:A:idea','First'); a.set('story:B:idea','Second'); a.set('story:A:busy',true);
 const b=createFilmSession(storage);
 assert.equal(b.values.get('story:A:idea'),'First'); assert.equal(b.values.get('story:B:idea'),'Second');
 assert.equal(b.running(),false); assert.equal(a.running(),true);
});
test('recovery off leaves storage alone, explicit save protects drafts',()=>{
 const storage=memory(), a=createFilmSession(storage);
 a.set('new-film::idea','An idea'); assert.equal(storage.getItem(FILM_DRAFT_KEY),null); assert.equal(a.dirty(),true);
 a.save(); assert.equal(a.dirty(),false); assert.equal(createFilmSession(storage).values.get('new-film::idea'),'An idea');
});
test('failed saves retain dirty state and report the failure',()=>{
 const a=createFilmSession({getItem:()=>null,setItem:()=>{throw Error('full')}});
 a.set('story:A:idea','Keep me'); assert.throws(()=>a.save(),/could not be saved/i); assert.equal(a.dirty(),true);
});
test('invalid recovery remains untouched',()=>{
 const storage=memory(); storage.setItem(FILM_DRAFT_KEY,'broken'); storage.setItem('anythingoflow-autosave-enabled','true');
 const a=createFilmSession(storage); a.set('story:A:idea','New'); assert.equal(storage.getItem(FILM_DRAFT_KEY),'broken'); assert.match(a.error,/restored/);
});
test('#131: a value Studio fills in by itself keeps a clean session clean, but not a dirty one',()=>{
 const a=createFilmSession(memory());
 a.init('new-film::writer',''); a.preset('new-film::writer',w=>w||'claude'); assert.equal(a.values.get('new-film::writer'),'claude'); assert.equal(a.dirty(),false);
 a.set('new-film::idea','An idea'); a.preset('new-film::minutes',2); assert.equal(a.dirty(),true);
});
