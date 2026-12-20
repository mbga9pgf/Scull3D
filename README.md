# Scull3D — Concept2 PM3/PM4/PM5 3D Rowing Game & Erg Trainer

A photorealistic 3D single-scull rowing simulator, competitive regatta racer, and 20-programme ergometer trainer driven directly by **Concept2 PM3, PM4, and PM5** USB output (+ Heart Rate Monitor feed), built for **both** a **Windows 10 Desktop Installer** (tuned for **AMD Ryzen 9 3900X + NVIDIA GTX 1650 DX11**) and a **Remote Web Version** for traveling laptops.

---

## Highlights

- **Windows 10 Desktop Installer (`release/Scull3D-Setup-1.2.1-win64.exe`)**:
  - Installs cleanly on Windows 10/11 (x64) with the custom **Scull3D** logo, creates a **Windows Desktop Shortcut by default** (plus Start Menu entry & uninstaller), and safely closes any running `Scull3D.exe` before upgrading.
  - Bakes in hardware **DirectX 11 ANGLE** flags (`--use-angle=d3d11 --enable-gpu-rasterization --enable-zero-copy --ignore-gpu-blocklist`) and automatic **Concept2 USB HID** permission approval (VID `0x17A4`).
- **Emotive Offline Neural British Coxswain Voices (v1.2.1)**:
  - Two bundled studio-quality neural British voice packs (**Sonia — UK Cox** & **Ryan — UK Coach**, 80 MP3 clips, 100% offline with instant `▶ Test Voice` preview and automatic hull-water audio ducking).
- **v1.2 Sculpted 3D Rowers, Multi-Species Forest & Clear Skies**:
  - Sculpted 8.4m Olympic single sculls with black carbon bow/stern tips, seamless cockpit coaming, 3-stay tubular euro riggers, striped Concept2 Hatchet blades, painted bow lane-number cards, and athletic rowers with **analytical 2-bone IK** arms & legs.
  - Crisp **clear skies** reflected in the 6-octave GLSL water shader, framed by **600 instanced multi-species 3D trees** (5-tier ruffled Alpine spruces, smooth 7-lobe forked broadleaf oaks, lakeside shrubs, and granite boulders in just 6 draw calls).
- **Translucent Top-Center Training Target Banner (70% Opacity)**:
  - During any of the **20 structured ergometer programmes** (10 Basic, 5 Intermediate, 5 Advanced), displays a 70% translucent Zwift-style top target bar with target split & target watts, interval progress bar, color-coded live split/power readout, Heart Rate (`♥`), and Rowing Rate (`s/m`).
- **Beginner-to-Pro Competitor Pace (`1:34 – 3:40 /500m`)**:
  - **2K Regatta** & **500m Sprint** with Easy / Medium / Hard presets plus a full competitor pace slider reaching down to **`3:40 /500m`** with natural cadence scaling for junior & beginner rowers.
- **Real Concept2 PM3 / PM4 / PM5 USB Telemetry + HRM**:
  - Native Windows 10 HID Report `#2` (120B) priority with automatic report-ID probing, fault-isolated CSAFE polling (Power, Pace, SPM, Stroke State, ForcePlot, Drag Factor, and Heart Rate Monitor Z1–Z5).
- **Binary `.s3dg` Ghost Racing (Local + Google Drive Sync)**:
  - Automatically records every row at 2 Hz into an ultra-compact binary `.s3dg` archive (~7.5 KB for a full 2,000m race), saved locally (`%APPDATA%\Scull3D\backups\scull3d-ghosts.s3dg` or IndexedDB) and mirrored to Google Drive.
  - Select **★ Personal Best** or any previous row in Setup to replace Lane 3 with your translucent cyan Ghost boat.
- **Startup Countdown (`5s` / `10s` / `30s`) & Direct Top-Down Drone View**:
  - Pick a 5, 10, or 30 second startup delay so you have time to move from your PC to the erg and strap in (with a **Start Now** skip button).
  - Cycle to **Drone (Top)** for a direct overhead camera locked dead-center on your single scull.
- **Google Drive & Local User Backup + Crash Logging**:
  - Multi-user profiles with Weekly / Monthly / Annual logbook, CSV export, automatic local + Google Drive backups, and `try / catch` sympathetic crash recovery logging.
- **Two-Row Rowing HUD**:
  - **Row 1**: Split/500m · Power (W) · Stroke Rate (s/m) · Heart Rate (`♥ BPM` + Z1–Z5 Zone) · Time · Drag · **Dist Rowed / Dist To Go (m)**.
  - **Row 2**: Live **Force Curve** · **Heart Rate Graph (5 Min)** · **5-Min Split History**.

---

## Building Both Versions

### 1. Windows 10 Desktop Installer (Home Gym PC)
```bash
npm install
npm test
npm run dist:win
```
Produces: `release/Scull3D-Setup-1.2.1-win64.exe` (x64 NSIS installer with default Desktop Shortcut & custom icon).

### 2. Remote Web Build (Traveling Laptop + Hotel/Gym PM3/PM4/PM5)
```bash
npm run dist:web
```
Produces a self-contained static web bundle in `dist/` ready to host on any HTTPS static host (Chrome/Edge WebHID requires HTTPS or `localhost`). Plug in any gym PM3, PM4, or PM5 via USB, click **Connect PM3 via USB**, and sync your rower profile and Ghost archive from Google Drive!

---

## Controls & Shortcuts

| Key | Action |
|---|---|
| `C` | Cycle camera view (Chase / Coxswain / Broadcast / Top-Down Drone) |
| `M` | Toggle scull water & oar audio |
| `V` | Toggle Coxswain voice callouts |
| `H` | Open Rower Profiles, Training History & Google Drive Backup |
| `D` | Open Concept2 PM3 USB & DirectX GPU Diagnostics |
| `Esc` | Open Setup / Pause menu |
