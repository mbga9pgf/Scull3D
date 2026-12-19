#!/usr/bin/env python3
"""
Concept2 PM3 / PM4 / PM5 USB HID -> WebSocket Bridge for Scull3D

Use this optional helper if you:
  - Run Firefox/Safari (which don't support WebHID), OR
  - Want to read the Concept2 PM3 USB port on one machine (e.g., a mini PC / Raspberry Pi)
    and stream telemetry over WebSocket to your gaming PC running Scull3D.

Requirements:
    pip install -r bridge/requirements.txt

Usage:
    python3 bridge/pm3_bridge.py            # Connects to Concept2 PM3/PM4/PM5 over USB HID
    python3 bridge/pm3_bridge.py --mock     # Streams synthetic PM3 strokes for testing
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import time
from typing import Any

import websockets

CONCEPT2_VENDOR_ID = 0x17A4
CONCEPT2_PIDS = {0x0001: "Concept2 PM3", 0x0002: "Concept2 PM4", 0x0003: "Concept2 PM5", 0x0004: "Concept2 PM5"}

CSAFE_EXT_START = 0xF0
CSAFE_START = 0xF1
CSAFE_STOP = 0xF2
CSAFE_STUFF = 0xF3

STROKE_STATE_MAP = {
    0: "waiting_min_speed",
    1: "waiting_accelerate",
    2: "driving",
    3: "dwelling",
    4: "recovery",
}


def stuff_bytes(raw: list[int]) -> list[int]:
    out: list[int] = []
    for b in raw:
        b &= 0xFF
        if 0xF0 <= b <= 0xF3:
            out.extend([CSAFE_STUFF, b - 0xF0])
        else:
            out.append(b)
    return out


def unstuff_bytes(data: bytes | list[int]) -> bytes:
    out = bytearray()
    i = 0
    n = len(data)
    while i < n:
        b = data[i] & 0xFF
        if b == CSAFE_STUFF and i + 1 < n:
            out.append(0xF0 + (data[i + 1] & 0x03))
            i += 2
        else:
            out.append(b)
            i += 1
    return bytes(out)


def build_csafe_frame(cmds: list[int]) -> bytes:
    chk = 0
    for b in cmds:
        chk ^= b & 0xFF
    stuffed = stuff_bytes(cmds + [chk])
    return bytes([CSAFE_START, *stuffed, CSAFE_STOP])


def wrap_hid_report(frame: bytes) -> bytes:
    """Wrap CSAFE frame with leading USB HID Report ID byte (1=21B, 2=121B — avoids PM5 Report ID 4 500B break)."""
    if len(frame) <= 20:
        report_id, total_len = 0x01, 21
    else:
        report_id, total_len = 0x02, 121
    buf = bytearray(total_len)
    buf[0] = report_id
    buf[1 : 1 + len(frame)] = frame[: total_len - 1]
    return bytes(buf)


def parse_hid_csafe(raw: bytes) -> dict[str, Any] | None:
    start = -1
    is_ext = False
    for idx, b in enumerate(raw):
        if b in (CSAFE_START, CSAFE_EXT_START):
            start = idx
            is_ext = b == CSAFE_EXT_START
            break
    if start == -1:
        return None
    try:
        end = raw.index(CSAFE_STOP, start + 1)
    except ValueError:
        return None

    unstuffed = unstuff_bytes(raw[start + 1 : end])
    content_start = 2 if is_ext else 0
    if len(unstuffed) < content_start + 2:
        return None
    chk = 0
    for b in unstuffed[content_start:-1]:
        chk ^= b
    if chk != unstuffed[-1]:
        return None

    body = unstuffed[content_start:-1]
    status = body[0]
    out: dict[str, Any] = {
        "rawStatusByte": status,
        "prevFrameStatus": (status >> 4) & 0x03,
    }
    i = 1
    while i + 1 < len(body):
        cmd_id = body[i]
        length = body[i + 1]
        i += 2
        data = body[i : i + length]
        i += length
        if len(data) < length:
            break

        if cmd_id == 0xA0 and length >= 3:  # CSAFE_GETTWORK_CMD
            out["workTimeSec"] = float(data[0] * 3600 + data[1] * 60 + data[2])
        elif cmd_id == 0xA1 and length >= 2:  # CSAFE_GETHORIZONTAL_CMD
            val = data[0] | (data[1] << 8)
            unit = data[2] if length >= 3 else 0x24
            if unit == 0x25:
                out["workDistanceM"] = val * 0.1
            elif unit == 0x22:
                out["workDistanceM"] = val * 100.0
            elif unit == 0x21:
                out["workDistanceM"] = val * 1000.0
            else:
                out["workDistanceM"] = float(val)
        elif cmd_id == 0xA6 and length >= 2:  # CSAFE_GETPACE_CMD
            val = data[0] | (data[1] << 8)
            out["pace500mSec"] = val * 0.5 if 0 < val < 0xFFFE else 0.0
        elif cmd_id == 0xA7 and length >= 1:  # CSAFE_GETCADENCE_CMD
            if length >= 3:
                spm = data[0] | (data[1] << 8)
            elif length == 2:
                spm = data[0] if data[1] == 0x54 else (data[0] | (data[1] << 8))
            else:
                spm = data[0]
            if spm <= 99:
                out["strokeRate"] = spm
        elif cmd_id == 0xB4 and length >= 1:  # CSAFE_GETPOWER_CMD
            if length >= 3:
                watts = data[0] | (data[1] << 8)
            elif length == 2:
                watts = data[0] if data[1] == 0x58 else (data[0] | (data[1] << 8))
            else:
                watts = data[0]
            if watts <= 4000:
                out["watts"] = watts
        elif cmd_id == 0xA3 and length >= 2:  # CSAFE_GETCALORIES_CMD
            out["calories"] = data[0] | (data[1] << 8)
        elif cmd_id == 0xB0 and length >= 1:  # CSAFE_GETHRCUR_CMD
            bpm = data[0]
            out["heartRate"] = bpm if 35 <= bpm <= 235 else 0
        elif cmd_id in (0x1A, 0x7F):  # PM3 public wrapper
            j = 0
            while j + 1 < len(data):
                sub_id = data[j]
                sub_len = data[j + 1]
                j += 2
                sdata = data[j : j + sub_len]
                j += sub_len
                if sub_id == 0xA0 and sub_len >= 4:  # WORKTIME (0.01s)
                    cs = int.from_bytes(sdata[:4], "little")
                    out["workTimeSec"] = cs / 100.0
                elif sub_id == 0xA3 and sub_len >= 4:  # WORKDISTANCE (0.1m)
                    dm = int.from_bytes(sdata[:4], "little")
                    out["workDistanceM"] = dm / 10.0
                    out["_highResDist"] = True
                elif sub_id == 0xBF and sub_len >= 1:  # STROKESTATE
                    out["strokeState"] = STROKE_STATE_MAP.get(sdata[0], "waiting_min_speed")
                elif sub_id == 0xC1 and sub_len >= 1 and 0 < sdata[0] < 255:  # DRAGFACTOR
                    out["dragFactor"] = sdata[0]
                elif sub_id == 0x6B and sub_len >= 1:  # FORCEPLOTDATA
                    valid = min(sdata[0], sub_len - 1)
                    samples = [
                        min(1.0, (sdata[k] | (sdata[k + 1] << 8)) / 450.0)
                        for k in range(1, 1 + valid - 1, 2)
                    ]
                    if samples:
                        out["forceCurve"] = samples

    if out.get("heartRate", 0) >= 35:
        out["heartRateState"] = "locked"

    watts = out.get("watts", 0)
    pace = out.get("pace500mSec", 0.0)
    if pace and 10 < pace < 900:
        out["speedMps"] = 500.0 / pace
    elif watts and watts > 0:
        out["speedMps"] = (watts / 2.8) ** (1.0 / 3.0)
        out["pace500mSec"] = 500.0 / out["speedMps"]
    return out


class PM3USBReader:
    def __init__(self, mock: bool = False) -> None:
        self.mock = mock
        self.dev = None
        self.device_name = "Concept2 PM3 (Mock Bridge)" if mock else "Concept2 PM3"
        self.mock_t = 0.0
        self.mock_dist = 0.0
        self.stroke_count = 0
        self.last_stroke_state = "waiting_min_speed"
        self.poll_count = 0
        self.pm3_ext_enabled = True
        self.pm3_ext_rejects = 0
        self.force_enabled = True
        self.force_rejects = 0
        self.state: dict[str, Any] = {
            "deviceName": self.device_name,
            "workTimeSec": 0.0,
            "workDistanceM": 0.0,
            "speedMps": 0.0,
            "pace500mSec": 0.0,
            "watts": 0,
            "strokeRate": 0,
            "strokeState": "waiting_min_speed",
            "dragFactor": 120,
            "calories": 0,
            "heartRate": 0,
            "heartRateState": "none",
            "forceCurve": [],
            "strokeCount": 0,
        }

        # Fault-isolated tiny frames (all fit in HID Report ID #1 = 20B payload!)
        self.frame_standard = wrap_hid_report(
            build_csafe_frame([0xA0, 0xA1, 0xA6, 0xA7, 0xB4, 0xA3, 0xB0])
        )
        self.frame_pm3_ext = wrap_hid_report(
            build_csafe_frame([0x1A, 4, 0xA0, 0xA3, 0xBF, 0xC1])
        )
        self.frame_force = wrap_hid_report(
            build_csafe_frame([0x1A, 3, 0x6B, 0x01, 0x10])
        )

    def open(self) -> None:
        if self.mock:
            print("[PM3 Bridge] Running in --mock mode (synthetic Concept2 PM3 feed).")
            return
        import hid  # type: ignore

        found = [d for d in hid.enumerate(CONCEPT2_VENDOR_ID)]
        if not found:
            raise RuntimeError(
                "No Concept2 PM3/PM4/PM5 USB device found (VID 0x17A4). "
                "Check USB cable, wake the PM3 screen, or check udev permissions on Linux."
            )
        info = found[0]
        pid = info["product_id"]
        self.device_name = CONCEPT2_PIDS.get(pid, info.get("product_string") or "Concept2 PM3")
        self.state["deviceName"] = self.device_name
        self.dev = hid.device()
        self.dev.open_path(info["path"])
        self.dev.set_nonblocking(False)
        print(f"[PM3 Bridge] Connected to {self.device_name} (VID 0x{CONCEPT2_VENDOR_ID:04X}, PID 0x{pid:04X})")

    def reset_workout(self) -> None:
        if self.mock:
            self.mock_t = 0.0
            self.mock_dist = 0.0
            self.stroke_count = 0
            return
        if self.dev is not None:
            frame = wrap_hid_report(build_csafe_frame([0x82, 0x81, 0x87]))
            self.dev.write(frame)

    def poll(self, dt: float) -> dict[str, Any] | None:
        if self.mock:
            self.mock_t += dt
            cycle = 60.0 / 28.0
            phase = (self.mock_t % cycle) / cycle
            state = "driving" if phase < 0.34 else ("dwelling" if phase < 0.40 else "recovery")
            if state == "driving" and self.last_stroke_state != "driving":
                self.stroke_count += 1
            self.last_stroke_state = state
            speed = 4.38 + (0.28 if state == "driving" else -0.14)
            self.mock_dist += speed * dt
            watts = int(round(2.8 * (speed ** 3)))
            curve = [round(math.sin((k / 19.0) * math.pi), 3) for k in range(20)]
            return {
                "deviceName": self.device_name,
                "firmwareVersion": "BRIDGE-MOCK",
                "workTimeSec": round(self.mock_t, 2),
                "workDistanceM": round(self.mock_dist, 1),
                "speedMps": round(speed, 3),
                "pace500mSec": round(500.0 / speed, 2),
                "watts": watts,
                "strokeRate": 28,
                "strokeState": state,
                "dragFactor": 122,
                "calories": int(self.mock_t * 0.28),
                "heartRate": 148,
                "heartRateState": "locked",
                "forceCurve": curve,
                "strokeCount": self.stroke_count,
            }

        assert self.dev is not None
        self.poll_count += 1
        rowing = self.state.get("strokeState") in ("driving", "dwelling") or self.state.get("speedMps", 0) > 0.4

        if self.force_enabled and rowing and self.poll_count % 3 == 0:
            kind, frame = "force", self.frame_force
        elif self.pm3_ext_enabled and self.poll_count % 2 == 0:
            kind, frame = "pm3ext", self.frame_pm3_ext
        else:
            kind, frame = "standard", self.frame_standard

        self.dev.write(frame)
        raw = bytes(self.dev.read(128, timeout_ms=250))
        if not raw:
            return None
        parsed = parse_hid_csafe(raw)
        if not parsed:
            return None

        if parsed.get("prevFrameStatus", 0) != 0:
            if kind == "pm3ext":
                self.pm3_ext_rejects += 1
                if self.pm3_ext_rejects >= 4:
                    self.pm3_ext_enabled = False
            elif kind == "force":
                self.force_rejects += 1
                if self.force_rejects >= 4:
                    self.force_enabled = False
        else:
            if kind == "pm3ext":
                self.pm3_ext_rejects = 0
            elif kind == "force":
                self.force_rejects = 0

        parsed.pop("_highResDist", None)
        parsed.pop("prevFrameStatus", None)
        self.state.update(parsed)

        st = self.state.get("strokeState", self.last_stroke_state)
        if st == "driving" and self.last_stroke_state != "driving":
            self.stroke_count += 1
        self.last_stroke_state = st
        self.state["strokeCount"] = self.stroke_count
        self.state["deviceName"] = self.device_name
        return dict(self.state)


async def serve(host: str, port: int, mock: bool, interval_ms: int) -> None:
    reader = PM3USBReader(mock=mock)
    reader.open()
    clients: set[Any] = set()

    async def handler(ws: Any) -> None:
        clients.add(ws)
        print(f"[PM3 Bridge] Browser connected ({len(clients)} active)")
        try:
            async for message in ws:
                try:
                    req = json.loads(message)
                    if req.get("cmd") == "reset":
                        reader.reset_workout()
                except Exception:
                    pass
        finally:
            clients.discard(ws)
            print(f"[PM3 Bridge] Browser disconnected ({len(clients)} active)")

    async def broadcast_loop() -> None:
        last = time.perf_counter()
        period = max(0.055, interval_ms / 1000.0)
        while True:
            now = time.perf_counter()
            dt = now - last
            last = now
            try:
                data = reader.poll(dt)
                if data and clients:
                    payload = json.dumps(data)
                    await asyncio.gather(*(c.send(payload) for c in list(clients)), return_exceptions=True)
            except Exception as exc:
                print(f"[PM3 Bridge] Poll error: {exc}")
                await asyncio.sleep(0.5)
            await asyncio.sleep(period)

    print(f"[PM3 Bridge] WebSocket listening on ws://{host}:{port}")
    async with websockets.serve(handler, host, port):
        await broadcast_loop()


def main() -> None:
    parser = argparse.ArgumentParser(description="Concept2 PM3 USB HID -> WebSocket bridge for Scull3D")
    parser.add_argument("--host", default="127.0.0.1", help="Bind address (use 0.0.0.0 for LAN)")
    parser.add_argument("--port", type=int, default=8765, help="WebSocket port (default: 8765)")
    parser.add_argument("--interval", type=int, default=85, help="PM3 poll interval in ms (min 55ms)")
    parser.add_argument("--mock", action="store_true", help="Run with synthetic PM3 rowing data (no USB erg needed)")
    args = parser.parse_args()
    asyncio.run(serve(args.host, args.port, args.mock, args.interval))


if __name__ == "__main__":
    main()
