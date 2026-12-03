"""Create a tiny synthetic 16x16 baseline Annex B clip (72 all-IDR I_PCM frames)."""
import sys


class Bits:
    def __init__(self):
        self.bits = ""

    def put(self, value, size=1):
        self.bits += f"{value:0{size}b}"

    def ue(self, value):
        size = (value + 1).bit_length()
        self.bits += "0" * (size - 1)
        self.put(value + 1, size)

    def se(self, value):
        self.ue(2 * abs(value) - int(value > 0))

    def align(self):
        self.bits += "0" * (-len(self.bits) % 8)

    def finish(self):
        self.put(1)  # rbsp_stop_one_bit
        self.align()
        return int(self.bits, 2).to_bytes(len(self.bits) // 8, "big")


def nal(header, payload):
    result = bytearray(b"\x00\x00\x00\x01" + bytes([header]))
    zeroes = 0
    for value in payload:
        if zeroes >= 2 and value <= 3:
            result.append(3)  # emulation_prevention_three_byte
            zeroes = 0
        result.append(value)
        zeroes = zeroes + 1 if value == 0 else 0
    return result


sps = Bits()
for field in (66, 0xC0, 10):  # baseline, compatibility flags, level 1
    sps.put(field, 8)
for field in (0, 0, 2, 1):
    sps.ue(field)
sps.put(0)
sps.ue(0)  # width in macroblocks minus one
sps.ue(0)  # height in macroblocks minus one
for flag in (1, 1, 0, 0):
    sps.put(flag)
header_sps = nal(0x67, sps.finish())

pps = Bits()
pps.ue(0)
pps.ue(0)
pps.put(0, 2)
for _ in range(3):
    pps.ue(0)
pps.put(0, 3)
for _ in range(3):
    pps.se(0)
pps.put(0, 3)
header_pps = nal(0x68, pps.finish())

with open(sys.argv[1], "wb") as dst:
    for i in range(72):
        frame = Bits()
        frame.ue(0)  # first macroblock
        frame.ue(7)  # I slice
        frame.ue(0)  # PPS ID
        frame.put(0, 4)
        frame.ue(i % 2)  # IDR picture ID
        frame.put(0, 2)
        frame.se(0)
        frame.ue(25)  # I_PCM
        frame.align()
        for j in range(256):
            frame.put(32 + (j + i) % 180, 8)
        for _ in range(128):
            frame.put(128, 8)
        dst.write(header_sps + header_pps + nal(0x65, frame.finish()))
