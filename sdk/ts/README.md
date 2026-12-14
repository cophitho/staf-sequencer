# @testsequencer/client

TypeScript client for the Test Sequencer engine API (`proto/testsequencer.v1.proto`).

```ts
import { TestSequencerClient } from '@testsequencer/client';
const c = new TestSequencerClient('127.0.0.1:50411');
await c.login('operator', 'secret');
const file = await c.openFile('/stations/line1/PowerSupply.seq');
c.subscribe((m) => {
  const w = m.execution?.waiting;
  if (w?.kind === 'uutInfo') void c.answer(w.dialogId, nextSerial());
  const uut = m.eventType === 'uutDone' ? m.execution?.uuts.at(-1) : undefined;
  if (uut) console.log(uut.serialNumber, uut.status);
});
await c.start({ fileId: file.fileId, entryPoint: 'Test UUTs' });
```

Build: `npm run build` (copies the proto next to `dist/`). Remote stations require mutual TLS:
`new TestSequencerClient('station7:50412', { credentials: grpc.credentials.createSsl(ca, clientKey, clientCert) })`.
