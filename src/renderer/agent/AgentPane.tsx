// The AI Agent pane (Task 63): the add-on's ui/index.html + app.js as a React pane in the right dock. Same DOM
// classes and behaviour: sign-in, the meter pill, the context pills, the chat with confirm cards and the change card
// (Keep / Undo all). Styles are scoped under .tf-agent and use theme tokens only.
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useCurrent } from '../store/docs';
import { editSymbol, toolLabel } from './labels';
import { Markdown } from './markdown';
import { addError, addUser, clearLog, patch, refreshMeter, setBusy, startAgent, useAgent, type Entry } from './store';
import mark24 from './mark-24.png';
import mark48 from './mark-48.png';
import mark128 from './mark-128.png';
import './agent.css';

export const PLACEHOLDER = 'Ask, build or change something in this sequence';

function SignIn({ env }: { env: string }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusyLocal] = useState(false);
  const [mode, setMode] = useState<'choose' | 'signin'>('choose');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusyLocal(true);
    const r = await window.sq.agent.signIn(email, password);
    setBusyLocal(false);
    if (!r.ok) {
      setErr(r.message);
      return;
    }
    setPassword('');
    useAgent.setState({ signedIn: true });
    void refreshMeter();
  };
  const signUp = () => void window.sq.agent.signUp();
  return (
    <section className="signin">
      <img className="logo big" src={mark48} srcSet={`${mark48} 1x, ${mark128} 2x`} width={48} height={48} alt="" />
      <h1>AI Agent</h1>
      <p className="sub">Describe the test you want. The agent builds the steps, runs them and reads the results. Sign-in uses a TestFlow account; prompts go to TestFlow's gateway and Claude.</p>
      <div className="auth-choice" role="group" aria-label="TestFlow account">
        <button type="button" className={mode === 'signin' ? 'is-on' : ''} aria-pressed={mode === 'signin'} onClick={() => setMode('signin')}>Sign in</button>
        <button type="button" className="signup" onClick={signUp}>Sign up</button>
      </div>
      {mode === 'signin' && (
      <form className="signin-form" onSubmit={submit}>
        <label htmlFor="tf-agent-email">Work email</label>
        <input id="tf-agent-email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        <label htmlFor="tf-agent-password">Password</label>
        <input id="tf-agent-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <button type="submit" className="primary" disabled={busy}>Sign in</button>
        <p className="err" role="alert">{err}</p>
      </form>
      )}
      <p className="fine">New to TestFlow? Sign up opens app.testflowinc.com in your browser. {env}</p>
    </section>
  );
}

function Context() {
  const { docId, seq, info, selection } = useCurrent();
  const selected = seq && selection.stepIds.length
    ? [...seq.setup, ...seq.main, ...seq.cleanup].find((s) => s.id === selection.stepIds[0])
    : undefined;
  return (
    <div className="ctx">
      <span className="pill">
        <span className={`dot ${docId ? 'on' : 'off'}`} />
        {docId && info ? (
          <>
            <b>{info.name || 'Untitled'}</b>
            {` › ${seq?.name ?? 'MainSequence'}${info.dirty ? ' · unsaved' : ''}${info.locked ? ' · running' : ''}`}
          </>
        ) : (
          'No sequence file open'
        )}
      </span>
      {selected && (
        <span className="pill">
          {'selected '}
          <b>{selected.name}</b>
        </span>
      )}
    </div>
  );
}

function ConfirmCard({ e }: { e: Extract<Entry, { kind: 'confirm' }> }) {
  const [waiting, setWaiting] = useState(false);
  const decide = async (yes: boolean) => {
    setWaiting(true);
    await window.sq.agent.confirm(e.ask, yes);
    patch(e.id, { settled: yes ? 'Confirmed.' : 'Declined.' });
  };
  return (
    <div className="card confirm" data-ask={e.ask}>
      <div className="hd"><span>{e.title}</span></div>
      <div className="drow">{e.detail}</div>
      <div className="acts">
        {e.settled ? (
          <span className="fine">{e.settled}</span>
        ) : (
          <>
            <button className="btn ink" disabled={waiting} onClick={() => decide(true)}>{e.yes}</button>
            <button className="btn" disabled={waiting} onClick={() => decide(false)}>{e.no}</button>
          </>
        )}
      </div>
    </div>
  );
}

function ChangeCard({ e }: { e: Extract<Entry, { kind: 'change' }> }) {
  const keep = async () => {
    patch(e.id, { pending: true });
    const r = await window.sq.agent.keepChange();
    patch(e.id, { pending: false, settled: r.ok === false ? r.message : 'Kept. Save the file when you are ready.' });
  };
  const undo = async () => {
    patch(e.id, { pending: true, note: undefined });
    const r = await window.sq.agent.undoChange();
    if (r.ok === false) {
      patch(e.id, { pending: false, note: r.message });
      return;
    }
    patch(e.id, { pending: false, settled: 'Undone: the file is as it was before this change.' });
  };
  return (
    <div className="card" data-change={e.changeId}>
      <div className="hd">
        <span>Change to the open file</span>
        <span className="sp" />
        <small>{`${e.edits.length}${e.edits.length === 1 ? ' edit' : ' edits'} · unsaved`}</small>
      </div>
      {e.edits.map((line, i) => {
        const x = editSymbol(line);
        return (
          <div className="drow" key={i}>
            <span className={`sym ${x.cls}`}>{x.sym}</span>
            <span>{x.text}</span>
          </div>
        );
      })}
      <div className="acts">
        {e.settled ? (
          <span className="fine">{e.settled}</span>
        ) : (
          <>
            <button className="btn ink" disabled={e.pending} onClick={keep}>Keep</button>
            <button className="btn" disabled={e.pending} onClick={undo}>Undo all</button>
            <span className="fine">Nothing is saved until you save the file.</span>
            {e.note && <span className="fine">{e.note}</span>}
          </>
        )}
      </div>
    </div>
  );
}

function Row({ e }: { e: Entry }) {
  switch (e.kind) {
    case 'u': return <div className="u" data-parity="agentUserBubble">{e.text}</div>;
    case 'a': return <div className="a"><Markdown text={e.text} /></div>;
    case 'tool': return <div className="tool">{toolLabel(e.name, e.input)}</div>;
    case 'error': return <div className="error">{e.text}</div>;
    case 'fine': return <div className="fine">{e.text}</div>;
    case 'confirm': return <ConfirmCard e={e} />;
    case 'change': return <ChangeCard e={e} />;
  }
}

function Empty() {
  return (
    <div className="empty">
      <p>Ask about the sequence open in STAF Sequencer, or about building and running tests.</p>
      <p className="fine">For example: "What does this sequence test?", "Which steps have no limits?", "Add a step that measures the 3.3 V rail."</p>
    </div>
  );
}

function Chat() {
  const log = useAgent((s) => s.log);
  const busy = useAgent((s) => s.busy);
  const status = useAgent((s) => s.status);
  const [text, setText] = useState('');
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const n = logRef.current;
    if (n) n.scrollTop = n.scrollHeight;
  }, [log]);
  useEffect(() => inputRef.current?.focus(), []);
  const submit = async (ev?: FormEvent) => {
    ev?.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    addUser(t);
    setText('');
    setBusy(true);
    const r = await window.sq.agent.send(t);
    if (r && r.ok === false && r.message) {
      addError(r.message);
      setBusy(false);
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  };
  return (
    <section className="main">
      <Context />
      <div className="log" aria-live="polite" ref={logRef}>
        {log.length === 0 ? <Empty /> : log.map((e) => <Row key={e.id} e={e} />)}
      </div>
      <form className="composer" onSubmit={submit}>
        <textarea ref={inputRef} rows={2} placeholder={PLACEHOLDER} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} />
        <div className="bar">
          <span className="fine">{status}</span>
          <span className="sp" />
          {/* While the agent works the Send button becomes Stop, in the same place. */}
          {busy
            ? <button type="button" className="send" aria-label="Stop" title="Stop" data-parity="agentSend" onClick={() => void window.sq.agent.stop()}>■</button>
            : <button type="submit" className="send" aria-label="Send" data-parity="agentSend">↑</button>}
        </div>
      </form>
    </section>
  );
}

export function AgentPane() {
  useEffect(() => startAgent(), []);
  const hello = useAgent((s) => s.hello);
  const signedIn = useAgent((s) => s.signedIn);
  const meter = useAgent((s) => s.meter);
  const env = hello
    ? hello.config
      ? hello.config.source === 'dev' ? `Development build · staging (${hello.config.project})` : ''
      : 'The agent is not set up in this build of STAF Sequencer.'
    : '';
  const newChat = async () => {
    await window.sq.agent.newChat();
    setBusy(false);
    clearLog();
  };
  const signOut = async () => {
    await window.sq.agent.signOut();
    clearLog();
    useAgent.setState({ signedIn: false, meter: { label: 'AI –', cls: '' } });
  };
  return (
    <div className="tf-agent">
      <header className="top">
        <img className="logo" src={mark24} srcSet={`${mark24} 1x, ${mark48} 2x`} width={24} height={24} alt="" />
        <span className="name">AI Agent</span>
        <span className="sp" />
        <span className={`meter ${meter.cls}`.trim()} title="Your monthly TestFlow AI allowance, shared with TestFlow">{meter.label}</span>
        {signedIn && <button className="icon" title="New chat" aria-label="New chat" onClick={newChat}>+</button>}
        {signedIn && (
          <button className="icon" title="Sign out" aria-label="Sign out" onClick={signOut}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M6 3H3v10h3M10 5l3 3-3 3M13 8H6" /></svg>
          </button>
        )}
      </header>
      {hello === null ? null : signedIn ? <Chat /> : <SignIn env={env} />}
    </div>
  );
}
