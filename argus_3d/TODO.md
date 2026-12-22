# ARGUS 3D Factory Floor — Detailed Implementation TODO List

> Target directory: `argus_3d/` (self-contained; main `argus/` backend directory left untouched).

## Phase 2 Approved Upgrades
- [x] **1. Color & Typography Refinement (`styles.css`, `config.js`, `scene.js`)**
  - [x] Tone down safety yellow from `#FFD100` to warmer industrial `#D9B226` across CSS and 3D scene.
  - [x] Scale HUD typography down cleanly (`~26 px` titles, `~34 px` sensor numbers, `15 px` body, `14 px` buttons/labels, `13 px` min) and trim side panels (`~350–385 px`) so controls fit without scrolling.
  - [x] Redesign card/panel spacing and threshold range bars cleanly.
- [x] **2. Pending Actions & Auto-Sent Popups (`engine.js`, `app.js`, `styles.css`)**
  - [x] Pin **Pending Actions (`Approve` / `Deny`)** at the top of the ARGUS panel so approvals never hide below the fold.
  - [x] Keep temperature alerts as `AUTO-SENT` and display a clean toast popup notification when auto-sent alerts dispatch.
  - [x] Add per-machine **Fix machine** button inside the Machine panel.
- [x] **3. Fault Library / "Problems" Section for All 9 Machines (`config.js`, `engine.js`, `app.js`)**
  - [x] Create a **Problems** drawer listing 26 one-click problems across all 9 machines + Worker PPE + Sensor lies.
  - [x] Clicking any problem flies camera to that machine (1.5 s), opens its Machine panel, triggers visible 3D fault FX, and plays subtle audio alert.
- [x] **4. Gentle Background Ambience & Non-Screechy Audio (`audio.js`, `index.html`, `app.js`)**
  - [x] Web Audio synthesizer with `Sound: ON / Mute` (`M` key) button.
  - [x] Soft low-pass filtered background machinery hum + gentle warm low-mid warning/fault chimes (no harsh high-pitched sirens).
- [x] **5. Larger Room + Real-Player Walk Physics + Richer 3D Fault FX (`scene.js`, `config.js`)**
  - [x] Expand factory room from `40×26` to `54×36` with wider aisles, connecting pipes, and safety bollards.
  - [x] Upgrade Walk mode with acceleration/deceleration inertia, subtle head-bob, `Space` jump, solid machine/wall collision sliding, and optional click-for-pointer-lock FPS look (plus drag-to-look) + Walk HUD hint & crosshair.
  - [x] Upgrade machine fault animations: hydraulic ram sag, robot collision impact jerk, CNC wobble, packaging skewed boxes, compressor tank rattle + steam hiss, electrical burst sparks, and red border pulse on critical faults.
- [x] **6. Verification & Live HTTP Check**
  - [x] Verify in headless Chromium at `1920x1080` and `1280x720` (`http://127.0.0.1:8080` and `file://`) with visual screenshot inspection.
