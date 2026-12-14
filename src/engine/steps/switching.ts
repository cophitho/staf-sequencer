// The Switch step behaviour and the step Switching property (Task 22). The station's SwitchingProvider is
// the ExprEnv.switching object (SwitchConnect, SwitchDisconnect, SwitchDisconnectAll, SwitchFindRoute) and
// also what the executor uses for the Switching panel of any step (switching-tab-step-properties-dialog-box:
// routes connected before the step and disconnected per their lifetime).
import type { StepDoc, StationDoc } from '../../shared/model/doc';
import type { StepBehavior, StepExec } from '../contracts';
import { Switch } from '../instruments/classes';
import { sessionManagerFor } from '../instruments/session-manager';
import { SwitchingProvider, routeDefs } from '../instruments/switching';
import { SWITCH_ACTION, SWITCH_EXEC_OP, SWITCH_IVI_OP, SWITCH_MODE } from '../../shared/steps/builtins/switching';
import { withInstrument } from './instruments';
import { StepRuntimeError, evalStr, onScopeExit, stepBool, stepNum, stepStr, store } from './util';

const providers = new WeakMap<object, SwitchingProvider>();

/** The station's switching provider; the engine passes it as ExprEnv.switching (EngineOptions.switching). */
export function switchingFor(station: StationDoc): SwitchingProvider {
  let p = providers.get(station);
  if (!p) {
    p = new SwitchingProvider(sessionManagerFor(station), () => routeDefs(station.options), 'switching');
    providers.set(station, p);
  }
  return p;
}

type StepSwitching = NonNullable<StepDoc['settings']['switching']>;

/**
 * Runs a step's Switching settings around the step: connects (or disconnects) the routes now and returns
 * the disposer to call when the step finishes. Step lifetime disconnects in the disposer; sequence and
 * execution lifetimes disconnect when that scope ends; manual lifetime leaves the routes connected.
 * Executor hook: call before action 8's position and await the disposer at action 28.
 */
export async function runStepSwitching(sx: StepExec, settings: StepSwitching | undefined = sx.step.settings.switching,
  provider: SwitchingProvider = switchingFor(sx.services.station)): Promise<() => Promise<void>> {
  const none = async () => {};
  if (!settings || !settings.routes.length) return none;
  const routes = settings.routes.map((r) => r.trim()).filter(Boolean);
  if (settings.operation === 'disconnect') {
    for (const r of routes) provider.disconnect(r);
    await provider.settle();
    return none;
  }
  for (const r of routes) provider.connect(r);
  await provider.settle();
  const disconnect = async () => { for (const r of [...routes].reverse()) provider.disconnect(r); await provider.settle(); };
  if (settings.operation === 'connectDisconnect' || settings.lifetime === 'step') return disconnect;
  if (settings.lifetime === 'sequence' || settings.lifetime === 'execution') onScopeExit(sx, settings.lifetime, disconnect);
  return none;
}

const routesOf = (s: string) => s.split(/[;\n]+/).map((r) => r.trim()).filter(Boolean);

const switchStep: StepBehavior = {
  type: 'NI_IviSwitch',
  async run(sx) {
    if (stepNum(sx, 'InstrOperation', SWITCH_MODE.IviSwitching) === SWITCH_MODE.SwitchExecutive) return switchExecutive(sx);
    const op = stepNum(sx, 'IviOperation', SWITCH_IVI_OP.ConnectDisconnect);
    await withInstrument(sx, async (io, h) => {
      const sw = new Switch(io);
      switch (op) {
        case SWITCH_IVI_OP.ConnectDisconnect: {
          const action = stepNum(sx, 'ConnectDisconnect.Action', SWITCH_ACTION.Connect);
          if (action === SWITCH_ACTION.DisconnectAll) return sw.disconnectAll();
          const src = evalStr(sx, stepStr(sx, 'ConnectDisconnect.Source') || '""');
          const dst = evalStr(sx, stepStr(sx, 'ConnectDisconnect.Destination') || '""');
          // A defined route between the two channel names gives the relays; otherwise both name channels.
          const provider = switchingFor(sx.services.station);
          const route = dst ? provider.findRoute(src, dst) : '';
          const channels = route ? routeDefs(sx.services.station.options).get(route.toLowerCase())!.channels : [src, dst].filter(Boolean).join(',');
          if (!channels) throw new StepRuntimeError('Connect/Disconnect needs a Source channel.');
          return action === SWITCH_ACTION.Connect ? sw.connect(channels) : sw.disconnect(channels);
        }
        case SWITCH_IVI_OP.ConfigureScan: return sw.configureScan(evalStr(sx, stepStr(sx, 'ScanningConfig.ScanList') || '""'));
        case SWITCH_IVI_OP.StartScan: return sw.initiateScan();
        case SWITCH_IVI_OP.AbortScan: return sw.abortScan();
        case SWITCH_IVI_OP.SendSoftwareTrigger: return sw.softwareTrigger();
        case SWITCH_IVI_OP.Wait: return sw.waitForDebounce();
        case SWITCH_IVI_OP.ConfigureSwitch: {
          // SCPI switches have no configuration/source channel roles; record what was asked and go on.
          sx.services.output(`${h.name}: Configure Switch has no SCPI equivalent; channel roles are not set.`, 'warning');
          return;
        }
        case SWITCH_IVI_OP.GetInformation: {
          const state = (await io.query('ROUT:CLOS:STAT?')).trim();
          const d = stepStr(sx, 'GetInfo.Destination');
          if (d) store(sx, d, state);
          return;
        }
        default: throw new StepRuntimeError(`Unknown Switch operation ${op}.`);
      }
    });
  },
};

/** Switch Executive mode: named routes through the station's switching provider. */
async function switchExecutive(sx: StepExec): Promise<void> {
  const p = switchingFor(sx.services.station);
  const op = stepNum(sx, 'SwitchExecutive.Operation', SWITCH_EXEC_OP.Connect);
  const connect = routesOf(evalStr(sx, stepStr(sx, 'SwitchExecutive.RoutesToConnect') || '""'));
  const disconnect = routesOf(evalStr(sx, stepStr(sx, 'SwitchExecutive.RoutesToDisconnect') || '""'));
  const debounce = stepBool(sx, 'SwitchExecutive.WaitForDebounce', true);
  switch (op) {
    case SWITCH_EXEC_OP.Connect: for (const r of connect) p.connect(r, undefined, { waitForDebounce: debounce }); break;
    case SWITCH_EXEC_OP.Disconnect: for (const r of disconnect) p.disconnect(r); break;
    case SWITCH_EXEC_OP.DisconnectAll: p.disconnectAll(); break;
    case SWITCH_EXEC_OP.ConnectDisconnect:
      for (const r of disconnect) p.disconnect(r);
      for (const r of connect) p.connect(r, undefined, { waitForDebounce: debounce });
      break;
    case SWITCH_EXEC_OP.Wait: break;
    case SWITCH_EXEC_OP.GetInformation: {
      const d = stepStr(sx, 'GetInfo.Destination');
      if (d) store(sx, d, p.connectedRoutes().join(';'));
      break;
    }
    default: throw new StepRuntimeError(`Unknown Switch Executive operation ${op}.`);
  }
  await p.settle();
}

export const switchingBehaviors: StepBehavior[] = [switchStep];
