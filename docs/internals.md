# How remote-chrome works

## Layout

```
container remote-chrome (FROM lscr.io/linuxserver/chromium)
├─ selkies      streams the desktop, web UI on :3000 (host 6081)
├─ labwc        Wayland compositor
└─ spawner.py   started by labwc's autostart; slot API and web page on :9230
                (host 6080 and 9230), runs the four Chromiums, tiles their
                windows, forwards CDP
```

Each slot's Chromium uses the profile `/config/profiles/slotN` and listens
for CDP on `127.0.0.1:924N`. The spawner forwards `0.0.0.0:925N` to it; the
host maps that to `922(N+1)`, i.e. slot 1 → 9222. Every forwarded byte counts
as activity, which drives the idle release.

## Desktop and tiling

The desktop is fixed at 2880×1800 (`SELKIES_MANUAL_WIDTH/HEIGHT` with
`SELKIES_IS_MANUAL_RESOLUTION_MODE`), so each quadrant is a real 1440×900
browser. Selkies applies the size only once a viewer connects; before that
the desktop is 1280×720. The spawner re-tiles every two seconds, so the
windows follow either way.

The slots run as X11 clients under XWayland. Wayland clients can't be
positioned from outside, X11 windows can (`xdotool`, `wmctrl`).

`SELKIES_SCALING_DPI=96` keeps the DPI fixed. Without it a Retina viewer
raises the scale to 1.75–2.0, which shrinks the desktop (e.g. to 1645×1028)
and each slot to about 822 px wide.

`expand`/`collapse` only change what the web page shows; the browser window
stays 1440×900.

## Files in the image

- `container/spawner.py` → `/opt/spawner.py`. Chromium flags are set here.
  Don't use the image's `CHROME_CLI` variable for flags with spaces: it is
  expanded unquoted and the pieces get opened as URLs.
- `container/autostart` → `/config/.config/labwc/autostart`. Runs the spawner
  in a restart loop instead of the image's single Chromium.
- `container/rc.xml` → `/config/.config/labwc/rc.xml`. labwc config without
  titlebar buttons, without the Alt-F4/Alt-Escape close keys, and without
  linuxserver's rule that maximizes every window (a maximized window ignores
  resize requests, which breaks tiling). Chromium's own window buttons are
  turned off with the profile setting `browser.custom_chrome_frame=false`.
  There is no taskbar, so a minimized window couldn't be brought back, and a
  closed one would stay closed until the slot is claimed again.
- `autostart` and `rc.xml` live in the `/config` volume, so
  `container/image-init.d/05-remote-chrome-session` copies them there at
  every start. A newer image therefore also updates an existing volume.
- `container/cont-init.d/10-chromium-policies` writes managed policies:
  translate bubble, password manager and leak warning off. Current Chromium
  ignores flags for these, and profile settings would be lost when a slot is
  wiped.
- `container/fullscreen-in-window/` is an extension loaded into every slot.
  Fullscreen (e.g. on YouTube) stays inside the slot window instead of
  covering the whole desktop.
- `wmctrl` is installed in the image.

## Web page and stream

The page on 6080 shows the Selkies stream in an iframe and draws the
expand/collapse buttons on top. The iframe loads `/stream/`, which the
spawner proxies (HTTP and WebSocket) to Selkies. Selkies sends
`Content-Security-Policy: frame-ancestors 'self'`, so embedding :6081 from
:6080 directly would show an empty frame. `/?stream=URL` sets a different
stream URL, which runs into the same block if it's on another origin.

A hidden Selkies page sends STOP_VIDEO. If that page owns the display (it
connected first), the stream stops for everyone. The web page therefore
disconnects after being hidden for 3 seconds and reconnects when shown.

## Resources

The container is limited to 3 CPUs and 6 GB; it shares the Docker VM with
other stacks. Each Chromium runs with `nice -n 5`, so the stream stays
responsive, and with `--renderer-process-limit=4`. The spawner checks memory
and CPU per slot every 30 seconds (`/status` → `usage`). A free slot above
`SLOT_MEM_MB` is restarted; a reserved one only gets a log line, so an
agent's browser is never taken away. One YouTube tab needs about 1.5–2 GB.

## Named profiles

`/claim?profile=NAME` starts a slot on `/config/persistent/NAME`.

- Chromium locks its profile directory, and two processes writing the same
  databases would corrupt them. A second claim of an open profile gets a 409
  naming the slot; `copy=1` starts a throwaway copy instead.
- Profile slots are never released for idleness and never restarted for
  memory. `/release` closes them, `/unclaim` only drops the reservation.
- On release the browser is closed with CDP `Browser.close`, which writes
  the cookies to disk. A plain SIGTERM loses cookies from the last seconds.
- Leftover `Singleton*` lock files (a recreated container has a new
  hostname) are removed before start.
- Chromium runs with `--password-store=basic`, so profile data in the volume
  is effectively unencrypted.

## Local dev domains

`HOST_RESOLVER_RULES` is passed to Chromium as `--host-resolver-rules`.
`--ignore-certificate-errors` covers self-signed certificates. Only Chromium
uses these rules; `curl` inside the container doesn't.

## Video crash on M4/M5 Macs (SIGILL)

The Linux guest kernel reports SME/SME2, Apple's virtualization doesn't run
those instructions correctly, and Chromium's libyuv uses them on the first
video frame. Every video then crashes the tab with "Aw, Snap! SIGILL".

Fix once per VM: add `arm64.nosme` to `GRUB_CMDLINE_LINUX`, run
`update-grub`, restart the VM. To confirm: `sysctl
kernel.print-fatal-signals=1` in the VM, then `dmesg` shows
`chromium: VideoFrameCompo: ... fatal signal 4`.

## Chromium sandbox

At start the spawner launches one headless Chromium with its sandbox
(`sandbox_works`). If that comes up, the slots run sandboxed: each renderer
in its own user, PID and network namespace with a seccomp-BPF filter
(`chrome://sandbox` shows it). If not, the slots get `--no-sandbox`.
The sandbox needs unprivileged user namespaces. Docker's default seccomp
profile only allows them with `CAP_SYS_ADMIN`, so the compose file sets
`seccomp:unconfined`. Measured on Docker 29 (rootless, Lima):

| seccomp | sandbox | result |
|---|---|---|
| unconfined | off | runs, no filter on any process (the old setup) |
| default | off | runs, Docker's filter on every process |
| unconfined | on | runs, Chromium's own filter on renderers, GPU and utility processes |
| default | on | Chromium doesn't start: "No usable sandbox!" |

A host that blocks user namespaces through AppArmor (Ubuntu 23.10+ with
rootful Docker) may fail the probe even when unconfined; the slots then run
with `--no-sandbox` as before.

## Other notes

- A container restart drops all reservations. `down -v` also deletes the
  volume; nothing needs restoring, slot profiles are created fresh on every
  claim.
- `tools/restore-window.py` (needs `pip3 install websocket-client`) brings a
  minimized slot-1 window back via CDP.
