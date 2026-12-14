"""Mixes voiceover, music and sound effects onto out/demo.mp4 -> out/demo-voiceover.mp4.

Uses out/markers.json (from demo.mjs) for timing and out/audio/ (from
voiceover.py). Music sits under the voice and ducks while it speaks.
"""
import json, os, subprocess

D = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
A = os.path.join(D, "audio")
VOL = {"vo": 1.0, "click": 0.45, "keys": 0.35, "chime": 0.45, "whoosh": 0.35}

markers = json.load(open(os.path.join(D, "markers.json")))
dur = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                                     "-of", "csv=p=0", os.path.join(D, "demo.mp4")]).decode())

inputs = ["-i", os.path.join(D, "demo.mp4"), "-i", os.path.join(A, "music.mp3")]
voice, fx = [], []
for m in markers:
    kind, name = m["name"].split(":")
    src = os.path.join(A, f"vo-{name}.mp3" if kind == "vo" else f"sfx-{name}.mp3")
    idx = len(inputs) // 2
    inputs += ["-i", src]
    ms = int(m["t"] * 1000)
    label = f"a{idx}"
    vol = VOL["vo"] if kind == "vo" else VOL[name]
    flt = f"[{idx}:a]aresample=44100,aformat=channel_layouts=stereo,volume={vol},adelay={ms}|{ms}[{label}]"
    (voice if kind == "vo" else fx).append((flt, label))

parts = [f for f, _ in voice + fx]
parts.append("".join(f"[{l}]" for _, l in voice) + f"amix=inputs={len(voice)}:normalize=0,apad,asplit=2[vo][vokey]")
parts.append("".join(f"[{l}]" for _, l in fx) + f"amix=inputs={len(fx)}:normalize=0[fx]")
parts.append(f"[1:a]aresample=44100,aformat=channel_layouts=stereo,volume=0.32,"
             f"afade=t=in:d=1.5,afade=t=out:st={dur - 3:.2f}:d=3[mus]")
parts.append("[mus][vokey]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=600[ducked]")
parts.append("[vo][fx][ducked]amix=inputs=3:normalize=0,alimiter=limit=0.95,"
             f"loudnorm=I=-16:TP=-1.5:LRA=11,atrim=0:{dur:.3f}[out]")

out = os.path.join(D, "demo-voiceover.mp4")
subprocess.check_call(["ffmpeg", "-y", "-loglevel", "error", *inputs, "-filter_complex", ";".join(parts),
                       "-map", "0:v", "-map", "[out]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
                       "-movflags", "+faststart", out])
print(out)
