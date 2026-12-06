"""Generate Nimbus Kitty's original 60-second ambient bed and tiny sound cues."""
from pathlib import Path
import math
import wave
import numpy as np

RATE = 48_000
DURATION = 60
N = RATE * DURATION
t = np.arange(N, dtype=np.float32) / RATE
audio = np.zeros(N, dtype=np.float64)

# Slow, warm four-chord progression (80 BPM), made only from oscillators.
progression = [
    (146.83, 174.61, 220.00),  # Dm
    (130.81, 164.81, 196.00),  # C
    (110.00, 146.83, 174.61),  # Bb
    (123.47, 146.83, 185.00),  # Dm/A
]
bar = 3.0
for i in range(int(DURATION / bar)):
    root, third, fifth = progression[i % len(progression)]
    mask = (t >= i * bar) & (t < (i + 1) * bar)
    local = t[mask] - i * bar
    env = np.minimum(1, local / .72) * np.minimum(1, (bar - local) / .9)
    chord = (np.sin(2 * np.pi * root * local) + .55 * np.sin(2*np.pi*third*local+.15) + .42*np.sin(2*np.pi*fifth*local+.34)) / 2
    shimmer = .18 * np.sin(2*np.pi*(fifth*2.003)*local)
    audio[mask] += (chord + shimmer) * env * .11

# A very soft pulse gives the 80 BPM bed a sense of forward motion.
for beat in np.arange(0, DURATION, .75):
    ix = int(beat * RATE)
    length = min(int(.18 * RATE), N - ix)
    if length <= 0:
        continue
    local = np.arange(length, dtype=np.float32) / RATE
    audio[ix:ix+length] += .018 * np.sin(2*np.pi*880*local) * np.exp(-local*25)

def add_tone(start, length, freq, amp, decay=4.0, sweep=0.0):
    ix = int(start * RATE)
    count = min(int(length * RATE), N - ix)
    local = np.arange(count, dtype=np.float64) / RATE
    phase = 2 * np.pi * (freq * local + sweep * local * local / 2)
    tone = np.sin(phase) + .25 * np.sin(phase * 2.01)
    audio[ix:ix+count] += amp * tone * np.exp(-decay * local)

# Soft interface ticks when page markers resolve.
for mark in (18.75, 19.38, 20.02):
    add_tone(mark, .12, 1240, .075, 29)
# A restrained keyboard-like sequence under the form draft.
for i in range(26):
    start = 25.2 + i * .16 + .024 * math.sin(i * 2.1)
    add_tone(start, .055, 550 + (i % 4) * 68, .021, 55)
# A two-note chime at the approval moment (the cue is emotional, not an approval sound).
add_tone(34.18, .9, 659.25, .09, 2.4)
add_tone(34.32, 1.05, 987.77, .065, 2.7)
# Original, synthesized two-part kitty chirp during the hop.
add_tone(56.18, .38, 720, .11, 7, -430)
add_tone(56.31, .48, 1120, .075, 8, -560)

# Gentle 60-second fade, with a little headroom for mix/mastering.
fade_in = np.minimum(1, t / 2.0)
fade_out = np.minimum(1, (DURATION - t) / 2.0)
audio *= fade_in * fade_out
audio = np.tanh(audio * 1.55) * .72
stereo = np.column_stack((audio, np.roll(audio, 17) * .99))
pcm = (stereo * 32767).astype("<i2")
output = Path(__file__).resolve().parents[1] / "public" / "audio" / "nimbus-bed.wav"
output.parent.mkdir(parents=True, exist_ok=True)
with wave.open(str(output), "wb") as wav:
    wav.setnchannels(2)
    wav.setsampwidth(2)
    wav.setframerate(RATE)
    wav.writeframes(pcm.tobytes())
print(f"Wrote {output} ({DURATION}s, {RATE} Hz, original synthesized sound)")
