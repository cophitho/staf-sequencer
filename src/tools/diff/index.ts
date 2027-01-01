// File Diff and Merge public API (Task 57).
export { bySection, diffDocs, diffTypes, diffValues, type DiffEntry, type DiffKind, type DiffResult } from './diff';
export { applyAllDiffEntries, applyDiffEntry } from './apply-diff';
export { mergeDocs, mergeValues, type MergeConflict, type MergeResult, type MergeRow, type Resolution, type RowSource } from './merge';
export { diffText, mergeText } from './format';
export { deepEqual, getAt, labelFor, parsePathKey, pathKey, show, type Section } from './tree';
