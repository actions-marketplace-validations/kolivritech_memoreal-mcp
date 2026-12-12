import test from 'node:test';
import assert from 'node:assert/strict';
import { MEMORY_PAYLOAD_SCHEMA, CLI_ARG_SCHEMA, buildMemoryPayload } from '../bin/memoreal-sync-contract.mjs';

test('buildMemoryPayload returns correct shape with required fields', () => {
  const payload = buildMemoryPayload('src/foo.ts', 'export const x = 1;', 'my-project');
  assert.equal(payload.content, 'File: src/foo.ts\nexport const x = 1;');
  assert.equal(payload.type, 'semantic');
  assert.equal(payload.salience, 0.6);
  assert.deepEqual(payload.context, [
    ['file', 'src/foo.ts'],
    ['category', 'code'],
    ['project', 'my-project'],
  ]);
});

test('MEMORY_PAYLOAD_SCHEMA has required fields content, type, salience, context', () => {
  assert.equal(MEMORY_PAYLOAD_SCHEMA.content.type, 'string');
  assert.equal(MEMORY_PAYLOAD_SCHEMA.content.required, true);
  assert.equal(MEMORY_PAYLOAD_SCHEMA.type.type, 'string');
  assert.equal(MEMORY_PAYLOAD_SCHEMA.type.required, true);
  assert.equal(MEMORY_PAYLOAD_SCHEMA.salience.type, 'number');
  assert.equal(MEMORY_PAYLOAD_SCHEMA.salience.required, true);
  assert.equal(MEMORY_PAYLOAD_SCHEMA.context.type, 'array');
  assert.equal(MEMORY_PAYLOAD_SCHEMA.context.required, true);
});

test('CLI_ARG_SCHEMA has --path as required string', () => {
  assert.equal(CLI_ARG_SCHEMA['--path'].type, 'string');
  assert.equal(CLI_ARG_SCHEMA['--path'].required, true);
});

test('default salience is 0.6 and default type is semantic', () => {
  const payload = buildMemoryPayload('lib/a.mjs', 'const a = 1;', 'proj');
  assert.equal(payload.salience, 0.6);
  assert.equal(payload.type, 'semantic');
});
