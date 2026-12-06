// createInitialState: experimental features. The static surface is rendered by
// the OpenSCAD CLI with none enabled, so a live surface must compile with none
// too, or a model shows one shape in the static view and another in the
// customizer (`difference() { for (...) ... }` under lazy-union).

import { createInitialState } from '../initial-state.ts';
import type { State } from '../app-state.ts';

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({ matches: true, media: query })),
  });
});

afterEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: originalMatchMedia,
  });
});

function persisted(features: string[]): State {
  return {
    params: {
      activePath: '/a.scad',
      sources: [{ path: '/a.scad', content: 'cube(1);' }],
      features,
      exportFormat2D: 'svg',
      exportFormat3D: 'stl',
    },
    view: {
      layout: { mode: 'multi', editor: true, viewer: true, customizer: false },
      color: '#f9d72c',
    },
  } as unknown as State;
}

describe('createInitialState features', () => {
  it('enables no experimental features for a new project', () => {
    expect(createInitialState(null).params.features).toEqual([]);
  });

  it('enables no experimental features for a model loaded from a source', () => {
    const state = createInitialState(null, { path: '/m.scad', content: 'cube(1);' });
    expect(state.params.features).toEqual([]);
  });

  it('keeps a saved state with no features as it is', () => {
    expect(createInitialState(persisted([])).params.features).toEqual([]);
  });

  it('keeps the features a saved state carries', () => {
    expect(createInitialState(persisted(['lazy-union'])).params.features).toEqual(['lazy-union']);
  });
});
