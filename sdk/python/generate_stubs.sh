#!/bin/sh
# Optional: classic generated stubs, only if grpcio-tools is installed (pip install grpcio-tools).
# The package itself does not need them.
set -e
here=$(cd "$(dirname "$0")" && pwd)
python3 -m grpc_tools.protoc -I "$here/../../proto" --python_out="$here/generated" --grpc_python_out="$here/generated" testsequencer.v1.proto
