import { performance } from 'node:perf_hooks';
import { describe, it, expect } from 'vitest';
import {
  buildRepositoryMindMap,
  filterVisibleNodes,
  mergeDirectoryChildren,
  searchMindMap,
} from '../src/core/mindmap-builder.js';
import { resolveChildrenFromTree } from '../src/services/repository-service.js';

function makeBaseAnalysis(overrides = {}) {
  return {
    owner: 'acme',
    repo: 'atlas',
    fullName: 'acme/atlas',
    defaultBranch: 'main',
    metadata: { name: 'atlas', owner: { login: 'acme' }, default_branch: 'main' },
    contents: [],
    treeEntries: [],
    treeTruncated: false,
    treeError: null,
    isEmptyRepo: false,
    detection: {},
    explainer: null,
    envCandidateName: null,
    envData: { hasEnvFile: false, entries: [] },
    depData: { hasManifest: false, totalCount: 0 },
    readmeText: null,
    ...overrides,
  };
}

describe('Batch 3B — Core Repository Mind Map Builder', () => {
  it('handles empty repositories and missing/null analysis fields safely', () => {
    const nullModel = buildRepositoryMindMap(null);
    expect(nullModel.treeSource).toBe('empty');
    expect(nullModel.counts).toEqual({ observedDirs: 0, observedFiles: 0, isLowerBound: false });
    expect(nullModel.nodesById.get(nullModel.rootId)?.kind).toBe('root');
    expect(nullModel.edges).toEqual([]);
    expect(nullModel.limitations.length).toBeGreaterThan(0);

    const emptyModel = buildRepositoryMindMap(makeBaseAnalysis({ isEmptyRepo: true }));
    expect(emptyModel.treeSource).toBe('empty');
    expect(emptyModel.isEmptyRepo).toBe(true);
    expect(emptyModel.counts).toEqual({ observedDirs: 0, observedFiles: 0, isLowerBound: false });
    expect(emptyModel.limitations[0]).toContain('empty');
    expect(searchMindMap(emptyModel, 'src').totalMatches).toBe(0);
    expect(filterVisibleNodes(emptyModel)).toHaveLength(1);
  });

  it('handles root-only fallback data when recursive tree fails', () => {
    const model = buildRepositoryMindMap(
      makeBaseAnalysis({
        contents: [
          { name: 'src', path: 'src', type: 'dir' },
          { name: 'README.md', path: 'README.md', type: 'file', size: 1200 },
          { name: 'package.json', path: 'package.json', type: 'file', size: 540 },
        ],
        treeEntries: [],
        treeError: { kind: 'server', message: 'Git tree API unavailable' },
      })
    );

    expect(model.treeSource).toBe('root-fallback');
    expect(model.counts.isLowerBound).toBe(true);
    expect(model.counts.observedDirs).toBe(1);
    expect(model.counts.observedFiles).toBe(2);
    const srcNode = model.nodesById.get('dir:src');
    expect(srcNode.childrenLoaded).toBe(false);
    expect(srcNode.childDirCount).toBeNull();
    expect(srcNode.childFileCount).toBeNull();
    expect(srcNode.subtreeFileCount).toBeNull();
    expect(model.limitations.some((l) => l.includes('root-level fallback'))).toBe(true);
  });

  it('normalizes nested paths, synthesizes missing parent dirs, preserves submodules/symlinks, and deduplicates malformed entries', () => {
    const model = buildRepositoryMindMap(
      makeBaseAnalysis({
        treeEntries: [
          { path: 'src/core/parser.js', type: 'blob', size: 320 },
          { path: 'src/core/parser.js', type: 'blob', size: 999 }, // duplicate — keeps first valid size
          { path: 'src/core/notes.txt', type: 'blob' },
          { path: 'vendor/sub', type: 'commit' },
          { path: 'vendor/sub/illegal-child.js', type: 'blob' }, // malformed child under submodule
          { path: 'link-to-readme', mode: '120000', type: 'blob' },
          { path: 'link-to-readme/nested.js', type: 'blob' }, // malformed child under symlink
          { path: '../escape.js', type: 'blob' }, // traversal rejected
          { path: 'weird/[id]/file name (1).ts', type: 'blob', size: 88 },
          { path: '', type: 'blob' },
          null,
        ],
      })
    );

    expect(model.treeSource).toBe('recursive-tree');
    expect(model.counts.isLowerBound).toBe(false);
    // Synthesized dirs: src, src/core, vendor, weird, weird/[id]
    expect(model.counts.observedDirs).toBe(5);
    // Valid leaves: parser.js, notes.txt, file name (1).ts (plus 1 submodule + 1 symlink)
    expect(model.counts.observedFiles).toBe(3);

    const parser = model.nodesById.get('file:src/core/parser.js');
    expect(parser.size).toBe(320);
    expect(model.nodesById.get('submodule:vendor/sub')?.kind).toBe('submodule');
    expect(model.nodesById.get('submodule:vendor/sub')?.roleBadge).toBe('[SUBMODULE]');
    expect(model.nodesById.get('file:vendor/sub/illegal-child.js')).toBeUndefined();
    expect(model.nodesById.get('symlink:link-to-readme')?.kind).toBe('symlink');
    expect(model.nodesById.get('file:link-to-readme/nested.js')).toBeUndefined();
    expect(model.nodesById.get('file:escape.js')).toBeUndefined();
    expect(model.nodesById.get('file:weird/[id]/file name (1).ts')?.name).toBe('file name (1).ts');

    // Deterministic sorting: dirs before files, alphabetical case-insensitive
    const rootChildren = model.childrenByParentId.get(model.rootId).map((id) => model.nodesById.get(id).name);
    expect(rootChildren).toEqual(['src', 'vendor', 'weird', 'link-to-readme']);

    // Accurate subtree counts on non-truncated tree
    expect(model.nodesById.get(model.rootId).subtreeFileCount).toBe(3);
    expect(model.nodesById.get('dir:src').subtreeFileCount).toBe(2);
    expect(model.nodesById.get('dir:src/core').childFileCount).toBe(2);
  });

  it('classifies important roles accurately with parsed vs inferred vs observed provenance', () => {
    const model = buildRepositoryMindMap(
      makeBaseAnalysis({
        readmeText: '# Atlas\nSample README content.',
        envCandidateName: '.env.example',
        envData: { hasEnvFile: true, fileName: '.env.example', entries: [] },
        detection: { readmeFile: 'README.md', manifests: ['package.json'], lockfiles: ['package-lock.json'] },
        depData: { hasManifest: true, manifestFile: 'package.json', totalCount: 2 },
        explainer: {
          architecture: {
            entryPoints: [
              {
                path: 'src/boot.js',
                provenance: 'parsed',
                sourcePath: 'package.json',
                reason: 'Declared in package.json (main)',
              },
            ],
            fileResponsibilities: [{ path: 'package.json', kind: 'file', provenance: 'parsed' }],
            entryInspection: { path: 'src/boot.js', imports: ['./utils', '../missing', 'vitest'] },
          },
        },
        treeEntries: [
          { path: 'README.md', type: 'blob' },
          { path: 'package.json', type: 'blob' },
          { path: 'package-lock.json', type: 'blob' },
          { path: '.env.example', type: 'blob' },
          { path: 'vite.config.js', type: 'blob' },
          { path: 'Dockerfile', type: 'blob' },
          { path: '.github/workflows/ci.yml', type: 'blob' },
          { path: 'src', type: 'tree' },
          { path: 'src/boot.js', type: 'blob' },
          { path: 'src/main.js', type: 'blob' },
          { path: 'src/utils.js', type: 'blob' },
          { path: 'src/logo.png', type: 'blob' },
          { path: 'src/data.bin', type: 'blob' },
          { path: 'test', type: 'tree' },
          { path: 'test/utils.test.js', type: 'blob' },
          { path: 'docs', type: 'tree' },
          { path: 'docs/guide.md', type: 'blob' },
        ],
      })
    );

    const expectRole = (id, role, provenance) => {
      const node = model.nodesById.get(id);
      expect(node, `missing ${id}`).toBeDefined();
      expect(node.role, `${id} role`).toBe(role);
      expect(node.provenance, `${id} provenance`).toBe(provenance);
    };

    expectRole('file:README.md', 'readme', 'parsed');
    expectRole('file:package.json', 'manifest', 'parsed');
    expectRole('file:package-lock.json', 'lockfile', 'inferred');
    expectRole('file:.env.example', 'env-example', 'parsed');
    expectRole('file:src/boot.js', 'entry', 'parsed');
    expectRole('file:src/main.js', 'entry', 'inferred'); // never upgraded to parsed
    expectRole('file:vite.config.js', 'config', 'inferred');
    expectRole('file:Dockerfile', 'build-deploy', 'inferred');
    expectRole('file:.github/workflows/ci.yml', 'ci-workflow', 'inferred');
    expectRole('dir:test', 'tests', 'inferred');
    expectRole('file:test/utils.test.js', 'tests', 'inferred');
    expectRole('dir:docs', 'docs', 'inferred');
    expectRole('file:docs/guide.md', 'docs', 'inferred');
    expectRole('file:src/utils.js', 'source', 'observed');
    expectRole('file:src/logo.png', 'asset', 'observed');
    expectRole('file:src/data.bin', 'file', 'observed');
  });

  it('emits only verified relationships and omits speculative, unresolved, external, and workflow-config edges', () => {
    const model = buildRepositoryMindMap(
      makeBaseAnalysis({
        explainer: {
          architecture: {
            entryPoints: [
              {
                path: 'src/boot.js',
                provenance: 'parsed',
                sourcePath: 'package.json',
                reason: 'Declared main in package.json',
              },
            ],
            entryInspection: {
              path: 'src/boot.js',
              imports: ['./core/engine', './does-not-exist', 'lodash', 'node:fs', '../../outside'],
            },
          },
        },
        treeEntries: [
          { path: 'package.json', type: 'blob' },
          { path: 'pnpm-lock.yaml', type: 'blob' },
          { path: 'Cargo.lock', type: 'blob' }, // no Cargo.toml in same dir -> no edge
          { path: 'packages/pkg-a/package.json', type: 'blob' },
          { path: 'packages/pkg-a/yarn.lock', type: 'blob' },
          { path: 'packages/pkg-b/package.json', type: 'blob' }, // no lockfile in pkg-b
          { path: '.github/workflows/deploy.yml', type: 'blob' },
          { path: 'vercel.json', type: 'blob' },
          { path: 'src/boot.js', type: 'blob' },
          { path: 'src/core/engine.js', type: 'blob' },
          { path: 'test/core/engine.test.js', type: 'blob' },
          { path: 'src/a/index.js', type: 'blob' },
          { path: 'src/b/index.js', type: 'blob' },
          { path: 'test/index.test.js', type: 'blob' }, // ambiguous mirror -> omitted
        ],
      })
    );

    const byKey = new Map(model.edges.map((e) => [e.id, e]));

    // 1. Same-directory manifest <-> lockfile
    expect(byKey.get('manifest-lockfile:file:package.json->file:pnpm-lock.yaml')?.provenance).toBe('inferred');
    expect(byKey.get('manifest-lockfile:file:packages/pkg-a/package.json->file:packages/pkg-a/yarn.lock')).toBeDefined();
    expect(model.edges.some((e) => e.fromId === 'file:packages/pkg-b/package.json' && e.relation === 'manifest-lockfile')).toBe(false);
    expect(model.edges.some((e) => e.toId === 'file:Cargo.lock')).toBe(false);

    // 2. Parsed manifest -> declared entry point
    expect(byKey.get('entry-manifest:file:package.json->file:src/boot.js')?.provenance).toBe('parsed');
    expect(byKey.get('entry-manifest:file:package.json->file:src/boot.js')?.verified).toBe(true);

    // 3. Relative import resolution (external & unresolved omitted)
    expect(byKey.get('entry-import:file:src/boot.js->file:src/core/engine.js')?.provenance).toBe('parsed');
    expect(model.edges.filter((e) => e.relation === 'entry-import')).toHaveLength(1);

    // 4. Exact mirrored source -> test (unambiguous only)
    expect(byKey.get('source-test:file:src/core/engine.js->file:test/core/engine.test.js')?.evidence).toContain(
      'does not confirm test coverage'
    );
    expect(model.edges.some((e) => e.toId === 'file:test/index.test.js')).toBe(false);

    // Zero workflow -> config edges
    expect(model.edges.some((e) => e.fromId.includes('deploy.yml') || e.toId === 'file:vercel.json')).toBe(false);
  });

  it('preserves truncated-tree lower-bound semantics and merges lazily fetched directory children accurately', () => {
    const initial = buildRepositoryMindMap(
      makeBaseAnalysis({
        treeTruncated: true,
        treeEntries: [
          { path: 'package.json', type: 'blob', size: 300 },
          { path: 'src', type: 'tree' },
          { path: 'packages', type: 'tree' },
        ],
      })
    );

    expect(initial.counts.isLowerBound).toBe(true);
    expect(initial.nodesById.get('dir:src').childrenLoaded).toBe(false);
    expect(initial.nodesById.get('dir:src').subtreeFileCount).toBeNull();
    expect(initial.limitations.some((l) => l.includes('lower bounds'))).toBe(true);

    const merged = mergeDirectoryChildren(initial, 'src', [
      { name: 'index.js', path: 'src/index.js', type: 'file', size: 420 },
      { name: 'helpers', path: 'src/helpers', type: 'dir' },
      { name: 'package.json', path: 'src/package.json', type: 'file', size: 180 },
      { name: 'package-lock.json', path: 'src/package-lock.json', type: 'file', size: 900 },
      { name: 'other-dir-file.js', path: 'packages/other-dir-file.js', type: 'file' }, // ignored (wrong parent)
    ]);

    expect(merged.counts.isLowerBound).toBe(true); // whole tree still truncated
    expect(merged.counts.observedDirs).toBe(initial.counts.observedDirs + 1);
    expect(merged.counts.observedFiles).toBe(initial.counts.observedFiles + 3);
    expect(merged.nodesById.get('dir:src').childrenLoaded).toBe(true);
    expect(merged.nodesById.get('dir:src').childDirCount).toBe(1);
    expect(merged.nodesById.get('dir:src').childFileCount).toBe(3);
    expect(merged.nodesById.get('dir:src').subtreeFileCount).toBe(3);
    expect(merged.nodesById.get('dir:src/helpers').childrenLoaded).toBe(false);
    expect(merged.nodesById.get('file:packages/other-dir-file.js')).toBeUndefined();
    expect(merged.nodesById.get(merged.rootId).subtreeFileCount).toBe(4);
    expect(
      merged.edges.some((e) => e.id === 'manifest-lockfile:file:src/package.json->file:src/package-lock.json')
    ).toBe(true);

    // Re-merging with missing size never overwrites existing valid size or duplicates nodes
    const remerged = mergeDirectoryChildren(merged, 'src', [
      { name: 'index.js', path: 'src/index.js', type: 'file' },
    ]);
    expect(remerged.nodesById.get('file:src/index.js').size).toBe(420);
    expect(remerged.counts.observedFiles).toBe(merged.counts.observedFiles);
    expect(remerged.childrenByParentId.get('dir:src')).toHaveLength(4);
  });

  it('supports case-insensitive search with ancestors, result limits, and deterministic visible-node filtering', () => {
    const model = buildRepositoryMindMap(
      makeBaseAnalysis({
        treeEntries: [
          { path: 'README.md', type: 'blob' },
          { path: 'package.json', type: 'blob' },
          { path: 'src/core/parser.js', type: 'blob' },
          { path: 'src/core/formatter.js', type: 'blob' },
          { path: 'test/parser.test.js', type: 'blob' },
          { path: 'docs/parser-notes.md', type: 'blob' },
        ],
      })
    );

    expect(searchMindMap(model, '   ').totalMatches).toBe(0);

    const searchRes = searchMindMap(model, 'PARSER', { limit: 2 });
    expect(searchRes.totalMatches).toBe(3);
    expect(searchRes.matches).toHaveLength(2);
    expect(searchRes.truncated).toBe(true);
    expect(searchRes.ancestorIds.has('dir:')).toBe(true);
    expect(searchRes.ancestorIds.has('dir:src')).toBe(true);
    expect(searchRes.ancestorIds.has('dir:src/core')).toBe(true);

    // Collapsed root shows only root; expanding root shows top-level entries
    expect(filterVisibleNodes(model, new Set()).map((x) => x.id)).toEqual(['dir:']);
    expect(filterVisibleNodes(model, new Set(['dir:'])).map((x) => x.id)).toEqual([
      'dir:',
      'dir:docs',
      'dir:src',
      'dir:test',
      'file:package.json',
      'file:README.md',
    ]);

    // Role filter reveals deep matching files + ancestors without mutating expandedIds
    const testFiltered = filterVisibleNodes(model, new Set(), 'tests').map((x) => x.id);
    expect(testFiltered).toEqual(['dir:', 'dir:test', 'file:test/parser.test.js']);
    expect(filterVisibleNodes(model, new Set(), 'important').some((x) => x.id === 'file:package.json')).toBe(true);
    expect(filterVisibleNodes(model, new Set(), 'important').some((x) => x.id === 'file:src/core/parser.js')).toBe(false);
  });

  it('keeps exported resolveChildrenFromTree helper working for non-truncated trees', () => {
    const entries = [
      { path: 'src/a.js', type: 'blob', size: 10 },
      { path: 'src/sub', type: 'tree' },
      { path: 'src/sub/b.js', type: 'blob', size: 20 },
    ];
    const children = resolveChildrenFromTree(entries, 'src');
    expect(children).toEqual([
      { name: 'a.js', path: 'src/a.js', type: 'file', size: 10 },
      { name: 'sub', path: 'src/sub', type: 'dir', size: undefined },
    ]);
  });

  it('normalizes, searches, and filters a 10,000-entry synthetic repository quickly without stack overflow', () => {
    const entries = [];
    for (let p = 0; p < 50; p += 1) {
      const pkg = `packages/pkg-${String(p).padStart(2, '0')}`;
      entries.push({ path: pkg, type: 'tree' });
      entries.push({ path: `${pkg}/package.json`, type: 'blob', size: 250 });
      entries.push({ path: `${pkg}/src`, type: 'tree' });
      for (let f = 0; f < 197; f += 1) {
        entries.push({
          path: `${pkg}/src/mod-${String(f).padStart(3, '0')}.js`,
          type: 'blob',
          size: 512 + f,
        });
      }
    }
    expect(entries.length).toBe(10000);

    const t0 = performance.now();
    const model = buildRepositoryMindMap(makeBaseAnalysis({ treeEntries: entries }));
    const buildMs = performance.now() - t0;

    const t1 = performance.now();
    const searchOut = searchMindMap(model, 'mod-042', { limit: 50 });
    const searchMs = performance.now() - t1;

    const t2 = performance.now();
    const initialVisible = filterVisibleNodes(model, new Set(['dir:']));
    const visibleMs = performance.now() - t2;

    console.info(
      `[MindMap 10k benchmark] entries=${entries.length} nodes=${model.nodesById.size} buildMs=${buildMs.toFixed(1)} searchMs=${searchMs.toFixed(1)} visibleMs=${visibleMs.toFixed(1)}`
    );

    expect(model.counts.observedFiles).toBe(9900);
    expect(model.counts.observedDirs).toBe(101); // packages + 50 pkg dirs + 50 src dirs
    expect(searchOut.totalMatches).toBe(50);
    expect(initialVisible.map((x) => x.id)).toEqual(['dir:', 'dir:packages']);
    expect(buildMs).toBeLessThan(1500);
    expect(searchMs).toBeLessThan(200);
    expect(visibleMs).toBeLessThan(100);
  });
});
