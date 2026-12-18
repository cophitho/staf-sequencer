# Privacy

STAF Sequencer runs on your computer. Without signing in to the AI Agent, the only thing it sends is the update check below.

## What stays on your machine

- Sequence files, reports, results, databases, station settings and users. They live where you put them.
- **No telemetry.** The open source build has no analytics key, so it sends no usage events.
- The gRPC API listens on `127.0.0.1:50411` only. A remote listener is off until you turn it on in
  `api.json`, and it always uses mutual TLS.
- **Update check:** installed builds ask GitHub for the latest STAF Sequencer release 15 seconds after start
  and every 6 hours. GitHub sees your IP address; nothing else is sent. Set `SQ_NO_UPDATE=1` to turn the
  automatic check off. Help > Check for Updates still works.
- Network calls you configure yourself: remote sequence calls, database connections, FTP Files steps, git.

## The AI Agent (optional, TestFlow account)

The agent pane works only after you sign in with a [TestFlow](https://testflowinc.com) account.

- **What it sends:** your request, plus what the agent reads to answer it: the open sequence file's steps,
  variables, settings, and run results. These go to TestFlow's AI gateway (Google Cloud, `us-central1`), which
  passes them to Claude, Anthropic's model, to produce the answer.
- **What it does not send:** files it was not asked to read, your other folders, your passwords.
- **Sign-in:** only a refresh token is stored, encrypted with your operating system's keychain (Electron
  `safeStorage`). Your password is never stored.
- **Audit log:** every agent action is written to a local log in the app's data folder, so you can see what it did.
- **Usage limits** are counted per account on TestFlow's side.

TestFlow's own policy covers the account and the gateway: [testflowinc.com/legal/privacy](https://testflowinc.com/legal/privacy).

Questions about this fork: open an issue on the fork repository. Questions about the TestFlow account/gateway: TestFlow's policy above.


Free code signing provided by SignPath.io, certificate by SignPath Foundation.

