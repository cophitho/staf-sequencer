// Rebuilds testsequencer_client/testsequencer_v1.desc (a FileDescriptorSet) from the shared proto, so the
// Python client needs no protoc. Run from the app folder: node sdk/python/build_descriptor.cjs
const fs = require('fs');
const path = require('path');
const protobuf = require('protobufjs');
const descriptor = require('protobufjs/ext/descriptor');
const app = path.resolve(__dirname, '..', '..');
const root = protobuf.loadSync(path.join(app, 'proto', 'testsequencer.v1.proto'));
const buf = descriptor.FileDescriptorSet.encode(root.toDescriptor('proto3')).finish();
fs.writeFileSync(path.join(__dirname, 'testsequencer_client', 'testsequencer_v1.desc'), buf);
console.log(`wrote ${buf.length} bytes`);
