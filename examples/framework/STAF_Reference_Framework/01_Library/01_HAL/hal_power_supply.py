"""STAF Reference HAL — Programmable Power Supply driver (SIM:: or SCPI)."""

class HalPowerSupply:
    def __init__(self, resource: str = "SIM::PSU") -> None:
        self.resource = resource
        self.voltage = 0.0
        self.current_limit = 1.0
        self.output_enabled = False

    def set_output(self, voltage: float, current_limit: float = 1.0, enable: bool = True) -> str:
        """Set DC output voltage, compliance current, and enable state."""
        self.voltage = float(voltage)
        self.current_limit = float(current_limit)
        self.output_enabled = bool(enable)
        return f"{self.resource}: {self.voltage}V / {self.current_limit}A ON={self.output_enabled}"

    def power_off(self) -> str:
        """Safely disable PSU output."""
        self.output_enabled = False
        return f"{self.resource}: OFF"
