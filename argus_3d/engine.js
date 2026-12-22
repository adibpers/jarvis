/**
 * ARGUS 3D Factory Floor — Simulation, Reasoning, Audit & Backend Sync Engine
 */
(function (global) {
  'use strict';

  const ARGUS = (global.ARGUS = global.ARGUS || {});
  const CFG = ARGUS.FACTORY_CONFIG;
  const LIMITS = ARGUS.SENSOR_LIMITS;
  const sha256Sync = ARGUS.sha256Sync;

  const GENESIS_HASH = '0'.repeat(64);
  const SEV_RANK = { nominal: 0, low: 1, medium: 2, high: 3, critical: 4 };

  function nowTimestamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return (
      d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
      p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds())
    );
  }

  function canonicalPayload(entry) {
    return [
      entry.prev_hash,
      entry.timestamp,
      entry.machine_name,
      entry.event_type,
      entry.severity,
      entry.root_cause,
      entry.proposed_action,
    ].join('|');
  }

  function evaluateTemperature(val) {
    for (const band of LIMITS.temperatureBands) {
      if (val >= band.min && val < band.max) {
        return band;
      }
    }
    return LIMITS.temperatureBands[0];
  }

  function evaluateSensor(machineId, sensorKey, value) {
    const spec = LIMITS[machineId] && LIMITS[machineId][sensorKey];
    if (!spec) return { severity: 'nominal', limitText: 'nominal' };

    if (spec.kind === 'temperature') {
      const band = evaluateTemperature(value);
      let limitText = '< 70 °C';
      if (band.severity === 'low') limitText = '70 °C (low)';
      else if (band.severity === 'medium') limitText = '85 °C (medium)';
      else if (band.severity === 'high') limitText = '100 °C (high)';
      else if (band.severity === 'critical') limitText = '120 °C (critical)';
      return { severity: band.severity, limitText };
    }

    if (spec.kind === 'low') {
      if (value <= spec.critical) return { severity: 'critical', limitText: `${spec.critical} (critical min)` };
      if (value <= spec.high) return { severity: 'high', limitText: `${spec.high} (high min)` };
      if (value <= spec.warning) return { severity: 'medium', limitText: `${spec.warning} (warning min)` };
      return { severity: 'nominal', limitText: `>= ${spec.normalMin}` };
    }

    // kind === 'high'
    if (value >= spec.critical) return { severity: 'critical', limitText: `${spec.critical} (critical)` };
    if (value >= spec.high) return { severity: 'high', limitText: `${spec.high} (high)` };
    if (value >= spec.warning) return { severity: 'medium', limitText: `${spec.warning} (warning)` };
    return { severity: 'nominal', limitText: `<= ${spec.normalMax}` };
  }

  function computePolylineMeta(route) {
    const segLengths = [];
    let total = 0;
    for (let i = 0; i < route.length - 1; i++) {
      const dx = route[i + 1][0] - route[i][0];
      const dz = route[i + 1][1] - route[i][1];
      const len = Math.hypot(dx, dz);
      segLengths.push(len);
      total += len;
    }
    return { segLengths, total: Math.max(total, 0.001) };
  }

  function samplePolyline(route, meta, dist) {
    let d = ((dist % meta.total) + meta.total) % meta.total;
    for (let i = 0; i < meta.segLengths.length; i++) {
      const len = meta.segLengths[i];
      if (d <= len || i === meta.segLengths.length - 1) {
        const t = len > 0 ? d / len : 0;
        const p0 = route[i];
        const p1 = route[i + 1];
        const x = p0[0] + (p1[0] - p0[0]) * t;
        const z = p0[1] + (p1[1] - p0[1]) * t;
        const yaw = Math.atan2(p1[0] - p0[0], p1[1] - p0[1]);
        return { x, z, yaw };
      }
      d -= len;
    }
    return { x: route[0][0], z: route[0][1], yaw: 0 };
  }

  class FactoryEngine {
    constructor(onChange, onEvent, onMailResult) {
      this.onChange = onChange || (() => {});
      this.onEvent = onEvent || (() => {});
      this.onMailResult = onMailResult || (() => {});
      this.backendOnline = false;
      this.backendMachines = [];
      this.backendStatusText = 'Backend: offline';
      this.mailStatus = { checked: false, configured: false, label: 'Mail: checking...', sender: '' };
      this.autoMailEnabled = true;
      this.mailAudit = [];
      this._mailTimers = {};
      this.selectedMachineId = null;

      this.auditLog = [];
      this.verificationResult = null;
      this.tampered = false;
      this._cleanAuditBackup = null;

      this.reasoningQueue = []; // sorted most severe first
      this.pendingActions = []; // PPE, Fire, critical mechanical approvals
      this.shelvedActions = []; // ISA-18.2 shelved alerts (5m snooze)
      this.firstUpEventId = null;
      this.ppeHeatmap = []; // recent violation coordinates in floor space
      this.graphifyStatus = { available: false, node_count: 0, edge_count: 0, community_count: 0, html_url: null };
      this.activeFireCall = false;
      this.lastStepTickMs = 0;
      this._nextEventId = 1;
      this._clock = 0;
      this._historyClock = 0;
      this.nearbyEStopId = null;
      this.lastVisionResult = null;

      this.machines = {};
      this.workers = [];
      this.entryGate = {
        workerId: 'worker_a',
        label: 'Worker A',
        code: 'W-101 · Patel',
        compliant: true,
        missing: [],
        timestamp: nowTimestamp(),
      };

      this._initAllState(true);
    }

    _initAllState(seedBootEvent) {
      this.machines = {};
      for (const mCfg of CFG.machines) {
        const sensors = {};
        const reported = {};
        const corruptions = {};
        const drifts = {};
        const history = {};
        for (const sCfg of mCfg.sensors) {
          const spec = LIMITS[mCfg.id][sCfg.key];
          sensors[sCfg.key] = spec.nominal;
          reported[sCfg.key] = spec.nominal;
          corruptions[sCfg.key] = { active: false, mode: 'jump', frozenValue: spec.nominal };
          drifts[sCfg.key] = { active: false, startVal: spec.nominal, targetVal: spec.nominal, elapsed: 0, duration: CFG.timing.slowDriftSeconds };
          history[sCfg.key] = Array.from({ length: 30 }, () => spec.nominal);
        }
        this.machines[mCfg.id] = {
          cfg: mCfg,
          sensors,
          reported,
          corruptions,
          drifts,
          history,
          status: 'RUNNING',
          severity: 'nominal',
          activeFault: null,
          lastSignature: 'nominal',
          spinFactor: 1.0,
          stoppedByCritical: false,
          estopped: false,
          repairDispatch: null,
          fx: {
            shake: false,
            steam: false,
            sparks: false,
            fire: false,
            jam: false,
            slip: false,
            leak: false,
            misalign: false,
            fanStopped: false,
          },
        };
      }

      this.workers = CFG.workers.map((w) => {
        const meta = computePolylineMeta(w.route);
        const startDist = w.phase * meta.total;
        const pos = samplePolyline(w.route, meta, startDist);
        return {
          id: w.id,
          label: w.label,
          code: w.code,
          role: w.role,
          hasHelmet: w.hasHelmet !== false,
          hasVest: w.hasVest !== false,
          hasGoggles: w.hasGoggles !== false,
          hasGloves: w.hasGloves !== false,
          hasBoots: w.hasBoots !== false,
          speed: w.speed,
          route: w.route,
          meta,
          dist: startDist,
          x: pos.x,
          z: pos.z,
          yaw: pos.yaw,
          inHardHatZone: false,
          inGate: false,
          inViolation: false,
          missingItems: [],
          violationAlerted: false,
          pausedOverride: false,
          repairTask: null,
          repairWorking: false,
        };
      });

      this.pendingActions = [];
      this.reasoningQueue = [];
      this.shelvedActions = [];
      this.firstUpEventId = null;
      this.ppeHeatmap = [];
      this.activeFireCall = false;
      this.verificationResult = null;
      this.tampered = false;
      this._cleanAuditBackup = null;

      if (seedBootEvent) {
        this.auditLog = [];
        this._nextEventId = 1;
        this._appendAuditEntry({
          machine_id: 'floor',
          machine_name: 'Factory Floor',
          event_type: 'system',
          severity: 'nominal',
          category: 'technical',
          root_cause: 'Unknown',
          proposed_action: 'Floor baseline initialized — all 9 machines nominal.',
          approval_status: 'auto_dispatched',
          approved_by: 'ARGUS System',
        });
      }
    }

    resetFloor() {
      const keepLog = this.tampered && this._cleanAuditBackup ? this._cleanAuditBackup : null;
      this._initAllState(false);
      if (keepLog) {
        this.auditLog = keepLog.map((e) => ({ ...e }));
      }
      this._appendAuditEntry({
        machine_id: 'floor',
        machine_name: 'Factory Floor',
        event_type: 'system',
        severity: 'nominal',
        category: 'technical',
        root_cause: 'Unknown',
        proposed_action: 'Floor reset — all sensors, machines, PPE states, and hash chain restored.',
        approval_status: 'auto_dispatched',
        approved_by: 'Presenter Reset',
      });
      this.verificationResult = null;
      this.onChange();
    }

    selectMachine(id) {
      this.selectedMachineId = id;
      this.onChange();
    }

    setSensorValue(machineId, sensorKey, rawValue, isSliderDrag = false) {
      const m = this.machines[machineId];
      if (!m || !(sensorKey in m.sensors)) return;
      const spec = LIMITS[machineId][sensorKey];
      const clamped = Math.max(spec.min, Math.min(spec.max, Number(rawValue)));
      m.sensors[sensorKey] = clamped;
      // Stop active drift on manual drag so user keeps direct control
      if (m.drifts[sensorKey].active) {
        m.drifts[sensorKey].active = false;
      }
      this._isSliderChange = !!isSliderDrag;
      this._evaluateMachine(machineId, true);
      this._isSliderChange = false;
      this._pushMachineHistory(machineId);
      this.onChange();
    }

    getSensorProjection(machineId, sensorKey) {
      const m = this.machines[machineId];
      if (!m) return null;
      const spec = LIMITS[machineId] && LIMITS[machineId][sensorKey];
      const hist = m.history && m.history[sensorKey];
      const drift = m.drifts && m.drifts[sensorKey];
      const val = m.reported[sensorKey];
      if (!spec || !hist || hist.length < 3) return null;

      let ratePerSec = 0;
      if (drift && drift.active && drift.duration > 0) {
        ratePerSec = (drift.targetVal - drift.startVal) / drift.duration;
      } else {
        const prev = hist[Math.max(0, hist.length - 4)];
        ratePerSec = (val - prev) / 3.0;
      }
      if (Math.abs(ratePerSec) < 0.08) return null;

      let targetVal = null;
      let targetLabel = null;
      if (spec.kind === 'temperature') {
        if (ratePerSec > 0 && val < 120) {
          targetVal = val < 70 ? 70 : val < 85 ? 85 : val < 100 ? 100 : 120;
          targetLabel = val < 70 ? 'LOW (70 °C)' : val < 85 ? 'MED (85 °C)' : val < 100 ? 'HIGH (100 °C)' : 'CRIT (120 °C)';
        }
      } else if (spec.kind === 'low') {
        if (ratePerSec < 0 && val > spec.critical) {
          targetVal = val > spec.warning ? spec.warning : val > spec.high ? spec.high : spec.critical;
          targetLabel = val > spec.warning ? 'WARN' : val > spec.high ? 'HIGH' : 'CRIT';
        }
      } else {
        if (ratePerSec > 0 && val < spec.critical) {
          targetVal = val < spec.warning ? spec.warning : val < spec.high ? spec.high : spec.critical;
          targetLabel = val < spec.warning ? 'WARN' : val < spec.high ? 'HIGH' : 'CRIT';
        }
      }

      if (targetVal === null) return { ratePerSec, etaSeconds: null, targetLabel: null };
      const eta = Math.max(0, Math.round((targetVal - val) / ratePerSec));
      return { ratePerSec, etaSeconds: eta, targetLabel };
    }

    getPlantKPIs(agvState = null) {
      const ids = Object.keys(this.machines);
      let running = 0;
      let sumScore = 0;
      for (const id of ids) {
        const m = this.machines[id];
        if (m.status === 'RUNNING') running++;
        if (m.severity === 'nominal') sumScore += 100;
        else if (m.severity === 'low') sumScore += 80;
        else if (m.severity === 'medium') sumScore += 55;
        else if (m.severity === 'high') sumScore += 25;
      }
      const healthPct = ids.length ? Math.round(sumScore / ids.length) : 100;
      const totalItems = this.workers.length * 5;
      const missingCount = this.workers.reduce((acc, w) => acc + this._getMissingPPE(w).length, 0);
      const ppeCompliancePct = totalItems ? Math.round(((totalItems - missingCount) / totalItems) * 100) : 100;
      return {
        runningCount: running,
        totalCount: ids.length,
        healthPct,
        ppeCompliancePct,
        activeAlarms: this.pendingActions.length,
        shelvedCount: this.shelvedActions.length,
        unitsShipped: agvState ? agvState.stackCount : 1,
      };
    }

    shelvePending(eventId, durationSec = 300) {
      const idx = this.pendingActions.findIndex((e) => e.event_id === eventId);
      if (idx === -1) return;
      const [ev] = this.pendingActions.splice(idx, 1);
      ev.approval_status = 'shelved';
      ev.shelvedUntilMs = Date.now() + durationSec * 1000;
      this.shelvedActions.unshift(ev);
      this._appendAuditEntry({
        machine_id: ev.machine_id,
        machine_name: ev.machine_name,
        event_type: ev.event_type,
        severity: ev.severity,
        category: ev.category,
        root_cause: ev.root_cause,
        proposed_action: `SHELVED 5m: ${ev.proposed_action}`,
        approval_status: 'shelved',
        approved_by: 'Supervisor (ISA-18.2)',
      });
      this.onChange();
    }

    unshelveAction(eventId) {
      const idx = this.shelvedActions.findIndex((e) => e.event_id === eventId);
      if (idx === -1) return;
      const [ev] = this.shelvedActions.splice(idx, 1);
      ev.approval_status = 'pending';
      delete ev.shelvedUntilMs;
      this.pendingActions.unshift(ev);
      this.onChange();
    }

    async probeGraphify() {
      if (global.location && global.location.protocol === 'file:') return;
      try {
        const res = await fetch('/api/graphify/summary');
        if (res.ok) {
          const data = await res.json();
          if (data.ok) {
            this.graphifyStatus = data;
            this.onChange();
          }
        }
      } catch (_) {}
    }

    _pushMachineHistory(machineId) {
      const m = this.machines[machineId];
      if (!m || !m.history) return;
      for (const sCfg of m.cfg.sensors) {
        const arr = m.history[sCfg.key];
        if (!arr) continue;
        arr.push(m.reported[sCfg.key]);
        if (arr.length > 60) arr.shift();
      }
    }

    toggleMachineEStop(machineId) {
      const m = this.machines[machineId];
      if (!m) return null;
      if (m.estopped) {
        m.estopped = false;
        this._restoreMachineToNominal(machineId);
        this.pendingActions = this.pendingActions.filter((p) => p.machine_id !== machineId);
        this._appendAuditEntry({
          machine_id: machineId,
          machine_name: m.cfg.name,
          event_type: 'safety',
          severity: 'nominal',
          category: 'safety',
          root_cause: 'Human/Manual',
          proposed_action: `Floor Emergency E-Stop reset on ${m.cfg.name} — line restarted.`,
          approval_status: 'approved',
          approved_by: 'Floor Operator',
        });
        this.onChange();
        return false;
      }

      m.estopped = true;
      m.stoppedByCritical = true;
      m.status = 'STOPPED';
      m.severity = 'high';
      m.activeFault = 'Emergency E-Stop Pressed';
      m.lastSignature = 'estop:high:safety';
      this._pushReasoningEvent({
        machine_id: machineId,
        machine_name: m.cfg.name,
        event_type: 'safety',
        severity: 'high',
        category: 'safety',
        root_cause: 'Human/Manual',
        fault_name: 'Emergency E-Stop Pressed',
        observe: `Floor Emergency E-Stop pedestal triggered directly beside ${m.cfg.name}.`,
        decide: `Hold ${m.cfg.shortName} locked out; inspect zone before resetting E-Stop mushroom switch.`,
        proposed_action: `Lock out & inspect ${m.cfg.name} (E-Stop active) before manual reset.`,
        requires_approval: true,
        auto_sent: false,
      });
      this.onChange();
      return true;
    }

    _dispatchTechForMachine(machineId) {
      const m = this.machines[machineId];
      if (!m) return;
      const preferId = (machineId === 'cabinet' || machineId === 'cooling') ? 'worker_d' : 'worker_c';
      const tech = this.workers.find((w) => w.id === preferId && !w.inViolation)
        || this.workers.find((w) => !w.inViolation && !w.pausedOverride)
        || this.workers.find((w) => w.id === preferId);
      if (!tech) return;

      const mc = m.cfg;
      const tx = mc.walkCam ? mc.walkCam.pos[0] : mc.position[0];
      const tz = mc.position[2] + mc.footprint[1] / 2 + 0.95;
      tech.pausedOverride = false;
      tech.repairWorking = false;
      tech.repairTask = {
        machineId,
        targetX: tx,
        targetZ: tz,
        faceX: mc.position[0],
        faceZ: mc.position[2],
        phase: 'walk',
        workTimer: 0,
      };
      m.repairDispatch = {
        workerLabel: tech.label,
        active: true,
      };
    }

    ingestVisionResult(res) {
      if (!res || !res.ok) return;
      this.lastVisionResult = res;
      const violations = res.violations || [];
      if (violations.length === 0 && !res.fire_detected) {
        this.onChange();
        return;
      }

      const labels = [...new Set(violations.map((v) => v.label))];
      const hasFire = !!res.fire_detected || labels.includes('fire_flame');
      const sev = hasFire ? 'critical' : (labels.length >= 2 ? 'high' : 'medium');
      const readable = labels.map((l) => l.replace('_', ' ')).join(', ');

      this._pushReasoningEvent({
        machine_id: hasFire ? 'oven' : 'vision_cam',
        machine_name: 'CCTV Vision Bridge',
        event_type: hasFire ? 'fire' : 'ppe',
        severity: sev,
        category: 'safety',
        root_cause: hasFire ? 'Operational' : 'Human/Manual',
        fault_name: hasFire ? 'Vision: Fire / Flame Detected' : `Vision PPE Violation (${readable})`,
        observe: `Live OpenCV inspection detected ${violations.length} alert(s): ${readable} (${res.latency_ms} ms).`,
        decide: hasFire
          ? 'Trigger immediate thermal shutdown and call Fire and safety.'
          : `Dispatch safety warning for vision-flagged PPE breach (${readable}).`,
        proposed_action: hasFire
          ? `Respond to CCTV fire detection (${readable}) & alert Fire/Safety.`
          : `Enforce PPE correction for CCTV capture (${readable}).`,
        requires_approval: true,
        auto_sent: false,
        is_fire: hasFire,
      });
      this.onChange();
    }

    startSlowDrift(machineId, sensorKey) {
      const m = this.machines[machineId];
      if (!m || !(sensorKey in m.sensors)) return;
      const spec = LIMITS[machineId][sensorKey];
      const d = m.drifts[sensorKey];
      if (d.active) {
        d.active = false;
        this.onChange();
        return;
      }
      d.active = true;
      d.elapsed = 0;
      d.duration = CFG.timing.slowDriftSeconds;
      d.startVal = m.sensors[sensorKey];
      if (spec.kind === 'temperature') {
        d.targetVal = Math.min(spec.max, 128);
      } else if (spec.kind === 'low') {
        d.targetVal = Math.max(spec.min, spec.critical * 0.45);
      } else {
        d.targetVal = Math.min(spec.max, spec.critical * 1.15);
      }
      this.onChange();
    }

    toggleCorruptSensor(machineId, sensorKey, forceActive, forceMode) {
      const m = this.machines[machineId];
      if (!m || !(sensorKey in m.corruptions)) return;
      const corr = m.corruptions[sensorKey];
      const nextActive = typeof forceActive === 'boolean' ? forceActive : !corr.active;
      if (forceMode) corr.mode = forceMode;
      corr.active = nextActive;
      if (corr.active && corr.mode === 'freeze') {
        corr.frozenValue = m.sensors[sensorKey];
      }
      this._evaluateMachine(machineId, true);
      this.onChange();
    }

    setCorruptMode(machineId, sensorKey, mode) {
      const m = this.machines[machineId];
      if (!m || !(sensorKey in m.corruptions)) return;
      const corr = m.corruptions[sensorKey];
      corr.mode = mode === 'freeze' ? 'freeze' : 'jump';
      if (corr.active && corr.mode === 'freeze') {
        corr.frozenValue = m.sensors[sensorKey];
      }
      this._evaluateMachine(machineId, true);
      this.onChange();
    }

    toggleWorkerPPE(workerId, field, value) {
      const w = this.workers.find((item) => item.id === workerId);
      if (!w) return;
      const map = {
        helmet: 'hasHelmet',
        vest: 'hasVest',
        goggles: 'hasGoggles',
        gloves: 'hasGloves',
        boots: 'hasBoots',
      };
      const prop = map[field];
      if (!prop) return;
      w[prop] = typeof value === 'boolean' ? value : !w[prop];
      if (w.hasHelmet && w.hasVest && w.hasGoggles && w.hasGloves && w.hasBoots) {
        w.pausedOverride = false;
      }
      this._checkWorkerZoneCompliance(w);
      this.onChange();
    }

    _computeReportedValue(machineId, sensorKey) {
      const m = this.machines[machineId];
      const phys = m.sensors[sensorKey];
      const corr = m.corruptions[sensorKey];
      if (!corr || !corr.active) return phys;

      if (corr.mode === 'freeze') {
        return corr.frozenValue;
      }

      // Jump mode: sharp anomalous jump outside normal band
      const spec = LIMITS[machineId][sensorKey];
      const phase = Math.floor(this._clock * 2.4) % 3;
      if (spec.kind === 'temperature') {
        return [148, 134, 152][phase];
      }
      if (spec.kind === 'low') {
        return [0, spec.critical * 0.2, spec.max][phase];
      }
      return [spec.max * 0.96, spec.critical * 1.12, spec.max * 0.9][phase];
    }

    _evaluateMachine(machineId, emitEvent) {
      const m = this.machines[machineId];
      if (!m) return;

      // Update reported values first
      const corruptedKeys = [];
      for (const sCfg of m.cfg.sensors) {
        const key = sCfg.key;
        m.reported[key] = this._computeReportedValue(machineId, key);
        if (m.corruptions[key].active) {
          corruptedKeys.push(sCfg);
        }
      }

      // Reset FX flags
      Object.keys(m.fx).forEach((k) => { m.fx[k] = false; });

      if (m.estopped) {
        m.status = 'STOPPED';
        m.severity = 'high';
        m.activeFault = 'Emergency E-Stop Pressed';
        m.stoppedByCritical = true;
        return;
      }

      // 1. Check sensor corruption FIRST (Technical root cause, not a machine fault)
      if (corruptedKeys.length > 0) {
        const sCfg = corruptedKeys[0];
        const corr = m.corruptions[sCfg.key];
        const reportedVal = m.reported[sCfg.key];
        const physVal = m.sensors[sCfg.key];
        m.status = 'WARNING';
        m.severity = 'high';
        m.activeFault = 'Sensor corrupted';
        m.stoppedByCritical = false;

        const sig = `corrupt:${sCfg.key}:${corr.mode}`;
        if (emitEvent && m.lastSignature !== sig) {
          m.lastSignature = sig;
          this._pushReasoningEvent({
            machine_id: machineId,
            machine_name: m.cfg.name,
            event_type: 'sensor_corrupted',
            severity: 'high',
            category: 'technical',
            root_cause: 'Technical',
            fault_name: 'Sensor corrupted',
            observe: `${m.cfg.name}: ${sCfg.label} ${corr.mode === 'freeze' ? 'froze at' : 'jumped to'} ${reportedVal.toFixed(sCfg.decimals)} ${sCfg.unit} while physical machine stays at ${physVal.toFixed(sCfg.decimals)} ${sCfg.unit}.`,
            decide: `Flag ${sCfg.label} probe for recalibration; keep ${m.cfg.shortName} running normally.`,
            proposed_action: `Recalibrate ${sCfg.label} sensor on ${m.cfg.name}.`,
            requires_approval: false,
            auto_sent: true,
          });
        }
        return;
      }

      // 2. Evaluate real physical sensors against limits
      let worstRank = 0;
      let worstSeverity = 'nominal';
      const breached = [];

      for (const sCfg of m.cfg.sensors) {
        const val = m.sensors[sCfg.key];
        const res = evaluateSensor(machineId, sCfg.key, val);
        const rank = SEV_RANK[res.severity];
        if (rank > 0) {
          breached.push({ sCfg, val, severity: res.severity, limitText: res.limitText, rank });
        }
        if (rank > worstRank) {
          worstRank = rank;
          worstSeverity = res.severity;
        }
      }

      if (breached.length === 0) {
        m.status = 'RUNNING';
        m.severity = 'nominal';
        m.activeFault = null;
        m.stoppedByCritical = false;
        m.lastSignature = 'nominal';
        return;
      }

      // Sort breached sensors by severity desc
      breached.sort((a, b) => b.rank - a.rank);
      const top = breached[0];
      const diag = this._classifyMachineFault(machineId, m, breached, top);

      m.severity = diag.severity;
      m.activeFault = diag.fault;
      m.stoppedByCritical = diag.severity === 'critical';

      if (m.stoppedByCritical) {
        m.status = m.spinFactor <= 0.08 ? 'STOPPED' : 'FAULT';
      } else if (diag.severity === 'high') {
        m.status = 'FAULT';
      } else {
        m.status = 'WARNING';
      }

      const sig = `${diag.fault}:${diag.severity}:${diag.event_type}`;
      if (emitEvent && m.lastSignature !== sig) {
        m.lastSignature = sig;
        this._pushReasoningEvent({
          machine_id: machineId,
          machine_name: m.cfg.name,
          event_type: diag.event_type,
          severity: diag.severity,
          category: diag.category,
          root_cause: diag.root_cause,
          fault_name: diag.fault,
          observe: `${m.cfg.name}: ${top.sCfg.label} reached ${top.val.toFixed(top.sCfg.decimals)} ${top.sCfg.unit} (limit ${top.limitText}).`,
          decide: diag.decide,
          proposed_action: diag.proposed_action,
          requires_approval: diag.requires_approval,
          auto_sent: diag.auto_sent,
          is_fire: diag.is_fire || false,
        });
      }
    }

    _classifyMachineFault(machineId, m, breached, top) {
      const hasKey = (k) => breached.find((b) => b.sCfg.key === k);
      const tempItem = breached.find((b) => LIMITS[machineId][b.sCfg.key].kind === 'temperature');

      if (machineId === 'oven') {
        const smokeItem = hasKey('smoke_flame');
        if (smokeItem) {
          m.fx.fire = true;
          m.fx.steam = true;
          return {
            fault: 'Fire',
            event_type: 'fire',
            severity: smokeItem.severity === 'critical' ? 'critical' : 'high',
            category: 'safety',
            root_cause: 'Environmental',
            decide: 'Stop oven feed, activate suppression, evacuate zone, and place call to Fire and safety.',
            proposed_action: 'Emergency oven shutdown and fire response in Industrial oven bay.',
            requires_approval: true,
            auto_sent: false,
            is_fire: true,
          };
        }
        if (tempItem) {
          m.fx.steam = true;
          return {
            fault: 'Temperature spike',
            event_type: 'temperature',
            severity: tempItem.severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Throttle heating elements and dispatch thermal inspection automatically.',
            proposed_action: `Automatic temperature escalation for ${m.cfg.name} (${tempItem.val.toFixed(0)} °C).`,
            requires_approval: false,
            auto_sent: true,
          };
        }
      }

      if (machineId === 'conveyor') {
        const jam = hasKey('jam_sensor');
        const speed = hasKey('belt_speed');
        const cur = hasKey('motor_current');
        if (jam || (speed && cur)) {
          m.fx.jam = true;
          return {
            fault: 'Mechanical jam',
            event_type: 'conveyor',
            severity: (jam || speed || cur).severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Halt Line 1 drive motor and clear physical obstruction from the belt.',
            proposed_action: 'Stop Conveyor belt (Line 1) and dispatch maintenance to clear jam.',
            requires_approval: true,
            auto_sent: false,
          };
        }
        if (speed) {
          m.fx.slip = true;
          return {
            fault: 'Belt slip',
            event_type: 'conveyor',
            severity: speed.severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Re-tension drive belt and inspect roller grip on Line 1.',
            proposed_action: 'Re-tension belt on Conveyor belt (Line 1).',
            requires_approval: true,
            auto_sent: false,
          };
        }
        if (tempItem) {
          m.fx.steam = true;
          return {
            fault: 'Motor overheat',
            event_type: 'temperature',
            severity: tempItem.severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Reduce belt load and inspect drive motor cooling.',
            proposed_action: `Auto-alert for Line 1 motor overheat (${tempItem.val.toFixed(0)} °C).`,
            requires_approval: false,
            auto_sent: true,
          };
        }
        if (cur) {
          m.fx.sparks = cur.rank >= 3;
          return {
            fault: 'Motor overload',
            event_type: 'conveyor',
            severity: cur.severity,
            category: 'mechanical',
            root_cause: 'Human/Manual',
            decide: 'Reduce product load on Line 1 and inspect drive current draw.',
            proposed_action: 'Reduce conveyor load and inspect drive motor.',
            requires_approval: true,
            auto_sent: false,
          };
        }
      }

      if (machineId === 'robot_arm') {
        const pos = hasKey('pos_error');
        const vib = hasKey('vibration');
        if (pos) {
          m.fx.shake = true;
          return {
            fault: 'Collision stop',
            event_type: 'mechanical',
            severity: pos.severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Freeze robot joint motion and check pick-and-place fixture clearance.',
            proposed_action: 'Halt Robotic assembly arm and verify cell clearance.',
            requires_approval: true,
            auto_sent: false,
          };
        }
        if (vib) {
          m.fx.shake = true;
          return {
            fault: 'Excess vibration',
            event_type: 'mechanical',
            severity: vib.severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Inspect arm wrist servo bearings for excessive vibration.',
            proposed_action: 'Pause Robotic assembly arm for servo inspection.',
            requires_approval: true,
            auto_sent: false,
          };
        }
        if (tempItem) {
          m.fx.steam = true;
          return {
            fault: 'Joint overheat',
            event_type: 'temperature',
            severity: tempItem.severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Throttle arm cycle rate and notify maintenance automatically.',
            proposed_action: `Auto-alert for Robotic assembly arm joint overheat (${tempItem.val.toFixed(0)} °C).`,
            requires_approval: false,
            auto_sent: true,
          };
        }
      }

      if (machineId === 'cnc') {
        const vib = hasKey('vibration');
        const cool = hasKey('coolant_level');
        if (vib) {
          m.fx.shake = true;
          return {
            fault: 'Excess vibration',
            event_type: 'mechanical',
            severity: vib.severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Pause cutting pass and inspect spindle tool balance.',
            proposed_action: 'Halt CNC spindle and inspect cutting tool.',
            requires_approval: true,
            auto_sent: false,
          };
        }
        if (tempItem) {
          m.fx.steam = true;
          return {
            fault: 'Spindle overheat',
            event_type: 'temperature',
            severity: tempItem.severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Boost coolant feed and notify maintenance automatically.',
            proposed_action: `Auto-alert for CNC spindle overheat (${tempItem.val.toFixed(0)} °C).`,
            requires_approval: false,
            auto_sent: true,
          };
        }
        if (cool) {
          m.fx.steam = true;
          return {
            fault: 'Spindle overheat',
            event_type: 'mechanical',
            severity: cool.severity,
            category: 'mechanical',
            root_cause: 'Human/Manual',
            decide: 'Refill CNC coolant reservoir before spindle temperature climbs.',
            proposed_action: 'Refill CNC coolant tank and verify flow.',
            requires_approval: true,
            auto_sent: false,
          };
        }
      }

      if (machineId === 'press') {
        const pres = hasKey('oil_pressure');
        if (pres) {
          m.fx.leak = true;
          return {
            fault: 'Pressure loss',
            event_type: 'mechanical',
            severity: pres.severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Lock hydraulic ram and inspect manifold seals for pressure drop.',
            proposed_action: 'Lock Hydraulic press and inspect hydraulic seals.',
            requires_approval: true,
            auto_sent: false,
          };
        }
        if (tempItem) {
          m.fx.steam = true;
          return {
            fault: 'Oil overheat',
            event_type: 'temperature',
            severity: tempItem.severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Cycle hydraulic cooler and notify maintenance automatically.',
            proposed_action: `Auto-alert for Hydraulic press oil temperature (${tempItem.val.toFixed(0)} °C).`,
            requires_approval: false,
            auto_sent: true,
          };
        }
      }

      if (machineId === 'packaging') {
        m.fx.misalign = true;
        return {
          fault: 'Sensor misalignment',
          event_type: 'mechanical',
          severity: top.severity,
          category: 'mechanical',
          root_cause: 'Mechanical',
          decide: 'Re-align packaging guide rails and verify optical sensor target.',
          proposed_action: 'Re-align Packaging station guide rails and optical sensor.',
          requires_approval: true,
          auto_sent: false,
        };
      }

      if (machineId === 'compressor') {
        const pres = hasKey('pressure');
        const vib = hasKey('vibration');
        if (pres) {
          m.fx.leak = true;
          return {
            fault: 'Pressure drop',
            event_type: 'mechanical',
            severity: pres.severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Check air receiver relief valve and downstream manifold leaks.',
            proposed_action: 'Inspect Air compressor intake and relief valve.',
            requires_approval: true,
            auto_sent: false,
          };
        }
        if (vib) {
          m.fx.shake = true;
          return {
            fault: 'Bearing vibration',
            event_type: 'mechanical',
            severity: vib.severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Schedule compressor bearing inspection and check belt mount.',
            proposed_action: 'Inspect Air compressor bearings for wear.',
            requires_approval: true,
            auto_sent: false,
          };
        }
        if (tempItem) {
          m.fx.steam = true;
          return {
            fault: 'Overheating',
            event_type: 'temperature',
            severity: tempItem.severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Open compressor louver vents and alert maintenance automatically.',
            proposed_action: `Auto-alert for Air compressor temperature (${tempItem.val.toFixed(0)} °C).`,
            requires_approval: false,
            auto_sent: true,
          };
        }
      }

      if (machineId === 'cabinet') {
        const load = hasKey('load_current');
        if (load) {
          m.fx.sparks = true;
          return {
            fault: 'Overload',
            event_type: 'mechanical',
            severity: load.severity,
            category: 'technical',
            root_cause: 'Environmental',
            decide: 'Trip auxiliary feeder breaker and inspect cabinet busbar load.',
            proposed_action: 'Shed non-essential load on Electrical control cabinet.',
            requires_approval: true,
            auto_sent: false,
          };
        }
        if (tempItem) {
          m.fx.steam = true;
          return {
            fault: 'Overheating',
            event_type: 'temperature',
            severity: tempItem.severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Increase cabinet fan speed and dispatch automated thermal notice.',
            proposed_action: `Auto-alert for Electrical cabinet temperature (${tempItem.val.toFixed(0)} °C).`,
            requires_approval: false,
            auto_sent: true,
          };
        }
      }

      if (machineId === 'cooling') {
        const fan = hasKey('fan_speed');
        const air = hasKey('airflow');
        if (fan || air) {
          m.fx.fanStopped = true;
          m.fx.steam = true;
          return {
            fault: 'Cooling failure',
            event_type: 'mechanical',
            severity: (fan || air).severity,
            category: 'mechanical',
            root_cause: 'Mechanical',
            decide: 'Switch to backup exhaust damper and inspect blower motor drive.',
            proposed_action: 'Restart Cooling and ventilation unit blower or switch to backup.',
            requires_approval: true,
            auto_sent: false,
          };
        }
        if (tempItem) {
          m.fx.steam = true;
          return {
            fault: 'Cooling failure',
            event_type: 'temperature',
            severity: tempItem.severity,
            category: 'mechanical',
            root_cause: 'Environmental',
            decide: 'Boost ventilation louver intake and notify floor team automatically.',
            proposed_action: `Auto-alert for high floor room temperature (${tempItem.val.toFixed(0)} °C).`,
            requires_approval: false,
            auto_sent: true,
          };
        }
      }

      return {
        fault: 'Fault',
        event_type: 'mechanical',
        severity: top.severity,
        category: 'mechanical',
        root_cause: 'Unknown',
        decide: 'Inspect machine telemetry and clear fault.',
        proposed_action: `Inspect ${m.cfg.name}.`,
        requires_approval: true,
        auto_sent: false,
      };
    }

    _pushReasoningEvent(opts) {
      const notifiedRoles = CFG.severityRouting[opts.severity] || ['Maintenance'];
      if (!this.firstUpEventId || this.reasoningQueue.length === 0) {
        this.firstUpEventId = this._nextEventId;
      }
      const isFirstUp = this.firstUpEventId === this._nextEventId;
      const coolingFault = this.machines.cooling && this.machines.cooling.status !== 'RUNNING';
      const isHeatConseq = coolingFault
        && opts.machine_id !== 'cooling'
        && (opts.event_type === 'temperature' || String(opts.fault_name || '').toLowerCase().includes('overheat'));
      const event = {
        event_id: this._nextEventId,
        timestamp: nowTimestamp(),
        machine_id: opts.machine_id,
        machine_name: opts.machine_name,
        event_type: opts.event_type,
        severity: opts.severity,
        category: opts.category,
        root_cause: opts.root_cause,
        fault_name: opts.fault_name,
        proposed_action: opts.proposed_action,
        approval_status: opts.requires_approval ? 'pending' : 'auto_dispatched',
        approved_by: opts.requires_approval ? null : 'ARGUS Auto-Dispatch',
        auto_sent: !!opts.auto_sent,
        is_fire: !!opts.is_fire,
        isFirstUp,
        consequentialOf: isHeatConseq ? 'Cooling Unit Failure' : null,
        notifiedRoles,
        createdAtMs: Date.now(),
        revealedSteps: 1,
        backendEventId: null,
        steps: [
          { label: 'Observe', text: opts.observe },
          {
            label: 'Reason',
            text: `Severity: ${opts.severity.toUpperCase()} · Category: ${opts.category} · Root cause: ${opts.root_cause}`,
          },
          { label: 'Decide', text: opts.decide },
          {
            label: 'Alert',
            text: opts.auto_sent
              ? `Auto-sent to: ${notifiedRoles.join(', ')}`
              : opts.is_fire
                ? `Call placed to Fire and safety · Notified: ${notifiedRoles.join(', ')}`
                : `Queued for approval · Chain: ${notifiedRoles.join(', ')}`,
            notifiedRoles,
          },
          { label: 'Record', text: '' },
        ],
      };

      const logRow = this._appendAuditEntry({
        machine_id: opts.machine_id,
        machine_name: opts.machine_name,
        event_type: opts.event_type,
        severity: opts.severity,
        category: opts.category,
        root_cause: opts.root_cause,
        proposed_action: opts.proposed_action,
        approval_status: event.approval_status,
        approved_by: event.approved_by,
      });

      event.event_id = logRow.event_id;
      event.record_hash = logRow.record_hash;
      event.prev_hash = logRow.prev_hash;
      event.steps[4].text = `Entry #${logRow.event_id} recorded · hash ${logRow.record_hash.slice(0, 8)}…`;

      if (opts.is_fire) {
        this.activeFireCall = true;
      }

      if (opts.requires_approval) {
        // Upgrade existing pending action for the same machine & fault rather than stacking duplicates on slider drag
        const existingIdx = this.pendingActions.findIndex(
          (p) => p.machine_id === event.machine_id && p.fault_name === event.fault_name
        );
        if (existingIdx !== -1) {
          this.pendingActions.splice(existingIdx, 1);
        }
        this.pendingActions.unshift(event);
        this.pendingActions.sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity] || b.event_id - a.event_id);
      }

      // Queue into ARGUS reasoning panel, sorted most severe first
      const qIdx = this.reasoningQueue.findIndex(
        (q) => q.machine_id === event.machine_id && q.fault_name === event.fault_name
      );
      if (qIdx !== -1) {
        this.reasoningQueue.splice(qIdx, 1);
      }
      this.reasoningQueue.push(event);
      this.reasoningQueue.sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity] || b.event_id - a.event_id);
      if (this.reasoningQueue.length > 8) this.reasoningQueue.length = 8;

      this.onEvent(event);
      this._scheduleMailDispatch(event, !!this._isSliderChange);

      // Forward to FastAPI backend if reachable
      this._postTriggerToBackend(event);
    }

    _appendAuditEntry(data) {
      if (this.tampered && this._cleanAuditBackup) {
        // Keep clean backup up to date only when not tampered; once tampered, Reset restores
      }
      const prevHash = this.auditLog.length > 0 ? this.auditLog[this.auditLog.length - 1].record_hash : GENESIS_HASH;
      const entry = {
        event_id: this._nextEventId++,
        timestamp: data.timestamp || nowTimestamp(),
        machine_id: data.machine_id || 'floor',
        machine_name: data.machine_name || 'Factory Floor',
        event_type: data.event_type || 'simulation',
        source_file: data.machine_name || 'Factory Floor',
        severity: data.severity || 'low',
        category: data.category || 'technical',
        root_cause: data.root_cause || 'Unknown',
        proposed_action: data.proposed_action || '',
        approval_status: data.approval_status || 'auto_dispatched',
        approved_by: data.approved_by || null,
        prev_hash: prevHash,
        record_hash: '',
      };
      entry.record_hash = sha256Sync(canonicalPayload(entry));
      this.auditLog.push(entry);
      return entry;
    }

    _getMissingPPE(w) {
      const missing = [];
      if (!w.hasHelmet) missing.push('helmet');
      if (!w.hasVest) missing.push('safety vest');
      if (!w.hasGoggles) missing.push('goggles');
      if (!w.hasGloves) missing.push('gloves');
      if (!w.hasBoots) missing.push('safety boots');
      return missing;
    }

    _checkWorkerZoneCompliance(w) {
      const hz = CFG.hardHatZone;
      const inside = w.x >= hz.minX && w.x <= hz.maxX && w.z >= hz.minZ && w.z <= hz.maxZ;
      w.inHardHatZone = inside;

      const missing = this._getMissingPPE(w);
      w.missingItems = missing;

      if (inside && missing.length > 0) {
        w.inViolation = true;
        if (!w.violationAlerted) {
          w.violationAlerted = true;
          this.ppeHeatmap.push({ x: w.x, z: w.z, count: missing.length, ts: Date.now() });
          if (this.ppeHeatmap.length > 24) this.ppeHeatmap.shift();
          const sev = missing.length >= 3 ? 'high' : 'medium';
          this._pushReasoningEvent({
            machine_id: w.id,
            machine_name: `Hard-Hat Zone (${w.label})`,
            event_type: 'ppe',
            severity: sev,
            category: 'safety',
            root_cause: 'Human/Manual',
            fault_name: `PPE Violation (${missing.length} missing)`,
            observe: `${w.label} (${w.code}) entered Hard-Hat Zone missing: ${missing.join(', ')}.`,
            decide: `Issue immediate PPE stop warning to ${w.label} until ${missing.join(' & ')} equipped.`,
            proposed_action: `Warn ${w.label} (${w.code}) in Hard-Hat Zone — missing ${missing.join(', ')}.`,
            requires_approval: true,
            auto_sent: false,
            workerId: w.id,
          });
        }
      } else {
        w.inViolation = false;
        if (missing.length === 0) {
          w.violationAlerted = false;
        }
      }
    }

    approvePending(eventId, decision) {
      const idx = this.pendingActions.findIndex((e) => e.event_id === eventId);
      if (idx === -1) return;
      const ev = this.pendingActions[idx];
      this.pendingActions.splice(idx, 1);

      const approved = decision === 'APPROVE';
      ev.approval_status = approved ? 'approved' : 'denied';
      ev.approved_by = 'Supervisor';

      if (approved) {
        if (ev.machine_id && ev.machine_id.startsWith('worker_')) {
          const w = this.workers.find((item) => item.id === ev.machine_id);
          if (w) {
            w.hasHelmet = true;
            w.hasVest = true;
            w.hasGoggles = true;
            w.hasGloves = true;
            w.hasBoots = true;
            w.missingItems = [];
            w.inViolation = false;
            w.violationAlerted = false;
            w.pausedOverride = false;
          }
        } else if (ev.machine_id && this.machines[ev.machine_id]) {
          this.machines[ev.machine_id].estopped = false;
          this._restoreMachineToNominal(ev.machine_id);
          this._dispatchTechForMachine(ev.machine_id);
        }
        if (ev.is_fire) {
          this.activeFireCall = this.pendingActions.some((p) => p.is_fire);
        }
      }

      const logRow = this._appendAuditEntry({
        machine_id: ev.machine_id,
        machine_name: ev.machine_name,
        event_type: ev.event_type,
        severity: approved ? 'nominal' : ev.severity,
        category: ev.category,
        root_cause: ev.root_cause,
        proposed_action: `${approved ? 'APPROVED' : 'DENIED'}: ${ev.proposed_action}`,
        approval_status: ev.approval_status,
        approved_by: 'Supervisor',
      });

      this._postApprovalToBackend(ev, decision);
      this._sendResolutionMail(ev, decision, logRow);
      this.onChange();
    }

    fixMachine(machineId) {
      const m = this.machines[machineId];
      if (!m) return;
      m.estopped = false;
      this._restoreMachineToNominal(machineId);
      this._dispatchTechForMachine(machineId);
      this.pendingActions = this.pendingActions.filter((p) => p.machine_id !== machineId);
      this.activeFireCall = this.pendingActions.some((p) => p.is_fire);

      this._appendAuditEntry({
        machine_id: machineId,
        machine_name: m.cfg.name,
        event_type: 'simulation',
        severity: 'nominal',
        category: 'mechanical',
        root_cause: 'Human/Manual',
        proposed_action: `Technician cleared faults and restored ${m.cfg.name} to nominal.`,
        approval_status: 'approved',
        approved_by: 'Presenter Fix',
      });
      this.onChange();
    }

    getWorstSeverity() {
      let worst = 0;
      for (const id of Object.keys(this.machines)) {
        const r = SEV_RANK[this.machines[id].severity] || 0;
        if (r > worst) worst = r;
      }
      if (this.workers.some((w) => w.inViolation)) {
        worst = Math.max(worst, SEV_RANK.high);
      }
      return Object.keys(SEV_RANK).find((k) => SEV_RANK[k] === worst) || 'nominal';
    }

    triggerCatalogFault(itemId) {
      const catalog = ARGUS.FAULT_CATALOG || [];
      for (const grp of catalog) {
        const item = grp.items.find((x) => x.id === itemId);
        if (!item) continue;

        if (item.ppe) {
          const w = this.workers.find((wk) => wk.id === item.ppe.workerId);
          if (w) {
            w.x = item.ppe.workerId === 'worker_b' ? 0.5 : item.ppe.workerId === 'worker_c' ? 3.4 : item.ppe.workerId === 'worker_d' ? -4.2 : -2.2;
            w.z = 10.2;
            w.pausedOverride = true;
            w.hasHelmet = item.ppe.helmet !== false;
            w.hasVest = item.ppe.vest !== false;
            w.hasGoggles = item.ppe.goggles !== false;
            w.hasGloves = item.ppe.gloves !== false;
            w.hasBoots = item.ppe.boots !== false;
            w.violationAlerted = false;
            this._checkWorkerZoneCompliance(w);
          }
          this.onChange();
          return { focusTarget: 'hardhat', openWorkers: true };
        }

        const machineId = grp.machineId;
        this._restoreMachineToNominal(machineId);
        const m = this.machines[machineId];
        if (!m) return { focusTarget: 'overview' };

        this.selectMachine(machineId);

        if (item.corrupt) {
          this.toggleCorruptSensor(machineId, item.corrupt.key, true, item.corrupt.mode || 'jump');
        } else if (item.sensors) {
          for (const [k, v] of Object.entries(item.sensors)) {
            if (k in m.sensors) m.sensors[k] = v;
          }
          this._evaluateMachine(machineId, true);
        }

        this.onChange();
        return { focusTarget: machineId, openWorkers: false };
      }
      return { focusTarget: 'overview' };
    }

    _restoreMachineToNominal(machineId) {
      const m = this.machines[machineId];
      if (!m) return;
      m.estopped = false;
      for (const sCfg of m.cfg.sensors) {
        const spec = LIMITS[machineId][sCfg.key];
        m.sensors[sCfg.key] = spec.nominal;
        m.corruptions[sCfg.key].active = false;
        m.drifts[sCfg.key].active = false;
      }
      this._evaluateMachine(machineId, false);
      this._pushMachineHistory(machineId);
    }

    dismissReasoningTop() {
      if (this.reasoningQueue.length > 0) {
        this.reasoningQueue.shift();
        this.onChange();
      }
    }

    selectReasoningEvent(eventId) {
      const idx = this.reasoningQueue.findIndex((e) => e.event_id === eventId);
      if (idx > 0) {
        const [ev] = this.reasoningQueue.splice(idx, 1);
        this.reasoningQueue.unshift(ev);
        this.onChange();
      }
    }

    tamperOneEntry() {
      if (this.auditLog.length === 0) return;
      if (!this.tampered) {
        this._cleanAuditBackup = this.auditLog.map((e) => ({ ...e }));
      }
      // Prefer tampering an earlier incident entry (not the very newest if length > 1)
      const targetIdx = this.auditLog.length > 1 ? this.auditLog.length - 2 : 0;
      const target = this.auditLog[targetIdx];
      target.severity = target.severity === 'low' ? 'critical' : 'low';
      target.proposed_action = `${target.proposed_action} [EDITED]`;
      this.tampered = true;
      this.verifyLog();
    }

    verifyLog() {
      let expectedPrev = GENESIS_HASH;
      for (let i = 0; i < this.auditLog.length; i++) {
        const entry = this.auditLog[i];
        if (entry.prev_hash !== expectedPrev) {
          this.verificationResult = {
            valid: false,
            firstBadId: entry.event_id,
            checkedCount: this.auditLog.length,
            reason: `Chain link mismatch at Entry #${entry.event_id}`,
          };
          this.onChange();
          return this.verificationResult;
        }
        const expectedHash = sha256Sync(canonicalPayload(entry));
        if (entry.record_hash !== expectedHash) {
          this.verificationResult = {
            valid: false,
            firstBadId: entry.event_id,
            checkedCount: this.auditLog.length,
            reason: `Hash mismatch at Entry #${entry.event_id} (record edited)`,
          };
          this.onChange();
          return this.verificationResult;
        }
        expectedPrev = entry.record_hash;
      }

      this.verificationResult = {
        valid: true,
        firstBadId: null,
        checkedCount: this.auditLog.length,
        reason: `All ${this.auditLog.length} entries verified cleanly.`,
      };
      this.onChange();
      return this.verificationResult;
    }

    runPreset(presetName) {
      // Clear transient faults before running a clean showcase preset
      for (const id of Object.keys(this.machines)) {
        this._restoreMachineToNominal(id);
      }
      for (const w of this.workers) {
        w.hasHelmet = true;
        w.hasVest = true;
        w.hasGoggles = true;
        w.hasGloves = true;
        w.hasBoots = true;
        w.missingItems = [];
        w.inViolation = false;
        w.violationAlerted = false;
        w.pausedOverride = false;
      }
      this.reasoningQueue = [];
      this.pendingActions = [];
      this.activeFireCall = false;

      if (presetName === 'oven_overheats') {
        this.selectMachine('oven');
        this.setSensorValue('oven', 'chamber_temp', 126);
        return { focusTarget: 'oven' };
      }

      if (presetName === 'worker_no_helmet') {
        const wb = this.workers.find((w) => w.id === 'worker_b');
        if (wb) {
          // Place Worker B prominently inside the Hard-Hat Zone so violation fires immediately
          wb.x = 0.5;
          wb.z = 10.2;
          wb.dist = wb.meta.total * 0.24;
          wb.pausedOverride = true;
          wb.hasHelmet = false;
          this._checkWorkerZoneCompliance(wb);
        }
        this.onChange();
        return { focusTarget: 'hardhat' };
      }

      if (presetName === 'conveyor_jam') {
        this.selectMachine('conveyor');
        const m = this.machines.conveyor;
        m.sensors.jam_sensor = 90;
        m.sensors.belt_speed = 3;
        m.sensors.motor_current = 46;
        this._evaluateMachine('conveyor', true);
        this.onChange();
        return { focusTarget: 'conveyor' };
      }

      if (presetName === 'sensor_lies') {
        this.selectMachine('conveyor');
        this.toggleCorruptSensor('conveyor', 'motor_temp', true, 'jump');
        return { focusTarget: 'conveyor' };
      }

      if (presetName === 'fire') {
        this.selectMachine('oven');
        const m = this.machines.oven;
        m.sensors.smoke_flame = 94;
        m.sensors.chamber_temp = 132;
        this._evaluateMachine('oven', true);
        this.onChange();
        return { focusTarget: 'oven' };
      }

      return { focusTarget: 'overview' };
    }

    tick(dt, wallDt) {
      const realDt = typeof wallDt === 'number' ? wallDt : dt;
      this._clock += realDt;
      let uiNeedsRefresh = false;

      // 1. Advance slow drifts (~20s real-time ramp), sparkline samples, and spin multipliers
      this._historyClock += realDt;
      const sampleHistory = this._historyClock >= 1.0;
      if (sampleHistory) this._historyClock = 0;

      for (const machineId of Object.keys(this.machines)) {
        const m = this.machines[machineId];
        let driftMoved = false;

        for (const sCfg of m.cfg.sensors) {
          const key = sCfg.key;
          const d = m.drifts[key];
          if (d.active) {
            d.elapsed = Math.min(d.duration, d.elapsed + realDt);
            const t = d.elapsed / d.duration;
            const val = d.startVal + (d.targetVal - d.startVal) * t;
            m.sensors[key] = Number(val.toFixed(sCfg.decimals));
            driftMoved = true;
            if (d.elapsed >= d.duration) {
              d.active = false;
            }
          }
          if (m.corruptions[key].active && m.corruptions[key].mode === 'jump') {
            m.reported[key] = this._computeReportedValue(machineId, key);
            driftMoved = true;
          }
        }

        if (driftMoved) {
          this._evaluateMachine(machineId, true);
          uiNeedsRefresh = true;
        }
        if (sampleHistory) {
          this._pushMachineHistory(machineId);
          if (this.selectedMachineId === machineId) uiNeedsRefresh = true;
        }

        // Smooth spin-down over ~2.5s on critical faults
        const targetSpin = m.stoppedByCritical ? 0.0 : 1.0;
        if (Math.abs(m.spinFactor - targetSpin) > 0.005) {
          const rate = m.stoppedByCritical ? 0.42 : 0.7;
          if (m.spinFactor > targetSpin) {
            m.spinFactor = Math.max(targetSpin, m.spinFactor - dt * rate);
          } else {
            m.spinFactor = Math.min(targetSpin, m.spinFactor + dt * rate);
          }
          if (m.stoppedByCritical && m.spinFactor <= 0.08 && m.status !== 'STOPPED') {
            m.status = 'STOPPED';
            uiNeedsRefresh = true;
          }
        }
      }

      // 2. Advance workers (including repair dispatch walks) + Entry Gate + Hard-Hat Zone checks
      const gate = CFG.entryGate;
      for (const w of this.workers) {
        if (w.repairTask) {
          const rt = w.repairTask;
          if (rt.phase === 'walk') {
            const dx = rt.targetX - w.x;
            const dz = rt.targetZ - w.z;
            const dist = Math.hypot(dx, dz);
            if (dist <= 0.16) {
              w.x = rt.targetX;
              w.z = rt.targetZ;
              w.yaw = Math.atan2(rt.faceX - w.x, rt.faceZ - w.z);
              rt.phase = 'work';
              rt.workTimer = 0;
              w.repairWorking = true;
            } else {
              const step = Math.min(dist, 3.8 * dt);
              w.x += (dx / dist) * step;
              w.z += (dz / dist) * step;
              w.yaw = Math.atan2(dx, dz);
              w.repairWorking = false;
            }
          } else if (rt.phase === 'work') {
            w.yaw = Math.atan2(rt.faceX - w.x, rt.faceZ - w.z);
            w.repairWorking = true;
            rt.workTimer += realDt;
            if (rt.workTimer >= 2.4) {
              const rm = this.machines[rt.machineId];
              if (rm) rm.repairDispatch = null;
              rt.phase = 'return';
              w.repairWorking = false;
              uiNeedsRefresh = true;
            }
          } else {
            const home = samplePolyline(w.route, w.meta, w.dist);
            const dx = home.x - w.x;
            const dz = home.z - w.z;
            const dist = Math.hypot(dx, dz);
            if (dist <= 0.24) {
              w.x = home.x;
              w.z = home.z;
              w.yaw = home.yaw;
              w.repairTask = null;
              w.repairWorking = false;
            } else {
              const step = Math.min(dist, 3.4 * dt);
              w.x += (dx / dist) * step;
              w.z += (dz / dist) * step;
              w.yaw = Math.atan2(dx, dz);
            }
          }
        } else if (!w.pausedOverride) {
          w.dist += w.speed * dt;
          const pos = samplePolyline(w.route, w.meta, w.dist);
          w.x = pos.x;
          w.z = pos.z;
          w.yaw = pos.yaw;
        }

        const gateDist = Math.hypot(w.x - gate.x, w.z - gate.z);
        const insideGate = gateDist <= gate.triggerRadius;
        if (insideGate && !w.inGate) {
          const missing = this._getMissingPPE(w);
          this.entryGate = {
            workerId: w.id,
            label: w.label,
            code: w.code,
            compliant: missing.length === 0,
            missing,
            timestamp: nowTimestamp(),
          };
          uiNeedsRefresh = true;
        }
        w.inGate = insideGate;

        const prevViolation = w.inViolation;
        this._checkWorkerZoneCompliance(w);
        if (w.inViolation !== prevViolation) {
          uiNeedsRefresh = true;
        }
      }

      // 3. Advance 5-step reasoning reveal (~0.6s per step in real wall time) on top active event
      const topReason = this.reasoningQueue[0];
      if (topReason && topReason.revealedSteps < 5) {
        const elapsedMs = Date.now() - topReason.createdAtMs;
        const targetSteps = Math.min(5, 1 + Math.floor(elapsedMs / CFG.timing.reasoningStepMs));
        if (targetSteps > topReason.revealedSteps) {
          topReason.revealedSteps = targetSteps;
          uiNeedsRefresh = true;
        }
      }

      // Expire shelved alarms automatically when 5m timer completes
      if (this.shelvedActions.length > 0) {
        const nowMs = Date.now();
        for (let i = this.shelvedActions.length - 1; i >= 0; i--) {
          if (nowMs >= this.shelvedActions[i].shelvedUntilMs) {
            this.unshelveAction(this.shelvedActions[i].event_id);
          }
        }
      }

      if (uiNeedsRefresh) {
        this.onChange();
      }
    }

    // ── Backend Sync (http://127.0.0.1:8000) ─────────────────────────────────
    async pollBackend() {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1200);
      try {
        const stRes = await fetch(`${CFG.apiBase}/api/status`, { signal: ctrl.signal });
        if (!stRes.ok) throw new Error('status not ok');
        await stRes.json();

        const [macRes, evRes] = await Promise.all([
          fetch(`${CFG.apiBase}/api/machines`, { signal: ctrl.signal }),
          fetch(`${CFG.apiBase}/api/events?limit=25`, { signal: ctrl.signal }),
        ]);
        clearTimeout(timer);

        if (macRes.ok) {
          const mData = await macRes.json();
          this.backendMachines = mData.machines || [];
        }
        if (evRes.ok) {
          await evRes.json();
        }

        if (!this.backendOnline) {
          this.backendOnline = true;
          this.backendStatusText = 'Backend: online';
          this.onChange();
        }
      } catch (_) {
        clearTimeout(timer);
        if (this.backendOnline || this.backendStatusText !== 'Backend: offline') {
          this.backendOnline = false;
          this.backendStatusText = 'Backend: offline';
          this.onChange();
        }
      }
    }

    async _postTriggerToBackend(ev) {
      if (!this.backendOnline) return;
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 1200);
        const res = await fetch(`${CFG.apiBase}/api/simulation/trigger`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            event_type: ev.event_type,
            severity: ev.severity,
            category: ev.category,
            proposed_action: ev.proposed_action,
          }),
        });
        clearTimeout(timer);
        if (res.ok) {
          const data = await res.json();
          if (data.event_id) ev.backendEventId = data.event_id;
        }
      } catch (_) {
        this.backendOnline = false;
        this.backendStatusText = 'Backend: offline';
      }
    }

    async _postApprovalToBackend(ev, decision) {
      if (!this.backendOnline || !ev.backendEventId) return;
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 1200);
        await fetch(`${CFG.apiBase}/api/approvals`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            event_id: ev.backendEventId,
            action: decision === 'APPROVE' ? 'APPROVE' : 'DENY',
            user: 'Presenter',
          }),
        });
        clearTimeout(timer);
      } catch (_) {
        this.backendOnline = false;
        this.backendStatusText = 'Backend: offline';
      }
    }

    // ── Real Gmail SMTP Mail Relay (via argus_3d/server.py) ──────────────────
    async probeMailServer() {
      if (global.location && global.location.protocol === 'file:') {
        this.mailStatus = { checked: true, configured: false, label: 'Mail: local file mode', sender: '' };
        this.onChange();
        return;
      }
      try {
        const res = await fetch('/api/mail/status');
        if (!res.ok) throw new Error('Mail API unavailable');
        const data = await res.json();
        this.mailStatus = {
          checked: true,
          configured: !!data.configured,
          label: data.configured ? `Mail: SMTP Ready (${data.sender})` : 'Mail: No SMTP creds',
          sender: data.sender || '',
        };
        await this.refreshMailAudit();
      } catch (_) {
        this.mailStatus = { checked: true, configured: false, label: 'Mail: offline (use server.py)', sender: '' };
      }
      this.onChange();
    }

    async refreshMailAudit() {
      if (!this.mailStatus.configured) return;
      try {
        const res = await fetch('/api/mail/audit');
        if (res.ok) {
          const data = await res.json();
          this.mailAudit = data.emails || [];
          this.onChange();
        }
      } catch (_) {}
    }

    toggleAutoMail() {
      this.autoMailEnabled = !this.autoMailEnabled;
      this.onChange();
      return this.autoMailEnabled;
    }

    _scheduleMailDispatch(ev, debounceSlider) {
      if (!this.autoMailEnabled || !this.mailStatus.configured) return;
      const key = ev.machine_id || 'floor';
      if (this._mailTimers[key]) {
        clearTimeout(this._mailTimers[key]);
        delete this._mailTimers[key];
      }
      if (debounceSlider) {
        this._mailTimers[key] = setTimeout(() => {
          delete this._mailTimers[key];
          this._sendMailNow(ev);
        }, 650);
      } else {
        this._sendMailNow(ev);
      }
    }

    async _sendMailNow(ev) {
      if (!this.mailStatus.configured) return;
      try {
        const res = await fetch('/api/mail/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event_id: ev.event_id,
            machine_name: ev.machine_name,
            event_type: ev.event_type,
            severity: ev.severity,
            category: ev.category,
            root_cause: ev.root_cause,
            fault_name: ev.fault_name,
            observe: ev.steps && ev.steps[0] ? ev.steps[0].text : '',
            decide: ev.steps && ev.steps[2] ? ev.steps[2].text : ev.proposed_action,
            proposed_action: ev.proposed_action,
            approval_status: ev.approval_status,
            timestamp: ev.timestamp,
            notified_roles: ev.notifiedRoles || ['Maintenance'],
            record_hash: ev.record_hash || '',
          }),
        });
        const data = await res.json();
        await this.refreshMailAudit();
        this.onMailResult(data, ev);
      } catch (err) {
        this.onMailResult({ ok: false, status: 'FAILED', error: String(err) }, ev);
      }
    }

    async _sendResolutionMail(ev, decision, auditRow) {
      if (!this.autoMailEnabled || !this.mailStatus.configured) return;
      const approved = decision === 'APPROVE';
      try {
        const res = await fetch('/api/mail/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event_id: (auditRow && auditRow.event_id) || ev.event_id,
            machine_name: ev.machine_name,
            event_type: ev.event_type,
            severity: approved ? 'low' : ev.severity,
            category: ev.category,
            root_cause: ev.root_cause,
            fault_name: ev.fault_name,
            observe: `Supervisor acted on Event #${ev.event_id}: ${ev.fault_name}.`,
            decide: approved
              ? `Action APPROVED (${ev.proposed_action}). Technician dispatched and station restoring.`
              : `Action DENIED (${ev.proposed_action}). Escalate to Area supervisor immediately.`,
            proposed_action: `${approved ? 'APPROVED' : 'DENIED'}: ${ev.proposed_action}`,
            approval_status: approved ? 'approved' : 'denied',
            approved_by: 'Supervisor',
            timestamp: (auditRow && auditRow.timestamp) || nowTimestamp(),
            notified_roles: ev.notifiedRoles || ['Maintenance'],
            record_hash: (auditRow && auditRow.record_hash) || ev.record_hash || '',
          }),
        });
        const data = await res.json();
        await this.refreshMailAudit();
        this.onMailResult(data, {
          ...ev,
          machine_name: `${ev.machine_name} (${approved ? 'Approved' : 'Denied'})`,
        });
      } catch (err) {
        this.onMailResult({ ok: false, status: 'FAILED', error: String(err) }, ev);
      }
    }

    async sendTestMail() {
      if (!this.mailStatus.configured) {
        return { ok: false, error: 'Start argus_3d/server.py on port 8080 to enable SMTP email.' };
      }
      try {
        const res = await fetch('/api/mail/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const data = await res.json();
        await this.refreshMailAudit();
        return data;
      } catch (err) {
        return { ok: false, error: String(err) };
      }
    }
  }

  ARGUS.evaluateSensor = evaluateSensor;
  ARGUS.FactoryEngine = FactoryEngine;
})(window);
