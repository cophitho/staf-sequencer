// The UI kit (Task 55): web components customers use to build operator interfaces. Load the tokens with
// `import '.../uikit/theme/station.css'`, set <html data-theme="station-dark|station-light">, call
// defineUiKit(), then feed the elements plain JSON from window.sq.station or the gRPC API.
//   <sq-sequence-view>  .steps, .showStatus, .currentStepId, .paused    event sq-select {stepId}
//   <sq-execution-view> .execution (ExecutionView)
//   <sq-report-view>    .execution (ExecutionView)
//   <sq-status-bar>     .status (StationStatus), .engine
//   <sq-login open>     .loginNames, .defaultUser, .error               events sq-login {loginName, password}, sq-cancel
// Every element takes .strings (a ResStr category such as TSQ_OI) for its labels.
import { SqExecutionView } from './execution-view';
import { SqKpiBar } from './kpi-bar';
import { SqLogin } from './login';
import { SqProgressBar } from './progress-bar';
import { SqReportView } from './report-view';
import { SqSequenceView } from './sequence-view';
import { SqStatusBar } from './status-bar';

export { SqExecutionView, SqKpiBar, SqLogin, SqProgressBar, SqReportView, SqSequenceView, SqStatusBar };
export { icon, statusClass } from './base';

export function defineUiKit(): void {
  const defs: [string, CustomElementConstructor][] = [
    ['sq-sequence-view', SqSequenceView], ['sq-execution-view', SqExecutionView], ['sq-report-view', SqReportView],
    ['sq-status-bar', SqStatusBar], ['sq-login', SqLogin], ['sq-progress-bar', SqProgressBar], ['sq-kpi-bar', SqKpiBar],
  ];
  for (const [name, ctor] of defs) if (!customElements.get(name)) customElements.define(name, ctor);
}
