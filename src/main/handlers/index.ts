// Every IPC handler module, registered at startup. Append one import and one array entry per lane.
import type { HandlerModule } from '../services';
import { registerDocHandlers } from './doc';
import { registerFilesHandlers } from './files';
import { registerToolsHandlers } from './tools';
import { registerEditorHandlers } from './editor';
import { registerShellHandlers } from './shell';
import { registerUsersHandlers } from './users';
import { registerStationHandlers } from './station';
import { registerAgentHandlers } from './agent';
import { registerResultsHandlers } from './results';
import { registerEngineHandlers } from './engine';
import { registerMcpHandlers } from './mcp';

export const handlerModules: HandlerModule[] = [
  registerDocHandlers,
  // ---- lane handlers (append below) ----
  registerFilesHandlers,
  registerToolsHandlers,
  registerEditorHandlers,
  registerShellHandlers,
  registerUsersHandlers,
  registerStationHandlers,
  registerAgentHandlers,
  registerResultsHandlers,
  registerEngineHandlers,
  registerMcpHandlers,
];
