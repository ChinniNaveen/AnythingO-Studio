import test from 'node:test';
import assert from 'node:assert/strict';
import { localOllamaModels, ollamaModelFromBody, withOllamaModel } from '../src/ollama-models.mjs';
import { validateExecution } from '../src/workflow.mjs';
test('lists installed generation models by size, without embedding or duplicate models', () => {
  assert.deepEqual(localOllamaModels({ models: [{name:'large',size:9},{name:'small',size:2},{name:'embed-model',size:1},{name:'small',size:2}] }), ['small','large']);
  assert.deepEqual(localOllamaModels('{}'), []);
});
test('switching models preserves the request and malformed bodies remain untouched', () => {
  const result = withOllamaModel('{"model":"old","prompt":"{{input}}","stream":false}', 'new');
  assert.equal(ollamaModelFromBody(result), 'new');
  assert.equal(JSON.parse(result).prompt, '{{input}}');
  assert.throws(() => withOllamaModel('broken', 'new'));
});
test('an Ollama request without a model is stopped before it runs', () => {
  const nodes=[{id:'a',position:{x:0,y:0},data:{title:'Local AI',stepType:'custom',execution:{action:'http',method:'POST',url:'http://localhost:11434/api/generate',body:'{"model":"","prompt":"hello"}'}}}];
  assert.throws(() => validateExecution(nodes,[]), /Choose an installed Ollama model/);
});
