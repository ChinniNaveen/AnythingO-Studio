import test from 'node:test';
import assert from 'node:assert/strict';
import { simpleTextResults } from '../src/simple-view.mjs';
test('Make shows completed written outputs without rendering media URLs as text', () => {
 const nodes=[{id:'draft',data:{title:'Draft',stepType:'script',execution:{action:'text'}}},{id:'result',data:{title:'Scene details',stepType:'output',execution:{action:'output'}}}];
 assert.deepEqual(simpleTextResults({steps:{draft:{status:'done',output:'Draft'},result:{status:'done',output:'Scene 14\nShot 14.1'}}},nodes),[{id:'result',title:'Scene details',text:'Scene 14\nShot 14.1'}]);
 assert.deepEqual(simpleTextResults({steps:{result:{status:'done',output:'https://example.test/image.png'}}},nodes),[]);
 assert.deepEqual(simpleTextResults({steps:{result:{status:'failed',output:'Old report'}}},nodes),[]);
});