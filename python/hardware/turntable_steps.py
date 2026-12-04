"""The turntable's position, counted in the motor steps sent since home.

Counting whole steps keeps the position exact: a full turn is exactly 0°, whatever the
frame count, and every move is counted, manual ones included. Steps per turn are passed
in when needed, so a DAQ whose settings are replaced keeps using the current value.
"""


class StepCount:
    """Signed count of the motor steps sent since the turntable was last at home."""

    def __init__(self) -> None:
        self.steps = 0

    def add(self, num_steps: int, direction: int) -> None:
        """Record steps sent (direction 1 = clockwise, -1 = counter-clockwise)."""
        self.steps += num_steps * direction

    def reset(self) -> None:
        """The turntable is at home."""
        self.steps = 0

    def degrees(self, steps_per_revolution: int) -> float:
        """The angle of the steps sent, from 0 up to (not including) 360."""
        off_home = self.steps % steps_per_revolution
        return off_home * 360.0 / steps_per_revolution

    def way_home(self, steps_per_revolution: int) -> tuple[int, int]:
        """The steps and direction back to home, the shorter way round."""
        off_home = self.steps % steps_per_revolution
        if off_home > steps_per_revolution // 2:
            return steps_per_revolution - off_home, 1
        return off_home, -1
