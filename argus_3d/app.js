/**
 * ARGUS 3D Factory Floor — UI Controller, Fault Library, Toast Popups, Audio & Mini-Map
 */
(function (global) {
  'use strict';

  const ARGUS = (global.ARGUS = global.ARGUS || {});
  const CFG = ARGUS.FACTORY_CONFIG;
  const LIMITS = ARGUS.SENSOR_LIMITS;
  const FAULT_CATALOG = ARGUS.FAULT_CATALOG;
  const FactoryEngine = ARGUS.FactoryEngine;
  const FactoryScene = ARGUS.FactoryScene;
  const FactoryAudio = ARGUS.FactoryAudio;
  const evaluateSensor = ARGUS.evaluateSensor;

  const appShell = document.getElementById('app-shell');
  const stageMain = document.getElementById('stage-main');
  const canvasHost = document.getElementById('canvas-host');
  const backendStatusEl = document.getElementById('btn-backend-status');
  const mailStatusEl = document.getElementById('btn-mail-status');
  const gateStatusEl = document.getElementById('gate-status');
  const tourListEl = document.getElementById('tour-list');
  const toastHostEl = document.getElementById('toast-host');
  const walkCrosshairEl = document.getElementById('walk-crosshair');
  const walkHintBarEl = document.getElementById('walk-hint-bar');
  const estopPromptEl = document.getElementById('estop-prompt');

  const btnCamMode = document.getElementById('btn-cam-mode');
  const btnMatrix = document.getElementById('btn-matrix');
  const btnProblems = document.getElementById('btn-problems');
  const btnMoreProblems = document.getElementById('btn-more-problems');
  const btnWorkers = document.getElementById('btn-workers');
  const btnVision = document.getElementById('btn-vision');
  const btnGraph = document.getElementById('btn-graph');
  const btnLog = document.getElementById('btn-log');
  const btnSound = document.getElementById('btn-sound');
  const btnReset = document.getElementById('btn-reset');
  const btnHelp = document.getElementById('btn-help');
  const btnRestoreHud = document.getElementById('btn-restore-hud');

  const kpiHealthEl = document.getElementById('kpi-health');
  const kpiHealthDotEl = document.getElementById('kpi-health-dot');
  const kpiRunningEl = document.getElementById('kpi-running');
  const kpiPpeEl = document.getElementById('kpi-ppe');
  const kpiShippedEl = document.getElementById('kpi-shipped');

  const leftDrawer = document.getElementById('left-drawer');
  const leftPanelTitle = document.getElementById('left-panel-title');
  const leftPanelBody = document.getElementById('left-panel-body');
  const btnBackProblems = document.getElementById('btn-back-problems');
  const btnCloseLeft = document.getElementById('btn-close-left');

  const argusPanel = document.getElementById('argus-panel');
  const btnCollapseArgus = document.getElementById('btn-collapse-argus');
  const btnExpandArgus = document.getElementById('btn-expand-argus');
  const argusShelvedEl = document.getElementById('argus-shelved-host');

  const logDrawer = document.getElementById('log-drawer');
  const btnVerifyLog = document.getElementById('btn-verify-log');
  const btnTamperLog = document.getElementById('btn-tamper-log');
  const btnTestMail = document.getElementById('btn-test-mail');
  const btnCloseLog = document.getElementById('btn-close-log');
  const verifyBanner = document.getElementById('verify-banner');
  const logListEl = document.getElementById('log-list');
  const mailAuditEl = document.getElementById('mail-audit-list');

  const queueCountEl = document.getElementById('queue-count');
  const queueStripEl = document.getElementById('queue-strip');
  const argusPendingEl = document.getElementById('argus-pending-host');
  const argusBodyEl = document.getElementById('argus-body');

  const minimapCanvas = document.getElementById('minimap-canvas');
  const minimapCtx = minimapCanvas.getContext('2d');

  const helpDialog = document.getElementById('help-dialog');
  const btnCloseHelp = document.getElementById('btn-close-help');

  let leftMode = null; // null | 'machine' | 'workers' | 'problems' | 'vision' | 'matrix' | 'graph'
  let renderedLeftSignature = '';
  let lastArgusKey = '';
  let lastLogKey = '';
  let toastSeq = 1;
  let webcamStream = null;
  let visionStatusText = 'OpenCV Bridge: checking…';
  let graphQueryState = { query: '', result: null, loading: false };
  let argusCollapsed = false;

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  // Light-dismiss fallback for <dialog closedby="any">
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    helpDialog.addEventListener('click', (event) => {
      if (event.target !== helpDialog) return;
      const r = helpDialog.getBoundingClientRect();
      const inside = r.top <= event.clientY && event.clientY <= r.bottom && r.left <= event.clientX && event.clientX <= r.right;
      if (!inside) helpDialog.close();
    });
  }
  btnCloseHelp.addEventListener('click', () => helpDialog.close());

  function showToast(title, message, isCritical = false) {
    const id = `toast-${toastSeq++}`;
    const card = document.createElement('div');
    card.className = `toast-card ${isCritical ? 'is-critical' : ''}`;
    card.id = id;
    card.innerHTML = `
      <div class="toast-content">
        <span class="toast-title">${escapeHtml(title)}</span>
        <span class="toast-msg">${escapeHtml(message)}</span>
      </div>
      <button type="button" class="btn" aria-label="Dismiss popup">Dismiss</button>
    `;
    card.querySelector('button').addEventListener('click', () => card.remove());
    toastHostEl.appendChild(card);

    while (toastHostEl.children.length > 3) {
      toastHostEl.firstElementChild.remove();
    }

    setTimeout(() => {
      if (card.parentNode) card.remove();
    }, 6000);
  }

  const audio = new FactoryAudio();

  const engine = new FactoryEngine(
    () => scheduleRender(),
    (ev) => {
      audio.playAlert(ev.severity);
      if (ev.auto_sent) {
        const prefix = ev.event_type === 'sensor_corrupted' ? 'SENSOR CORRUPTED (AUTO)' : 'AUTO-SENT ALERT';
        const roles = (ev.notifiedRoles || []).join(', ');
        showToast(
          `${prefix} · ${ev.machine_name}`,
          `${ev.fault_name} (${ev.severity.toUpperCase()}) · Notified: ${roles}`,
          ev.severity === 'critical'
        );
      }
    },
    (mailRes, ev) => {
      if (mailRes && mailRes.ok) {
        showToast(
          `EMAIL SENT · ${ev.machine_name}`,
          `Delivered via Gmail SMTP to ${(mailRes.recipients || []).join(', ')} at ${mailRes.sent_at}`,
          false
        );
      } else if (mailRes && mailRes.error) {
        showToast(
          `EMAIL FAILED · ${ev.machine_name}`,
          mailRes.error,
          true
        );
      }
    }
  );

  let nearbyEStopId = null;
  let nearbyMachineId = null;

  function updateWalkProximityPrompt() {
    if (scene3d.cameraMode !== 'walk' || (!nearbyEStopId && !nearbyMachineId)) {
      estopPromptEl.hidden = true;
      return;
    }
    const parts = [];
    if (nearbyMachineId) {
      const m = engine.machines[nearbyMachineId];
      if (m) parts.push(`Press F or Click to enter ${m.cfg.shortName}`);
    }
    if (nearbyEStopId) {
      const em = engine.machines[nearbyEStopId];
      parts.push(em && em.estopped ? `Press E to RESET E-Stop` : `Press E for E-Stop`);
    }
    estopPromptEl.hidden = false;
    estopPromptEl.textContent = parts.join(' · ');
  }

  const scene3d = new FactoryScene(canvasHost, engine, {
    onSelectMachine: (machineId) => {
      openMachinePanel(machineId);
    },
    onToggleEStop: (machineId) => {
      const engaged = engine.toggleMachineEStop(machineId);
      if (engaged === null) return;
      audio.playEStop(engaged);
      const m = engine.machines[machineId];
      showToast(
        engaged ? `E-STOP PRESSED · ${m.cfg.shortName}` : `E-STOP RESET · ${m.cfg.shortName}`,
        engaged ? 'Machine halted locally via floor safety pedestal.' : 'Pedestal released and machine restarted.',
        engaged
      );
      renderedLeftSignature = '';
      renderAll();
    },
    onNearbyEStopChange: (machineId) => {
      nearbyEStopId = machineId;
      updateWalkProximityPrompt();
    },
    onNearbyMachineChange: (machineId) => {
      nearbyMachineId = machineId;
      updateWalkProximityPrompt();
    },
    onProximityAudio: (machineId, dist, spinFactor) => {
      audio.updateProximity(machineId, dist, spinFactor);
    },
    onWalkStateChange: ({ mode, pointerLocked }) => {
      const isWalk = mode === 'walk';
      btnCamMode.setAttribute('aria-pressed', String(isWalk));
      btnCamMode.textContent = isWalk ? 'Mode: Walk (V)' : 'Mode: Overview (V)';
      walkHintBarEl.hidden = !isWalk;
      walkCrosshairEl.hidden = !(isWalk && pointerLocked);
      updateWalkProximityPrompt();
    },
  });

  const totalCatalogCount = FAULT_CATALOG.reduce((sum, g) => sum + g.items.length, 0);
  btnMoreProblems.textContent = `All Problems (${totalCatalogCount})`;

  // Build Tour Bar (all 9 machines)
  CFG.machines.forEach((m) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn tour-btn';
    btn.dataset.tourId = m.id;
    btn.textContent = `${m.number}. ${m.shortName}`;
    btn.addEventListener('click', () => {
      scene3d.flyToPreset(m.id);
      openMachinePanel(m.id);
    });
    tourListEl.appendChild(btn);
  });

  function syncViewportInsets() {
    const hudHidden = appShell.classList.contains('is-hud-hidden');
    if (hudHidden) {
      scene3d.setUiInsets({ left: 0, right: 0 });
      return;
    }
    const leftW = leftDrawer.hidden ? 0 : 375;
    const rightW = argusCollapsed ? 0 : 395;
    scene3d.setUiInsets({ left: leftW, right: rightW });
  }

  function syncNavAria() {
    btnMatrix.setAttribute('aria-expanded', String(leftMode === 'matrix' && !leftDrawer.hidden));
    btnWorkers.setAttribute('aria-expanded', String(leftMode === 'workers' && !leftDrawer.hidden));
    btnProblems.setAttribute('aria-expanded', String(leftMode === 'problems' && !leftDrawer.hidden));
    btnVision.setAttribute('aria-expanded', String(leftMode === 'vision' && !leftDrawer.hidden));
    btnGraph.setAttribute('aria-expanded', String(leftMode === 'graph' && !leftDrawer.hidden));
    syncViewportInsets();
  }

  function stopWebcamStream() {
    if (webcamStream) {
      webcamStream.getTracks().forEach((t) => t.stop());
      webcamStream = null;
    }
  }

  function openMachinePanel(machineId) {
    engine.selectMachine(machineId);
    leftMode = 'machine';
    leftDrawer.hidden = false;
    btnBackProblems.hidden = false;
    renderedLeftSignature = '';
    syncNavAria();
    renderAll();
  }

  function toggleProblemsPanel() {
    if (leftMode === 'problems' && !leftDrawer.hidden) {
      closeLeftPanel();
    } else {
      leftMode = 'problems';
      leftDrawer.hidden = false;
      btnBackProblems.hidden = true;
      renderedLeftSignature = '';
      syncNavAria();
      renderAll();
    }
  }

  function toggleWorkersPanel() {
    if (leftMode === 'workers' && !leftDrawer.hidden) {
      closeLeftPanel();
    } else {
      leftMode = 'workers';
      leftDrawer.hidden = false;
      btnBackProblems.hidden = true;
      renderedLeftSignature = '';
      syncNavAria();
      renderAll();
    }
  }

  function toggleMatrixPanel() {
    if (leftMode === 'matrix' && !leftDrawer.hidden) {
      closeLeftPanel();
    } else {
      leftMode = 'matrix';
      leftDrawer.hidden = false;
      btnBackProblems.hidden = true;
      renderedLeftSignature = '';
      syncNavAria();
      renderAll();
    }
  }

  function toggleGraphPanel() {
    if (leftMode === 'graph' && !leftDrawer.hidden) {
      closeLeftPanel();
    } else {
      leftMode = 'graph';
      leftDrawer.hidden = false;
      btnBackProblems.hidden = true;
      renderedLeftSignature = '';
      syncNavAria();
      engine.probeGraphify();
      renderAll();
    }
  }

  function toggleVisionPanel() {
    if (leftMode === 'vision' && !leftDrawer.hidden) {
      closeLeftPanel();
    } else {
      leftMode = 'vision';
      leftDrawer.hidden = false;
      btnBackProblems.hidden = true;
      renderedLeftSignature = '';
      syncNavAria();
      probeVisionStatus();
      renderAll();
    }
  }

  function closeLeftPanel() {
    leftMode = null;
    leftDrawer.hidden = true;
    btnBackProblems.hidden = true;
    engine.selectMachine(null);
    stopWebcamStream();
    renderedLeftSignature = '';
    syncNavAria();
    renderAll();
  }

  function toggleLogDrawer() {
    const nextOpen = logDrawer.hidden;
    logDrawer.hidden = !nextOpen;
    btnLog.setAttribute('aria-expanded', String(nextOpen));
    lastLogKey = '';
    renderAll();
  }

  function toggleCameraMode() {
    const next = scene3d.cameraMode === 'overview' ? 'walk' : 'overview';
    scene3d.setCameraMode(next);
  }

  function toggleSoundMute() {
    const muted = audio.toggleMute();
    btnSound.setAttribute('aria-pressed', String(!muted));
    btnSound.classList.toggle('is-active', !muted);
    btnSound.textContent = muted ? 'Sound: Muted (M)' : 'Sound: ON (M)';
  }

  function toggleHudVisibility() {
    const hidden = appShell.classList.toggle('is-hud-hidden');
    btnRestoreHud.hidden = !hidden;
    syncViewportInsets();
  }

  function setArgusCollapsed(collapsed) {
    argusCollapsed = !!collapsed;
    argusPanel.hidden = argusCollapsed;
    btnExpandArgus.hidden = !argusCollapsed;
    appShell.classList.toggle('is-argus-collapsed', argusCollapsed);
    syncViewportInsets();
  }

  // Event bindings
  btnCamMode.addEventListener('click', toggleCameraMode);
  btnMatrix.addEventListener('click', toggleMatrixPanel);
  btnProblems.addEventListener('click', toggleProblemsPanel);
  btnMoreProblems.addEventListener('click', toggleProblemsPanel);
  btnBackProblems.addEventListener('click', toggleProblemsPanel);
  btnWorkers.addEventListener('click', toggleWorkersPanel);
  btnVision.addEventListener('click', toggleVisionPanel);
  btnGraph.addEventListener('click', toggleGraphPanel);
  btnCloseLeft.addEventListener('click', closeLeftPanel);
  btnCollapseArgus.addEventListener('click', () => setArgusCollapsed(true));
  btnExpandArgus.addEventListener('click', () => setArgusCollapsed(false));
  btnSound.addEventListener('click', toggleSoundMute);
  btnLog.addEventListener('click', toggleLogDrawer);
  btnCloseLog.addEventListener('click', () => {
    logDrawer.hidden = true;
    btnLog.setAttribute('aria-expanded', 'false');
  });

  btnVerifyLog.addEventListener('click', () => {
    engine.verifyLog();
    lastLogKey = '';
    renderLogDrawer();
  });

  btnTamperLog.addEventListener('click', () => {
    engine.tamperOneEntry();
    audio.playAlert('high');
    lastLogKey = '';
    renderLogDrawer();
  });

  btnReset.addEventListener('click', () => {
    engine.resetFloor();
    audio.playConfirm();
    scene3d.flyToPreset('overview');
    lastArgusKey = '';
    lastLogKey = '';
    renderedLeftSignature = '';
    renderAll();
  });

  btnHelp.addEventListener('click', () => {
    if (helpDialog.open) helpDialog.close();
    else helpDialog.showModal();
  });

  backendStatusEl.addEventListener('click', () => {
    engine.pollBackend();
  });

  mailStatusEl.addEventListener('click', () => {
    if (!engine.mailStatus.configured) {
      engine.probeMailServer();
    } else {
      const enabled = engine.toggleAutoMail();
      showToast(
        enabled ? 'Auto-Mail Enabled' : 'Auto-Mail Paused',
        enabled ? 'Incidents will dispatch real Gmail SMTP alerts.' : 'Automatic email alerts paused.',
        false
      );
    }
  });

  btnTestMail.addEventListener('click', async () => {
    btnTestMail.textContent = 'Sending…';
    btnTestMail.disabled = true;
    const res = await engine.sendTestMail();
    btnTestMail.disabled = false;
    btnTestMail.textContent = 'Send test mail';
    lastLogKey = '';
    renderLogDrawer();
    if (res.ok) {
      audio.playConfirm();
      showToast('TEST EMAIL SENT', `Delivered to ${(res.recipients || []).join(', ')}`, false);
    } else {
      showToast('TEST EMAIL FAILED', res.error || 'Check argus/.env SMTP credentials', true);
    }
  });

  btnRestoreHud.addEventListener('click', toggleHudVisibility);

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.preset;
      const res = engine.runPreset(preset);
      if (res && res.focusTarget) {
        scene3d.flyToPreset(res.focusTarget);
      }
      if (preset === 'worker_no_helmet') {
        leftMode = 'workers';
        leftDrawer.hidden = false;
        btnBackProblems.hidden = true;
      } else if (engine.selectedMachineId) {
        leftMode = 'machine';
        leftDrawer.hidden = false;
        btnBackProblems.hidden = false;
      }
      syncNavAria();
      renderedLeftSignature = '';
      lastArgusKey = '';
      lastLogKey = '';
      renderAll();
    });
  });

  global.addEventListener('keydown', (e) => {
    if (e.target && e.target.matches && e.target.matches('input, select, textarea')) return;

    if (e.key === '?') {
      e.preventDefault();
      if (helpDialog.open) helpDialog.close();
      else helpDialog.showModal();
      return;
    }

    if (helpDialog.open) return;

    if (e.key === 'h' || e.key === 'H') {
      toggleHudVisibility();
    } else if (e.key === 'v' || e.key === 'V') {
      toggleCameraMode();
    } else if (e.key === 'm' || e.key === 'M') {
      toggleSoundMute();
    }
  });

  // ── Rendering Helpers ─────────────────────────────────────────────────────
  let renderQueued = false;
  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      renderAll();
    });
  }

  function renderHeader() {
    backendStatusEl.textContent = engine.backendStatusText;
    backendStatusEl.classList.toggle('is-online', engine.backendOnline);

    if (engine.mailStatus.configured) {
      mailStatusEl.textContent = engine.autoMailEnabled
        ? `Mail: ON (${engine.mailStatus.sender})`
        : 'Mail: Paused';
      mailStatusEl.classList.toggle('is-online', engine.autoMailEnabled);
      mailStatusEl.setAttribute('aria-pressed', String(engine.autoMailEnabled));
    } else {
      mailStatusEl.textContent = engine.mailStatus.label;
      mailStatusEl.classList.remove('is-online');
      mailStatusEl.setAttribute('aria-pressed', 'false');
    }

    const eg = engine.entryGate;
    gateStatusEl.textContent = eg.compliant
      ? `GATE: ${eg.label.toUpperCase()} (PPE OK)`
      : `GATE: ${eg.label.toUpperCase()} (NO ${String((eg.missing || []).join('/')).toUpperCase()})`;
    gateStatusEl.classList.toggle('is-violation', !eg.compliant);
    gateStatusEl.classList.toggle('is-healthy', !!eg.compliant);

    const agv = scene3d.getAGVStateForMinimap ? scene3d.getAGVStateForMinimap() : null;
    const kpi = engine.getPlantKPIs(agv);
    if (kpiHealthEl) {
      kpiHealthEl.textContent = `${kpi.healthPct}% Health`;
      kpiRunningEl.textContent = `${kpi.runningCount}/${kpi.totalCount} Run`;
      kpiPpeEl.textContent = `${kpi.ppeCompliancePct}% PPE`;
      kpiShippedEl.textContent = `Shipped: ${kpi.unitsShipped}`;
      kpiHealthDotEl.className = `kpi-dot ${kpi.healthPct >= 90 ? 'is-healthy' : kpi.healthPct >= 65 ? 'is-warn' : 'is-alarm'}`;
    }

    if (engine.graphifyStatus && engine.graphifyStatus.available) {
      btnGraph.textContent = `Graph (${engine.graphifyStatus.node_count})`;
    }

    const worst = engine.getWorstSeverity();
    audio.setFloorState(worst);
    stageMain.classList.toggle('is-critical-frame', worst === 'critical');

    document.querySelectorAll('.tour-btn').forEach((btn) => {
      const m = engine.machines[btn.dataset.tourId];
      const isFault = m && (m.status === 'FAULT' || m.status === 'STOPPED');
      btn.classList.toggle('is-active', engine.selectedMachineId === btn.dataset.tourId);
      btn.classList.toggle('btn-fault-outline', !!isFault);
    });
  }

  function buildMachinePanelDOM(m) {
    leftPanelTitle.textContent = m.cfg.name.toUpperCase();
    leftPanelTitle.classList.toggle('is-alarm', m.status === 'FAULT' || m.status === 'STOPPED');

    let sensorsHtml = '';
    for (const sCfg of m.cfg.sensors) {
      const spec = LIMITS[m.cfg.id][sCfg.key];
      const normalText = spec.kind === 'temperature'
        ? '< 70 °C'
        : `${spec.normalMin}–${spec.normalMax} ${sCfg.unit}`;
      const normLeftPct = ((spec.normalMin - spec.min) / (spec.max - spec.min)) * 100;
      const normWidthPct = ((spec.normalMax - spec.normalMin) / (spec.max - spec.min)) * 100;

      const sparkNormY = ((spec.max - spec.normalMax) / (spec.max - spec.min)) * 30 + 2;
      const sparkNormH = Math.max(2, ((spec.normalMax - spec.normalMin) / (spec.max - spec.min)) * 30);
      const critVal = spec.kind === 'temperature' ? 120 : spec.critical;
      const warnVal = spec.kind === 'temperature' ? 85 : spec.warning;
      const critY = typeof critVal === 'number' ? Math.max(2, Math.min(32, 32 - ((critVal - spec.min) / (spec.max - spec.min)) * 30)) : null;
      const warnY = typeof warnVal === 'number' ? Math.max(2, Math.min(32, 32 - ((warnVal - spec.min) / (spec.max - spec.min)) * 30)) : null;

      sensorsHtml += `
        <div class="sensor-block" id="sblock-${sCfg.key}">
          <div class="sensor-head">
            <label class="sensor-label" for="slider-${sCfg.key}">${escapeHtml(sCfg.label)}</label>
            <span class="sensor-range-text">Normal: ${escapeHtml(normalText)}</span>
          </div>
          <div class="sensor-readout">
            <span class="sensor-number" id="snum-${sCfg.key}">0</span>
            <span class="sensor-unit">${escapeHtml(sCfg.unit)}</span>
            <span class="sensor-range-text" id="sphys-${sCfg.key}" hidden></span>
            <span class="sensor-eta" id="seta-${sCfg.key}" hidden></span>
          </div>
          <svg class="sensor-sparkline" viewBox="0 0 220 34" preserveAspectRatio="none" aria-label="60s trend sparkline">
            <rect x="0" y="${sparkNormY.toFixed(1)}" width="220" height="${sparkNormH.toFixed(1)}" fill="#25251A"></rect>
            ${warnY !== null ? `<line x1="0" y1="${warnY.toFixed(1)}" x2="220" y2="${warnY.toFixed(1)}" stroke="#FF5A00" stroke-width="0.8" stroke-dasharray="3,3"></line>` : ''}
            ${critY !== null ? `<line x1="0" y1="${critY.toFixed(1)}" x2="220" y2="${critY.toFixed(1)}" stroke="#E10600" stroke-width="0.9" stroke-dasharray="2,2"></line>` : ''}
            <polyline id="spark-line-${sCfg.key}" fill="none" stroke="#D9B226" stroke-width="2" points="0,17 220,17"></polyline>
            <circle id="spark-dot-${sCfg.key}" cx="220" cy="17" r="2.6" fill="#FFFFFF"></circle>
          </svg>
          <div class="sensor-bar-track" aria-hidden="true">
            <div class="sensor-bar-normal" style="left:${normLeftPct.toFixed(1)}%;width:${normWidthPct.toFixed(1)}%;"></div>
            <div class="sensor-bar-fill" id="sfill-${sCfg.key}" style="width:0%;"></div>
          </div>
          <input
            type="range"
            class="sensor-slider"
            id="slider-${sCfg.key}"
            min="${spec.min}"
            max="${spec.max}"
            step="${sCfg.step}"
            value="${m.sensors[sCfg.key]}"
          >
          <div class="sensor-actions">
            <button type="button" class="btn" id="drift-${sCfg.key}">Slow drift</button>
            <button type="button" class="btn" id="corrupt-${sCfg.key}" aria-pressed="false">Corrupt sensor</button>
            <select class="sensor-select" id="cmode-${sCfg.key}" aria-label="Corruption mode for ${escapeHtml(sCfg.label)}">
              <option value="jump">Jump</option>
              <option value="freeze">Freeze</option>
            </select>
          </div>
        </div>
      `;
    }

    leftPanelBody.innerHTML = `
      <p class="machine-desc">${escapeHtml(m.cfg.description)}</p>
      <div class="status-line" id="machine-status-line">
        <div>
          <span id="machine-status-word">${escapeHtml(m.status)}</span> ·
          <span id="machine-fault-word">${escapeHtml(m.activeFault || 'Nominal')}</span>
        </div>
        <div class="status-actions">
          <button type="button" class="btn btn-estop" id="btn-estop-machine">E-Stop</button>
          <button type="button" class="btn btn-yellow" id="btn-fix-machine" hidden>Fix machine</button>
        </div>
      </div>
      <div class="sensor-list">${sensorsHtml}</div>
    `;

    document.getElementById('btn-estop-machine').addEventListener('click', () => {
      const engaged = engine.toggleMachineEStop(m.cfg.id);
      if (engaged !== null) audio.playEStop(engaged);
    });

    document.getElementById('btn-fix-machine').addEventListener('click', () => {
      engine.fixMachine(m.cfg.id);
      audio.playConfirm();
    });

    for (const sCfg of m.cfg.sensors) {
      const slider = document.getElementById(`slider-${sCfg.key}`);
      const driftBtn = document.getElementById(`drift-${sCfg.key}`);
      const corruptBtn = document.getElementById(`corrupt-${sCfg.key}`);
      const modeSel = document.getElementById(`cmode-${sCfg.key}`);

      slider.addEventListener('input', () => {
        engine.setSensorValue(m.cfg.id, sCfg.key, parseFloat(slider.value), true);
      });
      driftBtn.addEventListener('click', () => {
        engine.startSlowDrift(m.cfg.id, sCfg.key);
      });
      corruptBtn.addEventListener('click', () => {
        engine.toggleCorruptSensor(m.cfg.id, sCfg.key);
      });
      modeSel.addEventListener('change', () => {
        engine.setCorruptMode(m.cfg.id, sCfg.key, modeSel.value);
      });
    }
  }

  function updateMachinePanelValues(m) {
    const isAlarm = m.status === 'FAULT' || m.status === 'STOPPED';
    leftPanelTitle.classList.toggle('is-alarm', isAlarm);

    const statusLine = document.getElementById('machine-status-line');
    const statusWord = document.getElementById('machine-status-word');
    const faultWord = document.getElementById('machine-fault-word');
    const fixBtn = document.getElementById('btn-fix-machine');
    if (statusLine && statusWord && faultWord) {
      statusLine.className = 'status-line';
      if (m.status === 'WARNING') statusLine.classList.add('is-warning');
      else if (m.status === 'FAULT') statusLine.classList.add('is-fault');
      else if (m.status === 'STOPPED') statusLine.classList.add('is-stopped');
      statusWord.textContent = m.status;
      faultWord.textContent = m.repairDispatch && m.repairDispatch.active
        ? `Nominal · ${m.repairDispatch.workerLabel} inspecting`
        : (m.activeFault || 'Nominal');
      if (fixBtn) fixBtn.hidden = m.status === 'RUNNING';
      const estopBtn = document.getElementById('btn-estop-machine');
      if (estopBtn) {
        estopBtn.classList.toggle('is-engaged', !!m.estopped);
        estopBtn.textContent = m.estopped ? 'Reset E-Stop' : 'E-Stop';
      }
    }

    for (const sCfg of m.cfg.sensors) {
      const spec = LIMITS[m.cfg.id][sCfg.key];
      const phys = m.sensors[sCfg.key];
      const rep = m.reported[sCfg.key];
      const corr = m.corruptions[sCfg.key];
      const drift = m.drifts[sCfg.key];
      const evalRes = evaluateSensor(m.cfg.id, sCfg.key, rep);

      const sblock = document.getElementById(`sblock-${sCfg.key}`);
      const snum = document.getElementById(`snum-${sCfg.key}`);
      const sphys = document.getElementById(`sphys-${sCfg.key}`);
      const sfill = document.getElementById(`sfill-${sCfg.key}`);
      const slider = document.getElementById(`slider-${sCfg.key}`);
      const driftBtn = document.getElementById(`drift-${sCfg.key}`);
      const corruptBtn = document.getElementById(`corrupt-${sCfg.key}`);
      const modeSel = document.getElementById(`cmode-${sCfg.key}`);

      if (!snum) continue;

      snum.textContent = rep.toFixed(sCfg.decimals);
      if (corr.active) {
        sphys.hidden = false;
        sphys.textContent = `(Physical: ${phys.toFixed(sCfg.decimals)} ${sCfg.unit})`;
      } else {
        sphys.hidden = true;
      }

      const pct = Math.max(0, Math.min(100, ((rep - spec.min) / (spec.max - spec.min)) * 100));
      sfill.style.width = `${pct.toFixed(1)}%`;
      sfill.className = 'sensor-bar-fill';
      if (evalRes.severity === 'high' || evalRes.severity === 'critical') sfill.classList.add('is-fault');
      else if (evalRes.severity === 'low' || evalRes.severity === 'medium') sfill.classList.add('is-warn');

      sblock.className = 'sensor-block';
      if (corr.active) sblock.classList.add('is-corrupted');
      else if (evalRes.severity === 'high' || evalRes.severity === 'critical') sblock.classList.add('is-fault');

      if (document.activeElement !== slider) {
        slider.value = String(phys);
      }

      if (drift.active) {
        const rem = Math.max(0, Math.ceil(drift.duration - drift.elapsed));
        driftBtn.textContent = `Drifting (${rem}s)`;
        driftBtn.classList.add('is-active');
      } else {
        driftBtn.textContent = 'Slow drift';
        driftBtn.classList.remove('is-active');
      }

      corruptBtn.setAttribute('aria-pressed', String(corr.active));
      corruptBtn.textContent = corr.active ? 'Corrupt: ON' : 'Corrupt sensor';
      if (document.activeElement !== modeSel) {
        modeSel.value = corr.mode;
      }

      // Update 60s trend sparkline polyline without rebuilding DOM
      const hist = m.history && m.history[sCfg.key];
      const poly = document.getElementById(`spark-line-${sCfg.key}`);
      const dot = document.getElementById(`spark-dot-${sCfg.key}`);
      if (hist && hist.length > 0 && poly && dot) {
        const span = Math.max(1e-6, spec.max - spec.min);
        const pts = hist.map((val, i) => {
          const x = hist.length === 1 ? 220 : (i / (hist.length - 1)) * 220;
          const normY = Math.max(0, Math.min(1, (val - spec.min) / span));
          const y = 32 - normY * 30;
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        });
        poly.setAttribute('points', pts.join(' '));
        const col = (evalRes.severity === 'high' || evalRes.severity === 'critical')
          ? '#E10600'
          : (evalRes.severity === 'low' || evalRes.severity === 'medium') ? '#FF5A00' : '#D9B226';
        poly.setAttribute('stroke', col);
        const lastPt = pts[pts.length - 1].split(',');
        dot.setAttribute('cx', lastPt[0]);
        dot.setAttribute('cy', lastPt[1]);
        dot.setAttribute('fill', col);
      }

      // Endsley Level 3 Projection: slope & Time-to-Threshold CTA
      const etaEl = document.getElementById(`seta-${sCfg.key}`);
      if (etaEl) {
        const proj = engine.getSensorProjection(m.cfg.id, sCfg.key);
        if (proj) {
          const arrow = proj.ratePerSec >= 0 ? '↑' : '↓';
          const rateTxt = `${arrow} ${proj.ratePerSec >= 0 ? '+' : ''}${proj.ratePerSec.toFixed(1)}/s`;
          etaEl.textContent = proj.etaSeconds !== null ? `${rateTxt} · ~${proj.etaSeconds}s to ${proj.targetLabel}` : rateTxt;
          etaEl.hidden = false;
        } else {
          etaEl.hidden = true;
        }
      }
    }
  }

  async function probeVisionStatus() {
    if (global.location && global.location.protocol === 'file:') {
      visionStatusText = 'Vision Bridge offline in file:// mode (run server.py)';
      if (leftMode === 'vision') renderLeftDrawer();
      return;
    }
    try {
      const res = await fetch('/api/vision/status');
      const data = await res.json();
      visionStatusText = data.ok ? `OpenCV ${data.opencv} Ready (PPE + Fire)` : 'OpenCV unavailable';
    } catch (_) {
      visionStatusText = 'Vision Bridge unreachable';
    }
    renderedLeftSignature = '';
    if (leftMode === 'vision') renderLeftDrawer();
  }

  async function inspectImageDataUrl(dataUrl) {
    if (global.location && global.location.protocol === 'file:') {
      showToast('Vision Bridge Requires HTTP', 'Open http://127.0.0.1:8080/ to run OpenCV inspection.', true);
      return;
    }
    try {
      const res = await fetch('/api/vision/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: dataUrl }),
      });
      const data = await res.json();
      if (data.ok) {
        engine.ingestVisionResult(data);
        showToast(
          data.fire_detected ? 'VISION: FIRE DETECTED' : ((data.violations || []).length > 0 ? 'VISION: PPE BREACH' : 'VISION: PPE COMPLIANT'),
          `${(data.detections || []).length} region(s) scanned in ${data.latency_ms} ms.`,
          !!(data.fire_detected || (data.violations || []).length > 0)
        );
      } else {
        showToast('Vision Inspection Failed', data.error || 'Could not process image', true);
      }
      renderedLeftSignature = '';
      renderAll();
    } catch (err) {
      showToast('Vision Error', String(err), true);
    }
  }

  function makeSyntheticTestFrame(kind) {
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = 320;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#2A2A2A';
    ctx.fillRect(0, 0, 480, 320);

    if (kind === 'fire') {
      ctx.fillStyle = '#555555';
      ctx.fillRect(110, 120, 260, 175);
      // Bright yellow-orange-red flame plume for OpenCV contour detection
      ctx.fillStyle = '#FF3B00';
      ctx.beginPath();
      ctx.ellipse(240, 170, 56, 78, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFA500';
      ctx.beginPath();
      ctx.ellipse(240, 185, 36, 52, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFF99';
      ctx.beginPath();
      ctx.ellipse(240, 200, 18, 28, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Bare head skin tone + no safety vest (or with helmet if 'ok')
      ctx.fillStyle = '#D29B76';
      ctx.beginPath();
      ctx.arc(240, 112, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = kind === 'ok' ? '#D9B226' : '#3A4A5E';
      ctx.fillRect(185, 150, 110, 130);
      if (kind === 'ok') {
        ctx.fillStyle = '#E5BE28';
        ctx.beginPath();
        ctx.ellipse(240, 82, 42, 22, 0, Math.PI, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#181818';
        ctx.fillRect(216, 102, 48, 12);
      }
    }
    return c.toDataURL('image/jpeg', 0.9);
  }

  function renderLeftDrawer() {
    if (leftDrawer.hidden || !leftMode) return;

    if (leftMode === 'machine') {
      const m = engine.machines[engine.selectedMachineId];
      if (!m) {
        closeLeftPanel();
        return;
      }
      const sig = `machine:${m.cfg.id}`;
      if (renderedLeftSignature !== sig) {
        renderedLeftSignature = sig;
        buildMachinePanelDOM(m);
      }
      updateMachinePanelValues(m);
      return;
    }

    if (leftMode === 'problems') {
      const sig = 'problems';
      if (renderedLeftSignature === sig) return;
      renderedLeftSignature = sig;
      leftPanelTitle.textContent = 'FAULT LIBRARY';
      leftPanelTitle.classList.remove('is-alarm');

      leftPanelBody.innerHTML = `
        <p class="machine-desc">Press any problem below to trigger it on that machine, fly the camera there, and inspect ARGUS's response.</p>
        <div class="sensor-list">
          ${FAULT_CATALOG.map((grp) => `
            <div class="catalog-group">
              <h3 class="catalog-group-title">${escapeHtml(grp.group)}</h3>
              ${grp.items.map((item) => `
                <button type="button" class="catalog-btn" data-fault-id="${escapeHtml(item.id)}">
                  <span class="catalog-btn-name">${escapeHtml(item.label)}</span>
                  <span class="catalog-btn-hint">${escapeHtml(item.hint)}</span>
                </button>
              `).join('')}
            </div>
          `).join('')}
        </div>
      `;

      leftPanelBody.querySelectorAll('[data-fault-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const res = engine.triggerCatalogFault(btn.dataset.faultId);
          if (res.focusTarget) scene3d.flyToPreset(res.focusTarget);
          if (res.openWorkers) {
            leftMode = 'workers';
            btnBackProblems.hidden = false;
            renderedLeftSignature = '';
            syncNavAria();
            renderAll();
          } else if (engine.selectedMachineId) {
            openMachinePanel(engine.selectedMachineId);
          }
        });
      });
      return;
    }

    if (leftMode === 'workers') {
      leftPanelTitle.textContent = 'WORKERS (5-CLASS PPE)';
      leftPanelTitle.classList.remove('is-alarm');

      leftPanelBody.innerHTML = `
        <p class="machine-desc">Hard-Hat Zone detection checks all 5 YOLO PPE items: Helmet, Vest, Goggles, Gloves, and Boots.</p>
        <div class="sensor-list">
          ${engine.workers.map((w) => {
            const zoneLabel = w.inViolation
              ? `MISSING: ${(w.missingItems || []).join(', ').toUpperCase()}`
              : w.inHardHatZone
                ? 'Inside Hard-Hat Zone (OK)'
                : 'On Floor Patrol';
            return `
              <div class="worker-row ${w.inViolation ? 'is-violation' : ''}">
                <div class="worker-head">
                  <span class="worker-name">${escapeHtml(w.label)} · ${escapeHtml(w.code)}</span>
                  <span class="worker-zone-tag">${escapeHtml(zoneLabel)}</span>
                </div>
                <div class="worker-toggles">
                  <button type="button" class="btn ${w.hasHelmet ? 'is-active' : ''}" data-wtog="helmet" data-wid="${w.id}" aria-pressed="${w.hasHelmet}">
                    Helmet: ${w.hasHelmet ? 'ON' : 'OFF'}
                  </button>
                  <button type="button" class="btn ${w.hasVest ? 'is-active' : ''}" data-wtog="vest" data-wid="${w.id}" aria-pressed="${w.hasVest}">
                    Vest: ${w.hasVest ? 'ON' : 'OFF'}
                  </button>
                  <button type="button" class="btn ${w.hasGoggles ? 'is-active' : ''}" data-wtog="goggles" data-wid="${w.id}" aria-pressed="${w.hasGoggles}">
                    Goggles: ${w.hasGoggles ? 'ON' : 'OFF'}
                  </button>
                  <button type="button" class="btn ${w.hasGloves ? 'is-active' : ''}" data-wtog="gloves" data-wid="${w.id}" aria-pressed="${w.hasGloves}">
                    Gloves: ${w.hasGloves ? 'ON' : 'OFF'}
                  </button>
                  <button type="button" class="btn ${w.hasBoots ? 'is-active' : ''}" data-wtog="boots" data-wid="${w.id}" aria-pressed="${w.hasBoots}">
                    Boots: ${w.hasBoots ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;

      leftPanelBody.querySelectorAll('[data-wtog]').forEach((btn) => {
        btn.addEventListener('click', () => {
          engine.toggleWorkerPPE(btn.dataset.wid, btn.dataset.wtog);
        });
      });
      return;
    }

    if (leftMode === 'vision') {
      const vr = engine.lastVisionResult;
      const sig = `vision:${visionStatusText}:${vr ? `${vr.latency_ms}:${(vr.detections || []).length}` : 'none'}`;
      if (renderedLeftSignature === sig) return;
      renderedLeftSignature = sig;

      leftPanelTitle.textContent = 'VISION CAM (OPENCV)';
      leftPanelTitle.classList.remove('is-alarm');

      const previewHtml = vr && vr.annotated_data_url
        ? `<img src="${vr.annotated_data_url}" alt="Annotated inspection frame">`
        : `<div class="machine-desc" style="padding:14px;text-align:center;">Capture a webcam snap, upload a photo, or run a synthetic test frame to project bounding boxes onto the 3D wall screen.</div>`;

      const detRows = vr && vr.detections && vr.detections.length > 0
        ? vr.detections.map((d) => {
            const isViol = ['no_helmet', 'no_goggle', 'no_gloves', 'no_boots', 'none', 'fire_flame'].includes(d.label);
            return `<div class="vision-det-row ${isViol ? 'is-violation' : ''}"><span>${escapeHtml(d.label.toUpperCase())}</span><span>${Math.round(d.confidence * 100)}%</span></div>`;
          }).join('')
        : (vr ? '<div class="machine-desc">No PPE hazards or flames detected in frame.</div>' : '');

      leftPanelBody.innerHTML = `
        <div class="vision-box">
          <div class="status-line"><span>${escapeHtml(visionStatusText)}</span></div>
          <div class="vision-actions">
            <button type="button" class="btn btn-yellow" id="btn-vis-webcam">Snap Webcam</button>
            <label class="btn" style="text-align:center;cursor:pointer;">
              Upload Photo
              <input type="file" id="inp-vis-upload" accept="image/*" hidden>
            </label>
            <button type="button" class="btn" id="btn-vis-sample-ppe">Sample: Missing PPE</button>
            <button type="button" class="btn btn-accent" id="btn-vis-sample-fire">Sample: Fire Flame</button>
          </div>
          <div class="vision-preview" id="vision-preview">${previewHtml}</div>
          <div class="vision-results">${detRows}</div>
        </div>
      `;

      document.getElementById('btn-vis-sample-ppe').addEventListener('click', () => {
        inspectImageDataUrl(makeSyntheticTestFrame('missing_ppe'));
      });
      document.getElementById('btn-vis-sample-fire').addEventListener('click', () => {
        inspectImageDataUrl(makeSyntheticTestFrame('fire'));
      });
      document.getElementById('inp-vis-upload').addEventListener('change', (ev) => {
        const f = ev.target.files && ev.target.files[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = () => inspectImageDataUrl(String(r.result || ''));
        r.readAsDataURL(f);
      });
      document.getElementById('btn-vis-webcam').addEventListener('click', async () => {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          showToast('Webcam Unavailable', 'Browser webcam API not available; use Upload or Sample.', true);
          return;
        }
        try {
          if (!webcamStream) {
            webcamStream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360 } });
          }
          const video = document.createElement('video');
          video.srcObject = webcamStream;
          await video.play();
          await new Promise((r) => setTimeout(r, 250));
          const c = document.createElement('canvas');
          c.width = video.videoWidth || 640;
          c.height = video.videoHeight || 360;
          c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
          stopWebcamStream();
          await inspectImageDataUrl(c.toDataURL('image/jpeg', 0.88));
        } catch (err) {
          stopWebcamStream();
          showToast('Webcam Access Denied', 'Grant camera permission or use Upload Photo / Sample.', true);
        }
      });
      return;
    }

    if (leftMode === 'matrix') {
      leftPanelTitle.textContent = 'PLANT MATRIX (SMALL MULTIPLES)';
      leftPanelTitle.classList.remove('is-alarm');

      leftPanelBody.innerHTML = `
        <p class="machine-desc">Live 9-machine telemetry comparison. Click any machine card to fly there immediately.</p>
        <div class="matrix-grid">
          ${CFG.machines.map((mCfg) => {
            const m = engine.machines[mCfg.id];
            const s0 = mCfg.sensors[0];
            const spec = LIMITS[mCfg.id][s0.key];
            const val = m.reported[s0.key];
            const hist = (m.history && m.history[s0.key]) || [val];
            const span = Math.max(1e-6, spec.max - spec.min);
            const pts = hist.map((v, idx) => {
              const x = hist.length === 1 ? 180 : (idx / (hist.length - 1)) * 180;
              const y = 26 - Math.max(0, Math.min(1, (v - spec.min) / span)) * 22;
              return `${x.toFixed(1)},${y.toFixed(1)}`;
            }).join(' ');
            const isFault = m.status === 'FAULT' || m.status === 'STOPPED';
            const dotCls = isFault ? 'is-alarm' : m.status === 'WARNING' ? 'is-warn' : 'is-healthy';
            const strokeCol = isFault ? '#E10600' : m.status === 'WARNING' ? '#FF5A00' : '#D9B226';
            return `
              <button type="button" class="matrix-card ${isFault ? 'is-fault' : ''}" data-mat-id="${mCfg.id}">
                <div class="matrix-head">
                  <span><i class="kpi-dot ${dotCls}" style="margin-inline-end:6px;"></i>${mCfg.number}. ${escapeHtml(mCfg.shortName)}</span>
                  <span>${escapeHtml(m.status)}</span>
                </div>
                <div class="matrix-meta">
                  <span>${escapeHtml(s0.label)}: <strong>${val.toFixed(s0.decimals)} ${escapeHtml(s0.unit)}</strong></span>
                  <span>${escapeHtml(m.activeFault || 'Nominal')}</span>
                </div>
                <svg viewBox="0 0 180 28" style="inline-size:100%;block-size:26px;background:#0A0A0A;border:1px solid #2A2A2A;" preserveAspectRatio="none">
                  <polyline fill="none" stroke="${strokeCol}" stroke-width="1.8" points="${pts}"></polyline>
                </svg>
              </button>
            `;
          }).join('')}
        </div>
      `;

      leftPanelBody.querySelectorAll('[data-mat-id]').forEach((card) => {
        card.addEventListener('click', () => {
          const mid = card.dataset.matId;
          scene3d.flyToPreset(mid);
          openMachinePanel(mid);
        });
      });
      return;
    }

    if (leftMode === 'graph') {
      const gs = engine.graphifyStatus || {};
      const qRes = graphQueryState.result;
      const sig = `graph:${gs.available}:${gs.node_count}:${gs.edge_count}:${graphQueryState.loading}:${qRes ? (qRes.query || 'sum') + ':' + (qRes.matches || []).length : 'none'}`;
      if (renderedLeftSignature === sig) return;
      renderedLeftSignature = sig;

      leftPanelTitle.textContent = 'GRAPHIFY KNOWLEDGE GRAPH';
      leftPanelTitle.classList.remove('is-alarm');

      if (!gs.available) {
        leftPanelBody.innerHTML = `<div class="machine-desc">Graphify bridge active via http://127.0.0.1:8080/. Rebuild or open via server.py.</div>`;
        return;
      }

      const nodesToShow = (qRes && qRes.matches && qRes.matches.length > 0)
        ? qRes.matches
        : (gs.top_nodes || []);

      leftPanelBody.innerHTML = `
        <div class="graph-box">
          <div class="status-line">
            <span>Connected: /home/adibx/graphify</span>
            <span>${gs.node_count} nodes · ${gs.edge_count} edges · ${gs.community_count} clusters</span>
          </div>
          <div class="vision-actions">
            ${gs.html_url ? `<a href="${gs.html_url}" target="_blank" rel="noopener" class="btn btn-yellow" style="text-align:center;text-decoration:none;">Open Graph Map</a>` : ''}
            <button type="button" class="btn" id="btn-graph-rebuild">${graphQueryState.loading ? 'Rebuilding…' : 'Rebuild Graph'}</button>
          </div>
          <div class="graph-query-row">
            <input type="text" class="graph-input" id="inp-graph-query" placeholder="Query nodes (e.g. smtp, FactoryEngine, estop)" value="${escapeHtml(graphQueryState.query)}">
            <button type="button" class="btn btn-yellow" id="btn-graph-ask">Query</button>
          </div>
          <h3 class="section-subhead">${qRes ? `MATCHES FOR "${escapeHtml(qRes.query)}"` : 'TOP CONNECTED CODE HUBS (GOD NODES)'}</h3>
          <div class="sensor-list">
            ${nodesToShow.map((n) => `
              <div class="graph-node-row">
                <strong>${escapeHtml(n.label)} <span style="color:var(--text-muted);font-weight:500;">(deg ${n.degree || 0})</span></strong>
                <span style="color:var(--text-muted);">${escapeHtml(n.file || '')}${n.line ? ' ' + escapeHtml(n.line) : ''}</span>
                ${n.neighbors && n.neighbors.length ? `<span style="color:var(--yellow);">→ ${n.neighbors.slice(0, 3).map((nb) => `${escapeHtml(nb.label)} [${escapeHtml(nb.relation)}]`).join(', ')}</span>` : ''}
              </div>
            `).join('')}
          </div>
        </div>
      `;

      const runQuery = async () => {
        const inp = document.getElementById('inp-graph-query');
        const q = (inp ? inp.value : '').trim();
        graphQueryState.query = q;
        if (!q) {
          graphQueryState.result = null;
          renderedLeftSignature = '';
          renderLeftDrawer();
          return;
        }
        try {
          const r = await fetch('/api/graphify/query', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: q }),
          });
          graphQueryState.result = await r.json();
          renderedLeftSignature = '';
          renderLeftDrawer();
        } catch (err) {
          showToast('Graphify Query Error', String(err), true);
        }
      };

      document.getElementById('btn-graph-ask').addEventListener('click', runQuery);
      document.getElementById('inp-graph-query').addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') runQuery();
      });
      document.getElementById('btn-graph-rebuild').addEventListener('click', async () => {
        graphQueryState.loading = true;
        renderedLeftSignature = '';
        renderLeftDrawer();
        try {
          const r = await fetch('/api/graphify/rebuild', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
          const data = await r.json();
          graphQueryState.loading = false;
          if (data.ok) {
            engine.graphifyStatus = data;
            showToast('Graphify Rebuilt', `${data.node_count} nodes · ${data.edge_count} edges indexed.`, false);
          } else {
            showToast('Graphify Rebuild Failed', data.error || 'Error', true);
          }
        } catch (err) {
          graphQueryState.loading = false;
          showToast('Graphify Rebuild Failed', String(err), true);
        }
        renderedLeftSignature = '';
        renderAll();
      });
    }
  }

  function renderArgusPanel() {
    const q = engine.reasoningQueue;
    const pending = engine.pendingActions;
    const shelved = engine.shelvedActions || [];
    const top = q[0] || null;

    const key = JSON.stringify({
      qIds: q.map((e) => `${e.event_id}:${e.revealedSteps}:${e.severity}:${e.approval_status}:${e.isFirstUp}`),
      pIds: pending.map((p) => `${p.event_id}:${p.severity}`),
      sIds: shelved.map((s) => `${s.event_id}:${Math.ceil((s.shelvedUntilMs - Date.now()) / 10000)}`),
      fire: engine.activeFireCall,
    });
    if (key === lastArgusKey) return;
    lastArgusKey = key;

    queueCountEl.textContent = q.length > 0 ? `${q.length} queued` : 'Nominal';
    queueCountEl.classList.toggle('is-violation', q.some((e) => e.severity === 'critical' || e.severity === 'high'));

    // Pinned Pending Actions always at top so Approve / Deny / Shelve are never hidden
    let pendingHtml = `<div class="pending-section"><h3 class="section-subhead">PENDING ACTIONS (${pending.length})</h3>`;
    if (pending.length === 0) {
      pendingHtml += `<div class="machine-desc">No pending approvals. Temperature alerts dispatch automatically.</div>`;
    } else {
      pendingHtml += pending.map((ev) => `
        <div class="pending-item">
          <div class="pending-text">
            ${ev.isFirstUp ? '<span class="badge-firstup">FIRST-UP</span>' : ''}<strong>#${ev.event_id} · ${escapeHtml(ev.severity.toUpperCase())} · ${escapeHtml(ev.machine_name)}</strong><br>
            ${escapeHtml(ev.proposed_action)}
            ${ev.consequentialOf ? `<br><span class="badge-conseq">Consequential of ${escapeHtml(ev.consequentialOf)}</span>` : ''}
          </div>
          <div class="pending-buttons">
            <button type="button" class="btn btn-yellow" data-act="APPROVE" data-eid="${ev.event_id}">Approve</button>
            <button type="button" class="btn" data-act="DENY" data-eid="${ev.event_id}">Deny</button>
            <button type="button" class="btn" data-shelve="${ev.event_id}" title="ISA-18.2 Shelve alert for 5 minutes">Shelve 5m</button>
          </div>
        </div>
      `).join('');
    }
    pendingHtml += `</div>`;
    argusPendingEl.innerHTML = pendingHtml;

    argusPendingEl.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        engine.approvePending(Number(btn.dataset.eid), btn.dataset.act);
        if (btn.dataset.act === 'APPROVE') audio.playConfirm();
      });
    });
    argusPendingEl.querySelectorAll('[data-shelve]').forEach((btn) => {
      btn.addEventListener('click', () => {
        engine.shelvePending(Number(btn.dataset.shelve), 300);
        showToast('Alert Shelved (5m)', 'Moved to ISA-18.2 shelved list.', false);
      });
    });

    if (argusShelvedEl) {
      if (shelved.length === 0) {
        argusShelvedEl.innerHTML = '';
      } else {
        argusShelvedEl.innerHTML = `
          <div class="pending-section">
            <h3 class="section-subhead">SHELVED ALERTS (${shelved.length})</h3>
            ${shelved.map((s) => {
              const remMin = Math.max(1, Math.ceil((s.shelvedUntilMs - Date.now()) / 60000));
              return `
                <div class="shelved-card">
                  <span>#${s.event_id} ${escapeHtml(s.machine_name)} (${remMin}m)</span>
                  <button type="button" class="btn" data-unshelve="${s.event_id}">Restore</button>
                </div>
              `;
            }).join('')}
          </div>
        `;
        argusShelvedEl.querySelectorAll('[data-unshelve]').forEach((btn) => {
          btn.addEventListener('click', () => engine.unshelveAction(Number(btn.dataset.unshelve)));
        });
      }
    }

    if (q.length > 1) {
      queueStripEl.hidden = false;
      queueStripEl.innerHTML = q.map((ev, idx) => `
        <button type="button" class="queue-chip ${idx === 0 ? 'is-selected' : ''} ${ev.severity === 'critical' ? 'is-critical' : ''}" data-qid="${ev.event_id}">
          ${escapeHtml(ev.severity.toUpperCase())} · ${escapeHtml(ev.fault_name)}
        </button>
      `).join('');
      queueStripEl.querySelectorAll('[data-qid]').forEach((btn) => {
        btn.addEventListener('click', () => {
          engine.selectReasoningEvent(Number(btn.dataset.qid));
        });
      });
    } else {
      queueStripEl.hidden = true;
      queueStripEl.innerHTML = '';
    }

    let html = '';

    if (engine.activeFireCall) {
      html += `<div class="fire-call-banner">CALL PLACED: FIRE AND SAFETY</div>`;
    }

    if (!top) {
      html += `
        <div class="event-summary-box">
          <div class="event-summary-top">
            <span>All 9 Machines Nominal</span>
            <span class="event-badge">MONITORING</span>
          </div>
          <div class="machine-desc">Click any machine, open Problems (${totalCatalogCount}), or drag a sensor slider to watch ARGUS respond.</div>
        </div>
      `;
    } else {
      const isAlarm = top.severity === 'high' || top.severity === 'critical';
      const statusBadge = top.auto_sent
        ? (top.event_type === 'sensor_corrupted' ? 'TECHNICAL · AUTO' : 'AUTO-SENT')
        : 'NEEDS APPROVAL';

      html += `
        <div class="event-summary-box ${isAlarm ? 'is-alarm' : ''}">
          <div class="event-summary-top">
            <span>${escapeHtml(top.machine_name)} — ${escapeHtml(top.fault_name)}</span>
            <span class="event-badge ${isAlarm ? 'is-alarm' : ''}">${escapeHtml(statusBadge)}</span>
          </div>
        </div>
        <ol class="steps-list">
          ${top.steps.map((step, i) => {
            const visible = i < top.revealedSteps;
            if (!visible) {
              return `<li class="step-item is-pending-step"><span class="step-name">${i + 1}. ${escapeHtml(step.label)}:</span> Evaluating…</li>`;
            }
            if (i === 3) {
              const rolesHtml = CFG.alertChain.map((role) => {
                const hit = (top.notifiedRoles || []).includes(role);
                const isFireRole = hit && role === 'Fire and safety';
                return `<span class="chain-role ${hit ? (isFireRole ? 'is-fire-role' : 'is-notified') : ''}">${escapeHtml(role)}</span>`;
              }).join('');
              return `
                <li class="step-item">
                  <div><span class="step-name">4. ${escapeHtml(step.label)}:</span> ${escapeHtml(step.text)}</div>
                  <div class="alert-chain">${rolesHtml}</div>
                </li>
              `;
            }
            return `<li class="step-item"><span class="step-name">${i + 1}. ${escapeHtml(step.label)}:</span> ${escapeHtml(step.text)}</li>`;
          }).join('')}
        </ol>
      `;
    }

    argusBodyEl.innerHTML = html;
  }

  function renderLogDrawer() {
    if (logDrawer.hidden) return;

    const vr = engine.verificationResult;
    const logKey = JSON.stringify({
      len: engine.auditLog.length,
      vr: vr ? `${vr.valid}:${vr.firstBadId}` : 'none',
      tampered: engine.tampered,
      mailLen: engine.mailAudit.length,
    });
    if (logKey === lastLogKey) return;
    lastLogKey = logKey;

    if (!vr) {
      verifyBanner.hidden = true;
    } else {
      verifyBanner.hidden = false;
      verifyBanner.className = `verify-banner ${vr.valid ? '' : 'is-broken'}`;
      verifyBanner.innerHTML = `
        <span class="verify-word">${vr.valid ? 'INTACT' : 'BROKEN'}</span>
        <span>${escapeHtml(vr.reason)}</span>
      `;
    }

    const rows = [...engine.auditLog].reverse();
    const badId = vr && !vr.valid ? vr.firstBadId : null;

    logListEl.innerHTML = `
      <div class="log-row is-head">
        <span>Time</span>
        <span>Machine</span>
        <span>Severity</span>
        <span>Root Cause</span>
        <span>record_hash</span>
        <span>prev_hash</span>
      </div>
      ${rows.map((ev) => {
        const timeShort = (ev.timestamp || '').split(' ')[1] || ev.timestamp || '-';
        const isBad = badId !== null && ev.event_id === badId;
        return `
          <div class="log-row ${isBad ? 'is-bad' : ''}">
            <span>${escapeHtml(timeShort)}</span>
            <span>#${ev.event_id} ${escapeHtml(ev.machine_name)}</span>
            <span>${escapeHtml(String(ev.severity).toUpperCase())}</span>
            <span>${escapeHtml(ev.root_cause)}</span>
            <span>${escapeHtml((ev.record_hash || '').slice(0, 8))}</span>
            <span>${escapeHtml((ev.prev_hash || '').slice(0, 8))}</span>
          </div>
        `;
      }).join('')}
    `;

    const mails = engine.mailAudit || [];
    mailAuditEl.innerHTML = `
      <h3 class="section-subhead">GMAIL SMTP DISPATCH LOG (${mails.length})</h3>
      ${mails.length === 0 ? '<div class="machine-desc">No emails dispatched yet in this session.</div>' : mails.map((m) => `
        <div class="mail-row ${m.status === 'FAILED' ? 'is-failed' : ''}">
          <span>${escapeHtml((m.timestamp || '').split(' ')[1] || m.timestamp)}</span>
          <span>${escapeHtml(m.status)}</span>
          <span>${escapeHtml(m.machine_name)} — ${escapeHtml(m.fault_name)}</span>
          <span>${escapeHtml((m.recipients || []).join(', ') || m.error || '-')}</span>
        </div>
      `).join('')}
    `;
  }

  // ── 2D Top-Down Mini-Map ──────────────────────────────────────────────────
  let minimapDots = [];

  function worldToMap(wx, wz) {
    const pad = 14;
    const W = minimapCanvas.width - pad * 2;
    const H = minimapCanvas.height - pad * 2;
    const x = pad + ((wx + CFG.floor.width / 2) / CFG.floor.width) * W;
    const y = pad + ((wz + CFG.floor.depth / 2) / CFG.floor.depth) * H;
    return [x, y];
  }

  function renderMinimap() {
    const ctx = minimapCtx;
    const W = minimapCanvas.width;
    const H = minimapCanvas.height;

    ctx.fillStyle = '#1B1B1B';
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = CFG.palette.yellow;
    ctx.lineWidth = 2;
    ctx.strokeRect(10, 10, W - 20, H - 20);

    const hz = CFG.hardHatZone;
    const [hz1x, hz1y] = worldToMap(hz.minX, hz.minZ);
    const [hz2x, hz2y] = worldToMap(hz.maxX, hz.maxZ);
    ctx.strokeStyle = CFG.palette.yellow;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(hz1x, hz1y, hz2x - hz1x, hz2y - hz1y);

    const [egx, egy] = worldToMap(CFG.entryGate.x, CFG.entryGate.z);
    ctx.fillStyle = CFG.palette.white;
    ctx.fillRect(egx - 3, egy - 5, 6, 10);

    if (CFG.shippingDock) {
      const sd = CFG.shippingDock;
      const [sdx, sdy] = worldToMap(sd.x - sd.width / 2, sd.z - sd.depth / 2);
      const [sdx2, sdy2] = worldToMap(sd.x + sd.width / 2, sd.z + sd.depth / 2);
      ctx.strokeStyle = '#6E6E6E';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(sdx, sdy, sdx2 - sdx, sdy2 - sdy);
    }

    // PPE violation heatmap blobs inside Hard-Hat Zone
    for (const h of (engine.ppeHeatmap || [])) {
      const [hx, hy] = worldToMap(h.x, h.z);
      const grad = ctx.createRadialGradient(hx, hy, 2, hx, hy, 14);
      grad.addColorStop(0, 'rgba(225, 6, 0, 0.55)');
      grad.addColorStop(1, 'rgba(225, 6, 0, 0.0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(hx, hy, 14, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const w of engine.workers) {
      const [wx, wy] = worldToMap(w.x, w.z);
      ctx.fillStyle = w.inViolation ? CFG.palette.red : w.repairTask ? '#22C55E' : CFG.palette.white;
      ctx.fillRect(wx - 3, wy - 3, 6, 6);
    }

    // Live moving AGV forklift dot
    const agv = scene3d.getAGVStateForMinimap ? scene3d.getAGVStateForMinimap() : null;
    if (agv) {
      const [ax, ay] = worldToMap(agv.x, agv.z);
      ctx.fillStyle = CFG.palette.yellow;
      ctx.strokeStyle = CFG.palette.black;
      ctx.lineWidth = 1;
      ctx.fillRect(ax - 3.5, ay - 3.5, 7, 7);
      ctx.strokeRect(ax - 3.5, ay - 3.5, 7, 7);
    }

    minimapDots = [];
    for (const mCfg of CFG.machines) {
      const m = engine.machines[mCfg.id];
      const [mx, my] = worldToMap(mCfg.position[0], mCfg.position[2]);
      const [mw1x, mw1y] = worldToMap(mCfg.position[0] - mCfg.footprint[0] / 2, mCfg.position[2] - mCfg.footprint[1] / 2);
      const [mw2x, mw2y] = worldToMap(mCfg.position[0] + mCfg.footprint[0] / 2, mCfg.position[2] + mCfg.footprint[1] / 2);
      let dotColor = CFG.palette.yellow;
      if (m.status === 'FAULT' || m.status === 'STOPPED') {
        dotColor = m.stoppedByCritical || m.status === 'FAULT' ? CFG.palette.red : '#787878';
      } else if (m.status === 'WARNING') {
        dotColor = CFG.palette.orange;
      }

      const rw = Math.max(10, mw2x - mw1x);
      const rh = Math.max(8, mw2y - mw1y);
      ctx.fillStyle = dotColor;
      ctx.fillRect(mx - rw / 2, my - rh / 2, rw, rh);
      ctx.lineWidth = engine.selectedMachineId === mCfg.id ? 2 : 1;
      ctx.strokeStyle = engine.selectedMachineId === mCfg.id ? CFG.palette.white : CFG.palette.black;
      ctx.strokeRect(mx - rw / 2, my - rh / 2, rw, rh);

      minimapDots.push({ id: mCfg.id, x: mx, y: my, r: Math.max(12, rw / 2 + 4) });
    }

    // Camera position + directional FOV cone
    const cam = scene3d.getCameraStateForMinimap();
    const [cx, cy] = worldToMap(cam.x, cam.z);
    ctx.save();
    ctx.fillStyle = 'rgba(217, 178, 38, 0.28)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    const mapDirAngle = Math.atan2(Math.cos(cam.yaw), Math.sin(cam.yaw));
    ctx.arc(cx, cy, 24, mapDirAngle - 0.42, mapDirAngle + 0.42);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = CFG.palette.white;
    ctx.beginPath();
    ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  minimapCanvas.addEventListener('click', (e) => {
    const rect = minimapCanvas.getBoundingClientRect();
    const scaleX = minimapCanvas.width / rect.width;
    const scaleY = minimapCanvas.height / rect.height;
    const px = (e.clientX - rect.left) * scaleX;
    const py = (e.clientY - rect.top) * scaleY;

    let closest = null;
    let bestD = Infinity;
    for (const d of minimapDots) {
      const dist = Math.hypot(px - d.x, py - d.y);
      if (dist <= d.r && dist < bestD) {
        bestD = dist;
        closest = d.id;
      }
    }
    if (closest) {
      scene3d.flyToPreset(closest);
      openMachinePanel(closest);
    }
  });

  function renderAll() {
    renderHeader();
    renderLeftDrawer();
    renderArgusPanel();
    renderLogDrawer();
    renderMinimap();
  }

  renderAll();
  syncViewportInsets();
  setInterval(() => {
    renderMinimap();
    renderHeader();
    const top = engine.reasoningQueue[0];
    if (top && top.revealedSteps < 5) {
      const targetSteps = Math.min(5, 1 + Math.floor((Date.now() - top.createdAtMs) / CFG.timing.reasoningStepMs));
      if (targetSteps > top.revealedSteps) {
        top.revealedSteps = targetSteps;
        renderArgusPanel();
      }
    }
  }, 150);
  engine.pollBackend();
  engine.probeMailServer();
  engine.probeGraphify();
  ARGUS._debug = { engine, scene3d, audio };
  setInterval(() => {
    if (engine.backendOnline) engine.pollBackend();
  }, CFG.timing.backendPollMs);
})(window);
