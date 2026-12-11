// Portions of this file are Copyright 2021 Google LLC, and licensed under GPL2+. See COPYING.

import {
  MultiLayoutComponentId,
  SingleLayoutComponentId,
  State,
  StatePersister,
} from './app-state.ts';
import {
  is2DFormatExtension,
  VALID_EXPORT_FORMATS_2D,
  VALID_EXPORT_FORMATS_3D,
  type ExportFormat,
} from './formats.ts';
import type { OpenScadValue } from '../openscad-value.ts';
import { bubbleUpDeepMutations } from './deep-mutate.ts';
import { openLocalFile, saveViaHandle } from '../fs/filesystem.ts';
import { ProjectFileSystem } from '../fs/project-filesystem.ts';
import { contentOf, isProbablyTextPath } from './project-source.ts';
import { ProjectStore, type ProjectFile } from './project-store.ts';
import { defaultSourcePath } from './initial-state.ts';
import { canonicalProjectHomePath } from '../fs/project-path.ts';
import { HostAdapter, WebHostAdapter } from './web-host-adapter.ts';
import { WasmWorkerBackend, type CompileBackend } from '../runner/openscad-runner.ts';
import { newId, operationFailure } from '../runner/compile-contract.ts';
import type { WorkerLibrary } from '../runner/worker-protocol.ts';
import { ArtifactStore, type StoredArtifact } from './artifact-store.ts';
import { applyUserFacingError } from './apply-user-facing-error.ts';
import { CompileCoordinator } from './services/compile-coordinator.ts';
import { ExportService } from './services/export-service.ts';
import { LayoutController } from './services/layout-controller.ts';
import type { ServiceContext } from './services/service-context.ts';

/** Debounce window for durable-state persistence (coalesces rapid edits/drags). */
const PERSIST_DEBOUNCE_MS = 500;
/** Cap so persistence still flushes during sustained activity (e.g. log streaming). */
const PERSIST_MAX_WAIT_MS = 2000;

/** The durable slice of State that is persisted (matches the fragment encoder). */
type PersistedSlice = Pick<State, 'params' | 'view' | 'preview'>;
const durableSlice = (state: State): PersistedSlice => ({
  params: state.params,
  view: state.view,
  preview: state.preview,
});

/** Clear every result of the previous project or entry. One list for every
 *  load path, so they cannot drift apart (#360). */
function resetResults(s: State): void {
  s.lastCheckerRun = undefined;
  s.output = undefined;
  s.export = undefined;
  s.preview = undefined;
  s.currentRunLogs = undefined;
  s.error = undefined;
  s.errorDetails = undefined;
  s.is2D = undefined;
}

export class Model extends EventTarget {
  /** Owns project-source logic (lookup, edits, file ops, ZIP import/export). */
  private readonly projectStore: ProjectStore;
  private readonly serviceCtx: ServiceContext;
  private readonly exportService: ExportService;
  private readonly compile: CompileCoordinator;
  private readonly layout: LayoutController;

  constructor(
    private fs: ProjectFileSystem,
    public state: State,
    private setStateCallback?: (state: State) => void,
    private statePersister?: StatePersister,
    private host: HostAdapter = new WebHostAdapter(),
    // This session's compile engine. Default-constructed so a lone `new Model`
    // (and tests) keep working; OpenScadSession passes its own (ADR 0007).
    private backend: CompileBackend = new WasmWorkerBackend(),
    // This session's id, for operation/artifact correlation (ADR 0008).
    private sessionId: string = newId(),
    // This session's artifact store (bytes by artifactId, ADR 0008).
    private artifacts: ArtifactStore = new ArtifactStore(),
  ) {
    super();
    this.projectStore = new ProjectStore(fs);
    this._prevSources = state.params.sources;
    this._lastPersistedJson = JSON.stringify(durableSlice(state));
    this.serviceCtx = this.buildServiceContext();
    this.exportService = new ExportService(this.serviceCtx);
    this.compile = new CompileCoordinator(this.serviceCtx);
    this.layout = new LayoutController(this.serviceCtx);
  }

  /** The shared surface the extracted services read state and mutate through. */
  private buildServiceContext(): ServiceContext {
    return {
      getState: () => this.state,
      mutate: (f) => this.mutate(f),
      getSourceRevision: () => this._sourceRevision,
      getActiveSource: () => this.source,
      host: this.host,
      fs: this.fs,
      backend: this.backend,
      sessionId: this.sessionId,
      artifacts: this.artifacts,
      // Surface each operation's terminal result as an 'operation' event so a host
      // binding / test can correlate on operationId (ADR 0008 / #123). No-op for
      // the UI, which has no listener; the commit path is unchanged (the emit is
      // post-commit and guarded by emitResult).
      onOperationResult: (result) =>
        this.dispatchEvent(new CustomEvent('operation', { detail: result })),
    };
  }

  // Monotonic source/project revision (#56). Bumped centrally in setState
  // whenever params.sources changes identity, stamped onto each compile request,
  // and checked when a result lands: a result produced from a since-superseded
  // revision is dropped. This is source-identity defense complementing the
  // call-ordering sequence guards above.
  private _sourceRevision = 0;
  private _prevSources: State['params']['sources'];

  // FSAPI write-back handles, keyed by source path (Chromium only). Scoping the
  // handle to a path keeps `saveProject()` writing back to the source the handle
  // was opened for, rather than whichever file was opened last.
  private fsapiHandles = new Map<string, FileSystemFileHandle>();

  // Scoped persistence: only the durable slice (params/view/preview) is written,
  // so transient mutations (rendering flags, logs, errors, output URLs) don't
  // cause writes. Writes are debounced and serialized. deep-mutate only re-bumps
  // the top-level State identity (nested objects mutate in place), so durable
  // changes are detected by comparing a JSON signature of the slice — computed
  // once per debounce window, not per mutation.
  private _lastPersistedJson: string;
  private _persistTimer: ReturnType<typeof setTimeout> | null = null;
  private _persistDeadline: number | null = null;
  private _persistInFlight = false;
  private _persistPending = false;

  /** Whether a project has been loaded. A surface whose model arrives later
   *  starts without one (#361). */
  hasProject(): boolean {
    return this.state.params.sources.length > 0;
  }

  init() {
    if (
      !this.state.output &&
      !this.state.lastCheckerRun &&
      !this.state.previewing &&
      !this.state.checkingSyntax &&
      !this.state.rendering
    ) {
      void this.compile.compileOnLoad();
    }
  }

  /** A project load: `sources` and `activePath` replace the current ones,
   *  every result is reset, and the first compile runs at once (#360). Edits
   *  go through `compileOnEdit` instead. */
  private load(sources: State['params']['sources'], activePath: string): void {
    this.mutate((s) => {
      s.params.sources = sources;
      s.params.activePath = activePath;
      resetResults(s);
    });
    void this.compile.compileOnLoad();
  }

  /** Load fetched text as the active file's content: a load, unlike the
   *  `source` setter, which is an edit. Used by shells that fetch their model. */
  loadSource(content: string): void {
    const next = this.withActiveText(content);
    this.load(next.sources, next.activePath);
  }

  /** The sources with the active file's text replaced; with no project yet,
   *  a project of one file at the default path. */
  private withActiveText(content: string): {
    sources: State['params']['sources'];
    activePath: string;
  } {
    if (!this.hasProject()) {
      return {
        sources: [{ kind: 'text', path: defaultSourcePath, content }],
        activePath: defaultSourcePath,
      };
    }
    const { sources, activePath } = this.state.params;
    return {
      sources: this.projectStore.withActiveContent(sources, activePath, content),
      activePath,
    };
  }

  /** A prior operation's exact bytes and immutable identity ref, by artifactId,
   *  or undefined if unknown/evicted (ADR 0008). Lets a consumer (embed/MCP)
   *  fetch a specific result rather than the racy "current output". */
  getStoredArtifact(artifactId: string): StoredArtifact | undefined {
    return this.artifacts.get(artifactId);
  }

  /** The current monotonic source revision (#56) — read by the session host to
   *  ack a `setProject` with its assigned revision (#227). */
  getSourceRevision(): number {
    return this._sourceRevision;
  }

  private setState(state: State) {
    // bubbleUpDeepMutations gives params.sources a fresh identity exactly when
    // its contents change (and not on view/var-only edits), so a reference
    // change here is a reliable "the project sources changed" signal.
    if (state.params.sources !== this._prevSources) {
      this._prevSources = state.params.sources;
      this._sourceRevision++;
    }
    this.state = state;
    this.schedulePersist();
    this.setStateCallback?.(state);
    this.dispatchEvent(new CustomEvent<State>('state', { detail: state }));
  }

  /**
   * Debounce a persistence check; the actual durable-change test runs at flush.
   * A max-wait deadline ensures the timer still fires under sustained activity
   * (e.g. a render streaming logs) rather than being pushed back indefinitely.
   */
  private schedulePersist() {
    if (!this.statePersister) return;
    const now = Date.now();
    if (this._persistDeadline == null) this._persistDeadline = now + PERSIST_MAX_WAIT_MS;
    const delay = Math.max(0, Math.min(PERSIST_DEBOUNCE_MS, this._persistDeadline - now));
    if (this._persistTimer) clearTimeout(this._persistTimer);
    this._persistTimer = setTimeout(() => {
      this._persistTimer = null;
      this._persistDeadline = null;
      void this._persistDurable();
    }, delay);
  }

  /**
   * Persist the durable slice immediately, bypassing the debounce. Call this on
   * tab hide/close (`pagehide` / `visibilitychange`) so an edit made inside the
   * debounce window isn't lost. Resolves once the write settles.
   */
  flushPersist(): Promise<void> {
    if (this._persistTimer) {
      clearTimeout(this._persistTimer);
      this._persistTimer = null;
    }
    this._persistDeadline = null;
    return this._persistDurable();
  }

  /** Cancel any pending persistence timer. For teardown (tests / re-init); the
   *  caller should `flushPersist()` first if it wants the latest written. */
  dispose() {
    if (this._persistTimer) {
      clearTimeout(this._persistTimer);
      this._persistTimer = null;
    }
    this._persistDeadline = null;
  }

  /**
   * Persist the durable slice, but only if it actually changed (so transient-only
   * mutations write nothing). Serialized so writes can't overlap or reorder; the
   * latest state is coalesced into a single follow-up write, and errors are logged.
   */
  private async _persistDurable() {
    if (!this.statePersister) return;
    if (this._persistInFlight) {
      this._persistPending = true; // re-check & persist the latest once the current write finishes
      return;
    }
    const json = JSON.stringify(durableSlice(this.state));
    if (json === this._lastPersistedJson) return; // durable state unchanged — skip the write
    this._persistInFlight = true;
    try {
      await this.statePersister.set(this.state);
      this._lastPersistedJson = json; // record only on success so a failed write retries
    } catch (e) {
      console.error('Failed to persist state:', e);
    } finally {
      this._persistInFlight = false;
      if (this._persistPending) {
        this._persistPending = false;
        void this._persistDurable();
      }
    }
  }

  mutate(f: (state: State) => void) {
    const mutated = bubbleUpDeepMutations(this.state, f);
    // No matter how deep the mutation happened, the top-level object's identity
    // will have changed iff the mutated values are different.
    if (mutated !== this.state) {
      this.setState(mutated);
      return true;
    }

    return false;
  }

  clearError() {
    this.mutate((s) => {
      s.error = undefined;
      s.errorDetails = undefined;
    });
  }

  setFormats(
    exportFormat2D: keyof typeof VALID_EXPORT_FORMATS_2D | undefined,
    exportFormat3D: keyof typeof VALID_EXPORT_FORMATS_3D | undefined,
  ) {
    let rerender2DPreview = false;
    this.mutate((s) => {
      if (exportFormat2D != null && s.params.exportFormat2D !== exportFormat2D) {
        s.params.exportFormat2D = exportFormat2D;
        rerender2DPreview = s.is2D === true && s.params.autoCompile !== false;
      }
      if (exportFormat3D != null) s.params.exportFormat3D = exportFormat3D;
    });
    if (rerender2DPreview) {
      this.render({ isPreview: true, now: true });
    }
  }
  setVar(name: string, value: OpenScadValue) {
    this.mutate((s) => (s.params.vars = { ...(s.params.vars ?? {}), [name]: value }));
    this.render({ isPreview: true, now: false });
  }

  set logsVisible(value: boolean) {
    this.layout.setLogsVisible(value);
  }

  isComponentFullyVisible(id: SingleLayoutComponentId) {
    return this.layout.isComponentFullyVisible(id);
  }

  changeLayout(mode: 'multi' | 'single') {
    this.layout.changeLayout(mode);
  }

  changeSingleVisibility(focus: SingleLayoutComponentId) {
    this.layout.changeSingleVisibility(focus);
  }

  changeMultiVisibility(target: MultiLayoutComponentId, visible: boolean) {
    this.layout.changeMultiVisibility(target, visible);
  }

  openFile(path: string) {
    const next = this.projectStore.openFile(
      this.state.params.sources,
      this.state.params.activePath,
      path,
    );
    if (!next) return; // already the active file
    this.load(next.sources, next.activePath);
  }

  get source(): string {
    return this.projectStore.activeContent(this.state.params.sources, this.state.params.activePath);
  }
  set source(source: string) {
    // A binary `local` asset has no text representation; ignore writes to it so
    // no edit path converts it into a `{kind:'text'}` source and drops the asset
    // (the editor also keeps it read-only). See #153 / ADR 0006.
    const active = this.state.params.sources.find((s) => s.path === this.state.params.activePath);
    if (active?.kind === 'local' && !isProbablyTextPath(active.path)) return;
    const next = this.withActiveText(source);
    if (
      this.mutate((s) => {
        s.params.sources = next.sources;
        s.params.activePath = next.activePath;
      })
    ) {
      void this.compile.compileOnEdit();
    }
  }

  /** Run a syntax check on the active source (delegates to the coordinator). */
  checkSyntax() {
    return this.compile.checkSyntax();
  }

  export() {
    return this.exportService.export();
  }

  /**
   * Export the current model as `format` (#216, the wire-drivable variant of
   * `export()`). The format travels as an explicit argument — NEVER via the
   * persisted `exportFormat2D/3D` settings, which would silently flip subsequent
   * 2D previews' render format. Every rejection terminates as an export-kind
   * FAILURE on the operation stream — a wire host observes results, not state,
   * so silence would strand it: `no-output` before any completed compile
   * (exports convert the LAST completed output), `export-format-mismatch` for
   * the wrong dimensionality.
   */
  /**
   * Replace the runtime user-library set (ADR 0010 / #195). The set is HOST
   * state, not project state: it lives on the backend (which retains it and
   * replays it across worker recycles) and never enters `params` or the
   * durable slice — a persistence refactor must not write library bytes to
   * IndexedDB. The mutation still bumps `sourceRevision` (a fresh
   * `params.sources` array identity — the same signal `setProject` uses) so
   * the standard machinery provides the recompile, the stale-drop of results
   * compiled against the OLD set, and the ack correlation (#227 pattern).
   */
  setLibraries(libraries: WorkerLibrary[], recompile = true): void {
    this.backend.setLibraries?.(libraries);
    this.mutate((s) => {
      // Fresh identity, same content: the revision bump (the ack needs it)
      // WITHOUT touching what the sources ARE.
      s.params.sources = [...s.params.sources];
      s.lastCheckerRun = undefined;
      s.error = undefined;
      s.errorDetails = undefined;
    });
    // `recompile: false` is the session tier's pre-project case: compiling
    // here would render the DEFAULT playground model (the #219 trap) — the
    // host's eventual setProject drives the first compile with the libraries
    // already in place, so order independence is preserved.
    if (recompile) void this.compile.compileOnEdit();
  }

  /** Emit a synthetic terminal failure on the operation stream — for wire
   *  commands that must never end in silence (export #216, render #219). */
  emitOperationFailure(
    kind: 'export' | 'render',
    code: string,
    reason: string,
    requestId?: string,
  ): void {
    this.dispatchEvent(
      new CustomEvent('operation', {
        detail: operationFailure(
          {
            sessionId: this.sessionId,
            operationId: newId(),
            sourceRevision: this._sourceRevision,
            kind,
            elapsedMillis: 0,
            diagnostics: [],
            logText: '',
            ...(requestId !== undefined ? { requestId } : {}),
          },
          code,
          reason,
        ),
      }),
    );
  }

  exportArtifact(format: ExportFormat, requestId?: string): void {
    const fail = (code: string, reason: string) =>
      this.emitOperationFailure('export', code, reason, requestId);
    if (!this.state.output) {
      fail(
        'no-output',
        'nothing to export yet: exports convert the last completed output — wait for a success result first',
      );
      return;
    }
    const want2D = is2DFormatExtension(format);
    const is2D = !!this.state.is2D;
    if (want2D !== is2D) {
      fail(
        'export-format-mismatch',
        `cannot export ${format}: the current model is ${is2D ? '2D' : '3D'}`,
      );
      return;
    }
    void this.exportService.export(format, requestId);
  }

  /** Creates a new empty .scad file in /home/ and activates it. */
  newFile(): void {
    const next = this.projectStore.newFile(this.state.params.sources);
    // A load like any other; the empty file has nothing to compile yet.
    this.load(next.sources, next.activePath);
  }

  // --- Multi-file project contract (#123) -----------------------------------
  // Typed, host-drivable project mutations over the same `sources`/`activePath`
  // state the editor uses. Each funnels through one `mutate` (one revision bump,
  // one 'state' event) then drives a compile, so the existing supersession
  // + revision-stale-drop machinery keeps a superseded in-flight compile from
  // clobbering the result. Files are editable text or binary assets (#172);
  // `updateFile` stays text-only — a binary change re-pushes via `setProject`.

  /** Replace the whole project with `files`, selecting `entryPoint` (or the
   *  main.scad→first-.scad→first rule) as the active file. */
  setProject(files: ProjectFile[], entryPoint?: string): void {
    try {
      const next = this.projectStore.setProject(files, entryPoint);
      // None of these sources were FSAPI-opened; drop retained handles so a
      // colliding path can't write back to a user's original on-disk file.
      this.fsapiHandles.clear();
      this.load(next.sources, next.activePath);
    } catch (err) {
      this.mutate((s) => applyUserFacingError(s, err, 'model'));
    }
  }

  /** Add or replace one text file's content (active file unchanged). */
  updateFile(path: string, content: string): void {
    try {
      const sources = this.projectStore.updateFile(this.state.params.sources, path, content);
      if (this.mutate((s) => (s.params.sources = sources))) {
        void this.compile.compileOnEdit();
      }
    } catch (err) {
      this.mutate((s) => applyUserFacingError(s, err, 'model'));
    }
  }

  /** Remove one source; re-point the entry deterministically if it was active. */
  removeFile(path: string): void {
    try {
      const next = this.projectStore.removeFile(
        this.state.params.sources,
        this.state.params.activePath,
        path,
      );
      if (next.sources === this.state.params.sources) return; // path not present — no-op
      this.fsapiHandles.delete(canonicalProjectHomePath(path));
      if (next.activePath !== this.state.params.activePath) {
        // The entry itself went away: the re-pointed entry is a load.
        this.load(next.sources, next.activePath);
        return;
      }
      this.mutate((s) => (s.params.sources = next.sources));
      void this.compile.compileOnEdit();
    } catch (err) {
      this.mutate((s) => applyUserFacingError(s, err, 'model'));
    }
  }

  /** Change which file compiles (the entry point). No-op if unknown/already active. */
  setEntryPoint(path: string): void {
    let target: string;
    try {
      target = canonicalProjectHomePath(path);
    } catch (err) {
      this.mutate((s) => applyUserFacingError(s, err, 'model'));
      return;
    }
    if (!this.state.params.sources.some((s) => s.path === target)) return; // unknown
    if (target === this.state.params.activePath) return; // already active
    this.load(this.state.params.sources, target);
  }

  /** Cancel in-flight compile and export operations on this session (#123).
   *  Best-effort: each cancelled job surfaces one terminal `cancelled`
   *  OperationResult (via the 'operation' event) and clears its spinner. */
  cancel(requestId?: string): void {
    this.compile.cancel(requestId);
    this.exportService.cancel(requestId);
  }

  /** Extracts a ZIP archive into /home/ and activates the entry .scad. */
  async importProjectZip(zipBuffer: ArrayBuffer): Promise<void> {
    try {
      const next = await this.projectStore.importZip(zipBuffer);
      if (!next) return; // archive had no files
      // A ZIP import replaces the whole project — none of the imported sources
      // were opened via FSAPI, so drop every retained handle (a surviving
      // handle for a colliding path would write archive content to the user's
      // original on-disk file).
      this.fsapiHandles.clear();
      this.load(next.sources, next.activePath);
    } catch (err) {
      this.mutate((s) => {
        applyUserFacingError(s, err, 'model');
      });
    }
  }

  /** Opens a local file via the File System Access API. Returns true if opened. */
  async openFileViaFSAPI(): Promise<boolean> {
    const result = await openLocalFile();
    if (!result) return false;
    const path = `/home/${result.name}`;
    const next =
      result.bytes !== undefined
        ? this.projectStore.addBinaryFile(this.state.params.sources, path, result.bytes)
        : this.projectStore.addFile(this.state.params.sources, path, result.content);
    this.fsapiHandles.set(path, result.handle);
    this.load(next.sources, next.activePath);
    return true;
  }

  async saveProject() {
    // The single-file text shortcut applies ONLY when that source has inline
    // text. A lone binary `local` asset (contentOf == undefined) must go through
    // buildZip — re-reading its bytes from the FS — or the text path below would
    // save a 0-byte file and `saveViaHandle('')` would truncate the on-disk file
    // (#121).
    const onlyText =
      this.state.params.sources.length == 1 && contentOf(this.state.params.sources[0]) != undefined;
    if (onlyText) {
      const content = contentOf(this.state.params.sources[0]) ?? '';
      // Write back through the FSAPI handle for the *active* source, if it was
      // opened that way; otherwise fall back to a download.
      const activePath = this.state.params.activePath;
      const handle = this.fsapiHandles.get(activePath);
      if (handle) {
        if (await saveViaHandle(handle, content)) return;
        this.fsapiHandles.delete(activePath); // handle invalidated — drop it
      }
      // TextEncoder.encode() always returns an ArrayBuffer-backed Uint8Array;
      // cast required because the TS lib defines encode() → Uint8Array (= <ArrayBufferLike>)
      // while Blob's BlobPart expects ArrayBufferView<ArrayBuffer>. TS 5.7+ issue.
      const contentBytes = new TextEncoder().encode(content) as Uint8Array<ArrayBuffer>;
      const blob = new Blob([contentBytes], { type: 'text/plain' });
      const file = new File([blob], this.state.params.activePath.split('/').pop()!);
      this.host.downloadBlob(file, file.name);
    } else {
      try {
        const blob = await this.projectStore.buildZip(this.state.params.sources);
        const file = new File([blob], 'project.zip');
        this.host.downloadBlob(file, file.name);
      } catch (err) {
        this.mutate((s) => {
          applyUserFacingError(s, err, 'model');
        });
      }
    }
  }

  /** Run a preview or full render (delegates to the coordinator). */
  render(args: {
    isPreview: boolean;
    mountArchives?: boolean;
    now: boolean;
    retryInOtherDim?: boolean;
    requestId?: string;
  }) {
    return this.compile.render(args);
  }
}
