// Root of the Sequence Editor window (Tasks 3 and 40): menu bar, toolbar, docking area with side tabs,
// status bar, and the overlay host. Panels come from the registry (panels/index.ts).
import { useEffect } from 'react';
import 'dockview/dist/styles/dockview.css';
import './shell/shell.css';
import './panels/index';
import { installKeyboard, installNativeMenuSync, installUserStatus, registerPaneCommands, registerShellCommands } from './shell/builtins';
import { DockHost } from './shell/DockHost';
import { MenuBar } from './shell/MenuBar';
import { OverlayHost } from './shell/overlays';
import { Flyout, IconStrip, SideTabs } from './shell/SideTabs';
import { StatusBar } from './shell/StatusBar';
import { loadShellSettings, useShell } from './shell/store';
import { Toolbar } from './shell/Toolbar';

export function windowTitle(running: boolean): string {
  return `Test Sequencer - Sequence Editor [${running ? 'Running...' : 'Edit'}]`;
}

export function App() {
  const ready = useShell((s) => s.ready);
  const rendererMenu = useShell((s) => s.rendererMenu);
  const running = useShell((s) => s.running);
  const theme = useShell((s) => s.settings['theme']);

  useEffect(() => {
    if (!window.sq) return;
    let cleanups: (() => void)[] = [];
    void loadShellSettings().then(() => {
      registerShellCommands();
      registerPaneCommands();
      installUserStatus();
      const st = useShell.getState();
      cleanups = st.rendererMenu ? [installKeyboard()] : [installNativeMenuSync()];
      // Login On Start (users lane) once the layout is up; a no-op unless Station Options turn it on.
      void import('./users').then((m) => m.maybeLoginOnStart?.()).catch(() => undefined);
    });
    return () => cleanups.forEach((c) => c());
  }, []);
  useEffect(() => { document.title = windowTitle(running); }, [running]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme === 'classic' ? 'classic' : 'dark'; // graphite dark is the editor default
  }, [theme]);

  if (!ready) return <div className="sq-app" />;
  return (
    <div className="sq-app" data-testid="sq-app">
      {rendererMenu ? <MenuBar /> : null}
      <Toolbar />
      <div className="sq-main">
        <IconStrip />
        <div className="sq-dock-wrap">
          <DockHost />
          <Flyout />
        </div>
        <SideTabs side="right" />
      </div>
      <SideTabs side="bottom" />
      <StatusBar />
      <OverlayHost />
    </div>
  );
}
