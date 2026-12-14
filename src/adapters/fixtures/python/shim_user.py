# A code module that uses the TestStand API through the sequence context (Task 39).
def set_locals(seq_context, gain):
    po = seq_context.AsPropertyObject()
    v = po.GetValNumber("Locals.Input", 0)
    po.SetValNumber("Locals.Output", 0, v * gain)
    seq_context.SetValString("Locals.Label", 0, "gain %d" % gain)
    seq_context.SetValBoolean("Locals.Created", 1, True)
    return po.Exists("Locals.Output", 0) and not po.Exists("Locals.Nope", 0)
