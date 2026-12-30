// TestStand Migration Readiness rules: flags files, callbacks, adapters, and paths needing attention
// when moving benches from NI TestStand to STAF Sequencer.
import type { BuiltinRule } from './context';

export const RC = {
  binaryFile: 'SQ_CompatBinaryFile',
  legacyCallbacks: 'SQ_CompatLegacyCallbacks',
  unsupportedAdapters: 'SQ_CompatUnsupportedAdapters',
  hardcodedNiPaths: 'SQ_CompatHardcodedNiPaths',
  activeXOr32Bit: 'SQ_CompatActiveX32Bit',
} as const;

const LEGACY_REPORT_CBS = new Set([
  'ReportOptions',
  'DatabaseOptions',
  'TestReport',
  'ModifyReportHeader',
  'ModifyReportEntry',
  'ModifyReportFooter',
  'GetReportFilePath',
  'LogToDatabase',
]);

const UNSUPPORTED_ADAPTERS = new Set(['LabVIEWNXG', 'HTBasic']);
const NI_INSTALL_RE = /national instruments[\\/]teststand/i;
const WIN32_HINT_RE = /(_32\.dll$|[\\/](x86|win32)[\\/]|program files \(x86\))/i;

const binaryFile: BuiltinRule = {
  id: RC.binaryFile,
  name: 'Binary TestStand .seq files need XML export',
  category: 'TestStand Migration',
  severity: 'warning',
  description: 'Binary-converted sequence files should be saved as XML in TestStand (or converted via sq-convert) for full round-trip compatibility.',
  checkFile(c) {
    if (c.doc.format === 'binary-converted') {
      c.hit('Sequence file originated from binary TOF1 format; re-save as TestStand XML for lossless editing.', {});
    }
  },
};

const legacyCallbacks: BuiltinRule = {
  id: RC.legacyCallbacks,
  name: 'Legacy TestStand report/database callbacks',
  category: 'TestStand Migration',
  severity: 'info',
  description: 'STAF Sequencer executes client-overridden legacy report/database callbacks (ReportOptions, DatabaseOptions, GetReportFilePath, ModifyReportHeader/Entry/Footer, TestReport, LogToDatabase); Result Processing plug-ins are recommended for new projects.',
  checkFile(c) {
    for (const seq of c.doc.sequences) {
      if (LEGACY_REPORT_CBS.has(seq.name)) {
        c.hit(
          `Sequence "${seq.name}" overrides a legacy reporting callback. It will execute when defined, though Result Processing plug-ins are recommended for new projects.`,
          { sequence: seq.name },
        );
      }
    }
  },
};

const unsupportedAdapters: BuiltinRule = {
  id: RC.unsupportedAdapters,
  name: 'Unsupported NI hardware/legacy adapters',
  category: 'TestStand Migration',
  severity: 'warning',
  description: 'Flags LabVIEW NXG, HTBasic, and NI-DAQmx class steps that have no direct runtime driver in STAF Sequencer.',
  checkFile(c) {
    for (const p of c.places) {
      if (UNSUPPORTED_ADAPTERS.has(p.step.adapter) || /daqmx|ni_daq/i.test(p.step.type)) {
        c.hit(
          `Step "${p.step.name}" uses ${p.step.adapter} / ${p.step.type}. Port legacy NI-DAQmx steps to native STAF_Daq* class steps (or SCPI, Python, .NET, Direct LabVIEW).`,
          { sequence: p.seq.name, group: p.group, stepId: p.step.id, stepName: p.step.name },
        );
      }
    }
  },
};

const hardcodedNiPaths: BuiltinRule = {
  id: RC.hardcodedNiPaths,
  name: 'Hardcoded NI TestStand install paths',
  category: 'TestStand Migration',
  severity: 'warning',
  description: 'Replace hardcoded National Instruments\\TestStand installation paths with relative paths resolved via Search Directories.',
  checkFile(c) {
    if (c.doc.modelOption.kind === 'file' && c.doc.modelOption.path && NI_INSTALL_RE.test(c.doc.modelOption.path)) {
      c.hit(`File process model path "${c.doc.modelOption.path}" points to an NI TestStand install directory; use Search Directories or built-in models.`, {});
    }
    for (const p of c.places) {
      const modPath = p.step.module?.path ?? '';
      if (modPath && NI_INSTALL_RE.test(modPath)) {
        c.hit(
          `Module path "${modPath}" references an NI TestStand directory; remap to Search Directories.`,
          { sequence: p.seq.name, group: p.group, stepId: p.step.id, stepName: p.step.name },
        );
      }
    }
  },
};

const activeXOr32Bit: BuiltinRule = {
  id: RC.activeXOr32Bit,
  name: 'ActiveX / 32-bit DLL cross-platform note',
  category: 'TestStand Migration',
  severity: 'info',
  description: 'ActiveX/COM steps and 32-bit Windows DLLs require Windows execution hosts and cannot run natively on macOS/Linux.',
  checkFile(c) {
    for (const p of c.places) {
      const modPath = p.step.module?.path ?? '';
      if (p.step.adapter === 'ActiveX' || (modPath && WIN32_HINT_RE.test(modPath))) {
        c.hit(
          `Step "${p.step.name}" targets Windows-specific ActiveX or 32-bit binaries (${modPath || p.step.adapter}).`,
          { sequence: p.seq.name, group: p.group, stepId: p.step.id, stepName: p.step.name },
        );
      }
    }
  },
};

export const COMPAT_RULES: BuiltinRule[] = [
  binaryFile,
  legacyCallbacks,
  unsupportedAdapters,
  hardcodedNiPaths,
  activeXOr32Bit,
];
