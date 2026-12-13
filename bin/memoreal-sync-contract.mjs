import path from 'node:path';

export const MEMORY_PAYLOAD_SCHEMA = {
  content: { type: 'string', required: true },
  type: { type: 'string', required: true },
  salience: { type: 'number', required: true },
  context: { type: 'array', required: true },
};

export const CLI_ARG_SCHEMA = {
  '--path': { type: 'string', required: true },
  '--api-url': { type: 'string', required: false },
  '--api-key': { type: 'string', required: false },
  '--depth': { type: 'string', required: false, default: 'shallow' },
  '--lang': { type: 'string', required: false, default: '' },
};

export function buildMemoryPayload(relPath, code, projectName) {
  return {
    content: `File: ${relPath}\n${code}`,
    type: 'semantic',
    salience: 0.6,
    context: [['file', relPath], ['category', 'code'], ['project', projectName]],
  };
}

export const SYNC_STATE_SCHEMA = {
  lastDeepSyncAt: { type: 'string', required: true, format: 'ISO 8601' },
  files: {
    type: 'object',
    required: true,
    keyFormat: 'relative file path',
    valueFormat: '64-char lowercase hex sha256',
  },
};

export const HOOK_PAYLOAD_SCHEMA = {
  tool_name: { type: 'string', required: true, enum: ['Edit', 'Write', 'MultiEdit'] },
  file_path: { type: 'string', required: true, absolute: true },
};

export function buildSyncState(files) {
  return {
    lastDeepSyncAt: new Date().toISOString(),
    files,
  };
}

const HOOK_TOOL_NAME_SET = new Set(HOOK_PAYLOAD_SCHEMA.tool_name.enum);

export function isValidHookPayload(obj) {
  if (obj === null || typeof obj !== 'object') return false;
  const { tool_name, file_path } = obj;
  if (typeof tool_name !== 'string' || !HOOK_TOOL_NAME_SET.has(tool_name)) return false;
  if (typeof file_path !== 'string') return false;
  return path.isAbsolute(file_path);
}
