// The file layer the tools use: the files lane (src/files). Tests and the CLIs can inject their own.
import * as filesLane from '../../files/index';
import { readWorkspace } from '../../files/workspace';
import type { SequenceFileDoc, WorkspaceDoc } from '../../shared/model/doc';

export interface ToolFiles {
  readSequenceFile(path: string): Promise<SequenceFileDoc>;
  writeSequenceFile(doc: SequenceFileDoc, path: string): Promise<void>;
  /** .tsw workspaces (with the .tpj projects listed in them). */
  readWorkspace?(path: string): Promise<WorkspaceDoc>;
  /** Type palette files; returns a doc whose `types` hold the palette. */
  readTypePalette?(path: string): Promise<SequenceFileDoc>;
}

export function defaultFiles(): ToolFiles {
  return {
    readSequenceFile: async (p) => (await filesLane.readSequenceFile(p)).doc,
    writeSequenceFile: (d, p) => filesLane.writeSequenceFile(d, p),
    readWorkspace: async (p) => (await readWorkspace(p)).doc,
    // A TestStand type palette is a sequence file that holds types (src/files/palettes.ts).
    readTypePalette: async (p) => (await filesLane.readSequenceFile(p)).doc,
  };
}
