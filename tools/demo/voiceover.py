"""Generates the demo's voiceover, music and sound effects with ElevenLabs.

Reads ELEVENLABS_API_KEY from the environment (see ~/.config/elevenlabs/env).
Writes out/audio/*.mp3 and out/vo.json (seconds per voiceover line), which
demo.mjs uses to hold each beat until its line is spoken.
"""
import json, os, subprocess, sys, urllib.request

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out", "audio")
KEY = os.environ["ELEVENLABS_API_KEY"]
VOICE = os.environ.get("DEMO_VOICE", "RexqLjNzkCjWogguKyff")   # Bradley, eleven_v4
MODEL = os.environ.get("DEMO_MODEL", "eleven_v4")

LINES = {
    "intro":    "remote-chrome. Visible browsers for AI agents, isolated in a Docker container.",
    "agents":   "Each agent claims its own Chromium over a small API, and drives it over CDP. You watch all four in one live view.",
    "mfa":      "This one hits a two-factor prompt. It can't get past that alone, so it waits.",
    "takeover": "You click into its browser, right in the live view, and enter the code yourself.",
    "signed":   "Signed in. The agent picks up where you left off.",
    "release":  "When it's done, the slot is released and wiped for the next agent.",
    "outro":    "remote-chrome. Open source, and it runs on your own machine.",
}
SFX = {
    "whoosh": ("soft airy whoosh transition, subtle, clean, corporate", 1.2),
    "click":  ("single soft computer mouse click, close, clean", 0.5),
    "keys":   ("six light keystrokes on a laptop keyboard, calm typing", 2.5),
    "chime":  ("gentle short success chime, two soft notes, modern UI", 1.2),
}
MUSIC = ("Calm, modern corporate background music for a software product demo. "
         "Soft piano, warm synth pads, light pulsing electronic beat, steady 95 BPM, "
         "optimistic and focused, unobtrusive under a voiceover, no vocals, "
         "gentle intro and a clean ending.")


def post(path, body, dst):
    req = urllib.request.Request("https://api.elevenlabs.io" + path, data=json.dumps(body).encode(),
                                 headers={"xi-api-key": KEY, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=300) as r, open(dst, "wb") as f:
        f.write(r.read())


def seconds(path):
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                                          "-of", "csv=p=0", path]).decode())


def main(what):
    os.makedirs(OUT, exist_ok=True)
    if what in ("all", "vo"):
        durations = {}
        for name, text in LINES.items():
            dst = os.path.join(OUT, f"vo-{name}.mp3")
            post(f"/v1/text-to-speech/{VOICE}?output_format=mp3_44100_192",
                 {"text": text, "model_id": MODEL,
                  "voice_settings": {"stability": 0.55, "similarity_boost": 0.8, "style": 0.15}}, dst)
            durations[name] = round(seconds(dst), 2)
            print(f"vo {name}: {durations[name]} s")
        json.dump(durations, open(os.path.join(os.path.dirname(OUT), "vo.json"), "w"), indent=1)
    if what in ("all", "sfx"):
        for name, (text, sec) in SFX.items():
            post("/v1/sound-generation", {"text": text, "duration_seconds": sec, "prompt_influence": 0.6},
                 os.path.join(OUT, f"sfx-{name}.mp3"))
            print("sfx", name)
    if what.startswith("music"):
        ms = int(what.split(":")[1]) if ":" in what else 60000
        post("/v1/music", {"prompt": MUSIC, "music_length_ms": ms}, os.path.join(OUT, "music.mp3"))
        print("music", ms, "ms")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "all")
