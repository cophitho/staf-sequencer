// Switching functions (NI "Switching Expression Functions"). They route to env.switching, which Task 22
// implements. NI's optional parameters travel in the `opts` object.
import type { SwitchOptions } from '../contracts';
import { bool, int, str, type FnDef } from './types';

export const SWITCHING_FUNCTIONS: FnDef[] = [
  {
    name: 'SwitchConnect', group: 'Switching', min: 2, max: 5,
    sig: 'SwitchConnect(String device, String connectRoutes, Number multiConnectMode = 1, Number lifetime = 4, Boolean waitForDebounce = True)',
    notes: 'Connects routes on a virtual switch device. Returns 0.',
    impl: (a, fx) => {
      const sw = fx.hook('switching');
      const opts: SwitchOptions = {
        device: str(fx, a, 0), multiConnectMode: int(fx, a, 2, 1), lifetime: int(fx, a, 3, 4), waitForDebounce: bool(fx, a, 4, true),
      };
      sw.connect(str(fx, a, 1), 'connect', opts);
      return 0;
    },
  },
  {
    name: 'SwitchConnectDisconnect', group: 'Switching', min: 3, max: 7,
    sig: 'SwitchConnectDisconnect(String device, String connectRoutes, String disconnectRoutes, Number multiConnectMode = 1, Number operationOrder = 1, Number lifetime = 4, Boolean waitForDebounce = True)',
    notes: 'Disconnects then connects (operationOrder 1, default) or connects then disconnects (2). Returns 0.',
    impl: (a, fx) => {
      const sw = fx.hook('switching');
      const opts: SwitchOptions = {
        device: str(fx, a, 0), multiConnectMode: int(fx, a, 3, 1), operationOrder: int(fx, a, 4, 1),
        lifetime: int(fx, a, 5, 4), waitForDebounce: bool(fx, a, 6, true),
      };
      const connect = str(fx, a, 1);
      const disconnect = str(fx, a, 2);
      if (opts.operationOrder === 2) {
        if (connect) sw.connect(connect, 'connect', opts);
        if (disconnect) sw.disconnect(disconnect, opts);
      } else {
        if (disconnect) sw.disconnect(disconnect, opts);
        if (connect) sw.connect(connect, 'connect', opts);
      }
      return 0;
    },
  },
  {
    name: 'SwitchDisconnect', group: 'Switching', min: 2, max: 3,
    sig: 'SwitchDisconnect(String device, String disconnectRoutes, Boolean waitForDebounce = True)',
    notes: 'Disconnects routes. Returns 0.',
    impl: (a, fx) => {
      fx.hook('switching').disconnect(str(fx, a, 1), { device: str(fx, a, 0), waitForDebounce: bool(fx, a, 2, true) });
      return 0;
    },
  },
  {
    name: 'SwitchDisconnectAll', group: 'Switching', min: 1, max: 2,
    sig: 'SwitchDisconnectAll(String device, Boolean waitForDebounce = True)',
    notes: 'Disconnects every route on the device, whatever its reference count. Returns 0.',
    impl: (a, fx) => {
      fx.hook('switching').disconnectAll({ device: str(fx, a, 0), waitForDebounce: bool(fx, a, 1, true) });
      return 0;
    },
  },
  {
    name: 'SwitchFindRoute', group: 'Switching', min: 3, max: 5, out: [4],
    sig: 'String SwitchFindRoute(String device, String channel1, String channel2, Boolean raiseError = True, [Out] [Number capability])',
    notes: 'Route string between two channels. capability is 1 (path available) when a route comes back, else 3. With raiseError, no route is an error.',
    impl: (a, fx) => {
      const route = fx.hook('switching').findRoute(str(fx, a, 1), str(fx, a, 2), { device: str(fx, a, 0) });
      const raise = bool(fx, a, 3, true);
      a[4]?.set(route ? 1 : 3);
      if (!route && raise) throw new Error(`SwitchFindRoute(): no route between ${str(fx, a, 1)} and ${str(fx, a, 2)}.`);
      return route ?? '';
    },
  },
];
