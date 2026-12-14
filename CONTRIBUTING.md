# Contributing to Test Sequencer

Thanks for helping. Test Sequencer is built by the [TestFlow](https://testflowinc.com) team,
and contributions from test engineers are what make it useful.

## Before you start

- Open an issue for anything larger than a small fix, so we can agree on the approach.
- Node.js 24. Run `npm ci` once.

## Checks

Run these before you open a pull request:

```bash
npm run typecheck
```

```bash
npm test
```

UI changes: run the matching end-to-end spec in `e2e/` and attach a screenshot.

## Rules

- **Clean room.** Never copy code, artwork, icons or documentation text from National
  Instruments products. Behaviour may follow NI's public documentation; cite the page in a
  comment. Do not use the TestStand name in UI text except in a compatibility statement.
- **One edit path.** Every document change goes through a `SeqEditOp` (`src/shared/ops`).
- **Provenance.** Reports, the UI and the agent read values only from the engine's result
  records. Never display a value that did not come from a run.
- **Lossless files.** A file read and saved without changes must keep every element it had.

## Commit messages

`[area] brief description`, for example `[engine] honour step time limits`.
