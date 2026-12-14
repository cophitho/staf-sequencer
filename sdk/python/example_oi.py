"""Console operator interface on the public API: python example_oi.py <file.seq> SN1 SN2 ...

Runs Test UUTs, answers each serial-number prompt from the list, stops when it runs out, and prints each
UUT verdict as recorded in the UUT results.
"""
import os
import sys

from testsequencer_client import TestSequencerClient


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: example_oi.py <file.seq> [serial ...]", file=sys.stderr)
        return 2
    serials = list(sys.argv[2:])
    with TestSequencerClient(os.environ.get("SQ_API", "127.0.0.1:50411")) as c:
        user = c.login(os.environ.get("SQ_USER", "administrator"), os.environ.get("SQ_PASSWORD", ""))
        print(f"Logged in as {user.login_name}.")
        f = c.open_file(sys.argv[1])
        eid = c.start(f.file_id, "Test UUTs")
        answered, result = set(), ""
        for m in c.subscribe(since_seq=0):
            if m.kind != "executionChanged" or not m.HasField("execution") or m.execution.execution_id != eid:
                continue
            x = m.execution
            if x.HasField("waiting") and x.waiting.kind == "uutInfo" and x.waiting.dialog_id not in answered:
                answered.add(x.waiting.dialog_id)
                if serials:
                    c.answer(x.waiting.dialog_id, serials.pop(0))
                else:
                    c.answer(x.waiting.dialog_id, stop=True)
            if x.state == "Completed":
                result = x.result
                break
        uuts = c.get_results(eid).uuts
        for u in uuts:
            print(f"UUT {u.serial_number}: {u.status}")
        print(f"Execution {result}.")
        return 0 if all(u.status == "Passed" for u in uuts) else 1


if __name__ == "__main__":
    sys.exit(main())
