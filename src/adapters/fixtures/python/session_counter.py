# Interpreter Session Management scenario (NI example, our own module): a module attribute that each session keeps.
import os

count = 0


def bump():
    global count
    count += 1
    return count


def pid():
    return os.getpid()
