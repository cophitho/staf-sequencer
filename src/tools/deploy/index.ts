// Deployment Utility public API (Task 60).
export { newSpec, parseSpec, readSpec, writeSpec, validateSpec, specPath, type DeploySpec, type FileOverride, type InstallerKind, type TargetPlatform } from './spec';
export { analyzeDeployment, destinationFor, DestinationAllocator, excluded, type DeployAnalysis, type DeployItem, type DeployDeps, type ItemReason } from './analyze';
export { stageImage, readManifest, rewriteRefs, MANIFEST, type Manifest, type ManifestFile, type StageResult } from './stage';
export { buildInstallers, defaultInstallers, which, type InstallerOutput } from './installer';
export { buildDeployment, type BuildResult, type BuildOptions } from './build';
export { BuildLog, CODES, type LogEntry, type LogSeverity } from './log';
