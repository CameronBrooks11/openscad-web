// #361: a surface whose model arrives later (a model URL, or the VS Code
// session host) starts with no project, instead of a playground or fragment
// project it must keep from compiling. "No project" is one state, checked in
// one place, not a flag per surface.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { OpenScadSession } from '../session.ts';
import { WasmWorkerBackend } from '../../runner/openscad-runner.ts';
import { defaultSourcePath, withoutProject } from '../initial-state.ts';
import type { OperationResult } from '../../runner/compile-contract.ts';
import type { State } from '../app-state.ts';
import type { ProjectFileSystem } from '../../fs/project-filesystem.ts';

// A worker that never answers, so every submitted job stays pending.
class SilentWorker {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  postMessage(): void {}
  terminate(): void {}
}

function persistedState(): State {
  return {
    params: {
      activePath: '/home/old.scad',
      sources: [{ kind: 'text', path: '/home/old.scad', content: 'cube(10);' }],
      vars: { size: 20 },
      features: [],
      exportFormat2D: 'svg',
      exportFormat3D: 'stl',
    },
    view: {
      layout: { mode: 'multi', editor: true, viewer: true, customizer: false },
      color: '#000',
    },
  } as State;
}

const fakeFs = {
  readFileSync: () => new Uint8Array(),
  writeFile: () => {},
} as unknown as ProjectFileSystem;

const flush = () => new Promise((r) => setTimeout(r, 0));
const pending = (s: OpenScadSession) => (s.backend as WasmWorkerBackend).pending.size;

function emptySession() {
  const session = new OpenScadSession(fakeFs, withoutProject(persistedState()));
  const results: OperationResult[] = [];
  session.model.addEventListener('operation', (e) =>
    results.push((e as CustomEvent<OperationResult>).detail),
  );
  return { session, results };
}

describe('no project yet (#361)', () => {
  beforeAll(() => {
    (globalThis as unknown as Record<string, unknown>).Worker = SilentWorker;
  });
  afterAll(() => {
    delete (globalThis as unknown as Record<string, unknown>).Worker;
  });

  it('withoutProject drops the persisted project and keeps the rest', () => {
    const state = withoutProject(persistedState());
    expect(state.params.sources).toEqual([]);
    expect(state.params.activePath).toBe('');
    expect(state.params.vars).toEqual({ size: 20 });
    expect(state.view.color).toBe('#000');
  });

  it('init() compiles nothing', async () => {
    const { session } = emptySession();
    session.init();
    await flush();
    expect(pending(session)).toBe(0);
    session.dispose();
  });

  it('a render before setProject fails with no-project and compiles nothing', async () => {
    const { session, results } = emptySession();
    session.render('r1');
    await flush();
    expect(pending(session)).toBe(0);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ kind: 'render', status: 'error', requestId: 'r1' });
    expect(JSON.stringify(results[0])).toContain('no-project');
    session.dispose();
  });

  it('setLibraries before setProject compiles nothing', async () => {
    const { session } = emptySession();
    session.setLibraries([]);
    await flush();
    expect(pending(session)).toBe(0);
    session.dispose();
  });

  it('after setProject, a render compiles', async () => {
    const { session } = emptySession();
    session.setProject([{ path: 'main.scad', content: 'cube(1);' }], 'main.scad');
    await flush();
    const afterLoad = pending(session);
    expect(afterLoad).toBeGreaterThan(0);
    session.render('r2');
    await flush();
    expect(pending(session)).toBeGreaterThan(0);
    session.dispose();
  });

  it('loadSource creates the default file and compiles', async () => {
    const { session } = emptySession();
    session.model.loadSource('sphere(3);');
    await flush();
    expect(session.model.state.params.activePath).toBe(defaultSourcePath);
    expect(session.model.source).toBe('sphere(3);');
    expect(pending(session)).toBeGreaterThan(0);
    session.dispose();
  });

  it('setting the source (an embed host setModel) creates the default file', async () => {
    const { session } = emptySession();
    session.model.source = 'cylinder(1);';
    await flush();
    expect(session.model.state.params.activePath).toBe(defaultSourcePath);
    expect(session.model.source).toBe('cylinder(1);');
    session.dispose();
  });
});
