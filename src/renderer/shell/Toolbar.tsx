// The 37px toolbar (Task 40): our icons, in the order A5 lists, customizable and persisted.
import { COMMANDS, formatAccel } from '../../shared/commands';
import { useDocs } from '../store/docs';
import { cmdStatus, invoke } from './commandState';
import { Icon } from './icons';
import { showContextMenu } from './overlays';
import { useShell } from './store';
import { openCustomize } from './Customize';
import agentMark24 from '../agent/mark-24.png';
import agentMark48 from '../agent/mark-48.png';

export function Toolbar() {
  const toolbar = useShell((s) => s.toolbar);
  const platform = useShell((s) => s.platform);
  const locked = useShell((s) => s.lock.toolbars);
  // Re-render on any document or shell change so enabled states stay current.
  useDocs((s) => s);
  useShell((s) => s);
  return (
    <div className="sq-toolbar" role="toolbar" data-testid="sq-toolbar" data-parity="toolbar"
      onContextMenu={(e) => showContextMenu(e, [{ label: 'Customize...', disabled: locked ? 'Toolbars are locked.' : false, onClick: () => openCustomize('toolbar') }])}>
      {toolbar.map((id, i) => {
        if (id === '|') return <span key={`sep${i}`} className="sq-toolbar-sep" />;
        const def = COMMANDS[id];
        if (!def) return null;
        const st = cmdStatus(id);
        const accel = formatAccel(def.accel, platform);
        const tip = st.enabled ? `${def.tip ?? def.label.replace(/\.\.\.$/, '')}${accel ? ` (${accel})` : ''}` : `${def.tip ?? def.label.replace(/\.\.\.$/, '')}: ${st.reason}`;
        return (
          <button key={`${id}${i}`} type="button" className={st.checked ? 'sq-tool is-checked' : 'sq-tool'} data-testid={`sq-tool-${id}`}
            aria-disabled={!st.enabled} title={tip} onClick={() => invoke(id)}>
            <Icon name={def.icon ?? 'dot'} mono={!st.enabled} className={st.enabled ? undefined : 'is-disabled'} />
          </button>
        );
      })}
      <span className="sq-toolbar-fill" />
      <button type="button" className="sq-tool-agent" data-testid="sq-tool-agent" title="TestFlow Agent: build, run and change tests by asking"
        onClick={() => invoke('view.testflowAgent')}>
        <img src={agentMark24} srcSet={`${agentMark24} 1x, ${agentMark48} 2x`} width={16} height={16} alt="" />
        <span>TestFlow Agent</span>
      </button>
    </div>
  );
}
