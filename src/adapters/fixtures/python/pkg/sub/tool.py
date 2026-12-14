from pkg import helpers


def name():
    return __name__ + "|" + helpers.tag()
