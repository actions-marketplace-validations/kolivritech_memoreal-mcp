import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MEMORY_PAYLOAD_SCHEMA,
  CLI_ARG_SCHEMA,
  buildMemoryPayload,
  SYNC_STATE_SCHEMA,
  HOOK_PAYLOAD_SCHEMA,
  buildSyncState,
  isValidHookPayload,
} from '../bin/memoreal-sync-contract.mjs';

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

test('SYNC_STATE_SCHEMA describes lastDeepSyncAt and files fields', () => {
  assert.equal(SYNC_STATE_SCHEMA.lastDeepSyncAt.type, 'string');
  assert.equal(SYNC_STATE_SCHEMA.lastDeepSyncAt.required, true);
  assert.equal(SYNC_STATE_SCHEMA.files.type, 'object');
  assert.equal(SYNC_STATE_SCHEMA.files.required, true);
});

test('HOOK_PAYLOAD_SCHEMA describes tool_name and file_path fields', () => {
  assert.equal(HOOK_PAYLOAD_SCHEMA.tool_name.type, 'string');
  assert.equal(HOOK_PAYLOAD_SCHEMA.tool_name.required, true);
  assert.deepEqual(HOOK_PAYLOAD_SCHEMA.tool_name.enum, ['Edit', 'Write', 'MultiEdit']);
  assert.equal(HOOK_PAYLOAD_SCHEMA.file_path.type, 'string');
  assert.equal(HOOK_PAYLOAD_SCHEMA.file_path.required, true);
});

test('buildSyncState sets lastDeepSyncAt to ISO string and carries files', () => {
  const files = {
    'src/a.ts': 'a'.repeat(64),
    'lib/b.mjs': 'b'.repeat(64),
  };
  const state = buildSyncState(files);
  assert.equal(typeof state.lastDeepSyncAt, 'string');
  assert.equal(state.lastDeepSyncAt, new Date(state.lastDeepSyncAt).toISOString());
  assert.deepEqual(state.files, files);
});

test('buildSyncState stamps a fresh timestamp per call', () => {
  const first = buildSyncState({});
  const second = buildSyncState({});
  assert.notEqual(first, second);
  assert.equal(typeof first.lastDeepSyncAt, 'string');
  assert.equal(second.lastDeepSyncAt, new Date(second.lastDeepSyncAt).toISOString());
});

test('isValidHookPayload accepts an Edit hook payload with absolute path', () => {
  assert.equal(isValidHookPayload({ tool_name: 'Edit', file_path: '/abs/p.ts' }), true);
});

test('isValidHookPayload accepts Write and MultiEdit tool names', () => {
  assert.equal(isValidHookPayload({ tool_name: 'Write', file_path: '/abs/p.ts' }), true);
  assert.equal(isValidHookPayload({ tool_name: 'MultiEdit', file_path: '/abs/p.ts' }), true);
});

test('isValidHookPayload rejects missing fields', () => {
  assert.equal(isValidHookPayload({}), false);
  assert.equal(isValidHookPayload({ tool_name: 'Edit' }), false);
  assert.equal(isValidHookPayload({ file_path: '/abs/p.ts' }), false);
  assert.equal(isValidHookPayload(null), false);
  assert.equal(isValidHookPayload(undefined), false);
});

test('isValidHookPayload rejects unsupported tool names', () => {
  assert.equal(isValidHookPayload({ tool_name: 'Bash', file_path: '/abs/p.ts' }), false);
  assert.equal(isValidHookPayload({ tool_name: '', file_path: '/abs/p.ts' }), false);
  assert.equal(isValidHookPayload({ tool_name: 3, file_path: '/abs/p.ts' }), false);
});

test('isValidHookPayload rejects non-absolute or non-string file paths', () => {
  assert.equal(isValidHookPayload({ tool_name: 'Edit', file_path: 'src/rel.ts' }), false);
  assert.equal(isValidHookPayload({ tool_name: 'Edit', file_path: 42 }), false);
});
