# testsequencer-client (Python)

Client for the Test Sequencer engine API (`proto/testsequencer.v1.proto`).

- Runtime needs `grpcio` and `protobuf`. Message classes are built from `testsequencer_v1.desc`, so protoc is
  not needed. Rebuild the descriptor after a proto change: `node sdk/python/build_descriptor.cjs`.
- With `grpcio-tools` installed, `generate_stubs.sh` writes classic `_pb2` stubs to `generated/` instead.
- `example_oi.py` is a console operator interface on this client.

Status: syntax-checked here (py_compile). grpcio and protobuf were not installed on the build machine, so
the Python client has not been run against a live station yet. The TypeScript and .NET clients have.
