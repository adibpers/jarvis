# ARGUS 3D Factory Floor

Browser-based 3D factory floor digital twin for ARGUS, built inside `argus_3d/` using low-poly Three.js geometry, flat high-contrast industrial styling (`#D9B226`, `#0A0A0A`, `#FFFFFF`, `#E10600`, `#FF5A00`), local Barlow fonts, gentle Web Audio ambience/alerts, real-player Walk physics, and a SHA-256 tamper-evident audit log.

## Files

| File | Purpose |
|---|---|
| `server.py` | Local HTTP server + real Gmail SMTP email relay reading `../argus/.env` (uses Python stdlib only) |
| `index.html` | Single-page entry point; launches directly into the 3D floor |
| `styles.css` | Local `@font-face` rules, softer industrial palette (`#D9B226`), clean stage HUD layout, pinned Pending Actions tray, and toast popups |
| `config.js` | Top-level `SENSOR_LIMITS`, `FAULT_CATALOG` (26 one-click problems across all 9 machines + PPE), and `FACTORY_CONFIG` (`54×36` room layout, routes, timing) |
| `audio.js` | Gentle Web Audio synthesizer (soft low-pass factory hum + muted non-screechy alert chimes + `M` mute toggle) |
| `sha256.js` | Pure-JS + WebCrypto SHA-256 helper for log chaining on both `file://` and `http://` |
| `engine.js` | Simulation engine, Fault Library triggers, single-machine Fix, sensor corruption (`Jump` / `Freeze`), 20 s slow drift, worker PPE compliance, 5-step ARGUS reasoning queue, SHA-256 audit log, and FastAPI backend sync |
| `scene.js` | Low-poly `54×36` Three.js factory floor, piping, bollards, 9 machines with distinct fault FX, blob shadows, billboard nameplates, beacons, Entry Gate + PPE/smoke detectors, 4 animated workers, and real-player Walk physics (acceleration/damping, head-bob, jump, AABB collision sliding, pointer-lock + drag look) |
| `app.js` | HUD controller for Machine panel, Problems Fault Library drawer, Workers panel, pinned Pending Actions, auto-sent popup toasts, Event Log drawer, 2D Mini-map, Demo presets, `H` hide/show, `M` sound toggle, and `?` key-bindings modal |
| `fonts/` | Bundled `Barlow Condensed ExtraBold (800)` and `Barlow Medium (500) / Bold (700)` `.woff2` and `.woff` files |
| `vendor/three-bundle.js` | Classic IIFE bundle of Three.js + OrbitControls for zero-CORS execution over both `file://` and HTTP |
| `TODO.md` | Detailed implementation checklist |

## How to Start

**Option 1 — Direct file open (`file://`):**
Open `argus_3d/index.html` directly in Chromium, Chrome, Edge, or Firefox.

**Option 2 — Local web + real Gmail SMTP mail server (recommended):**
```bash
cd argus_3d
python3 server.py
```
Then open `http://127.0.0.1:8080/`. This serves the 3D simulation and dispatches real Gmail SMTP alert emails using the credentials configured in `../argus/.env`.

**Optional live backend connection:**
If the FastAPI backend is running at `http://127.0.0.1:8000` (`uvicorn api.main:app --port 8000` inside `argus/`), click `Backend: offline` (or let startup probe it) to connect via `/api/status`, `/api/machines`, `/api/events`, `/api/simulation/trigger`, and `/api/approvals`. Otherwise it runs cleanly on browser state.

## Controls
- `V`: Toggle Overview / Walk player mode
- `W A S D`: Walk smoothly with acceleration, head-bob, and solid machine collision sliding (`Shift` sprints, `Space` hops)
- `Double-Click Floor` (Walk mode): Lock mouse pointer for FPS mouse-look (`Esc` frees cursor; dragging also looks around anytime)
- `M`: Mute or unmute factory ambience & alert tones
- `H`: Hide or show all panels
- `?`: Open key-bindings dialog
