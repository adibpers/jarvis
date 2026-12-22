#!/usr/bin/env python3
"""
ARGUS 3D Factory Floor — Local Web & Real Gmail SMTP Mail Server
Serves static assets in argus_3d/ on http://127.0.0.1:8080 and sends real
SMTP alert emails using the credentials configured in ../argus/.env.
Uses only Python standard library modules.
"""

import json
import mimetypes
import os
import smtplib
import threading
import time
from datetime import datetime
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import graphify_bridge

try:
    import cv2  # type: ignore
    import numpy as np  # type: ignore
    HAS_OPENCV = True
except Exception:
    cv2 = None
    np = None
    HAS_OPENCV = False

import base64

ROOT_DIR = Path(__file__).resolve().parent
ENV_CANDIDATES = [
    ROOT_DIR.parent / ".env",
    ROOT_DIR.parent / "argus" / ".env",
    ROOT_DIR.parent / "jarvis" / ".env",
    ROOT_DIR / ".env",
]

MAIL_AUDIT_LOCK = threading.Lock()
MAIL_SMTP_LOCK = threading.Lock()
MAIL_AUDIT_LOG: List[Dict[str, Any]] = []


def load_env_file(path: Path) -> Dict[str, str]:
    env: Dict[str, str] = {}
    if not path.exists():
        return env
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        if k:
            env[k] = v
    return env


def load_smtp_settings() -> Dict[str, Any]:
    merged: Dict[str, str] = {}
    for candidate in reversed(ENV_CANDIDATES):
        merged.update(load_env_file(candidate))
    for k, v in os.environ.items():
        if v:
            merged[k] = v

    host = merged.get("SMTP_HOST") or merged.get("SMTP_SERVER") or "smtp.gmail.com"
    port = int(merged.get("SMTP_PORT") or 587)
    username = (
        merged.get("SMTP_USERNAME")
        or merged.get("SENDER_EMAIL")
        or merged.get("ALERT_EMAIL")
        or ""
    ).strip()
    password = (
        merged.get("SMTP_APP_PASSWORD")
        or merged.get("SMTP_PASSWORD")
        or merged.get("SENDER_PASSWORD")
        or ""
    ).strip()
    fallback_recipient = (
        merged.get("MANAGER_EMAIL")
        or merged.get("ALERT_EMAIL")
        or username
    ).strip()

    role_map = {
        "Maintenance": (merged.get("MAINTENANCE_TEAM_EMAIL") or fallback_recipient).strip(),
        "Area supervisor": (merged.get("AREA_SUPERVISOR_EMAIL") or fallback_recipient).strip(),
        "Worker manager": (merged.get("WORKER_MANAGER_EMAIL") or fallback_recipient).strip(),
        "Fire and safety": (merged.get("FIRE_SAFETY_EMAIL") or fallback_recipient).strip(),
    }

    configured = bool(username and password and (fallback_recipient or any(role_map.values())))
    return {
        "host": host,
        "port": port,
        "username": username,
        "password": password,
        "fallback_recipient": fallback_recipient,
        "role_map": role_map,
        "configured": configured,
    }


def mask_email(addr: str) -> str:
    if not addr or "@" not in addr:
        return addr or ""
    local, domain = addr.split("@", 1)
    prefix = local[:2] if len(local) >= 2 else local[:1]
    return f"{prefix}***@{domain}"


def resolve_recipients(notified_roles: List[str], cfg: Dict[str, Any]) -> List[Tuple[str, List[str]]]:
    """
    Group roles by unique destination email address so each inbox receives one
    clear consolidated email listing all applicable escalation roles.
    """
    by_addr: Dict[str, List[str]] = {}
    roles = notified_roles or ["Maintenance"]
    for role in roles:
        addr = cfg["role_map"].get(role) or cfg["fallback_recipient"]
        if not addr:
            continue
        by_addr.setdefault(addr, []).append(role)
    if not by_addr and cfg["fallback_recipient"]:
        by_addr[cfg["fallback_recipient"]] = list(roles)
    return list(by_addr.items())


def build_email_bodies(payload: Dict[str, Any], roles_for_recipient: List[str]) -> Tuple[str, str, str]:
    event_id = payload.get("event_id", "-")
    machine_name = payload.get("machine_name", "Factory Floor")
    event_type = str(payload.get("event_type", "alert")).upper()
    severity = str(payload.get("severity", "HIGH")).upper()
    category = str(payload.get("category", "operational")).capitalize()
    root_cause = str(payload.get("root_cause", "Unknown"))
    fault_name = str(payload.get("fault_name", "Incident"))
    proposed_action = str(payload.get("proposed_action", "Inspect station immediately."))
    observe = str(payload.get("observe", ""))
    decide = str(payload.get("decide", ""))
    approval_status = str(payload.get("approval_status", "pending")).lower()
    approved_by = str(payload.get("approved_by") or "Supervisor")
    timestamp = str(payload.get("timestamp") or datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
    record_hash = str(payload.get("record_hash", ""))[:16]

    is_auto = approval_status == "auto_dispatched"
    if approval_status == "approved":
        dispatch_mode = f"APPROVED / RESOLVED BY {approved_by.upper()}"
        subject = f"ARGUS RESOLVED (APPROVED) · {machine_name} — {fault_name}"
        sev_badge = "RESOLVED"
        sev_color = "#2E8B57"
    elif approval_status == "denied":
        dispatch_mode = f"DENIED BY {approved_by.upper()} — ESCALATE IMMEDIATELY"
        subject = f"ARGUS ESCALATION (DENIED) · {machine_name} — {fault_name}"
        sev_badge = "DENIED"
        sev_color = "#E10600"
    elif is_auto:
        dispatch_mode = "AUTO-DISPATCHED"
        subject = f"ARGUS {severity} ALERT · {machine_name} — {fault_name}"
        sev_badge = severity
        sev_color = "#E10600" if severity in ("CRITICAL", "HIGH") else "#FF5A00" if severity == "MEDIUM" else "#D9B226"
    else:
        dispatch_mode = "PENDING HUMAN APPROVAL"
        subject = f"ARGUS {severity} ALERT · {machine_name} — {fault_name}"
        sev_badge = severity
        sev_color = "#E10600" if severity in ("CRITICAL", "HIGH") else "#FF5A00" if severity == "MEDIUM" else "#D9B226"

    plain = (
        f"ARGUS 3D FACTORY FLOOR ALERT\n"
        f"====================================\n"
        f"Event ID       : #{event_id}\n"
        f"Machine / Zone : {machine_name}\n"
        f"Fault          : {fault_name} ({event_type})\n"
        f"Severity       : {severity}\n"
        f"Category       : {category}\n"
        f"Root Cause     : {root_cause}\n"
        f"Dispatch Mode  : {dispatch_mode}\n"
        f"Notified Roles : {', '.join(roles_for_recipient)}\n"
        f"Timestamp      : {timestamp}\n"
        f"Audit Hash     : {record_hash}...\n\n"
        f"Observe:\n{observe or fault_name}\n\n"
        f"Recommended Action:\n{decide or proposed_action}\n"
    )

    html = f"""<!DOCTYPE html>
<html>
<body style="margin:0;padding:20px;background:#141414;font-family:Arial,Helvetica,sans-serif;color:#111111;">
  <table width="100%" cellspacing="0" cellpadding="0">
    <tr>
      <td align="center">
        <table width="620" cellspacing="0" cellpadding="0" style="max-width:620px;background:#ffffff;border:3px solid #0A0A0A;">
          <tr>
            <td style="background:#0A0A0A;padding:18px 24px;border-bottom:4px solid #D9B226;">
              <table width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="color:#D9B226;font-size:22px;font-weight:800;letter-spacing:1px;">ARGUS 3D FACTORY FLOOR</td>
                  <td align="right">
                    <span style="display:inline-block;padding:5px 10px;background:{sev_color};color:#ffffff;font-weight:700;font-size:12px;">
                      {sev_badge}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <h2 style="margin:0 0 6px 0;font-size:20px;color:#0A0A0A;">{machine_name} — {fault_name}</h2>
              <p style="margin:0 0 18px 0;font-size:14px;color:#444444;">Dispatch mode: <strong>{dispatch_mode}</strong></p>
              <table width="100%" cellspacing="0" cellpadding="6" style="border-top:2px solid #0A0A0A;border-bottom:2px solid #0A0A0A;font-size:14px;">
                <tr><td width="150" style="color:#555555;"><strong>Event ID</strong></td><td>#{event_id}</td></tr>
                <tr><td style="color:#555555;"><strong>Category / Cause</strong></td><td>{category} · {root_cause}</td></tr>
                <tr><td style="color:#555555;"><strong>Notified Roles</strong></td><td>{', '.join(roles_for_recipient)}</td></tr>
                <tr><td style="color:#555555;"><strong>Timestamp</strong></td><td>{timestamp}</td></tr>
                <tr><td style="color:#555555;"><strong>Observation</strong></td><td>{observe or proposed_action}</td></tr>
                <tr><td style="color:#555555;"><strong>Action</strong></td><td><strong>{decide or proposed_action}</strong></td></tr>
                <tr><td style="color:#555555;"><strong>SHA-256 Ref</strong></td><td style="font-family:monospace;">{record_hash}...</td></tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="background:#0A0A0A;color:#C2C2C2;padding:12px 24px;font-size:12px;">
              Sent automatically by ARGUS 3D Factory Floor Alert Dispatcher
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""

    return subject, plain, html


def send_real_smtp_mail(payload: Dict[str, Any]) -> Dict[str, Any]:
    cfg = load_smtp_settings()
    if not cfg["configured"]:
        err = "SMTP credentials missing in argus/.env"
        _record_mail_audit(payload, [], "FAILED", err)
        return {"ok": False, "status": "FAILED", "error": err, "recipients": []}

    notified_roles = payload.get("notified_roles") or ["Maintenance"]
    targets = resolve_recipients(notified_roles, cfg)
    if not targets:
        err = "No recipient email addresses configured"
        _record_mail_audit(payload, [], "FAILED", err)
        return {"ok": False, "status": "FAILED", "error": err, "recipients": []}

    sent_to: List[str] = []
    errors: List[str] = []

    with MAIL_SMTP_LOCK:
        for attempt in range(2):
            sent_to = []
            errors = []
            try:
                with smtplib.SMTP(cfg["host"], cfg["port"], timeout=22) as server:
                    server.ehlo()
                    server.starttls()
                    server.ehlo()
                    server.login(cfg["username"], cfg["password"])

                    for to_addr, roles_for_recipient in targets:
                        subject, plain_text, html_text = build_email_bodies(payload, roles_for_recipient)
                        msg = MIMEMultipart("alternative")
                        msg["Subject"] = subject
                        msg["From"] = f"ARGUS 3D Alert <{cfg['username']}>"
                        msg["To"] = to_addr
                        msg.attach(MIMEText(plain_text, "plain", "utf-8"))
                        msg.attach(MIMEText(html_text, "html", "utf-8"))
                        server.sendmail(cfg["username"], [to_addr], msg.as_string())
                        sent_to.append(to_addr)
                break
            except smtplib.SMTPAuthenticationError as exc:
                errors.append(f"SMTP auth failed: {exc}")
                break
            except Exception as exc:
                errors.append(f"SMTP delivery failed: {exc}")
                if attempt == 0:
                    time.sleep(0.6)

    ok = len(sent_to) > 0 and len(errors) == 0
    status = "SENT" if ok else "FAILED"
    err_msg = "; ".join(errors) if errors else None
    masked_sent = [mask_email(a) for a in sent_to]
    _record_mail_audit(payload, masked_sent, status, err_msg)

    return {
        "ok": ok,
        "status": status,
        "recipients": masked_sent,
        "error": err_msg,
        "sent_at": datetime.now().strftime("%H:%M:%S"),
    }


def run_vision_inspection(image_data_url: str) -> Dict[str, Any]:
    """
    Analyze a captured CCTV / uploaded factory frame with OpenCV 5.0 HSV + contour analysis
    matching ARGUS's 5-class PPE & Fire/Smoke categories.
    """
    t0 = time.perf_counter()
    if not HAS_OPENCV:
        return {"ok": False, "error": "OpenCV (cv2) not available on this host"}
    if not image_data_url or "," not in image_data_url:
        return {"ok": False, "error": "Missing base64 image payload"}

    b64_part = image_data_url.split(",", 1)[1]
    if len(b64_part) > 10 * 1024 * 1024:
        return {"ok": False, "error": "Image too large (max 10 MB)"}

    raw_bytes = base64.b64decode(b64_part)
    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if frame is None:
        return {"ok": False, "error": "Could not decode uploaded image"}

    h, w = frame.shape[:2]
    if w > 900:
        scale = 900.0 / w
        frame = cv2.resize(frame, (int(w * scale), int(h * scale)))
        h, w = frame.shape[:2]

    hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
    annotated = frame.copy()
    detections: List[Dict[str, Any]] = []
    violations: List[Dict[str, Any]] = []
    min_area = max(180, int(h * w * 0.004))

    # 1. Fire / Flame hotspots (saturated luminous red-orange + yellow core)
    flame_a = cv2.inRange(hsv, (0, 135, 195), (22, 255, 255))
    flame_b = cv2.inRange(hsv, (165, 135, 195), (180, 255, 255))
    flame_mask = cv2.bitwise_or(flame_a, flame_b)
    kernel = np.ones((5, 5), np.uint8)
    flame_mask = cv2.morphologyEx(flame_mask, cv2.MORPH_CLOSE, kernel)
    cnts, _ = cv2.findContours(flame_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    fire_detected = False
    for c in cnts:
        area = cv2.contourArea(c)
        if area < min_area:
            continue
        x, y, bw, bh = cv2.boundingRect(c)
        # Skip thin flat orange vest strips unless bright yellow-white core exists inside
        roi_v = hsv[y:y + bh, x:x + bw, 2]
        roi_h = hsv[y:y + bh, x:x + bw, 0]
        hot_core = float(np.mean((roi_v > 235) & (roi_h < 18)))
        if bh / max(1, bw) > 0.55 or hot_core > 0.12 or area > h * w * 0.04:
            if float(np.mean(roi_v)) > 205 and float(np.mean(roi_h < 18)) > 0.45:
                fire_detected = True
                conf = round(min(0.98, 0.72 + hot_core * 0.4), 2)
                det = {"label": "fire_flame", "confidence": conf, "bbox": [x, y, x + bw, y + bh]}
                detections.append(det)
                violations.append(det)
                cv2.rectangle(annotated, (x, y), (x + bw, y + bh), (0, 6, 225), 3)
                cv2.putText(annotated, f"FIRE {int(conf * 100)}%", (x, max(22, y - 8)),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.65, (0, 6, 225), 2)

    # 2. High-Vis Safety Vest (saturated yellow-lime or safety orange torso block)
    vest_mask = cv2.bitwise_or(
        cv2.inRange(hsv, (18, 110, 130), (35, 255, 255)),
        cv2.inRange(hsv, (5, 135, 130), (17, 255, 230)),
    )
    vest_mask = cv2.morphologyEx(vest_mask, cv2.MORPH_CLOSE, kernel)
    vest_cnts, _ = cv2.findContours(vest_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    vest_boxes: List[Tuple[int, int, int, int]] = []
    for c in vest_cnts:
        area = cv2.contourArea(c)
        if area < min_area * 1.4:
            continue
        x, y, bw, bh = cv2.boundingRect(c)
        # Skip pure flame detections already marked
        if fire_detected and float(np.mean(hsv[y:y + bh, x:x + bw, 0] < 16)) > 0.65:
            continue
        if y > int(h * 0.25):
            vest_boxes.append((x, y, bw, bh))
            det = {"label": "safety_vest", "confidence": 0.86, "bbox": [x, y, x + bw, y + bh]}
            detections.append(det)
            cv2.rectangle(annotated, (x, y), (x + bw, y + bh), (38, 178, 217), 2)
            cv2.putText(annotated, "VEST OK", (x, max(22, y - 6)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.55, (38, 178, 217), 2)

    # 3. Skin / Person head-torso search when analyzing worker photos
    skin_mask = cv2.inRange(hsv, (2, 42, 85), (20, 165, 240))
    skin_mask = cv2.morphologyEx(skin_mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    skin_cnts, _ = cv2.findContours(skin_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    head_candidates: List[Tuple[int, int, int, int]] = []
    for c in skin_cnts:
        area = cv2.contourArea(c)
        if area < max(120, int(h * w * 0.0025)):
            continue
        x, y, bw, bh = cv2.boundingRect(c)
        if y < int(h * 0.65) and bw < w * 0.45 and bh < h * 0.45:
            head_candidates.append((x, y, bw, bh))

    # Inspect head region above vests or detected faces for Helmet + Goggles
    if vest_boxes and not head_candidates:
        vx, vy, vbw, vbh = vest_boxes[0]
        head_candidates.append((vx + vbw // 6, max(4, vy - int(vbh * 0.68)), max(28, int(vbw * 0.68)), max(28, int(vbh * 0.62))))

    for hx, hy, hbw, hbh in head_candidates[:2]:
        top_y = max(0, hy - int(hbh * 0.65))
        cap_roi = hsv[top_y:max(top_y + 10, hy + int(hbh * 0.25)), max(0, hx - 8):min(w, hx + hbw + 8)]
        if cap_roi.size == 0:
            continue
        helmet_px = cv2.inRange(cap_roi, (16, 110, 140), (36, 255, 255))
        white_cap = cv2.inRange(cap_roi, (0, 0, 210), (180, 35, 255))
        blue_cap = cv2.inRange(cap_roi, (95, 110, 110), (130, 255, 255))
        cap_ratio = float(np.mean((helmet_px > 0) | (white_cap > 0) | (blue_cap > 0)))
        if cap_ratio > 0.14:
            det = {"label": "helmet", "confidence": round(min(0.95, 0.68 + cap_ratio), 2), "bbox": [hx, top_y, hx + hbw, hy + 8]}
            detections.append(det)
            cv2.rectangle(annotated, (hx, top_y), (hx + hbw, hy + 8), (38, 178, 217), 2)
            cv2.putText(annotated, "HELMET OK", (hx, max(18, top_y - 6)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.55, (38, 178, 217), 2)
        else:
            det = {"label": "no_helmet", "confidence": 0.84, "bbox": [hx, hy, hx + hbw, hy + hbh]}
            detections.append(det)
            violations.append(det)
            cv2.rectangle(annotated, (hx, hy), (hx + hbw, hy + hbh), (0, 6, 225), 3)
            cv2.putText(annotated, "NO HELMET!", (hx, max(20, hy - 8)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 6, 225), 2)

        # Eye-band goggles check
        goggle_roi = hsv[hy:min(h, hy + max(10, int(hbh * 0.5))), hx:min(w, hx + hbw)]
        if goggle_roi.size > 0:
            dark_lens = float(np.mean(goggle_roi[:, :, 2] < 72))
            cyan_lens = float(np.mean((goggle_roi[:, :, 0] >= 80) & (goggle_roi[:, :, 0] <= 115) & (goggle_roi[:, :, 1] > 80)))
            if dark_lens > 0.16 or cyan_lens > 0.14:
                detections.append({"label": "goggles", "confidence": 0.78, "bbox": [hx, hy, hx + hbw, hy + int(hbh * 0.45)]})
            else:
                v_g = {"label": "no_goggle", "confidence": 0.74, "bbox": [hx, hy, hx + hbw, hy + int(hbh * 0.45)]}
                detections.append(v_g)
                violations.append(v_g)

    # 4. If a person torso contour is visible (skin/head without vest), flag missing vest ('none')
    if head_candidates and not vest_boxes and not fire_detected:
        hx, hy, hbw, hbh = head_candidates[0]
        ty1 = min(h - 10, hy + hbh)
        ty2 = min(h, ty1 + int(hbh * 1.9))
        tx1 = max(0, hx - int(hbw * 0.45))
        tx2 = min(w, hx + int(hbw * 1.45))
        v_none = {"label": "none", "confidence": 0.81, "bbox": [tx1, ty1, tx2, ty2]}
        detections.append(v_none)
        violations.append(v_none)
        cv2.rectangle(annotated, (tx1, ty1), (tx2, ty2), (0, 6, 225), 3)
        cv2.putText(annotated, "NO SAFETY VEST!", (tx1, max(20, ty1 - 8)),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.58, (0, 6, 225), 2)

    ok_enc, enc = cv2.imencode(".jpg", annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 84])
    annotated_url = image_data_url
    if ok_enc:
        annotated_url = "data:image/jpeg;base64," + base64.b64encode(enc.tobytes()).decode("ascii")

    latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    summary: Dict[str, int] = {}
    for d in detections:
        summary[d["label"]] = summary.get(d["label"], 0) + 1

    return {
        "ok": True,
        "engine": "OpenCV 5.0 HSV+Contour Vision Bridge",
        "fire_detected": fire_detected,
        "detections": detections,
        "violations": violations,
        "summary": summary,
        "latency_ms": latency_ms,
        "annotated_data_url": annotated_url,
    }


def _record_mail_audit(payload: Dict[str, Any], recipients: List[str], status: str, error: Optional[str]) -> None:
    row = {
        "timestamp": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "event_id": payload.get("event_id"),
        "machine_name": payload.get("machine_name", "Factory Floor"),
        "fault_name": payload.get("fault_name", "Incident"),
        "severity": str(payload.get("severity", "high")).upper(),
        "status": status,
        "recipients": recipients,
        "error": error,
    }
    with MAIL_AUDIT_LOCK:
        MAIL_AUDIT_LOG.insert(0, row)
        if len(MAIL_AUDIT_LOG) > 50:
            del MAIL_AUDIT_LOG[50:]


class Argus3DHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def log_message(self, format: str, *args: Any) -> None:
        # Keep daemon logs clean
        pass

    def _send_json(self, code: int, data: Dict[str, Any]) -> None:
        body = json.dumps(data).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/mail/status":
            cfg = load_smtp_settings()
            self._send_json(200, {
                "configured": cfg["configured"],
                "host": cfg["host"],
                "port": cfg["port"],
                "sender": mask_email(cfg["username"]),
                "roles": {k: mask_email(v) for k, v in cfg["role_map"].items()},
            })
            return

        if parsed.path == "/api/mail/audit":
            with MAIL_AUDIT_LOCK:
                items = list(MAIL_AUDIT_LOG)
            self._send_json(200, {"emails": items})
            return

        if parsed.path == "/api/vision/status":
            self._send_json(200, {
                "ok": HAS_OPENCV,
                "opencv": cv2.__version__ if HAS_OPENCV else None,
                "classes": ["helmet", "safety_vest", "goggles", "no_helmet", "no_goggle", "none", "fire_flame"],
            })
            return

        if parsed.path == "/api/graphify/summary":
            self._send_json(200, graphify_bridge.get_graph_summary())
            return

        if parsed.path == "/":
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        length = int(self.headers.get("Content-Length", "0") or "0")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            payload = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(400, {"ok": False, "error": "Invalid JSON body"})
            return

        if parsed.path == "/api/mail/send":
            result = send_real_smtp_mail(payload)
            self._send_json(200 if result["ok"] else 502, result)
            return

        if parsed.path == "/api/mail/test":
            test_payload = {
                "event_id": 0,
                "machine_name": "Factory Floor (SMTP Test)",
                "event_type": "system_test",
                "severity": "medium",
                "category": "technical",
                "root_cause": "Human/Manual",
                "fault_name": "Manual Email Verification",
                "observe": "Presenter triggered a live mail test from ARGUS 3D Factory Floor.",
                "decide": "Confirm Gmail SMTP alert pipeline is operational.",
                "proposed_action": "Verify email delivery in recipient inbox.",
                "approval_status": "auto_dispatched",
                "notified_roles": ["Maintenance", "Area supervisor"],
                "record_hash": "0000000000000000",
            }
            result = send_real_smtp_mail(test_payload)
            self._send_json(200 if result["ok"] else 502, result)
            return

        if parsed.path == "/api/vision/inspect":
            result = run_vision_inspection(str(payload.get("image") or ""))
            self._send_json(200 if result.get("ok") else 400, result)
            return

        if parsed.path == "/api/graphify/query":
            result = graphify_bridge.query_graph(str(payload.get("query") or ""))
            self._send_json(200 if result.get("ok") else 400, result)
            return

        if parsed.path == "/api/graphify/rebuild":
            result = graphify_bridge.rebuild_graph()
            self._send_json(200 if result.get("ok") else 500, result)
            return

        self._send_json(404, {"ok": False, "error": "Endpoint not found"})


def main() -> None:
    mimetypes.add_type("font/woff2", ".woff2")
    mimetypes.add_type("font/woff", ".woff")
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer(("127.0.0.1", port), Argus3DHandler)
    print(f"ARGUS 3D server listening on http://127.0.0.1:{port}/", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
