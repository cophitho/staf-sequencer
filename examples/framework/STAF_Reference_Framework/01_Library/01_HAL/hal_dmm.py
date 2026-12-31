"""STAF Reference HAL — Digital Multimeter driver (SIM:: or SCPI)."""

class HalDmm:
    def __init__(self, resource: str = "SIM::DMM") -> None:
        self.resource = resource

    def measure_dc_voltage(self) -> float:
        """Measure DC voltage (returns simulated 5.0 V on SIM::DMM)."""
        return 5.0
