"""teststand_shim: the sequence context as Python code modules see it in Test Sequencer (Task 39).

GATED: off unless the engine runs with SQ_ENABLE_API_SHIM=1 (plan Task 39, legal read first).
Every call goes back to the engine over the Python host's stdio; nothing here talks to a network.
Names follow the TestStand API that customer modules already call (plan D5): GetValNumber, SetValNumber,
GetValString, SetValString, GetValBoolean, SetValBoolean, Exists, Evaluate, AsPropertyObject.
"""

PropOption_NoOptions = 0x0
PropOption_InsertIfMissing = 0x1


class PropertyObject(object):
    """A property in the step's context, addressed by lookup string relative to `root`."""

    def __init__(self, rpc, root=""):
        self._rpc = rpc
        self._root = root

    def _path(self, lookup):
        lookup = lookup or ""
        if not self._root:
            return lookup
        if not lookup:
            return self._root
        return self._root + ("" if lookup.startswith("[") else ".") + lookup

    def GetValNumber(self, lookupString, options=0):
        return self._rpc("GetValNumber", lookup=self._path(lookupString), options=options)

    def SetValNumber(self, lookupString, options, newValue):
        self._rpc("SetValNumber", lookup=self._path(lookupString), options=options, value=float(newValue)
                  if not isinstance(newValue, int) else newValue)

    def GetValString(self, lookupString, options=0):
        return self._rpc("GetValString", lookup=self._path(lookupString), options=options)

    def SetValString(self, lookupString, options, newValue):
        self._rpc("SetValString", lookup=self._path(lookupString), options=options, value=str(newValue))

    def GetValBoolean(self, lookupString, options=0):
        return self._rpc("GetValBoolean", lookup=self._path(lookupString), options=options)

    def SetValBoolean(self, lookupString, options, newValue):
        self._rpc("SetValBoolean", lookup=self._path(lookupString), options=options, value=bool(newValue))

    def GetValVariant(self, lookupString, options=0):
        return self._rpc("GetVal", lookup=self._path(lookupString), options=options)

    def SetValVariant(self, lookupString, options, newValue):
        self._rpc("SetVal", lookup=self._path(lookupString), options=options, value=newValue)

    def Exists(self, lookupString, options=0):
        return bool(self._rpc("Exists", lookup=self._path(lookupString), options=options))

    def GetPropertyObject(self, lookupString, options=0):
        if not self.Exists(lookupString, options):
            raise LookupError("Unknown variable or property name '%s'." % self._path(lookupString))
        return PropertyObject(self._rpc, self._path(lookupString))

    def Evaluate(self, expression, options=0):
        return self._rpc("Evaluate", expr=expression)


class SequenceContext(PropertyObject):
    """ThisContext. Also usable through AsPropertyObject(), as TestStand modules often do."""

    def __init__(self, rpc):
        PropertyObject.__init__(self, rpc, "")

    def AsPropertyObject(self):
        return PropertyObject(self._rpc, "")

    @property
    def Locals(self):
        return PropertyObject(self._rpc, "Locals")

    @property
    def Parameters(self):
        return PropertyObject(self._rpc, "Parameters")

    @property
    def FileGlobals(self):
        return PropertyObject(self._rpc, "FileGlobals")

    @property
    def StationGlobals(self):
        return PropertyObject(self._rpc, "StationGlobals")

    @property
    def Step(self):
        return PropertyObject(self._rpc, "Step")

    def OutputMessage(self, message):
        self._rpc("OutputMessage", expr=str(message))
