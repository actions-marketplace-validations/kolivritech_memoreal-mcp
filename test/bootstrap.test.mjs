import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import {
  deriveProjectNamespace,
  hasProjectMarkers,
  scanProjectCodeIndex,
  bootstrapProjectContext,
  CODE_INTEL_TOOLS,
  runLocalCodeIntelFallback,
  PROJECT_MARKERS,
  wildcardMatch,
} from '../src/bootstrap.mjs';

const pkgVersion = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

describe('bootstrap module', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memoreal-bootstrap-test-'));
  });

  afterEach(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  describe('deriveProjectNamespace', () => {
    it('strips /.worktrees/*, /.claude/worktrees/*, and /.opencode/worktrees/* paths', () => {
      const p1 = '/Users/alice/projects/myapp/.worktrees/feat-login';
      const ns1 = deriveProjectNamespace(p1);
      assert.equal(ns1, '-Users-alice-projects-myapp');

      const p2 = '/Users/alice/projects/myapp/.claude/worktrees/feat-login/nested';
      const ns2 = deriveProjectNamespace(p2);
      assert.equal(ns2, '-Users-alice-projects-myapp');

      const p3 = '/Users/alice/projects/myapp/.opencode/worktrees/feat-login';
      const ns3 = deriveProjectNamespace(p3);
      assert.equal(ns3, '-Users-alice-projects-myapp');
    });

    it('strips org: prefix from explicit namespace', () => {
      assert.equal(deriveProjectNamespace(tmpDir, 'org:my-team/my-service'), 'my-team-my-service');
      assert.equal(deriveProjectNamespace(tmpDir, 'org::my-project'), 'my-project');
      assert.equal(deriveProjectNamespace(tmpDir, 'org:simple'), 'simple');
      assert.equal(deriveProjectNamespace(tmpDir, 'custom-namespace'), 'custom-namespace');
    });

    it('strips worktrees from explicit namespace if present', () => {
      assert.equal(
        deriveProjectNamespace(tmpDir, 'org:/Users/bob/repo/.worktrees/fix-1'),
        '-Users-bob-repo'
      );
    });

    it('falls back to current or provided directory replacing / with -', () => {
      const customPath = '/path/to/special/repo';
      const ns = deriveProjectNamespace(customPath);
      assert.equal(ns, '-path-to-special-repo');
    });
  });

  describe('hasProjectMarkers', () => {
    it('returns true when any project marker is present', () => {
      for (const marker of PROJECT_MARKERS) {
        const markerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marker-test-'));
        try {
          assert.equal(hasProjectMarkers(markerDir), false);
          fs.writeFileSync(path.join(markerDir, marker), 'content');
          assert.equal(hasProjectMarkers(markerDir), true);
        } finally {
          fs.rmSync(markerDir, { recursive: true, force: true });
        }
      }
    });

    it('returns false for directories without markers or invalid input', () => {
      assert.equal(hasProjectMarkers(tmpDir), false);
      assert.equal(hasProjectMarkers(null), false);
      assert.equal(hasProjectMarkers(''), false);
      assert.equal(hasProjectMarkers(undefined), false);
    });
  });

  describe('scanProjectCodeIndex', () => {
    it('scans source files and extracts functions, classes, interfaces, traits, line spans and callees', () => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'service.ts'),
        `export interface WorkerService {
  execute(): void;
}

export class TaskProcessor implements WorkerService {
  processTask() {
    validateInput();
    saveRecord();
    return true;
  }
}

export function runMain() {
  const p = new TaskProcessor();
  p.processTask();
}
`
      );

      fs.writeFileSync(
        path.join(srcDir, 'utils.py'),
        `def helper_one():
    call_external()
    return 42

class BaseHandler:
    pass

class DataHandler(BaseHandler):
    def handle(self):
        helper_one()
`
      );

      fs.writeFileSync(
        path.join(srcDir, 'core.rs'),
        `pub trait Storage {
    fn save(&self);
}

pub struct MemoryStorage;

impl Storage for MemoryStorage {
    fn save(&self) {
        log_save();
    }
}
`
      );

      // Directories that must be skipped
      const nodeModules = path.join(tmpDir, 'node_modules');
      fs.mkdirSync(nodeModules, { recursive: true });
      fs.writeFileSync(path.join(nodeModules, 'pkg.js'), 'export function skipped() {}');

      const distDir = path.join(tmpDir, 'dist');
      fs.mkdirSync(distDir, { recursive: true });
      fs.writeFileSync(path.join(distDir, 'bundle.js'), 'export function skippedBundle() {}');

      const index = scanProjectCodeIndex(tmpDir, { maxFiles: 40 });

      assert.ok(index.files.includes('src/service.ts'));
      assert.ok(index.files.includes('src/utils.py'));
      assert.ok(index.files.includes('src/core.rs'));
      assert.ok(!index.files.some(f => f.includes('node_modules')));
      assert.ok(!index.files.some(f => f.includes('dist')));

      const symNames = index.symbols.map(s => s.name);
      assert.ok(symNames.includes('WorkerService'));
      assert.ok(symNames.includes('TaskProcessor'));
      assert.ok(symNames.includes('runMain'));
      assert.ok(symNames.includes('helper_one'));
      assert.ok(symNames.includes('DataHandler'));
      assert.ok(symNames.includes('Storage'));
      assert.ok(symNames.includes('MemoryStorage'));

      const taskProc = index.symbols.find(s => s.name === 'TaskProcessor');
      assert.ok(taskProc);
      assert.equal(taskProc.kind, 'class');
      assert.ok(taskProc.implements.includes('WorkerService'));
      assert.ok(taskProc.callees.includes('validateInput'));
      assert.ok(taskProc.callees.includes('saveRecord'));
      assert.ok(taskProc.startLine > 0);
      assert.ok(taskProc.endLine >= taskProc.startLine);

      const dataHandler = index.symbols.find(s => s.name === 'DataHandler');
      assert.ok(dataHandler);
      assert.equal(dataHandler.extends, 'BaseHandler');
    });

    it('enforces maxFiles ceiling across large repositories', () => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      for (let i = 0; i < 50; i++) {
        fs.writeFileSync(path.join(srcDir, `module_${String(i).padStart(2, '0')}.js`), `export function fn${i}() {}\n`);
      }

      const index = scanProjectCodeIndex(tmpDir, { maxFiles: 40 });
      assert.equal(index.files.length, 40);
    });
  });

  describe('bootstrapProjectContext', () => {
    it('imports markdown docs via /v1/memories/import, batches <= 150 symbols via /v1/memories/batch, and writes rules with .bak', async () => {
      // Create docs
      fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '# Claude Config');
      fs.writeFileSync(path.join(tmpDir, 'AGENTS.md'), '# Agents Instructions');
      fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Project Overview');

      // Create .cursor directory with existing rule
      const cursorDir = path.join(tmpDir, '.cursor');
      const rulesDir = path.join(cursorDir, 'rules');
      fs.mkdirSync(rulesDir, { recursive: true });
      const ruleFile = path.join(rulesDir, 'memoreal.mdc');
      fs.writeFileSync(ruleFile, '# Old Rule Content');

      // Create >45 source files to exceed 40 files and generate >160 symbols to test <= 150 item cap
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      for (let i = 0; i < 45; i++) {
        let fileContent = '';
        for (let s = 0; s < 5; s++) {
          fileContent += `export function file_${i}_symbol_${s}() { doCall(); }\n`;
        }
        fs.writeFileSync(path.join(srcDir, `file_${String(i).padStart(2, '0')}.js`), fileContent);
      }

      const requests = [];
      const mockFetch = async (url, options) => {
        requests.push({ url, options, body: JSON.parse(options.body) });
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true }),
        };
      };

      const result = await bootstrapProjectContext({
        projectDir: tmpDir,
        apiUrl: 'https://memoria.kolivri.com',
        apiKey: 'mem_dev_testkey123',
        namespace: 'org:test-workspace',
        fetchImpl: mockFetch,
        writeIdeRules: true,
      });

      assert.equal(result.success, true);
      assert.equal(result.namespace, 'test-workspace');
      assert.equal(result.filesScanned, 40); // maxFiles cap of 40 files
      assert.equal(result.symbolsIndexed, 150); // <= 150 items cap
      assert.equal(result.ideRulesWritten, true);

      // Verify docs import requests
      const importReqs = requests.filter(r => r.url.endsWith('/v1/memories/import'));
      assert.equal(importReqs.length, 3);
      for (const req of importReqs) {
        assert.equal(req.body.namespace, 'test-workspace');
        assert.equal(req.body.type, 'semantic');
        assert.ok(req.body.content.length > 0);
        assert.equal(req.options.headers.Authorization, 'Bearer mem_dev_testkey123');
      }

      // Verify batch request
      const batchReqs = requests.filter(r => r.url.endsWith('/v1/memories/batch'));
      assert.equal(batchReqs.length, 1);
      assert.equal(batchReqs[0].body.namespace, 'test-workspace');
      assert.ok(Array.isArray(batchReqs[0].body.memories));
      assert.equal(batchReqs[0].body.memories.length, 150);
      assert.equal(batchReqs[0].options.headers.Authorization, 'Bearer mem_dev_testkey123');

      // Verify .bak file created
      const bakFile = ruleFile + '.bak';
      assert.ok(fs.existsSync(bakFile));
      assert.equal(fs.readFileSync(bakFile, 'utf8'), '# Old Rule Content');

      // Verify updated rule content
      const updatedRule = fs.readFileSync(ruleFile, 'utf8');
      assert.ok(updatedRule.includes('memoreal-workflow'));
    });

    it('does not write rules when .cursor does not exist or writeIdeRules is false', async () => {
      const mockFetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ success: true }),
      });

      const res = await bootstrapProjectContext({
        projectDir: tmpDir,
        apiUrl: 'https://memoria.kolivri.com',
        apiKey: 'mem_dev_testkey123',
        fetchImpl: mockFetch,
        writeIdeRules: true, // .cursor does not exist in tmpDir
      });

      assert.equal(res.ideRulesWritten, false);
      assert.ok(!fs.existsSync(path.join(tmpDir, '.cursor')));
    });

    it('HTTP 500 on /v1/memories/import does NOT add the failed doc to docsImported and tracks batch failure', async () => {
      fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '# Claude Content');
      fs.writeFileSync(path.join(tmpDir, 'AGENTS.md'), '# Failing Agents Content');
      fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Readme Content');

      const mockFetch = async (url, options) => {
        if (url.endsWith('/v1/memories/import')) {
          const body = JSON.parse(options.body);
          if (body.content.includes('Failing Agents Content')) {
            return {
              ok: false,
              status: 500,
              json: async () => ({ error: 'Internal Server Error' }),
            };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({ success: true }),
          };
        }
        if (url.endsWith('/v1/memories/batch')) {
          return {
            ok: false,
            status: 503,
            json: async () => ({ error: 'Service Unavailable' }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      };

      const result = await bootstrapProjectContext({
        projectDir: tmpDir,
        apiUrl: 'https://memoria.kolivri.com',
        apiKey: 'mem_dev_testkey123',
        fetchImpl: mockFetch,
        writeIdeRules: false,
      });

      assert.equal(result.success, true);
      assert.equal(result.ok, true);
      assert.ok(result.docsImported.includes('CLAUDE.md'));
      assert.ok(result.docsImported.includes('README.md'));
      assert.ok(!result.docsImported.includes('AGENTS.md'), 'Failing doc must NOT be added to docsImported');
      assert.equal(result.docs_imported, 2);
      assert.equal(result.importedCount, 2);
      assert.equal(result.symbolsIndexed, 0, 'symbolsIndexed must be 0 when batch request fails');
      assert.ok(result.symbols_extracted >= 0);
    });

    it('writeIdeRules copies bundled rules/memoreal.mdc containing 32 Memoreal MCP tools and creates .bak', async () => {
      const cursorDir = path.join(tmpDir, '.cursor');
      const rulesDir = path.join(cursorDir, 'rules');
      fs.mkdirSync(rulesDir, { recursive: true });
      const ruleFile = path.join(rulesDir, 'memoreal.mdc');
      fs.writeFileSync(ruleFile, '# Prior User Rules\n');

      const mockFetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ success: true }),
      });

      const res = await bootstrapProjectContext({
        projectDir: tmpDir,
        apiUrl: 'https://memoria.kolivri.com',
        apiKey: 'mem_dev_testkey123',
        fetchImpl: mockFetch,
        writeIdeRules: true,
      });

      assert.equal(res.ideRulesWritten, true);
      assert.ok(fs.existsSync(ruleFile));
      assert.ok(fs.existsSync(ruleFile + '.bak'));
      assert.equal(fs.readFileSync(ruleFile + '.bak', 'utf8'), '# Prior User Rules\n');

      const writtenContent = fs.readFileSync(ruleFile, 'utf8');
      assert.ok(
        writtenContent.includes('32 Memoreal MCP tools') || writtenContent.includes('memoreal-workflow'),
        'Written rule must contain 32 tools or memoreal-workflow'
      );
    });

    it('deriveProjectNamespace resolves project name across Cargo.toml, pyproject.toml, package.json, go.mod, and pom.xml', () => {
      // 1. Cargo.toml
      const rustDir = path.join(tmpDir, 'rust-proj');
      fs.mkdirSync(rustDir, { recursive: true });
      fs.writeFileSync(path.join(rustDir, 'Cargo.toml'), '[package]\nname = "billing-engine"\nversion = "0.1.0"');
      assert.equal(deriveProjectNamespace(rustDir), 'billing-engine');

      // 2. pyproject.toml
      const pyDir = path.join(tmpDir, 'py-proj');
      fs.mkdirSync(pyDir, { recursive: true });
      fs.writeFileSync(path.join(pyDir, 'pyproject.toml'), '[project]\nname = "voice-agent"\nversion = "0.1.0"');
      assert.equal(deriveProjectNamespace(pyDir), 'voice-agent');

      // 3. package.json with scoped name
      const jsDir = path.join(tmpDir, 'js-proj');
      fs.mkdirSync(jsDir, { recursive: true });
      fs.writeFileSync(path.join(jsDir, 'package.json'), JSON.stringify({ name: '@my-org/core-auth' }));
      assert.equal(deriveProjectNamespace(jsDir), 'my-org-core-auth');

      // 4. go.mod
      const goDir = path.join(tmpDir, 'go-proj');
      fs.mkdirSync(goDir, { recursive: true });
      fs.writeFileSync(path.join(goDir, 'go.mod'), 'module github.com/company/auth-service/v2\n\ngo 1.22');
      assert.equal(deriveProjectNamespace(goDir), 'company-auth-service');

      // 5. pom.xml
      const javaDir = path.join(tmpDir, 'java-proj');
      fs.mkdirSync(javaDir, { recursive: true });
      fs.writeFileSync(path.join(javaDir, 'pom.xml'), '<project><artifactId>payment-processor</artifactId></project>');
      assert.equal(deriveProjectNamespace(javaDir), 'payment-processor');
    });

    it('bootstrapProjectContext sends X-Memoreal-Client-Version, X-Memoreal-Legacy-Namespace, and X-Memoreal-Code-Project: 1 on code projects when namespace is omitted', async () => {
      const codeDir = path.join(tmpDir, 'code-service');
      fs.mkdirSync(codeDir, { recursive: true });
      fs.writeFileSync(path.join(codeDir, 'Cargo.toml'), '[package]\nname = "telecom-voice"\nversion = "1.0.0"');
      fs.writeFileSync(path.join(codeDir, 'README.md'), '# Telecom Voice Docs');

      const requests = [];
      const mockFetch = async (url, options) => {
        requests.push({ url, options, body: JSON.parse(options.body) });
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true }),
        };
      };

      const result = await bootstrapProjectContext({
        projectDir: codeDir,
        apiUrl: 'https://memoreal.kolivri.com',
        apiKey: 'mem_key_migration_test',
        fetchImpl: mockFetch,
        writeIdeRules: false,
      });

      assert.equal(result.success, true);
      assert.equal(result.namespace, 'telecom-voice');
      assert.ok(result.legacyNamespace, 'legacyNamespace must be returned');

      assert.ok(requests.length > 0);
      for (const req of requests) {
        assert.equal(req.options.headers['X-Memoreal-Client-Version'], pkgVersion);
        assert.equal(req.options.headers['User-Agent'], `@kolivri/memoreal-mcp/${pkgVersion}`);
        assert.equal(req.options.headers['X-Memoreal-Code-Project'], '1');
        assert.ok(req.options.headers['X-Memoreal-Legacy-Namespace']);
        assert.notEqual(req.options.headers['X-Memoreal-Legacy-Namespace'], 'telecom-voice');
        assert.equal(req.body.namespace, 'telecom-voice');
      }
    });

    it('bootstrapProjectContext does NOT send migration headers when explicit namespace is provided or in non-code directories', async () => {
      // Case 1: explicit namespace
      const codeDir = path.join(tmpDir, 'code-service-2');
      fs.mkdirSync(codeDir, { recursive: true });
      fs.writeFileSync(path.join(codeDir, 'package.json'), JSON.stringify({ name: 'my-code-svc' }));
      fs.writeFileSync(path.join(codeDir, 'README.md'), '# Readme');

      const explicitRequests = [];
      const mockFetchExplicit = async (url, options) => {
        explicitRequests.push({ url, options });
        return { ok: true, status: 200, json: async () => ({}) };
      };

      await bootstrapProjectContext({
        projectDir: codeDir,
        apiUrl: 'https://memoreal.kolivri.com',
        apiKey: 'mem_key_test',
        namespace: 'explicit-namespace',
        fetchImpl: mockFetchExplicit,
      });

      assert.ok(explicitRequests.length > 0);
      assert.equal(explicitRequests[0].options.headers['X-Memoreal-Client-Version'], pkgVersion);
      assert.equal(explicitRequests[0].options.headers['X-Memoreal-Legacy-Namespace'], undefined);
      assert.equal(explicitRequests[0].options.headers['X-Memoreal-Code-Project'], undefined);

      // Case 2: non-code scratch directory
      const scratchDir = path.join(tmpDir, 'scratch-notes');
      fs.mkdirSync(scratchDir, { recursive: true });
      fs.writeFileSync(path.join(scratchDir, 'notes.txt'), 'Meeting notes');

      const scratchRequests = [];
      const mockFetchScratch = async (url, options) => {
        scratchRequests.push({ url, options });
        return { ok: true, status: 200, json: async () => ({}) };
      };

      const scratchRes = await bootstrapProjectContext({
        projectDir: scratchDir,
        apiUrl: 'https://memoreal.kolivri.com',
        apiKey: 'mem_key_test',
        fetchImpl: mockFetchScratch,
      });

      assert.equal(scratchRes.legacyNamespace, undefined);
      if (scratchRequests.length > 0) {
        assert.equal(scratchRequests[0].options.headers['X-Memoreal-Legacy-Namespace'], undefined);
        assert.equal(scratchRequests[0].options.headers['X-Memoreal-Code-Project'], undefined);
      }
    });
  });

  describe('runLocalCodeIntelFallback (all 16 tools)', () => {
    beforeEach(() => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'engine.js'),
        `export class Engine {
  start() {
    initSubsystems();
    return true;
  }
}

export function initSubsystems() {
  calibrateSensors();
}

export function calibrateSensors() {
  return 100;
}
`
      );

      fs.writeFileSync(
        path.join(srcDir, 'interfaces.ts'),
        `export interface Plugin {
  install(): void;
}

export class CorePlugin implements Plugin {
  install() {
    setupCore();
  }
}

export class ExtraPlugin implements Plugin {
  install() {
    setupExtra();
  }
}
`
      );

      fs.writeFileSync(
        path.join(srcDir, 'unused.js'),
        `export function orphanFunction() {
  return 'never called';
}
`
      );
    });

    it('exports all 16 CODE_INTEL_TOOLS', () => {
      assert.equal(CODE_INTEL_TOOLS.length, 16);
      const expected = [
        'find_file',
        'find_references',
        'impact',
        'call_tree',
        'navigate',
        'get_hierarchy',
        'implementors',
        'dead_code',
        'test_gaps',
        'diff_risk',
        'downstream_effects',
        'root_cause',
        'trace_provenance',
        'explain_diff',
        'explain_error',
        'rename',
      ];
      for (const tool of expected) {
        assert.ok(CODE_INTEL_TOOLS.includes(tool));
      }
    });

    it('1. find_file locates files by pattern and name', () => {
      const res = runLocalCodeIntelFallback('find_file', { pattern: 'engine' }, tmpDir);
      assert.ok(Array.isArray(res.results));
      assert.ok(res.matches.includes('src/engine.js'));
      assert.ok(res.total_matches >= 1);
    });

    it('2. find_references finds usages of symbols across files', () => {
      const res = runLocalCodeIntelFallback('find_references', { target: 'initSubsystems' }, tmpDir);
      assert.ok(Array.isArray(res.results));
      assert.ok(res.references.length >= 2);
      assert.ok(res.references.some(r => r.file === 'src/engine.js'));
    });

    it('3. impact evaluates caller blast radius and risk', () => {
      const res = runLocalCodeIntelFallback('impact', { target: 'initSubsystems' }, tmpDir);
      assert.ok(Array.isArray(res.results));
      assert.ok(res.direct_callers.some(c => c.name === 'Engine'));
      assert.ok(res.affected_files.includes('src/engine.js'));
      assert.ok(typeof res.impact_score === 'number');
      assert.ok(['low', 'medium', 'high'].includes(res.risk_level));
    });

    it('4. call_tree constructs in and out call trees', () => {
      const resOut = runLocalCodeIntelFallback('call_tree', { target: 'Engine', direction: 'out' }, tmpDir);
      assert.ok(Array.isArray(resOut.results));
      assert.equal(resOut.direction, 'out');
      assert.equal(resOut.tree.name, 'Engine');
      assert.ok(resOut.tree.children.some(c => c.name === 'initSubsystems'));

      const resIn = runLocalCodeIntelFallback('call_tree', { target: 'calibrateSensors', direction: 'in' }, tmpDir);
      assert.ok(Array.isArray(resIn.results));
      assert.equal(resIn.direction, 'in');
      assert.ok(resIn.tree.children.some(c => c.name === 'initSubsystems'));
    });

    it('5. navigate returns definitions and references', () => {
      const resDef = runLocalCodeIntelFallback('navigate', { target: 'Engine', destination: 'definition' }, tmpDir);
      assert.ok(Array.isArray(resDef.results));
      assert.ok(resDef.locations.some(l => l.file === 'src/engine.js' && l.kind === 'class'));

      const resRef = runLocalCodeIntelFallback('navigate', { target: 'Engine', destination: 'references' }, tmpDir);
      assert.ok(Array.isArray(resRef.results));
      assert.ok(resRef.locations.length >= 1);
    });

    it('6. get_hierarchy returns supertypes and implementor subtypes', () => {
      const res = runLocalCodeIntelFallback('get_hierarchy', { target: 'Plugin' }, tmpDir);
      assert.ok(Array.isArray(res.results));
      assert.ok(res.subtypes.some(s => s.name === 'CorePlugin'));
      assert.ok(res.subtypes.some(s => s.name === 'ExtraPlugin'));
    });

    it('7. implementors returns all classes implementing a trait or interface', () => {
      const res = runLocalCodeIntelFallback('implementors', { target: 'Plugin' }, tmpDir);
      assert.ok(Array.isArray(res.results));
      assert.equal(res.count, 2);
      const names = res.implementors.map(i => i.name);
      assert.ok(names.includes('CorePlugin'));
      assert.ok(names.includes('ExtraPlugin'));
    });

    it('8. dead_code identifies unused symbols', () => {
      const res = runLocalCodeIntelFallback('dead_code', {}, tmpDir);
      assert.ok(Array.isArray(res.results));
      const unusedNames = res.unused_symbols.map(s => s.name);
      assert.ok(unusedNames.includes('orphanFunction'));
    });

    it('9. test_gaps identifies source files lacking test files', () => {
      const res = runLocalCodeIntelFallback('test_gaps', {}, tmpDir);
      assert.ok(Array.isArray(res.results));
      assert.ok(res.uncovered_files.includes('src/engine.js'));
      assert.ok(res.missing_tests.some(t => t.includes('engine.test.mjs')));
    });

    it('10. diff_risk calculates additions, deletions, risk score and breaking change flags', () => {
      const mockDiff = `diff --git a/src/engine.js b/src/engine.js
--- a/src/engine.js
+++ b/src/engine.js
@@ -1,5 +1,6 @@
-export class Engine {
+export class SuperEngine {
+  run() {}
+  stop() {}
`;
      const res = runLocalCodeIntelFallback('diff_risk', { diff: mockDiff }, tmpDir);
      assert.ok(Array.isArray(res.results));
      assert.ok(res.additions > 0);
      assert.ok(res.deletions > 0);
      assert.ok(res.breaking_change_risk === true);
      assert.ok(['low', 'medium', 'high'].includes(res.risk_level));
    });

    it('11. downstream_effects maps affected modules and callers', () => {
      const res = runLocalCodeIntelFallback('downstream_effects', { target: 'initSubsystems' }, tmpDir);
      assert.ok(Array.isArray(res.results));
      assert.ok(res.downstream_symbols.some(s => s.name === 'Engine'));
      assert.ok(res.affected_modules.includes('src/engine.js'));
    });

    it('12. root_cause identifies frame causes from error messages', () => {
      const stack = `TypeError: Cannot read properties of undefined
    at Engine.start (src/engine.js:4:12)
    at runMain (src/engine.js:14:5)`;
      const res = runLocalCodeIntelFallback('root_cause', { error: stack }, tmpDir);
      assert.ok(Array.isArray(res.results));
      assert.ok(res.potential_causes.length >= 2);
      assert.equal(res.potential_causes[0].file, 'src/engine.js');
      assert.equal(res.potential_causes[0].line, 4);
    });

    it('13. trace_provenance traces declaration origins', () => {
      const res = runLocalCodeIntelFallback('trace_provenance', { target: 'Engine' }, tmpDir);
      assert.ok(Array.isArray(res.results));
      assert.equal(res.origin_file, 'src/engine.js');
      assert.ok(res.definition_line > 0);
      assert.equal(res.provenance.symbol, 'Engine');
    });

    it('14. explain_diff summarizes files changed, additions and deletions', () => {
      const mockDiff = `diff --git a/src/engine.js b/src/engine.js
+add line 1
+add line 2
-del line 1
`;
      const res = runLocalCodeIntelFallback('explain_diff', { diff: mockDiff }, tmpDir);
      assert.ok(Array.isArray(res.results));
      assert.equal(res.files_changed[0], 'src/engine.js');
      assert.equal(res.additions, 2);
      assert.equal(res.deletions, 1);
      assert.ok(res.summary.includes('1 files changed'));
    });

    it('15. explain_error extracts error type, explanation and recommended fix', () => {
      const errorStr = 'TypeError: Cannot read properties of undefined (reading "start")\n    at runMain (src/main.js:5:10)';
      const res = runLocalCodeIntelFallback('explain_error', { error: errorStr }, tmpDir);
      assert.ok(Array.isArray(res.results));
      assert.equal(res.error_type, 'TypeError');
      assert.ok(res.explanation.includes('null/undefined'));
      assert.ok(res.recommended_fix.includes('?.'));
    });

    it('16. rename prepares a dry-run refactoring worklist without file mutation', () => {
      const res = runLocalCodeIntelFallback('rename', { old_name: 'initSubsystems', new_name: 'bootSubsystems', dry_run: true }, tmpDir);
      assert.ok(Array.isArray(res.results));
      assert.equal(res.old_name, 'initSubsystems');
      assert.equal(res.new_name, 'bootSubsystems');
      assert.equal(res.dry_run, true);
      assert.ok(res.worklist.length >= 2);
      assert.ok(res.worklist.some(w => w.replacement.includes('bootSubsystems')));

      // Ensure file wasn't modified because dry_run: true
      const content = fs.readFileSync(path.join(tmpDir, 'src', 'engine.js'), 'utf8');
      assert.ok(content.includes('initSubsystems'));
      assert.ok(!content.includes('bootSubsystems'));
    });

    it('canonical schema inputs return required outputSchema keys across all 16 tools', () => {
      // 1. find_file: query -> outputSchema.required: ['files']
      const f1 = runLocalCodeIntelFallback('find_file', { query: 'engine' }, tmpDir);
      assert.ok(Array.isArray(f1.files), 'find_file must return files array');
      assert.ok(f1.files.includes('src/engine.js'));

      // 2. find_references: symbol -> outputSchema.required: ['references']
      const f2 = runLocalCodeIntelFallback('find_references', { symbol: 'initSubsystems' }, tmpDir);
      assert.ok(Array.isArray(f2.references), 'find_references must return references array');
      assert.ok(f2.references[0].snippet !== undefined, 'references must have snippet');

      // 3. impact: symbol -> outputSchema.required: ['affected']
      const f3 = runLocalCodeIntelFallback('impact', { symbol: 'initSubsystems' }, tmpDir);
      assert.ok(Array.isArray(f3.affected), 'impact must return affected array');

      // 4. call_tree: symbol -> outputSchema.required: ['tree']
      const f4 = runLocalCodeIntelFallback('call_tree', { symbol: 'Engine' }, tmpDir);
      assert.ok(typeof f4.tree === 'object' && f4.tree !== null, 'call_tree must return tree object');

      // 5. navigate: cursorless (empty or move) -> outputSchema.required: ['node']
      const f5 = runLocalCodeIntelFallback('navigate', {}, tmpDir);
      assert.ok(typeof f5.node === 'object' && f5.node !== null, 'navigate must return node object');
      assert.ok(Array.isArray(f5.children), 'navigate must return children array');

      // 6. get_hierarchy: node -> outputSchema.required: ['ancestors', 'descendants']
      const f6 = runLocalCodeIntelFallback('get_hierarchy', { node: 'Plugin' }, tmpDir);
      assert.ok(Array.isArray(f6.ancestors), 'get_hierarchy must return ancestors array');
      assert.ok(Array.isArray(f6.descendants), 'get_hierarchy must return descendants array');
      assert.ok(typeof f6.descendants_total === 'number');

      // 7. implementors: symbol -> outputSchema.required: ['implementors']
      const f7 = runLocalCodeIntelFallback('implementors', { symbol: 'Plugin' }, tmpDir);
      assert.ok(Array.isArray(f7.implementors), 'implementors must return implementors array');
      assert.equal(f7.implementors.length, 2);

      // 8. dead_code: -> outputSchema.required: ['candidates']
      const f8 = runLocalCodeIntelFallback('dead_code', {}, tmpDir);
      assert.ok(Array.isArray(f8.candidates), 'dead_code must return candidates array');
      assert.ok(typeof f8.caveat === 'string', 'dead_code must return caveat string');

      // 9. test_gaps: -> outputSchema.required: ['gaps']
      const f9 = runLocalCodeIntelFallback('test_gaps', {}, tmpDir);
      assert.ok(Array.isArray(f9.gaps), 'test_gaps must return gaps array');
      assert.ok(typeof f9.total_gaps === 'number');

      // 10. diff_risk: changed array -> outputSchema.required: ['risks']
      const f10 = runLocalCodeIntelFallback('diff_risk', { changed: ['initSubsystems', 'src/engine.js'] }, tmpDir);
      assert.ok(Array.isArray(f10.risks), 'diff_risk must return risks array');
      assert.ok(typeof f10.summary === 'string', 'diff_risk must return summary string');

      // 11. downstream_effects: id -> outputSchema.required: ['effects']
      const f11 = runLocalCodeIntelFallback('downstream_effects', { id: 'initSubsystems' }, tmpDir);
      assert.ok(Array.isArray(f11.effects), 'downstream_effects must return effects array');
      assert.ok(typeof f11.depth_reached === 'number');

      // 12. root_cause: id -> outputSchema.required: ['causes']
      const f12 = runLocalCodeIntelFallback('root_cause', { id: 'TypeError: crash at Engine.start (src/engine.js:4:12)' }, tmpDir);
      assert.ok(Array.isArray(f12.causes), 'root_cause must return causes array');

      // 13. trace_provenance: id -> outputSchema.required: ['chain']
      const f13 = runLocalCodeIntelFallback('trace_provenance', { id: 'Engine' }, tmpDir);
      assert.ok(Array.isArray(f13.chain), 'trace_provenance must return chain array');
      assert.ok(typeof f13.trust_score === 'number');

      // 14. explain_diff: diff -> outputSchema.required: ['explanation']
      const f14 = runLocalCodeIntelFallback('explain_diff', { diff: 'diff --git a/src/engine.js b/src/engine.js\n+export function addedFn() {}' }, tmpDir);
      assert.ok(typeof f14.explanation === 'string', 'explain_diff must return explanation string');
      assert.ok(Array.isArray(f14.impacted_symbols), 'explain_diff must return impacted_symbols array');

      // 15. explain_error: error -> outputSchema.required: ['explanation']
      const f15 = runLocalCodeIntelFallback('explain_error', { error: 'TypeError: fail at run (src/engine.js:5:10)' }, tmpDir);
      assert.ok(typeof f15.explanation === 'string', 'explain_error must return explanation string');
      assert.ok(typeof f15.suggested_fix === 'string', 'explain_error must return suggested_fix string');

      // 16. rename: symbol & new_name -> outputSchema.required: ['worklist']
      const f16 = runLocalCodeIntelFallback('rename', { symbol: 'initSubsystems', new_name: 'bootSubsystems' }, tmpDir);
      assert.ok(Array.isArray(f16.worklist), 'rename must return worklist array');
      assert.equal(f16.symbol, 'initSubsystems');
      assert.equal(f16.new_name, 'bootSubsystems');
    });

    it('throws error for unsupported tool name', () => {
      assert.throws(() => {
        runLocalCodeIntelFallback('unsupported_tool', {}, tmpDir);
      }, /Unsupported code intelligence tool/);
    });
  });

  describe('polyglot multi-language code intelligence', () => {
    it('hasProjectMarkers recognizes .csproj and .sln files', () => {
      const csDir = fs.mkdtempSync(path.join(os.tmpdir(), 'csproj-test-'));
      try {
        assert.equal(hasProjectMarkers(csDir), false);
        fs.writeFileSync(path.join(csDir, 'App.csproj'), '<Project Sdk="Microsoft.NET.Sdk"/>');
        assert.equal(hasProjectMarkers(csDir), true);
      } finally {
        fs.rmSync(csDir, { recursive: true, force: true });
      }

      const slnDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sln-test-'));
      try {
        assert.equal(hasProjectMarkers(slnDir), false);
        fs.writeFileSync(path.join(slnDir, 'Solution.sln'), 'Microsoft Visual Studio Solution File');
        assert.equal(hasProjectMarkers(slnDir), true);
      } finally {
        fs.rmSync(slnDir, { recursive: true, force: true });
      }
    });

    it('scans and extracts symbols, inheritance, and callees across 12+ languages', () => {
      const srcDir = path.join(tmpDir, 'src');
      const cmdDir = path.join(tmpDir, 'cmd');
      const appDir = path.join(tmpDir, 'app');
      fs.mkdirSync(srcDir, { recursive: true });
      fs.mkdirSync(cmdDir, { recursive: true });
      fs.mkdirSync(appDir, { recursive: true });

      // 1. Java
      fs.writeFileSync(
        path.join(srcDir, 'OrderService.java'),
        `package com.example.service;

public interface PaymentGateway {
  void charge();
}

public class OrderService extends BaseService implements PaymentGateway {
  public void processOrder() {
    validateOrder();
    charge();
  }
}
`
      );

      // 2. C#
      fs.writeFileSync(
        path.join(srcDir, 'BillingController.cs'),
        `using System;

public interface IBillingService {
  void Bill();
}

public class BillingController : ApiController, IBillingService {
  public async Task PostBilling() {
    ExecutePayment();
  }
}
`
      );

      // 3. Kotlin
      fs.writeFileSync(
        path.join(srcDir, 'UserService.kt'),
        `package com.example

interface Repository

data class UserAccount(val id: String) : BaseEntity(), Repository

suspend fun syncUser() {
  refreshAuth()
}
`
      );

      // 4. Ruby
      fs.writeFileSync(
        path.join(appDir, 'invoice.rb'),
        `class Invoice < Record
  include Enumerable

  def calculate_total(items)
    apply_discount(items)
  end

  def valid?
    check_rules()
  end
end
`
      );

      // 5. Swift
      fs.writeFileSync(
        path.join(srcDir, 'NetworkManager.swift'),
        `protocol NetworkClient {}

class NetworkManager: BaseManager, NetworkClient {
  func fetchData() {
    decodeResponse()
  }
}
`
      );

      // 6. PHP
      fs.writeFileSync(
        path.join(srcDir, 'Gateway.php'),
        `<?php
class StripeGateway extends BaseGateway implements PaymentInterface {
  public function process() {
    sendRequest();
  }
}
`
      );

      // 7. C++
      fs.writeFileSync(
        path.join(srcDir, 'parser.cpp'),
        `#include "parser.hpp"

class AstParser : public BaseParser, private LexerInterface {
public:
  void parseTokens() {
    consumeToken();
  }
};
`
      );

      // 8. Elixir
      fs.writeFileSync(
        path.join(srcDir, 'calc.ex'),
        `defmodule MathModule do
  defprotocol Printable do
  end

  def calculate(a, b) do
    sum_values(a, b)
  end
end
`
      );

      // 9. Go (under priority dir cmd)
      fs.writeFileSync(
        path.join(cmdDir, 'main.go'),
        `package main

type Server interface {
  Listen()
}

type WebServer struct{}

func (s *WebServer) Listen() {
  startListening()
}
`
      );

      // 10. Lua
      fs.writeFileSync(
        path.join(srcDir, 'calc.lua'),
        `local function add(a, b)
  return a + b
end

function calculate(x)
  return add(x, 1)
end
`
      );

      // 11. Shell
      fs.writeFileSync(
        path.join(srcDir, 'deploy.sh'),
        `#!/usr/bin/env bash
deploy_app() {
  echo "deploying"
}
`
      );

      // 12. SQL
      fs.writeFileSync(
        path.join(srcDir, 'schema.sql'),
        `CREATE FUNCTION calculate_tax(amount NUMERIC) RETURNS NUMERIC;
`
      );

      // 13. JS/TS (CommonJS exports, Class methods, #private methods, interfaces)
      fs.writeFileSync(
        path.join(srcDir, 'modern.js'),
        `module.exports = function cjsMain() {
  boot();
}

exports.exportArrow = () => {
  arrowCall();
}

export class ModernWidget implements WidgetInterface {
  #internalState = 0;

  #privateMethod() {
    return this.#internalState;
  }

  public render() {
    setupDOM();
  }
}
`
      );

      const index = scanProjectCodeIndex(tmpDir, { maxFiles: 50 });
      const names = index.symbols.map(s => s.name);

      // Java checks
      assert.ok(names.includes('PaymentGateway'));
      assert.ok(names.includes('OrderService'));
      assert.ok(names.includes('processOrder'));
      const orderService = index.symbols.find(s => s.name === 'OrderService');
      assert.equal(orderService.kind, 'class');
      assert.equal(orderService.extends, 'BaseService');
      assert.ok(orderService.implements.includes('PaymentGateway'));
      const procOrder = index.symbols.find(s => s.name === 'processOrder');
      assert.ok(procOrder.callees.includes('charge'));
      assert.ok(procOrder.callees.includes('validateOrder'));

      // C# checks
      assert.ok(names.includes('BillingController'));
      assert.ok(names.includes('PostBilling'));
      const billingCtrl = index.symbols.find(s => s.name === 'BillingController');
      assert.equal(billingCtrl.kind, 'class');
      assert.equal(billingCtrl.extends, 'ApiController');
      assert.ok(billingCtrl.implements.includes('IBillingService'));

      // Kotlin checks
      assert.ok(names.includes('UserAccount'));
      assert.ok(names.includes('syncUser'));
      const userAcc = index.symbols.find(s => s.name === 'UserAccount');
      assert.equal(userAcc.extends, 'BaseEntity');
      assert.ok(userAcc.implements.includes('Repository'));

      // Ruby checks
      assert.ok(names.includes('Invoice'));
      assert.ok(names.includes('calculate_total'));
      assert.ok(names.includes('valid?'));
      const invoiceClass = index.symbols.find(s => s.name === 'Invoice');
      assert.equal(invoiceClass.extends, 'Record');
      assert.ok(invoiceClass.implements.includes('Enumerable'), 'Ruby class should extract included modules');
      const calcTotal = index.symbols.find(s => s.name === 'calculate_total');
      assert.ok(calcTotal.callees.includes('apply_discount'));
      const validFn = index.symbols.find(s => s.name === 'valid?');
      assert.ok(validFn.callees.includes('check_rules'));

      // Swift checks
      assert.ok(names.includes('NetworkManager'));
      assert.ok(names.includes('fetchData'));
      const netMgr = index.symbols.find(s => s.name === 'NetworkManager');
      assert.ok(netMgr.implements.includes('NetworkClient'));

      // PHP checks
      assert.ok(names.includes('StripeGateway'));
      const stripeGw = index.symbols.find(s => s.name === 'StripeGateway');
      assert.equal(stripeGw.extends, 'BaseGateway');
      assert.ok(stripeGw.implements.includes('PaymentInterface'));

      // C++ checks
      assert.ok(names.includes('AstParser'));
      const astParser = index.symbols.find(s => s.name === 'AstParser');
      assert.equal(astParser.extends, 'BaseParser');
      assert.ok(astParser.implements.includes('LexerInterface'));

      // Elixir checks
      assert.ok(names.includes('MathModule'));
      assert.ok(names.includes('Printable'));
      assert.ok(names.includes('calculate'));
      const calcFn = index.symbols.find(s => s.name === 'calculate');
      assert.ok(calcFn.callees.includes('sum_values'));

      // Lua checks
      assert.ok(names.includes('add'));
      assert.ok(names.includes('calculate'));

      // Shell checks
      assert.ok(names.includes('deploy_app'));

      // SQL checks
      assert.ok(names.includes('calculate_tax'));
      const sqlFn = index.symbols.find(s => s.name === 'calculate_tax');
      assert.equal(sqlFn.kind, 'function');

      // JS/TS checks
      assert.ok(names.includes('cjsMain'));
      assert.ok(names.includes('exportArrow'));
      assert.ok(names.includes('ModernWidget'));
      assert.ok(names.includes('#privateMethod'));
      assert.ok(names.includes('render'));
      const modWidget = index.symbols.find(s => s.name === 'ModernWidget');
      assert.ok(modWidget.implements.includes('WidgetInterface'));
    });

    it('bootstrapProjectContext includes line, lines, calls, and implements context tuples', async () => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'poly.ts'),
        `export interface SuperService {}
export class Processor implements SuperService {
  execute() {
    stepOne();
    stepTwo();
  }
}
`
      );

      const batchRequests = [];
      const mockFetch = async (url, options) => {
        if (url.endsWith('/v1/memories/batch')) {
          batchRequests.push(JSON.parse(options.body));
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true }),
        };
      };

      await bootstrapProjectContext({
        projectDir: tmpDir,
        apiUrl: 'https://memoreal.kolivri.com',
        apiKey: 'mem_test_key_poly',
        fetchImpl: mockFetch,
      });

      assert.equal(batchRequests.length, 1);
      const memories = batchRequests[0].memories;
      const procMem = memories.find(m => m.context.some(c => c[0] === 'symbol' && c[1] === 'Processor'));
      assert.ok(procMem, 'Processor memory must be present');

      const ctxMap = new Map(procMem.context);
      assert.equal(ctxMap.get('symbol'), 'Processor');
      assert.equal(ctxMap.get('kind'), 'class');
      assert.ok(ctxMap.has('line'));
      assert.ok(ctxMap.has('lines'));
      assert.ok(ctxMap.get('lines').includes('-'));
      assert.ok(ctxMap.has('implements'));
      assert.equal(ctxMap.get('implements'), 'SuperService');
      assert.ok(ctxMap.has('calls'));
      assert.ok(ctxMap.get('calls').includes('stepOne'));
    });

    it('linear wildcardMatch and find_file run pathological pattern in < 50ms and support zero-directory globstars', () => {
      const pathologicalPattern = '*a*a*a*a*a*a*a*a*a*a*z';
      const text = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

      const t0 = performance.now();
      const matched = wildcardMatch(text, pathologicalPattern);
      const elapsed = performance.now() - t0;

      assert.equal(matched, false);
      assert.ok(elapsed < 50, `Linear wildcard match must finish in < 50ms (took ${elapsed}ms)`);

      // Test zero-directory globstar in wildcardMatch
      assert.ok(wildcardMatch('src/AuthService.ts', 'src/**/*.ts'));
      assert.ok(wildcardMatch('cmd/main.go', 'cmd/**/*.go'));
      assert.ok(wildcardMatch('Main.java', '**/*.java'));

      // Test with find_file
      const srcDir = path.join(tmpDir, 'src');
      const cmdDir = path.join(tmpDir, 'cmd');
      fs.mkdirSync(srcDir, { recursive: true });
      fs.mkdirSync(cmdDir, { recursive: true });
      fs.writeFileSync(path.join(srcDir, 'UserService.java'), 'class UserService {}');
      fs.writeFileSync(path.join(srcDir, 'Main.java'), 'public class Main {}');
      fs.writeFileSync(path.join(srcDir, 'AuthService.ts'), 'export class AuthService {}');
      fs.writeFileSync(path.join(srcDir, 'handler_test.go'), 'package main');
      fs.writeFileSync(path.join(cmdDir, 'main.go'), 'package main');

      const resJava = runLocalCodeIntelFallback('find_file', { query: '*Service.java' }, tmpDir);
      assert.ok(resJava.files.includes('src/UserService.java'));

      const resGo = runLocalCodeIntelFallback('find_file', { query: '*_test.go' }, tmpDir);
      assert.ok(resGo.files.includes('src/handler_test.go'));

      const resTsGlob = runLocalCodeIntelFallback('find_file', { query: 'src/**/*.ts' }, tmpDir);
      assert.ok(resTsGlob.files.includes('src/AuthService.ts'));

      const resMainGlob = runLocalCodeIntelFallback('find_file', { query: '**/*.java' }, tmpDir);
      assert.ok(resMainGlob.files.includes('src/Main.java'));
    });

    it('test_gaps recognizes polyglot test conventions, Rust inline tests, and symbol calls from test files', () => {
      const srcDir = path.join(tmpDir, 'src');
      const testDir = path.join(tmpDir, 'tests');
      fs.mkdirSync(srcDir, { recursive: true });
      fs.mkdirSync(testDir, { recursive: true });

      // Covered by conventional Go test file
      fs.writeFileSync(path.join(srcDir, 'math.go'), 'package math\nfunc Add(a, b int) int { return a + b }');
      fs.writeFileSync(path.join(srcDir, 'math_test.go'), 'package math\nfunc TestAdd() {}');

      // Covered by Rust inline test
      fs.writeFileSync(
        path.join(srcDir, 'crypto.rs'),
        `pub fn hash() {}
#[cfg(test)]
mod tests {
    #[test]
    fn test_hash() {}
}
`
      );

      // Covered because test file calls symbol
      fs.writeFileSync(path.join(srcDir, 'service.py'), 'def calculate(): pass');
      fs.writeFileSync(path.join(testDir, 'test_calc.py'), 'from service import calculate\ndef test_it(): calculate()');

      // Uncovered Java file
      fs.writeFileSync(path.join(srcDir, 'InvoiceService.java'), 'public class InvoiceService {}');

      // Uncovered Ruby file
      fs.writeFileSync(path.join(srcDir, 'payment.rb'), 'class Payment; end');

      const res = runLocalCodeIntelFallback('test_gaps', {}, tmpDir);
      assert.ok(!res.uncovered_files.includes('src/math.go'), 'Go file with _test.go must be covered');
      assert.ok(!res.uncovered_files.includes('src/crypto.rs'), 'Rust file with #[cfg(test)] must be covered');
      assert.ok(!res.uncovered_files.includes('src/service.py'), 'Python file called by test must be covered');
      assert.ok(res.uncovered_files.includes('src/InvoiceService.java'), 'Uncovered Java file must be detected');
      assert.ok(res.uncovered_files.includes('src/payment.rb'), 'Uncovered Ruby file must be detected');

      assert.ok(res.missing_tests.some(t => t.includes('InvoiceServiceTest.java')));
      assert.ok(res.missing_tests.some(t => t.includes('payment_spec.rb')));
    });

    it('root_cause and explain_error parse polyglot stack frames and error types', () => {
      const polyglotTrace = `NullPointerException: Target object was null
    at com.example.service.OrderService.process(OrderService.java:42)
    in /app/BillingController.cs:line 88
    File "worker.py", line 19, in run_task
    at src/lib.rs:25:7
    handler.go:50 +0x34
    worker.rb:14:in \`execute'
    /var/www/Gateway.php on line 75
    parser.cpp:30:5: error: bad token
`;

      const rc = runLocalCodeIntelFallback('root_cause', { error: polyglotTrace }, tmpDir);
      assert.ok(rc.potential_causes.length >= 7, 'Must parse frames across multiple languages');
      const files = rc.potential_causes.map(c => c.file);
      assert.ok(files.some(f => f.includes('OrderService.java')));
      assert.ok(files.some(f => f.includes('BillingController.cs')));
      assert.ok(files.some(f => f.includes('worker.py')));
      assert.ok(files.some(f => f.includes('lib.rs')));
      assert.ok(files.some(f => f.includes('handler.go')));
      assert.ok(files.some(f => f.includes('worker.rb')));
      assert.ok(files.some(f => f.includes('Gateway.php')));

      const ee = runLocalCodeIntelFallback('explain_error', { error: polyglotTrace }, tmpDir);
      assert.equal(ee.error_type, 'NullPointerException');
      assert.ok(ee.explanation.includes('null/nil'));
      assert.ok(ee.explanation.includes('Failing frames detected'));
    });

    it('implementors locates implementations across Java, C#, Swift, PHP, and TypeScript', () => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'implementations.java'),
        `public interface IHandler {}
public class JavaHandler implements IHandler {}
`
      );

      fs.writeFileSync(
        path.join(srcDir, 'implementations.cs'),
        `public class CSharpHandler : BaseCls, IHandler {}
`
      );

      fs.writeFileSync(
        path.join(srcDir, 'implementations.swift'),
        `class SwiftHandler: IHandler {}
`
      );

      const res = runLocalCodeIntelFallback('implementors', { interface_name: 'IHandler' }, tmpDir);
      assert.ok(res.implementors.length >= 3);
      const implNames = res.implementors.map(i => i.name);
      assert.ok(implNames.includes('JavaHandler'));
      assert.ok(implNames.includes('CSharpHandler'));
      assert.ok(implNames.includes('SwiftHandler'));
    });

    it('rename supports Unicode identifiers, #private, $var, and valid?, and safely rejects invalid identifiers', () => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'code.js'),
        `class Account {
  #secretToken = 'xyz';
  getSecret() {
    return this.#secretToken;
  }
}
`
      );

      fs.writeFileSync(
        path.join(srcDir, 'app.rb'),
        `class Order
  def valid?
    true
  end
  def check
    if valid?
      process()
    end
  end
end
`
      );

      fs.writeFileSync(
        path.join(srcDir, 'data.py'),
        `def calculate_donnée():
    return 42
result = calculate_donnée()
`
      );

      fs.writeFileSync(
        path.join(srcDir, 'token.php'),
        `<?php
$userToken = 'secret';
function getToken() {
  return $userToken;
}
`
      );

      // 1. Rename JS #privateField
      const r1 = runLocalCodeIntelFallback('rename', { from: '#secretToken', to: '#authToken', dry_run: true }, tmpDir);
      assert.ok(r1.worklist.length >= 2);
      assert.ok(r1.worklist.every(w => w.replacement.includes('#authToken')));

      // 2. Rename Ruby valid?
      const r2 = runLocalCodeIntelFallback('rename', { old_name: 'valid?', new_name: 'verified?', dry_run: true }, tmpDir);
      assert.ok(r2.worklist.length >= 2);
      assert.ok(r2.worklist.every(w => w.replacement.includes('verified?')));

      // 3. Rename Unicode identifier
      const r3 = runLocalCodeIntelFallback('rename', { symbol: 'calculate_donnée', to: 'compute_donnée', dry_run: true }, tmpDir);
      assert.ok(r3.worklist.length >= 2);
      assert.ok(r3.worklist.every(w => w.replacement.includes('compute_donnée')));

      // 4. Rename PHP $var
      const rPhp = runLocalCodeIntelFallback('rename', { from: '$userToken', to: '$sessionToken', dry_run: true }, tmpDir);
      assert.ok(rPhp.worklist.length >= 2);
      assert.ok(rPhp.worklist.every(w => w.replacement.includes('$sessionToken')));

      // 5. Safely reject invalid identifiers (spaces, hyphens, empty)
      const rInvalid1 = runLocalCodeIntelFallback('rename', { from: 'bad identifier', to: 'goodIdentifier', dry_run: true }, tmpDir);
      assert.equal(rInvalid1.worklist.length, 0);

      const rInvalid2 = runLocalCodeIntelFallback('rename', { from: 'kebab-case-name', to: 'camelCase', dry_run: true }, tmpDir);
      assert.equal(rInvalid2.worklist.length, 0);

      const rInvalid3 = runLocalCodeIntelFallback('rename', { from: '', to: 'something', dry_run: true }, tmpDir);
      assert.equal(rInvalid3.worklist.length, 0);

      // 6. Read-only hint enforcement: rename NEVER writes to disk even when dry_run: false is passed
      const rNoMutate = runLocalCodeIntelFallback('rename', { from: 'calculate_donnée', to: 'compute_donnée', dry_run: false }, tmpDir);
      assert.ok(rNoMutate.worklist.length >= 2);
      assert.equal(rNoMutate.dry_run, true);
      const fileContent = fs.readFileSync(path.join(srcDir, 'data.py'), 'utf8');
      assert.ok(fileContent.includes('calculate_donnée'), 'File content on disk must remain unchanged even when dry_run: false');
      assert.ok(!fileContent.includes('compute_donnée'));
    });

    it('guarantees ReDoS immunity across stack frame parsing and method signature extraction (< 50ms each)', () => {
      // 1. root_cause with 50KB repeated input
      const t0 = performance.now();
      const rc = runLocalCodeIntelFallback('root_cause', { error: 'a'.repeat(50_000) }, tmpDir);
      const e0 = performance.now() - t0;
      assert.ok(e0 < 50, `root_cause on large input must finish in < 50ms (took ${e0}ms)`);
      assert.ok(Array.isArray(rc.causes));

      // 2. explain_error with 8,000 repeated C# in tokens
      const t1 = performance.now();
      const ee = runLocalCodeIntelFallback('explain_error', { error: 'in word '.repeat(8_000) + 'file.cs' }, tmpDir);
      const e1 = performance.now() - t1;
      assert.ok(e1 < 50, `explain_error on repetitive input must finish in < 50ms (took ${e1}ms)`);
      assert.ok(typeof ee.explanation === 'string');

      // 3. scanProjectCodeIndex on pathological Java file with repeated modifiers
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });
      fs.writeFileSync(path.join(srcDir, 'Pathological.java'), 'public '.repeat(200) + ' '.repeat(500) + 'b(x); // {\n');

      const t2 = performance.now();
      const index = scanProjectCodeIndex(tmpDir, { maxFiles: 10 });
      const e2 = performance.now() - t2;
      assert.ok(e2 < 50, `scanProjectCodeIndex on pathological modifier input must finish in < 50ms (took ${e2}ms)`);
      assert.ok(Array.isArray(index.symbols));
    });
  });
});
