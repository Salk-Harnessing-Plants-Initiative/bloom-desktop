"""The turntable's position is the angle of the motor steps actually sent (#543).

Runs against the real DAQ class, with the hardware write replaced, and against the mock DAQ.
"""

import numpy as np
import pytest

from python.hardware import daq_mock as daq_mock_module
from python.hardware.daq import DAQ
from python.hardware.daq_mock import MockDAQ
from python.hardware.daq_types import STEPS_PER_TURNTABLE_REV, DAQSettings
from python.hardware.turntable_steps import StepCount

STEP_DEGREES = 360.0 / STEPS_PER_TURNTABLE_REV


def make_daq(**settings):
    daq = DAQ(DAQSettings(**settings))
    daq.is_initialized = True
    daq.task = object()
    daq.pulses = []

    def record(data):
        step_channel = data[0]
        rising_edges = int(np.sum(step_channel[1:] & ~step_channel[:-1]))
        direction = 1 if data[1][0] else -1
        daq.pulses.append(rising_edges * direction)

    daq._write_and_execute = record
    return daq


def make_mock_daq(monkeypatch, **settings):
    monkeypatch.setattr(daq_mock_module.time, "sleep", lambda seconds: None)
    daq = MockDAQ(DAQSettings(**settings))
    daq.initialize()
    return daq


@pytest.fixture(params=["real", "mock"])
def any_daq(request, monkeypatch):
    if request.param == "real":
        return make_daq
    return lambda **settings: make_mock_daq(monkeypatch, **settings)


@pytest.mark.parametrize("num_frames", [72, 13, 19, 25, 7, 100])
def test_a_full_turn_reads_exactly_0(any_daq, num_frames):
    daq = any_daq(num_frames=num_frames)

    for _ in range(num_frames):
        daq.rotate(360.0 / num_frames)

    assert daq.get_position() == 0.0


def test_a_frame_reads_the_angle_of_the_steps_sent(any_daq):
    daq = any_daq()

    daq.rotate(5.0)

    # 5° is 396.82 steps; the motor is sent 397.
    assert daq.get_position() == pytest.approx(397 * STEP_DEGREES, abs=1e-9)
    assert daq.get_position() != 5.0


def test_a_manual_step_move_is_counted(any_daq):
    daq = any_daq()

    daq.step(1000, 1)

    assert daq.get_position() == pytest.approx(1000 * STEP_DEGREES, abs=1e-9)


def test_home_sends_back_exactly_the_manual_steps():
    daq = make_daq()
    daq.step(1000, 1)

    daq.home()

    assert daq.pulses == [1000, -1000]
    assert daq.get_position() == 0.0


def test_home_after_part_of_a_scan_sends_back_exactly_the_steps_sent():
    daq = make_daq()
    for _ in range(9):
        daq.rotate(5.0)
    sent = sum(daq.pulses)

    daq.home()

    assert daq.pulses[-1] == -sent
    assert sum(daq.pulses) == 0


@pytest.mark.parametrize("num_frames", [72, 13])
def test_home_after_a_full_turn_sends_nothing(num_frames):
    daq = make_daq(num_frames=num_frames)
    for _ in range(num_frames):
        daq.rotate(360.0 / num_frames)
    moves = len(daq.pulses)

    daq.home()

    assert len(daq.pulses) == moves


def test_home_past_half_a_turn_goes_forward_the_shorter_way():
    daq = make_daq()
    for _ in range(50):  # 250°
        daq.rotate(5.0)
    sent = sum(daq.pulses)

    daq.home()

    assert daq.pulses[-1] == STEPS_PER_TURNTABLE_REV - sent
    assert daq.get_position() == 0.0


def test_a_backward_step_is_counted_backward(any_daq):
    daq = any_daq()

    daq.step(1000, -1)

    assert daq.get_position() == pytest.approx(
        (STEPS_PER_TURNTABLE_REV - 1000) * STEP_DEGREES, abs=1e-9
    )


def test_a_backward_rotate_is_counted_backward(any_daq):
    daq = any_daq()

    daq.rotate(-5.0)

    assert daq.get_position() == pytest.approx(
        (STEPS_PER_TURNTABLE_REV - 397) * STEP_DEGREES, abs=1e-9
    )


def test_home_after_a_backward_step_goes_forward_by_the_same_steps():
    daq = make_daq()
    daq.step(1000, -1)

    daq.home()

    assert daq.pulses == [-1000, 1000]
    assert daq.get_position() == 0.0


def test_home_resets_the_position_on_both_daqs(any_daq):
    daq = any_daq()
    daq.step(1000, -1)

    daq.home()

    assert daq.get_position() == 0.0


def test_the_position_follows_new_settings_on_a_reused_daq(any_daq):
    # The manual DAQ commands reuse one DAQ and replace its settings (get_daq_instance).
    daq = any_daq(steps_per_revolution=6400)
    daq.settings = DAQSettings()

    daq.rotate(5.0)

    assert daq.get_position() == pytest.approx(397 * STEP_DEGREES, abs=1e-9)


def test_home_uses_new_settings_on_a_reused_daq():
    daq = make_daq(steps_per_revolution=6400)
    daq.settings = DAQSettings()
    daq.step(4000, 1)  # past half a turn at 6,400 steps, under half at 28,571

    daq.home()

    assert daq.pulses == [4000, -4000]
    assert daq.get_position() == 0.0


@pytest.mark.parametrize(
    ("count", "way_home"),
    [
        (0, (0, -1)),
        (1, (1, -1)),
        (STEPS_PER_TURNTABLE_REV // 2, (STEPS_PER_TURNTABLE_REV // 2, -1)),
        (STEPS_PER_TURNTABLE_REV // 2 + 1, (STEPS_PER_TURNTABLE_REV // 2, 1)),
        (-1, (1, 1)),
        (STEPS_PER_TURNTABLE_REV, (0, -1)),
        (-3 * STEPS_PER_TURNTABLE_REV - 5, (5, 1)),
    ],
)
def test_the_way_home_is_the_shorter_way_round(count, way_home):
    steps = StepCount()
    steps.add(abs(count), 1 if count >= 0 else -1)

    assert steps.way_home(STEPS_PER_TURNTABLE_REV) == way_home


def test_a_scan_is_still_396_or_397_steps_a_frame_and_one_full_turn():
    daq = make_daq()

    for _ in range(72):
        daq.rotate(5.0)

    assert set(daq.pulses) == {396, 397}
    assert sum(daq.pulses) == STEPS_PER_TURNTABLE_REV
