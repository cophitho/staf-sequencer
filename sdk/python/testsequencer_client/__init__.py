"""Python client for the Test Sequencer engine API (gRPC testsequencer.v1).

Needs the ``grpcio`` and ``protobuf`` packages (``pip install grpcio protobuf``). Message classes are built at
import time from ``testsequencer_v1.desc``, a FileDescriptorSet of ``proto/testsequencer.v1.proto``, so protoc is
not required. If ``grpcio-tools`` is installed you may generate classic stubs instead with ``generate_stubs.sh``.

    from testsequencer_client import TestSequencerClient
    c = TestSequencerClient("127.0.0.1:50411")
    c.login("operator", "secret")
    f = c.open_file("/line1/Power.seq")
    eid = c.start(f.file_id, entry_point="Test UUTs")
    for m in c.subscribe():
        w = m.execution.waiting if m.HasField("execution") else None
        ...
"""
from __future__ import annotations

import os
from typing import Iterator, Optional

try:
    import grpc  # type: ignore
    from google.protobuf import descriptor_pb2, descriptor_pool, message_factory  # type: ignore
except ImportError as e:  # pragma: no cover - depends on the environment
    raise ImportError("testsequencer_client needs grpcio and protobuf: pip install grpcio protobuf") from e

__all__ = ["TestSequencerClient", "messages", "API_VERSION"]
API_VERSION = "testsequencer.v1"
_PKG = "testsequencer.v1"


def _load_messages():
    with open(os.path.join(os.path.dirname(__file__), "testsequencer_v1.desc"), "rb") as f:
        fds = descriptor_pb2.FileDescriptorSet.FromString(f.read())
    pool = descriptor_pool.DescriptorPool()
    for fd in fds.file:
        pool.Add(fd)
    file = pool.FindFileByName(fds.file[0].name)
    classes = {}
    for name, desc in file.message_types_by_name.items():
        if hasattr(message_factory, "GetMessageClass"):
            classes[name] = message_factory.GetMessageClass(desc)
        else:  # protobuf < 4.21
            classes[name] = message_factory.MessageFactory(pool).GetPrototype(desc)
    return file, classes


_FILE, _CLASSES = _load_messages()


class _Messages:
    """Message classes by proto name, e.g. ``messages.StartRequest(file_id=...)``."""

    def __getattr__(self, name: str):
        try:
            return _CLASSES[name]
        except KeyError:
            raise AttributeError(name) from None


messages = _Messages()


class TestSequencerClient:
    """Typed calls over a grpc channel. ``login`` keeps the session token for later calls."""

    def __init__(self, address: str = "127.0.0.1:50411", credentials: Optional["grpc.ChannelCredentials"] = None):
        # Local stations listen on plain text 127.0.0.1; remote ones need
        # grpc.ssl_channel_credentials(root_certificates, private_key, certificate_chain) (mutual TLS).
        self._channel = grpc.secure_channel(address, credentials) if credentials else grpc.insecure_channel(address)
        self._token = ""
        self._calls = {}
        for svc in _FILE.services_by_name.values():
            for m in svc.methods:
                path = f"/{_PKG}.{svc.name}/{m.name}"
                req, resp = _CLASSES[m.input_type.name], _CLASSES[m.output_type.name]
                factory = self._channel.unary_stream if m.server_streaming else self._channel.unary_unary
                self._calls[(svc.name, m.name)] = factory(path, request_serializer=req.SerializeToString, response_deserializer=resp.FromString)

    def _md(self):
        return (("authorization", f"Bearer {self._token}"),) if self._token else ()

    def call(self, service: str, method: str, request=None, **fields):
        """Any rpc by name: ``call("Executions", "Break", execution_id=eid)``."""
        fn = self._calls[(service, method)]
        if request is None:
            in_name = _FILE.services_by_name[service].methods_by_name[method].input_type.name
            request = _CLASSES[in_name](**fields)
        return fn(request, metadata=self._md())

    def close(self) -> None:
        self._channel.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    # Users
    def login(self, login_name: str, password: str):
        r = self.call("Users", "Login", login_name=login_name, password=password)
        if not r.ok:
            raise PermissionError(r.error or "Login failed.")
        self._token = r.session_token
        return r.user

    def logout(self) -> None:
        self.call("Users", "Logout")
        self._token = ""

    def has_privilege(self, privilege: str) -> bool:
        return self.call("Users", "HasPrivilege", privilege=privilege).granted

    # Engine, files, executions
    def get_info(self):
        return self.call("Engine", "GetInfo")

    def open_file(self, path: str):
        return self.call("SequenceFiles", "Open", path=path)

    def start(self, file_id: str, entry_point: str = "Test UUTs", sequence: str = "") -> str:
        return self.call("Executions", "Start", file_id=file_id, entry_point=entry_point, sequence=sequence).execution_id

    def answer(self, dialog_id: str, value: str = "", stop: bool = False) -> None:
        """Answers a prompt. For the serial-number prompt, ``stop=True`` ends Test UUTs."""
        self.call("Executions", "Answer", dialog_id=dialog_id, value=value, stop=stop)

    def terminate(self, execution_id: str) -> None:
        self.call("Executions", "Terminate", execution_id=execution_id)

    def get_execution(self, execution_id: str):
        return self.call("Executions", "Get", execution_id=execution_id)

    def get_results(self, execution_id: str):
        return self.call("Reports", "GetResults", execution_id=execution_id)

    def get_report(self, execution_id: str, fmt: str = "text") -> str:
        return self.call("Reports", "GetReport", execution_id=execution_id, format=fmt).content

    def subscribe(self, since_seq: Optional[int] = None) -> Iterator:
        """UI messages in seq order; with ``since_seq`` kept messages after it are replayed first."""
        return self.call("UIMessages", "Subscribe", since_seq=since_seq or 0, replay=since_seq is not None)
