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
