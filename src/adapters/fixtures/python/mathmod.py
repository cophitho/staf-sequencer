# Fixture for the Python adapter tests (ours).
import os
import sys
import time

counter = 0


def add(a, b):
    return a + b


def hang():
    while True:
        time.sleep(0.05)


def die():
    os._exit(3)


def boom():
    raise ValueError("bad value 42")


def describe(d):
    return {"sum": d["x"] + d["y"], "names": sorted(d.keys())}


def double_all(xs):
    return [x * 2 for x in xs]


def append_in_place(xs):
    xs.append(99)


def pid():
    return os.getpid()


def prefix():
    return sys.prefix


def make_tuple():
    return (1, "two", True)


def big():
    return 2 ** 62 + 1


def noisy():
    print("this goes to stderr, not the protocol")
    return "ok"


def kind_of(v):
    return type(v).__name__


class Meter(object):
    model = "DMM-1"

    def __init__(self, serial):
        self.serial = serial
        self.reads = 0

    def read(self):
        self.reads += 1
        return 1.5 * self.reads

    @staticmethod
    def unit():
        return "V"
