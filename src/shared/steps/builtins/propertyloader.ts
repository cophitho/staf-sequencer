// Property Loader (current) and Legacy Property Loader step types (Task 17). The legacy property names come
// from NI docs: steps/legacy-property-loader-step.txt; the current step is documented through its
// tabs (Step Settings, Target File and Source Settings), so its property names follow those controls.
import { register } from '../catalog';
import { array, bool, container, num, str, type PropertyObject } from '../../model/property';
import { defineStepType, exprProp } from './custom';

/** One row of the sources table. */
export function plSource(location: string, over: Partial<{ type: 'File' | 'Database'; alias: string; importAll: boolean; groups: string; precondition: string; sheet: string; enabled: boolean }> = {}): PropertyObject {
  return container('[0]', [
    bool('Enabled', over.enabled ?? true), str('Type', over.type ?? 'File'), exprProp('Location', location), str('Sheet', over.sheet ?? ''),
    exprProp('AliasLocation', over.alias ?? ''), bool('ImportAll', over.importAll ?? true), str('Groups', over.groups ?? ''), exprProp('GroupPrecondition', over.precondition ?? ''),
  ], 'NI_PropertyLoaderSource');
}

const loaderResult = () => [num('NumPropertiesRead', 0), num('NumPropertiesApplied', 0)];

export const PROPERTY_LOADER = defineStepType({
  type: 'NI_PropertyLoader', displayName: 'Property Loader', category: 'Property Loader', editTabs: ['Step Settings', 'Target File and Source Settings'],
  description: 'Imports property and variable values (limits, settings) from files or a database into the running sequence file.',
  result: loaderResult,
  props: () => [
    array('Sources', { kind: 'Container', typeName: 'NI_PropertyLoaderSource' }, []),
    exprProp('TargetFile', ''), str('TargetSequence', '<Current Sequence>'), str('ImportValuesTo', 'RunTimeCopies'),
    bool('RelatedExecutions', false), str('WhenNotInSource', 'Ignore'), str('WhenNotInDestination', 'Ignore'),
    exprProp('StepIdentifier', 'Step.Name'), str('DecimalPoint', '.'), str('LogData', 'Summary'),
  ],
});

/** DatabasePropertyMapping: PropertyType 0 Step, 1 Local, 2 File Global, 3 Station Global; DataType 1 String, 2 Boolean, 3 Number. */
export function propertyMapping(propertyName: string, columnName: string, propertyType = 0, dataType = 3): PropertyObject {
  return container('[0]', [str('PropertyName', propertyName), num('PropertyType', propertyType), num('DataType', dataType), str('ColumnName', columnName)], 'DatabasePropertyMapping');
}

export const LEGACY_PROPERTY_LOADER = defineStepType({
  type: 'PropertyLoader', displayName: 'Legacy Property Loader', category: 'Property Loader', editTabs: ['Edit Property Loader'],
  description: 'Loads values from a legacy limits file (start/end markers, <Step Name> blocks) or a database query. Load only.',
  result: loaderResult,
  props: () => [
    str('ColumnListSource', 'Step.ColumnList'), array('ColumnList', { kind: 'Container', typeName: 'DatabaseColumnValue' }, []),
    str('PropertiesListSource', 'Step.PropertiesList'), array('PropertiesList', { kind: 'Container', typeName: 'DatabasePropertyMapping' }, []),
    num('DataSourceType', 2),
    container('Database', [exprProp('SQLStatementHandle', ''), exprProp('SQLStatement', ''), str('StepNameColumn', 'STEP_NAME')]),
    container('File', [
      str('Path', ''), str('DecimalPoint', '.'), bool('UseExpr', false), exprProp('FileExpr', ''), str('Format', 'Tab'),
      exprProp('StartMarkerExpr', '"Start Marker"'), exprProp('EndMarkerExpr', '"End Marker"'), str('Skip', ''),
      bool('MapColumnsUsingFirstRow', true), str('ColumnMapping', ''),
    ]),
    str('SequenceFile', ''), str('Sequence', ''), bool('ExpandToRelatedExecutions', false), bool('UseCurrentSequence', true),
    bool('UseCurrentFile', true), bool('ImportAll', true), num('StartMarkerMissingAction', 1),
  ],
});

export const PROPERTY_LOADER_TYPES = [PROPERTY_LOADER, LEGACY_PROPERTY_LOADER];
register(...PROPERTY_LOADER_TYPES);
