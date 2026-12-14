// IVI Switch step type (Task 22), after NI docs: steps/switch-step.txt and its operation pages.
// Documented properties kept: LogicalName, InstrOperation, SettingsSource, IviOperation, ConnectDisconnect,
// ScanningConfig, Wait, Configure, GetInfo. Switch Executive mode works on named routes (the station's
// SwitchRoutes) instead of NI Switch Executive virtual devices. Subproperty names are ours.
import { register } from '../catalog';
import { bool, container, num, str } from '../../model/property';
import { defineStepType, exprProp } from './custom';

/** InstrOperation: which mode the step runs in. */
export const SWITCH_MODE = { IviSwitching: 0, SwitchExecutive: 1 } as const;
export const SWITCH_IVI_OP = { ConnectDisconnect: 0, ConfigureScan: 1, StartScan: 2, Wait: 3, ConfigureSwitch: 4, SendSoftwareTrigger: 5, AbortScan: 6, GetInformation: 7 } as const;
/** ConnectDisconnect.Action values, as the dialog lists them. */
export const SWITCH_ACTION = { Connect: 0, Disconnect: 1, DisconnectAll: 2 } as const;
/** Switch Executive mode operations. */
export const SWITCH_EXEC_OP = { Connect: 0, Disconnect: 1, DisconnectAll: 2, ConnectDisconnect: 3, Wait: 4, GetInformation: 5 } as const;

export const IVI_SWITCH = defineStepType({
  type: 'NI_IviSwitch', displayName: 'Switch', category: 'Switching', editTabs: ['Edit IVI Switch'],
  description: 'Connects and disconnects switch paths and named routes, scans channel lists, and waits for relays to settle.',
  props: () => [
    exprProp('LogicalName', '""'), num('InstrOperation', SWITCH_MODE.IviSwitching), str('SettingsSource', ''),
    num('IviOperation', SWITCH_IVI_OP.ConnectDisconnect),
    container('ConnectDisconnect', [num('Action', SWITCH_ACTION.Connect), exprProp('Source', '""'), exprProp('Destination', '""')]),
    container('ScanningConfig', [exprProp('ScanList', '""'), num('TriggerInput', 1), bool('Continuous', false)]),
    container('Wait', [num('MaxTimeMs', 5000)]),
    container('Configure', [exprProp('ConfigurationChannels', '""'), exprProp('SourceChannels', '""')]),
    container('SwitchExecutive', [
      num('Operation', SWITCH_EXEC_OP.Connect), exprProp('RoutesToConnect', '""'), exprProp('RoutesToDisconnect', '""'),
      num('MulticonnectMode', 0), bool('WaitForDebounce', true),
    ]),
    container('GetInfo', [exprProp('Destination', '')]),
  ],
});

register(IVI_SWITCH);
