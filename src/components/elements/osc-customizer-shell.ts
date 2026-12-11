// Portions of this file are Copyright 2021 Google LLC, and licensed under GPL2+. See COPYING.
// CustomizerShell — minimal viewer + customizer panel for ?mode=customizer URLs.
import { LitElement, html, css } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { provideSession } from '../../state/session-context.ts';
import type { OpenScadSession } from '../../state/session.ts';
import { UrlModeParams, fetchExternalModel, fetchPublishedProject } from '../../state/url-mode.ts';
import type { State } from '../../state/app-state.ts';
import type { Model } from '../../state/model.ts';
import './osc-viewer-panel.ts';
import './osc-customizer-panel.ts';
import { coerceUrlVars } from '../../openscad-value.ts';

function buildEditorUrl(): string {
  const url = new URL(window.location.href);
  url.searchParams.delete('mode');
  return url.toString();
}

@customElement('osc-customizer-shell')
export class OscCustomizerShell extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      flex: 1;
      width: 100%;
      height: 100%;
    }
    .main-row {
      display: flex;
      flex-direction: row;
      flex: 1;
      overflow: hidden;
    }
    .viewer-wrap {
      flex: 1;
      position: relative;
    }
    osc-viewer-panel {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
    }
    osc-customizer-panel {
      width: 280px;
      min-width: 220px;
      overflow-y: auto;
    }
    .back-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 4px 8px;
      font-size: 0.8em;
      background: var(--osc-overlay-hover);
    }
    .back-bar button {
      cursor: pointer;
      padding: 2px 10px;
    }
    .error {
      padding: 2rem;
      color: var(--osc-error);
    }
    .compile-error {
      padding: 4px 8px;
      font-size: 0.8em;
      font-family: monospace;
      white-space: pre-wrap;
      color: var(--osc-error);
      background: var(--osc-overlay-hover);
    }
  `;

  @property({ attribute: false }) urlParams!: UrlModeParams;
  /** The session this shell hosts (set by the booter before connection). */
  session!: OpenScadSession;
  @state() private _st: State | null = null;
  @state() private _loadError: string | null = null;
  private _model!: Model;
  private _onState = (e: Event) => {
    this._st = (e as CustomEvent<State>).detail;
  };

  override connectedCallback() {
    super.connectedCallback();
    provideSession(this, this.session);
    this._model = this.session.model;
    this._model.addEventListener('state', this._onState);
    this._st = this._model.state;
    this._initialize();
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this._model?.removeEventListener('state', this._onState);
  }

  private _initialize() {
    const params = this.urlParams;
    if (!params) return;

    const overrides = params.viewOverrides;
    if (Object.keys(overrides).length > 0) {
      this._model.mutate((s) => {
        if (overrides.showAxes !== undefined) s.view.showAxes = overrides.showAxes;
        if (overrides.color !== undefined) s.view.color = overrides.color!;
        if (overrides.lineNumbers !== undefined) s.view.lineNumbers = overrides.lineNumbers;
      });
    }

    // Every surface boots through init(). With a model URL the session starts
    // with no project, so init() compiles nothing until the model lands (#361).
    this._model.init();
    if (!params.modelUrl) return;

    (async () => {
      const applyPreVars = () => {
        const preVars = params.prePopulatedVars;
        if (Object.keys(preVars).length > 0) {
          this._model.mutate((s) => {
            s.params.vars = { ...(s.params.vars ?? {}), ...coerceUrlVars(preVars) };
          });
        }
      };

      // A published multi-file project (#253): hydrate the whole tree so
      // use <…> / include <…> between project files resolve in the compile FS.
      if (params.project) {
        const files = await fetchPublishedProject(params.project);
        if ('error' in files) {
          this._loadError = files.error;
          return;
        }
        applyPreVars();
        this._model.setProject(files, params.project.entry);
        return;
      }

      const result = await fetchExternalModel(params.modelUrl!);
      if (typeof result === 'object' && 'error' in result) {
        this._loadError = result.error;
        return;
      }
      applyPreVars();
      this._model.loadSource(result);
    })();
  }

  // The boot config's `download` flag (the template sets it on every live
  // customizer) offers the customized model in the export format.
  private _renderDownload() {
    const st = this._st;
    const format = st?.is2D ? st.params.exportFormat2D : st?.params.exportFormat3D;
    const busy = !st?.output || !!st.rendering || !!st.previewing || !!st.exporting;
    return html`<button
      data-testid="download"
      ?disabled=${busy}
      @click=${() => this._model.export()}
    >
      Download ${(format ?? 'stl').toUpperCase()}
    </button>`;
  }

  override render() {
    if (this._loadError) {
      return html`<div class="error">Failed to load model: ${this._loadError}</div>`;
    }
    return html`
      <div class="main-row">
        <div class="viewer-wrap">
          <osc-viewer-panel></osc-viewer-panel>
        </div>
        <osc-customizer-panel></osc-customizer-panel>
      </div>
      ${
        // Published surfaces have no footer/editor chrome, so a failed compile
        // must surface here — an empty viewer with no message is the silent
        // failure mode #253 removes.
        this._st?.error ? html`<div class="compile-error">${this._st.error}</div>` : ''
      }
      <div class="back-bar">
        <a href=${buildEditorUrl()} target="_blank" rel="noopener noreferrer">View in Editor</a>
        ${this.urlParams?.embedDownload ? this._renderDownload() : ''}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'osc-customizer-shell': OscCustomizerShell;
  }
}
