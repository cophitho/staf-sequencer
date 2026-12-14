// Files lane over IPC (Tasks 12-14): workspaces, the File Converter, station file import/export, .tfseq.
// All shapes are plain JSON. Paths are absolute; a missing path opens the matching dialog in main.
import type { WorkspaceDoc } from '../model/doc';

export const FILES_IPC = {
  workspaceOpen: 'files:workspaceOpen', workspaceSave: 'files:workspaceSave', workspaceGet: 'files:workspaceGet',
  convert: 'files:convert', convertProgress: 'files:convertProgress',
  stationImport: 'files:stationImport', stationExport: 'files:stationExport',
  tfseqImport: 'files:tfseqImport', tfseqExport: 'files:tfseqExport',
  binaryRoutes: 'files:binaryRoutes', translators: 'files:translators',
} as const;

/** A route for opening a binary (TOF1) file, as returned in a 'binary-needs-conversion' error. */
export interface BinaryRouteView { id: string; available: boolean; label: string; detail: string }

/** Every call returns ok, or an error message; binary files add the routes the user can take. */
export interface FilesError { ok: false; error: string; code?: string; routes?: BinaryRouteView[] }

export interface WorkspaceResult { ok: true; workspace: WorkspaceDoc; warnings: string[] }

export interface ConvertRequest {
  /** Files or folders; none opens a folder dialog. */
  paths?: string[];
  recursive?: boolean;
  dryRun?: boolean;
  updateVersion?: boolean;
  backup?: boolean;
  includeXml?: boolean;
  extensions?: string[];
}
export interface ConvertRow { path: string; from?: string; action: 'converted' | 'skipped' | 'failed' | 'would-convert'; output?: string; message?: string; code?: string }
export interface ConvertResultView { ok: true; results: ConvertRow[]; converted: number; skipped: number; failed: number }

export interface StationImportResult { ok: true; found: string[]; warnings: string[] }
export interface PathResult { ok: true; paths: string[] }

export interface FilesApi {
  /** Opens a .tsw (dialog when no path). Binary workspaces go through the conversion routes. */
  workspaceOpen(path?: string): Promise<WorkspaceResult | FilesError | null>;
  /** The open workspace, if any. */
  workspaceGet(): Promise<WorkspaceDoc | null>;
  /** Saves the open workspace (and its projects), optionally replacing its tree first or under a new path. */
  workspaceSave(workspace?: WorkspaceDoc, path?: string): Promise<PathResult | FilesError>;
  /** Runs the File Converter. Progress rows arrive on onConvertProgress while it runs. */
  convert(req: ConvertRequest): Promise<ConvertResultView | FilesError | null>;
  onConvertProgress(cb: (row: ConvertRow) => void): () => void;
  /** Reads a TestStand Cfg folder (StationGlobals.ini, station options, search directories) into the station. */
  stationImport(cfgDir?: string): Promise<StationImportResult | FilesError | null>;
  /** Writes the station's files as INI into a folder. */
  stationExport(cfgDir?: string): Promise<PathResult | FilesError | null>;
  /** Imports a TestFlow .tfseq as a new sequence in an open document. */
  tfseqImport(docId: string, path?: string): Promise<{ ok: true; sequence: string } | FilesError | null>;
  /** Exports one sequence of an open document as .tfseq. */
  tfseqExport(docId: string, sequence: string, path?: string): Promise<PathResult | FilesError | null>;
  /** How binary files can be opened on this computer. */
  binaryRoutes(): Promise<BinaryRouteView[]>;
  /** Installed sequence file translators. */
  translators(): Promise<{ id: string; name: string; extensions: string[] }[]>;
}
