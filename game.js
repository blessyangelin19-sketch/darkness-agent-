(() => {
  "use strict";

  // ---------------------------------------------------------------------------
  // Constants & Configuration
  // ---------------------------------------------------------------------------
  const STORAGE_KEY = "g0344_darkness_agent_save_v1";

  const PALETTE = {
    floorBase: "#0c121b",
    floorGrid: "rgba(92, 145, 190, 0.065)",
    floorAlt: "#0f1722",
    wallTop: "#1a2432",
    wallFace: "#101722",
    wallEdge: "rgba(104, 196, 255, 0.22)",
    wallHighlight: "rgba(165, 224, 255, 0.14)",
    cyan: "#3ee2ff",
    cyanSoft: "rgba(62, 226, 255, 0.22)",
    amber: "#ffbe4d",
    danger: "#ff4757",
    success: "#39f0a4",
    white: "#eef8ff",
    shadowDarkness: "rgba(3, 6, 12, 0.80)",
  };

  const PLAYER_CFG = {
    radius: 13,
    walkSpeed: 188,
    sprintSpeed: 292,
    accel: 16,
    maxHealth: 4,
    maxEnergy: 100,
    energyRegen: 22,
    dashCost: 34,
    dashSpeed: 640,
    dashDuration: 0.17,
    dashCooldown: 0.28,
    maxEmp: 3,
    empRecharge: 9.0,
    maxBlackoutEnergy: 100,
    blackoutCost: 45,
    blackoutRecharge: 9.5,
    blackoutDuration: 5.0,
    blackoutRadius: 380,
    takedownRange: 48,
    lureCooldown: 2.2,
    invulnAfterHit: 0.85,
  };

  // ---------------------------------------------------------------------------
  // Utility Math
  // ---------------------------------------------------------------------------
  const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const dist = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1);
  const distSq = (x1, y1, x2, y2) => (x2 - x1) ** 2 + (y2 - y1) ** 2;

  function normalizeAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function lerpAngle(a, b, t) {
    return a + normalizeAngle(b - a) * t;
  }

  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const d = Math.floor((sec % 1) * 10);
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${d}`;
  }

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  // ---------------------------------------------------------------------------
  // Save Storage
  // ---------------------------------------------------------------------------
  function loadSave() {
    const defaults = { unlocked: 1, completed: [], best: {}, audio: { muted: false, volume: 0.36 } };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      return {
        unlocked: Math.max(1, Number(parsed.unlocked) || 1),
        completed: Array.isArray(parsed.completed) ? parsed.completed : [],
        best: parsed.best && typeof parsed.best === "object" ? parsed.best : {},
        audio: parsed.audio && typeof parsed.audio === "object"
          ? { muted: Boolean(parsed.audio.muted), volume: clamp(Number(parsed.audio.volume ?? 0.36), 0, 1) }
          : { muted: false, volume: 0.36 },
      };
    } catch {
      return defaults;
    }
  }

  function writeSave(save) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(save));
    } catch {
      // ignore storage quota/privacy restrictions
    }
  }

  // ---------------------------------------------------------------------------
  // Procedural Web Audio Engine
  // ---------------------------------------------------------------------------
  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.droneOsc = null;
      this.droneSub = null;
      this.droneGain = null;
      this.droneFilter = null;
      this.noiseBuffer = null;
      this.muted = false;
      this.volume = 0.36;
      this.ready = false;
      this.stepAccum = 0;
    }

    unlock() {
      if (this.ready) {
        if (this.ctx && this.ctx.state === "suspended") {
          this.ctx.resume().catch(() => {});
        }
        return;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.36;
        this.master.connect(this.ctx.destination);

        // White noise buffer for whooshes, sparks, footsteps
        const len = this.ctx.sampleRate * 1.2;
        this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = this.noiseBuffer.getChannelData(0);
        for (let i = 0; i < len; i++) {
          data[i] = Math.random() * 2 - 1;
        }

        // Subtle dark ambient drone
        this.droneOsc = this.ctx.createOscillator();
        this.droneSub = this.ctx.createOscillator();
        this.droneFilter = this.ctx.createBiquadFilter();
        this.droneGain = this.ctx.createGain();

        this.droneOsc.type = "sawtooth";
        this.droneOsc.frequency.value = 55;
        this.droneSub.type = "sine";
        this.droneSub.frequency.value = 41.2;

        this.droneFilter.type = "lowpass";
        this.droneFilter.frequency.value = 120;
        this.droneFilter.Q.value = 2.5;

        this.droneGain.gain.value = 0.08;

        this.droneOsc.connect(this.droneFilter);
        this.droneSub.connect(this.droneFilter);
        this.droneFilter.connect(this.droneGain);
        this.droneGain.connect(this.master);

        this.droneOsc.start();
        this.droneSub.start();

        this.ready = true;
      } catch {
        this.ready = false;
      }
    }

    setMuted(m) {
      this.muted = m;
      if (this.master && this.ctx) {
        this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.04);
      }
    }

    setVolume(v) {
      this.volume = clamp(v, 0, 1);
      if (this.volume > 0 && this.muted) this.muted = false;
      if (this.master && this.ctx) {
        this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.04);
      }
    }

    updateAmbient(alertLevel, active) {
      if (!this.ready || !this.ctx) return;
      const now = this.ctx.currentTime;
      const targetFreq = lerp(105, 310, alertLevel);
      const targetGain = active ? lerp(0.075, 0.14, alertLevel) : 0.04;
      this.droneFilter.frequency.setTargetAtTime(targetFreq, now, 0.18);
      this.droneGain.gain.setTargetAtTime(targetGain, now, 0.22);
      this.droneOsc.frequency.setTargetAtTime(lerp(55, 65.4, alertLevel), now, 0.25);
    }

    _tone(freq, endFreq, dur, type = "sine", vol = 0.2, delay = 0) {
      if (!this.ready || this.muted || !this.ctx) return;
      const now = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== freq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(vol, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }

    _noise(dur, freq, endFreq, q = 1, vol = 0.2, type = "bandpass") {
      if (!this.ready || this.muted || !this.ctx || !this.noiseBuffer) return;
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.setValueAtTime(freq, now);
      if (endFreq !== freq) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + dur);
      }
      filter.Q.value = q;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.master);
      src.start(now);
      src.stop(now + dur + 0.02);
    }

    playStep(sprint) {
      this._noise(sprint ? 0.08 : 0.05, sprint ? 360 : 210, 90, 1.4, sprint ? 0.14 : 0.045, "lowpass");
    }

    playDash() {
      this._noise(0.22, 1200, 180, 1.8, 0.26, "bandpass");
      this._tone(340, 110, 0.18, "triangle", 0.16);
    }

    playEmpFire() {
      this._tone(1180, 220, 0.16, "sawtooth", 0.16);
      this._tone(880, 440, 0.12, "sine", 0.14);
      this._noise(0.09, 2400, 900, 2.5, 0.12);
    }

    playEmpHit() {
      this._noise(0.26, 2600, 280, 2.2, 0.28);
      this._tone(620, 95, 0.28, "square", 0.13);
      this._tone(980, 240, 0.18, "sine", 0.15, 0.03);
    }

    playTakedown() {
      this._tone(170, 46, 0.18, "triangle", 0.34);
      this._noise(0.14, 900, 180, 1.2, 0.24, "lowpass");
    }

    playLure() {
      this._tone(740, 1120, 0.09, "sine", 0.15);
      this._tone(1120, 880, 0.18, "sine", 0.12, 0.08);
    }

    playSuspicious() {
      this._tone(360, 490, 0.14, "triangle", 0.16);
    }

    playAlert() {
      this._tone(580, 820, 0.1, "sawtooth", 0.18);
      this._tone(820, 460, 0.22, "sawtooth", 0.2, 0.08);
    }

    playLaser() {
      this._tone(920, 140, 0.14, "sawtooth", 0.22);
      this._noise(0.1, 1800, 400, 1.5, 0.15);
    }

    playHit() {
      this._tone(150, 42, 0.24, "sawtooth", 0.32);
      this._noise(0.18, 600, 100, 1, 0.28, "lowpass");
    }

    playHackTick(progress) {
      this._tone(420 + progress * 480, 460 + progress * 480, 0.05, "sine", 0.08);
    }

    playCoreComplete() {
      this._tone(523.25, 523.25, 0.14, "triangle", 0.18, 0);
      this._tone(659.25, 659.25, 0.14, "triangle", 0.18, 0.07);
      this._tone(783.99, 783.99, 0.16, "triangle", 0.2, 0.14);
      this._tone(1046.5, 1046.5, 0.32, "sine", 0.2, 0.22);
    }

    playAirlockOpen() {
      this._tone(220, 440, 0.35, "sawtooth", 0.14, 0);
      this._tone(330, 660, 0.4, "triangle", 0.18, 0.12);
    }

    playVictory() {
      const notes = [392, 493.88, 587.33, 783.99, 987.77];
      notes.forEach((n, i) => this._tone(n, n, 0.26, "triangle", 0.18, i * 0.08));
    }

    playFail() {
      this._tone(260, 120, 0.35, "sawtooth", 0.2, 0);
      this._tone(190, 62, 0.55, "sawtooth", 0.22, 0.18);
    }
  }

  // ---------------------------------------------------------------------------
  // Geometry & 2D Raycast Visibility Engine
  // ---------------------------------------------------------------------------
  function buildWallSegments(walls) {
    const segs = [];
    for (const w of walls) {
      segs.push({ x1: w.x, y1: w.y, x2: w.x + w.w, y2: w.y });
      segs.push({ x1: w.x + w.w, y1: w.y, x2: w.x + w.w, y2: w.y + w.h });
      segs.push({ x1: w.x + w.w, y1: w.y + w.h, x2: w.x, y2: w.y + w.h });
      segs.push({ x1: w.x, y1: w.y + w.h, x2: w.x, y2: w.y });
    }
    return segs;
  }

  function raySegmentIntersect(ox, oy, dx, dy, seg, maxT) {
    const sx = seg.x2 - seg.x1;
    const sy = seg.y2 - seg.y1;
    const denom = dx * sy - dy * sx;
    if (Math.abs(denom) < 1e-8) return null;
    const qpx = seg.x1 - ox;
    const qpy = seg.y1 - oy;
    const t = (qpx * sy - qpy * sx) / denom;
    if (t < 0 || t > maxT) return null;
    const u = (qpx * dy - qpy * dx) / denom;
    if (u < -0.0001 || u > 1.0001) return null;
    return t;
  }

  function segmentIntersectsRect(x1, y1, x2, y2, r) {
    let t0 = 0;
    let t1 = 1;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const checks = [
      [-dx, x1 - r.x],
      [dx, r.x + r.w - x1],
      [-dy, y1 - r.y],
      [dy, r.y + r.h - y1],
    ];
    for (let i = 0; i < 4; i++) {
      const p = checks[i][0];
      const q = checks[i][1];
      if (Math.abs(p) < 1e-9) {
        if (q < 0) return false;
      } else {
        const t = q / p;
        if (p < 0) {
          if (t > t1) return false;
          if (t > t0) t0 = t;
        } else {
          if (t < t0) return false;
          if (t < t1) t1 = t;
        }
      }
    }
    return t0 <= t1;
  }

  function hasLineOfSight(x1, y1, x2, y2, walls) {
    for (let i = 0; i < walls.length; i++) {
      if (segmentIntersectsRect(x1, y1, x2, y2, walls[i])) return false;
    }
    return true;
  }

  function resolveCircleWalls(entity, walls) {
    const r = entity.radius;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < walls.length; i++) {
        const w = walls[i];
        const cx = clamp(entity.x, w.x, w.x + w.w);
        const cy = clamp(entity.y, w.y, w.y + w.h);
        const dx = entity.x - cx;
        const dy = entity.y - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 < r * r) {
          if (d2 > 1e-6) {
            const d = Math.sqrt(d2);
            const push = r - d;
            entity.x += (dx / d) * push;
            entity.y += (dy / d) * push;
          } else {
            // Center inside rect: push out along nearest edge
            const left = entity.x - w.x;
            const right = w.x + w.w - entity.x;
            const top = entity.y - w.y;
            const bottom = w.y + w.h - entity.y;
            const m = Math.min(left, right, top, bottom);
            if (m === left) entity.x = w.x - r;
            else if (m === right) entity.x = w.x + w.w + r;
            else if (m === top) entity.y = w.y - r;
            else entity.y = w.y + w.h + r;
          }
        }
      }
    }
  }

  function pointInRect(px, py, r) {
    return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
  }

  // Returns nearby segments intersecting the square [ox-range, oy-range]..[ox+range, oy+range]
  function getNearbySegments(ox, oy, range, allSegments) {
    const minX = ox - range - 2;
    const maxX = ox + range + 2;
    const minY = oy - range - 2;
    const maxY = oy + range + 2;
    const out = [
      { x1: minX, y1: minY, x2: maxX, y2: minY },
      { x1: maxX, y1: minY, x2: maxX, y2: maxY },
      { x1: maxX, y1: maxY, x2: minX, y2: maxY },
      { x1: minX, y1: maxY, x2: minX, y2: minY },
    ];
    for (let i = 0; i < allSegments.length; i++) {
      const s = allSegments[i];
      if (
        Math.max(s.x1, s.x2) < minX ||
        Math.min(s.x1, s.x2) > maxX ||
        Math.max(s.y1, s.y2) < minY ||
        Math.min(s.y1, s.y2) > maxY
      ) {
        continue;
      }
      out.push(s);
    }
    return out;
  }

  function computeRadialVisibility(ox, oy, range, allSegments) {
    const segs = getNearbySegments(ox, oy, range, allSegments);
    const angles = [];
    const eps = 0.0007;

    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const a1 = Math.atan2(s.y1 - oy, s.x1 - ox);
      const a2 = Math.atan2(s.y2 - oy, s.x2 - ox);
      angles.push(a1 - eps, a1, a1 + eps, a2 - eps, a2, a2 + eps);
    }

    angles.sort((a, b) => a - b);
    const pts = [];
    let lastA = -999;

    for (let i = 0; i < angles.length; i++) {
      const a = angles[i];
      if (a - lastA < 0.0002) continue;
      lastA = a;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      let bestT = range;
      for (let j = 0; j < segs.length; j++) {
        const t = raySegmentIntersect(ox, oy, dx, dy, segs[j], bestT);
        if (t !== null && t < bestT) bestT = t;
      }
      pts.push({ x: ox + dx * bestT, y: oy + dy * bestT });
    }
    return pts;
  }

  function computeConeVisibility(ox, oy, dirAngle, halfFov, range, allSegments, steps = 32) {
    const segs = getNearbySegments(ox, oy, range, allSegments);
    const angles = [];
    const eps = 0.0006;

    for (let i = 0; i <= steps; i++) {
      angles.push(-halfFov + (halfFov * 2 * i) / steps);
    }

    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const d1 = normalizeAngle(Math.atan2(s.y1 - oy, s.x1 - ox) - dirAngle);
      const d2 = normalizeAngle(Math.atan2(s.y2 - oy, s.x2 - ox) - dirAngle);
      if (Math.abs(d1) < halfFov) {
        angles.push(d1 - eps, d1, d1 + eps);
      }
      if (Math.abs(d2) < halfFov) {
        angles.push(d2 - eps, d2, d2 + eps);
      }
    }

    angles.sort((a, b) => a - b);
    const pts = [{ x: ox, y: oy }];
    let lastA = -999;

    for (let i = 0; i < angles.length; i++) {
      const rel = clamp(angles[i], -halfFov, halfFov);
      if (rel - lastA < 0.0003) continue;
      lastA = rel;
      const a = dirAngle + rel;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      let bestT = range;
      for (let j = 0; j < segs.length; j++) {
        const t = raySegmentIntersect(ox, oy, dx, dy, segs[j], bestT);
        if (t !== null && t < bestT) bestT = t;
      }
      pts.push({ x: ox + dx * bestT, y: oy + dy * bestT });
    }
    return pts;
  }

  // ---------------------------------------------------------------------------
  // Handcrafted Sectors (Guaranteed Walkable Clearances & Stealth Sightlines)
  // ---------------------------------------------------------------------------
  function makeOuterWalls(w, h, t = 32) {
    return [
      { x: 0, y: 0, w, h: t },
      { x: 0, y: h - t, w, h: t },
      { x: 0, y: 0, w: t, h },
      { x: w - t, y: 0, w: t, h },
    ];
  }

  const SECTORS = [
    {
      code: "SEC-01",
      name: "BLACKOUT ENTRY",
      width: 1200,
      height: 760,
      parTime: 48,
      spawn: { x: 112, y: 380 },
      airlock: { x: 1094, y: 315, w: 74, h: 130 },
      walls: [
        ...makeOuterWalls(1200, 760),
        // Entry baffle
        { x: 220, y: 260, w: 34, h: 240 },
        // Top shadow corridor divider
        { x: 350, y: 230, w: 280, h: 32 },
        // Bottom corridor divider
        { x: 350, y: 500, w: 280, h: 32 },
        // Central atrium cover pillars
        { x: 460, y: 356, w: 56, h: 56 },
        { x: 690, y: 356, w: 56, h: 56 },
        // East flank walls
        { x: 840, y: 120, w: 34, h: 190 },
        { x: 840, y: 450, w: 34, h: 190 },
        { x: 960, y: 300, w: 32, h: 160 },
      ],
      cores: [
        { x: 500, y: 132 },
        { x: 740, y: 635 },
      ],
      guards: [
        {
          patrol: [
            { x: 325, y: 318 },
            { x: 645, y: 318 },
            { x: 645, y: 630 },
            { x: 325, y: 630 },
          ],
          speed: 64,
          range: 225,
          fov: 0.38,
        },
        {
          patrol: [
            { x: 790, y: 220 },
            { x: 790, y: 540 },
            { x: 685, y: 540 },
            { x: 685, y: 220 },
          ],
          speed: 68,
          range: 220,
          fov: 0.38,
        },
      ],
      cameras: [
        {
          x: 880,
          y: 250,
          baseAngle: 0.15,
          sweepHalf: 0.6,
          sweepSpeed: 0.55,
          range: 210,
          fov: 0.3,
        },
      ],
      lights: [
        { x: 112, y: 380, radius: 190, color: "#3ee2ff", intensity: 0.25 },
        { x: 590, y: 380, radius: 260, color: "#ffcf7c", intensity: 0.52 },
        { x: 940, y: 160, radius: 210, color: "#58b8ff", intensity: 0.36 },
        { x: 940, y: 600, radius: 210, color: "#ffaa5c", intensity: 0.35 },
      ],
      stencils: [
        { x: 82, y: 310, text: "MOVE [WASD]" },
        { x: 420, y: 325, text: "BLACKOUT [SPACE]" },
        { x: 1020, y: 295, text: "EXIT DOOR" },
      ],
    },

    {
      code: "SEC-02",
      name: "SERVER VAULT",
      width: 1360,
      height: 840,
      parTime: 65,
      countdown: 65,
      spawn: { x: 105, y: 725 },
      airlock: { x: 1254, y: 110, w: 74, h: 130 },
      walls: [
        ...makeOuterWalls(1360, 840),
        // Left server racks
        { x: 200, y: 520, w: 34, h: 210 },
        { x: 200, y: 150, w: 34, h: 220 },
        { x: 380, y: 250, w: 150, h: 34 },
        { x: 380, y: 556, w: 150, h: 34 },
        // Central Vault Ring
        { x: 570, y: 310, w: 220, h: 30 },
        { x: 570, y: 500, w: 220, h: 30 },
        { x: 570, y: 310, w: 30, h: 68 },
        { x: 760, y: 462, w: 30, h: 68 },
        // Right data bays
        { x: 900, y: 160, w: 34, h: 240 },
        { x: 900, y: 520, w: 34, h: 200 },
        { x: 1040, y: 320, w: 170, h: 34 },
        { x: 1080, y: 560, w: 50, h: 50 },
        // Additional tactical obstacles
        { x: 310, y: 660, w: 48, h: 48 },
        { x: 1080, y: 150, w: 48, h: 48 },
      ],
      shiftingWalls: [
        { x: 460, y: 380, w: 28, h: 96, axis: "y", amp: 65, speed: 1.25, phase: 0 },
        { x: 960, y: 400, w: 80, h: 28, axis: "x", amp: 60, speed: 1.45, phase: 1.6 },
      ],
      movingPlatforms: [
        { x: 610, y: 620, w: 130, h: 54, axis: "x", amp: 95, speed: 0.9, phase: 0 },
      ],
      cores: [
        { x: 330, y: 140 },
        { x: 680, y: 420 },
        { x: 1190, y: 690 },
      ],
      guards: [
        {
          patrol: [
            { x: 315, y: 420 },
            { x: 315, y: 150 },
            { x: 480, y: 150 },
            { x: 315, y: 150 },
          ],
          speed: 82,
          range: 240,
          fov: 0.43,
        },
        {
          patrol: [
            { x: 450, y: 690 },
            { x: 830, y: 690 },
            { x: 830, y: 180 },
            { x: 830, y: 690 },
          ],
          speed: 88,
          range: 250,
          fov: 0.42,
        },
        {
          patrol: [
            { x: 1005, y: 440 },
            { x: 1265, y: 440 },
            { x: 1265, y: 265 },
            { x: 1005, y: 265 },
          ],
          speed: 92,
          range: 245,
          fov: 0.44,
        },
        {
          patrol: [
            { x: 360, y: 380 },
            { x: 520, y: 380 },
            { x: 520, y: 515 },
            { x: 360, y: 515 },
          ],
          speed: 90,
          range: 240,
          fov: 0.44,
        },
      ],
      cameras: [
        {
          x: 560,
          y: 278,
          baseAngle: -Math.PI * 0.52,
          sweepHalf: 0.85,
          sweepSpeed: 0.78,
          range: 235,
          fov: 0.34,
        },
        {
          x: 940,
          y: 590,
          baseAngle: 0.35,
          sweepHalf: 0.75,
          sweepSpeed: 0.82,
          range: 240,
          fov: 0.34,
        },
      ],
      lights: [
        { x: 110, y: 710, radius: 190, color: "#3ee2ff", intensity: 0.24 },
        { x: 680, y: 420, radius: 280, color: "#3ee2ff", intensity: 0.54 },
        { x: 440, y: 150, radius: 210, color: "#ffbd59", intensity: 0.38 },
        { x: 1110, y: 470, radius: 240, color: "#ff9955", intensity: 0.42 },
      ],
      stencils: [
        { x: 100, y: 650, text: "SHAFT-02" },
        { x: 642, y: 288, text: "VAULT CORE" },
        { x: 1185, y: 95, text: "EXIT" },
      ],
    },

    {
      code: "SEC-03",
      name: "REACTOR RING",
      width: 1440,
      height: 900,
      parTime: 78,
      spawn: { x: 112, y: 450 },
      airlock: { x: 1334, y: 385, w: 74, h: 130 },
      walls: [
        ...makeOuterWalls(1440, 900),
        // Reactor core monolith
        { x: 630, y: 360, w: 180, h: 180 },
        // Inner ring shields
        { x: 440, y: 210, w: 140, h: 32 },
        { x: 440, y: 658, w: 140, h: 32 },
        { x: 860, y: 210, w: 140, h: 32 },
        { x: 860, y: 658, w: 140, h: 32 },
        // West & East baffles
        { x: 250, y: 310, w: 34, h: 280 },
        { x: 430, y: 390, w: 34, h: 120 },
        { x: 976, y: 390, w: 34, h: 120 },
        { x: 1190, y: 150, w: 34, h: 200 },
        { x: 1190, y: 550, w: 34, h: 200 },
      ],
      cores: [
        { x: 720, y: 125 },
        { x: 720, y: 775 },
        { x: 1105, y: 450 },
      ],
      guards: [
        {
          patrol: [
            { x: 360, y: 280 },
            { x: 540, y: 280 },
            { x: 540, y: 620 },
            { x: 360, y: 620 },
          ],
          speed: 88,
          range: 245,
          fov: 0.42,
        },
        {
          patrol: [
            { x: 550, y: 125 },
            { x: 890, y: 125 },
            { x: 1080, y: 185 },
            { x: 890, y: 125 },
          ],
          speed: 92,
          range: 250,
          fov: 0.43,
        },
        {
          patrol: [
            { x: 890, y: 775 },
            { x: 550, y: 775 },
            { x: 360, y: 740 },
            { x: 550, y: 775 },
          ],
          speed: 92,
          range: 250,
          fov: 0.43,
        },
        {
          patrol: [
            { x: 1090, y: 285 },
            { x: 1090, y: 615 },
            { x: 900, y: 615 },
            { x: 900, y: 285 },
          ],
          speed: 86,
          range: 240,
          fov: 0.42,
        },
      ],
      cameras: [
        {
          x: 720,
          y: 354,
          baseAngle: -Math.PI / 2,
          sweepHalf: 1.0,
          sweepSpeed: 0.85,
          range: 235,
          fov: 0.34,
        },
        {
          x: 720,
          y: 546,
          baseAngle: Math.PI / 2,
          sweepHalf: 1.0,
          sweepSpeed: 0.85,
          range: 235,
          fov: 0.34,
        },
        {
          x: 1184,
          y: 340,
          baseAngle: Math.PI * 0.82,
          sweepHalf: 0.65,
          sweepSpeed: 0.78,
          range: 240,
          fov: 0.32,
        },
      ],
      lights: [
        { x: 720, y: 280, radius: 240, color: "#ff9b42", intensity: 0.5 },
        { x: 720, y: 620, radius: 240, color: "#ff9b42", intensity: 0.5 },
        { x: 520, y: 450, radius: 220, color: "#3ee2ff", intensity: 0.42 },
        { x: 1110, y: 450, radius: 250, color: "#3ee2ff", intensity: 0.46 },
      ],
      stencils: [
        { x: 660, y: 456, text: "REACTOR" },
        { x: 100, y: 375, text: "AIRLOCK" },
        { x: 1265, y: 365, text: "EXIT" },
      ],
    },

    {
      code: "SEC-04",
      name: "COMMAND NEXUS",
      width: 1560,
      height: 940,
      parTime: 95,
      spawn: { x: 110, y: 830 },
      airlock: { x: 1454, y: 120, w: 74, h: 130 },
      walls: [
        ...makeOuterWalls(1560, 940),
        // West wing
        { x: 220, y: 640, w: 34, h: 180 },
        { x: 220, y: 260, w: 220, h: 32 },
        { x: 410, y: 420, w: 34, h: 240 },
        { x: 410, y: 420, w: 170, h: 32 },
        // Central Command Sanctum
        { x: 650, y: 290, w: 260, h: 32 },
        { x: 650, y: 618, w: 260, h: 32 },
        { x: 752, y: 442, w: 56, h: 56 },
        // East wing
        { x: 1020, y: 130, w: 34, h: 220 },
        { x: 1020, y: 590, w: 34, h: 220 },
        { x: 1140, y: 330, w: 190, h: 32 },
        { x: 1140, y: 578, w: 190, h: 32 },
        { x: 1360, y: 400, w: 34, h: 140 },
      ],
      cores: [
        { x: 250, y: 140 },
        { x: 780, y: 195 },
        { x: 780, y: 760 },
        { x: 1235, y: 470 },
      ],
      guards: [
        {
          patrol: [
            { x: 165, y: 520 },
            { x: 320, y: 520 },
            { x: 320, y: 340 },
            { x: 540, y: 340 },
          ],
          speed: 86,
          range: 245,
          fov: 0.43,
        },
        {
          patrol: [
            { x: 560, y: 160 },
            { x: 930, y: 160 },
            { x: 930, y: 390 },
            { x: 600, y: 390 },
          ],
          speed: 92,
          range: 255,
          fov: 0.44,
        },
        {
          patrol: [
            { x: 570, y: 780 },
            { x: 930, y: 780 },
            { x: 930, y: 550 },
            { x: 570, y: 550 },
          ],
          speed: 92,
          range: 255,
          fov: 0.44,
        },
        {
          patrol: [
            { x: 1100, y: 470 },
            { x: 1300, y: 470 },
            { x: 1100, y: 470 },
            { x: 1100, y: 730 },
            { x: 1300, y: 730 },
            { x: 1100, y: 730 },
          ],
          speed: 90,
          range: 240,
          fov: 0.42,
        },
        {
          patrol: [
            { x: 1140, y: 205 },
            { x: 1380, y: 205 },
            { x: 1380, y: 295 },
            { x: 1140, y: 295 },
          ],
          speed: 90,
          range: 240,
          fov: 0.42,
        },
      ],
      cameras: [
        {
          x: 450,
          y: 276,
          baseAngle: -0.95,
          sweepHalf: 0.72,
          sweepSpeed: 0.85,
          range: 240,
          fov: 0.34,
        },
        {
          x: 780,
          y: 284,
          baseAngle: -Math.PI / 2,
          sweepHalf: 0.9,
          sweepSpeed: 0.9,
          range: 225,
          fov: 0.34,
        },
        {
          x: 1060,
          y: 620,
          baseAngle: -0.25,
          sweepHalf: 0.78,
          sweepSpeed: 0.82,
          range: 245,
          fov: 0.34,
        },
        {
          x: 1354,
          y: 394,
          baseAngle: -Math.PI * 0.65,
          sweepHalf: 0.6,
          sweepSpeed: 0.88,
          range: 230,
          fov: 0.34,
        },
      ],
      lights: [
        { x: 110, y: 820, radius: 190, color: "#3ee2ff", intensity: 0.24 },
        { x: 690, y: 470, radius: 290, color: "#ffbf5e", intensity: 0.48 },
        { x: 870, y: 470, radius: 290, color: "#ffbf5e", intensity: 0.48 },
        { x: 310, y: 150, radius: 220, color: "#4ecbff", intensity: 0.4 },
        { x: 1235, y: 470, radius: 260, color: "#ff6b6b", intensity: 0.44 },
        { x: 1360, y: 200, radius: 220, color: "#39f0a4", intensity: 0.34 },
      ],
      stencils: [
        { x: 100, y: 750, text: "BREACH" },
        { x: 730, y: 390, text: "NEXUS" },
        { x: 1390, y: 105, text: "EXTRACT" },
      ],
    },
  ];

  // ---------------------------------------------------------------------------
  // DOM References
  // ---------------------------------------------------------------------------
  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");

  const lightCanvas = document.createElement("canvas");
  const lightCtx = lightCanvas.getContext("2d");

  const floorCanvas = document.createElement("canvas");
  const floorCtx = floorCanvas.getContext("2d");

  const ui = {
    hud: document.getElementById("hud"),
    controlsBar: document.getElementById("controls-bar"),
    sectorCode: document.getElementById("hud-sector-code"),
    sectorName: document.getElementById("hud-sector-name"),
    health: document.getElementById("hud-health"),
    energyFill: document.getElementById("hud-energy-fill"),
    emp: document.getElementById("hud-emp"),
    cores: document.getElementById("hud-cores"),
    airlock: document.getElementById("hud-airlock"),
    alertWrap: document.getElementById("hud-alert-wrap"),
    alertFill: document.getElementById("hud-alert-fill"),
    stealth: document.getElementById("hud-stealth"),
    stealthText: document.getElementById("hud-stealth-text"),
    timer: document.getElementById("hud-timer"),
    score: document.getElementById("hud-score"),
    btnMute: document.getElementById("btn-mute"),
    btnPause: document.getElementById("btn-pause"),

    overlayTitle: document.getElementById("overlay-title"),
    sectorSelect: document.getElementById("sector-select"),
    btnDeploy: document.getElementById("btn-deploy"),
    btnBriefing: document.getElementById("btn-briefing"),
    controlsDrawer: document.getElementById("controls-drawer"),

    overlayPause: document.getElementById("overlay-pause"),
    btnResume: document.getElementById("btn-resume"),
    btnRestartPause: document.getElementById("btn-restart-pause"),
    btnTitlePause: document.getElementById("btn-title-pause"),

    overlayClear: document.getElementById("overlay-clear"),
    clearTag: document.getElementById("clear-tag"),
    clearTitle: document.getElementById("clear-title"),
    clearSub: document.getElementById("clear-sub"),
    clearRank: document.getElementById("clear-rank"),
    clearStats: document.getElementById("clear-stats"),
    btnNextSector: document.getElementById("btn-next-sector"),
    btnRetryClear: document.getElementById("btn-retry-clear"),
    btnTitleClear: document.getElementById("btn-title-clear"),

    overlayFail: document.getElementById("overlay-fail"),
    failReason: document.getElementById("fail-reason"),
    failStats: document.getElementById("fail-stats"),
    btnRetryFail: document.getElementById("btn-retry-fail"),
    btnTitleFail: document.getElementById("btn-title-fail"),
  };

  // ---------------------------------------------------------------------------
  // Game State
  // ---------------------------------------------------------------------------
  const audio = new AudioEngine();
  let saveData = loadSave();

  const view = { w: 1280, h: 720, dpr: 1 };
  const input = {
    keys: new Set(),
    mouseX: 640,
    mouseY: 360,
    worldMouseX: 640,
    worldMouseY: 360,
    joyX: 0,
    joyY: 0,
  };

  const game = {
    mode: "title", // title | playing | paused | sector_clear | game_over
    sectorIndex: 0,
    level: null,
    segments: [],
    player: null,
    guards: [],
    cameras: [],
    cores: [],
    lights: [],
    projectiles: [],
    particles: [],
    rings: [],
    floatingTexts: [],
    dust: [],
    cam: { x: 0, y: 0, shake: 0 },
    time: 0,
    globalTime: 0,
    hitstop: 0,
    score: 0,
    spottedCount: 0,
    takedowns: 0,
    empHits: 0,
    alertGlobal: 0,
    airlockOpen: false,
    exposureLevel: 0,
    lastHackTick: 0,
  };

  // ---------------------------------------------------------------------------
  // Canvas Sizing
  // ---------------------------------------------------------------------------
  function resize() {
    const rect = canvas.getBoundingClientRect();
    view.dpr = Math.min(window.devicePixelRatio || 1, 2);
    view.w = Math.max(320, Math.floor(rect.width || window.innerWidth));
    view.h = Math.max(240, Math.floor(rect.height || window.innerHeight));
    canvas.width = Math.floor(view.w * view.dpr);
    canvas.height = Math.floor(view.h * view.dpr);
    lightCanvas.width = view.w;
    lightCanvas.height = view.h;
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  }
  window.addEventListener("resize", resize);
  resize();

  // ---------------------------------------------------------------------------
  // Static Floor Baking (Ultra-crisp & Fast)
  // ---------------------------------------------------------------------------
  function bakeFloor(lvl) {
    floorCanvas.width = lvl.width;
    floorCanvas.height = lvl.height;
    const f = floorCtx;
    f.imageSmoothingEnabled = false;

    f.fillStyle = PALETTE.floorBase;
    f.fillRect(0, 0, lvl.width, lvl.height);

    // Crisp 32x32 procedural pixel-art industrial floor tiles
    const tile = 32;
    for (let y = 0; y < lvl.height; y += tile) {
      for (let x = 0; x < lvl.width; x += tile) {
        const tx = x / tile;
        const ty = y / tile;
        const checker = (tx + ty) % 2 === 0;
        const hash = ((tx * 73856093) ^ (ty * 19349663)) & 255;

        // Base plate color
        f.fillStyle = checker ? "#0e1520" : "#0b111a";
        f.fillRect(x, y, tile, tile);

        // Inner pixel bevel frame
        f.fillStyle = checker ? "rgba(130, 195, 240, 0.045)" : "rgba(130, 195, 240, 0.03)";
        f.fillRect(x + 2, y + 2, tile - 4, 2);
        f.fillRect(x + 2, y + 2, 2, tile - 4);
        f.fillStyle = "rgba(0, 0, 0, 0.25)";
        f.fillRect(x + 2, y + tile - 4, tile - 4, 2);
        f.fillRect(x + tile - 4, y + 2, 2, tile - 4);

        // Occasional pixel-art floor grate vent
        if (hash < 28 && x > 48 && y > 48 && x < lvl.width - 80 && y < lvl.height - 80) {
          f.fillStyle = "#06090f";
          f.fillRect(x + 4, y + 4, tile - 8, tile - 8);
          f.fillStyle = "#182433";
          for (let gy = 6; gy < tile - 6; gy += 4) {
            f.fillRect(x + 6, y + gy, tile - 12, 2);
          }
          f.fillStyle = "rgba(62, 226, 255, 0.06)";
          f.fillRect(x + 6, y + 6, tile - 12, 1);
        } else {
          // Corner pixel rivets
          f.fillStyle = "rgba(135, 190, 230, 0.14)";
          f.fillRect(x + 4, y + 4, 2, 2);
          f.fillRect(x + tile - 6, y + 4, 2, 2);
          f.fillRect(x + 4, y + tile - 6, 2, 2);
          f.fillRect(x + tile - 6, y + tile - 6, 2, 2);
          // Micro pixel grit
          if (hash > 180) {
            f.fillStyle = "rgba(255, 255, 255, 0.025)";
            f.fillRect(x + 10 + (hash % 10), y + 10 + ((hash >> 2) % 10), 2, 2);
          }
        }

        // Tile seam
        f.fillStyle = "rgba(4, 8, 14, 0.55)";
        f.fillRect(x, y + tile - 1, tile, 1);
        f.fillRect(x + tile - 1, y, 1, tile);
      }
    }

    // Security Room distinct pixel-art deck zone
    const sr = getSecurityRoom(lvl);
    f.fillStyle = "#0d1a26";
    f.fillRect(sr.x, sr.y, sr.w, sr.h);
    for (let y = sr.y; y < sr.y + sr.h; y += 16) {
      for (let x = sr.x; x < sr.x + sr.w; x += 16) {
        if (((x - sr.x) / 16 + (y - sr.y) / 16) % 2 === 0) {
          f.fillStyle = "rgba(62, 226, 255, 0.05)";
          f.fillRect(x, y, 16, 16);
        }
      }
    }
    f.strokeStyle = "rgba(62, 226, 255, 0.28)";
    f.lineWidth = 2;
    f.strokeRect(sr.x + 1, sr.y + 1, sr.w - 2, sr.h - 2);
    f.font = '700 12px "Cascadia Code", "Consolas", monospace';
    f.fillStyle = "rgba(62, 226, 255, 0.42)";
    f.fillText("SEC ROOM", sr.x + 8, sr.y + 16);

    // Subtle floor cables connecting each core to the extraction airlock
    const ax = lvl.airlock.x + lvl.airlock.w * 0.5;
    const ay = lvl.airlock.y + lvl.airlock.h * 0.5;
    f.save();
    f.strokeStyle = "rgba(62, 226, 255, 0.14)";
    f.lineWidth = 4;
    f.setLineDash([8, 6]);
    for (const c of lvl.cores) {
      f.beginPath();
      f.moveTo(c.x, c.y);
      f.lineTo(c.x, ay);
      f.lineTo(ax, ay);
      f.stroke();
    }
    f.restore();

    // Extraction hazard border around airlock (pixel-stepped stripes)
    const al = lvl.airlock;
    f.fillStyle = "#0b131e";
    f.fillRect(al.x - 6, al.y - 6, al.w + 12, al.h + 12);
    f.save();
    f.beginPath();
    f.rect(al.x - 4, al.y - 4, al.w + 8, al.h + 8);
    f.clip();
    f.fillStyle = "rgba(255, 190, 77, 0.28)";
    for (let i = -al.h; i < al.w + al.h; i += 20) {
      f.beginPath();
      f.moveTo(al.x + i, al.y - 8);
      f.lineTo(al.x + i + 10, al.y - 8);
      f.lineTo(al.x + i - al.h + 10, al.y + al.h + 8);
      f.lineTo(al.x + i - al.h, al.y + al.h + 8);
      f.closePath();
      f.fill();
    }
    f.restore();

    // Stenciled sector markings on the floor
    f.save();
    f.font = '700 18px "Cascadia Code", "Consolas", monospace';
    f.fillStyle = "rgba(130, 195, 235, 0.18)";
    f.textAlign = "left";
    for (const st of lvl.stencils || []) {
      f.fillText(st.text, st.x, st.y);
    }
    f.restore();

    // Baked pixel-crisp wall drop shadows
    for (const w of lvl.walls) {
      f.fillStyle = "rgba(0, 0, 0, 0.5)";
      f.fillRect(w.x + 6, w.y + 8, w.w, w.h);
    }
  }

  function getSecurityRoom(lvl) {
    // Dedicated security room placed cleanly in the upper-right / east wing of each sector
    return {
      x: lvl.width - 270,
      y: 64,
      w: 170,
      h: 112,
    };
  }

  function getPixelDoors(lvl) {
    // Animated sliding security bulkhead doors placed along key corridor entrances
    return [
      { x: 220, y: 120, w: 28, h: 90, vertical: true },
      { x: lvl.width - 330, y: lvl.airlock.y + 20, w: 28, h: 90, vertical: true },
    ];
  }

  // ---------------------------------------------------------------------------
  // Entity Initialization & Sector Loading
  // ---------------------------------------------------------------------------
  function loadSector(index, keepMode = false) {
    game.sectorIndex = clamp(index, 0, SECTORS.length - 1);
    const lvl = SECTORS[game.sectorIndex];
    game.level = lvl;
    game.shiftingWalls = (lvl.shiftingWalls || []).map((sw) => ({
      ...sw,
      baseX: sw.x,
      baseY: sw.y,
    }));
    game.movingPlatforms = (lvl.movingPlatforms || []).map((mp) => ({
      ...mp,
      baseX: mp.x,
      baseY: mp.y,
    }));
    game.segments = buildWallSegments(lvl.walls);
    bakeFloor(lvl);

    game.player = {
      x: lvl.spawn.x,
      y: lvl.spawn.y,
      vx: 0,
      vy: 0,
      angle: 0,
      radius: PLAYER_CFG.radius,
      health: PLAYER_CFG.maxHealth,
      energy: PLAYER_CFG.maxEnergy,
      emp: PLAYER_CFG.maxEmp,
      empTimer: 0,
      blackoutEnergy: PLAYER_CFG.maxBlackoutEnergy,
      dashTime: 0,
      dashCooldown: 0,
      dashDirX: 1,
      dashDirY: 0,
      invuln: 0,
      lureCooldown: 0,
      walkCycle: 0,
      cloak: [],
      afterimages: [],
      inLight: false,
      sprinting: false,
      muzzleFlash: 0,
    };

    for (let i = 0; i < 6; i++) {
      game.player.cloak.push({ x: lvl.spawn.x - i * 4, y: lvl.spawn.y });
    }

    game.guards = lvl.guards.map((g, i) => {
      const p0 = g.patrol[0];
      const p1 = g.patrol[1] || p0;
      const startAngle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      return {
        id: i,
        x: p0.x,
        y: p0.y,
        angle: startAngle,
        targetAngle: startAngle,
        radius: 14,
        patrol: g.patrol,
        patrolIdx: 1 % g.patrol.length,
        speed: g.speed,
        range: g.range,
        fov: g.fov,
        state: "patrol", // patrol | suspicious | alert | stunned
        suspicion: 0, // 0..1
        alertTimer: 0,
        stunTimer: 0,
        blindTimer: 0,
        waitTimer: 0,
        fireCooldown: 0.7,
        lastSeenX: p0.x,
        lastSeenY: p0.y,
        investigateTimer: 0,
        stuckTimer: 0,
        prevX: p0.x,
        prevY: p0.y,
        wasCountedSpot: false,
        telegraph: 0,
        walkCycle: i * 1.4,
      };
    });

    game.cameras = lvl.cameras.map((c) => ({
      x: c.x,
      y: c.y,
      baseAngle: c.baseAngle,
      angle: c.baseAngle,
      sweepHalf: c.sweepHalf,
      sweepSpeed: c.sweepSpeed,
      sweepPhase: Math.random() * Math.PI * 2,
      range: c.range,
      fov: c.fov,
      disabledTimer: 0,
      suspicion: 0,
      radius: 14,
    }));

    game.cores = lvl.cores.map((c, i) => ({
      id: i,
      x: c.x,
      y: c.y,
      progress: 0, // 0..1
      hacked: false,
      pulse: i * 1.7,
    }));

    game.lights = lvl.lights.map((l) => ({
      x: l.x,
      y: l.y,
      radius: l.radius,
      color: l.color,
      intensity: l.intensity,
      disabledTimer: 0,
      flickerSeed: Math.random() * 100,
      poly: null,
    }));

    // Precompute static light visibility polygons for blazing fast FPS
    for (const l of game.lights) {
      l.poly = computeRadialVisibility(l.x, l.y, l.radius, game.segments);
    }

    game.projectiles = [];
    game.particles = [];
    game.rings = [];
    game.floatingTexts = [];
    game.dust = [];
    for (let i = 0; i < 65; i++) {
      game.dust.push({
        x: rand(32, lvl.width - 32),
        y: rand(32, lvl.height - 32),
        vx: rand(-10, 12),
        vy: rand(-6, 8),
        r: rand(0.8, 2.2),
        a: rand(0.12, 0.42),
      });
    }

    game.time = 0;
    game.countdownRemaining = lvl.countdown ? lvl.countdown : null;
    game.hitstop = 0;
    game.score = 0;
    game.spottedCount = 0;
    game.takedowns = 0;
    game.empHits = 0;
    game.alertGlobal = 0;
    game.airlockOpen = game.sectorIndex === 0;
    game.exposureLevel = 0;
    game.blackoutTimer = 0;
    game.bannerTimer = 6.5;
    audio.stepAccum = 0;
    audio.updateAmbient(0, !keepMode);

    const banner = document.getElementById("objective-banner");
    const bannerTag = document.getElementById("obj-banner-tag");
    const bannerText = document.getElementById("obj-banner-text");
    if (banner && bannerTag && bannerText) {
      banner.classList.remove("fade-out");
      if (game.sectorIndex === 0) {
        bannerTag.textContent = "LEVEL 1 OBJECTIVE";
        bannerText.innerHTML = 'Reach the <strong>EXIT DOOR</strong> without getting caught. Use <kbd>SPACE</kbd> for Blackout to slip past guards.';
      } else {
        bannerTag.textContent = `${lvl.code} OBJECTIVE`;
        bannerText.innerHTML = `Upload all <strong>${lvl.cores.length} Data Cores</strong> and extract through the exit door unseen.`;
      }
    }

    game.cam.x = lvl.spawn.x;
    game.cam.y = lvl.spawn.y;
    game.cam.shake = 0;

    if (!keepMode) {
      game.mode = "playing";
    }
    input.keys.clear();
    syncHUD();
    updateOverlays();
  }

  // ---------------------------------------------------------------------------
  // Effects Helpers
  // ---------------------------------------------------------------------------
  function spawnParticles(x, y, count, color, speedMin = 40, speedMax = 180, life = 0.45, size = 2.5) {
    for (let i = 0; i < count; i++) {
      const a = rand(0, Math.PI * 2);
      const sp = rand(speedMin, speedMax);
      game.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: rand(life * 0.5, life),
        maxLife: life,
        size: rand(size * 0.6, size * 1.35),
        color,
      });
    }
  }

  function spawnRing(x, y, maxRadius, color, dur = 0.55, lineWidth = 2) {
    game.rings.push({ x, y, r: 6, maxR: maxRadius, life: dur, maxLife: dur, color, lw: lineWidth });
  }

  function spawnText(x, y, text, color = PALETTE.cyan) {
    game.floatingTexts.push({ x, y, text, color, life: 1.05, maxLife: 1.05 });
  }

  function addShake(amount) {
    game.cam.shake = Math.min(18, Math.max(game.cam.shake, amount));
  }

  function emitSound(x, y, radius, lureGuard = true, ringColor = "rgba(62, 226, 255, 0.5)") {
    spawnRing(x, y, radius, ringColor, 0.65, 1.8);
    if (!lureGuard) return;
    for (const g of game.guards) {
      if (g.state === "stunned") continue;
      if (dist(g.x, g.y, x, y) <= radius) {
        if (g.state === "patrol" || g.state === "suspicious") {
          g.state = "suspicious";
          g.suspicion = Math.max(g.suspicion, 0.45);
          g.lastSeenX = x;
          g.lastSeenY = y;
          g.investigateTimer = 4.2;
          audio.playSuspicious();
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Player Actions
  // ---------------------------------------------------------------------------
  function triggerDash() {
    const p = game.player;
    if (!p || game.mode !== "playing") return;
    if (p.dashCooldown > 0 || p.energy < PLAYER_CFG.dashCost || p.dashTime > 0) return;

    let dx = 0;
    let dy = 0;
    if (input.keys.has("KeyW") || input.keys.has("ArrowUp")) dy -= 1;
    if (input.keys.has("KeyS") || input.keys.has("ArrowDown")) dy += 1;
    if (input.keys.has("KeyA") || input.keys.has("ArrowLeft")) dx -= 1;
    if (input.keys.has("KeyD") || input.keys.has("ArrowRight")) dx += 1;

    if (dx === 0 && dy === 0) {
      dx = Math.cos(p.angle);
      dy = Math.sin(p.angle);
    } else {
      const m = Math.hypot(dx, dy);
      dx /= m;
      dy /= m;
    }

    p.dashDirX = dx;
    p.dashDirY = dy;
    p.dashTime = PLAYER_CFG.dashDuration;
    p.dashCooldown = PLAYER_CFG.dashCooldown;
    p.energy -= PLAYER_CFG.dashCost;
    spawnParticles(p.x, p.y, 12, PALETTE.cyan, 40, 170, 0.35, 2.2);
    audio.playDash();
  }

  function triggerPrimaryAction() {
    const p = game.player;
    if (!p || game.mode !== "playing") return;

    // 1. Check close-range Silent Takedown first!
    for (const g of game.guards) {
      if (g.state === "stunned") continue;
      if (dist(p.x, p.y, g.x, g.y) <= PLAYER_CFG.takedownRange && hasLineOfSight(p.x, p.y, g.x, g.y, game.level.walls)) {
        g.state = "stunned";
        g.stunTimer = 9.0;
        g.suspicion = 0;
        g.telegraph = 0;
        game.takedowns += 1;
        game.score += 150;
        game.hitstop = 0.055;
        addShake(7);
        spawnParticles(g.x, g.y, 20, PALETTE.cyan, 80, 260, 0.45, 3);
        spawnRing(g.x, g.y, 55, PALETTE.cyan, 0.35, 2.5);
        spawnText(g.x, g.y - 22, "TAKEDOWN +150", PALETTE.cyan);
        audio.playTakedown();
        return;
      }
    }

    // 2. Otherwise fire EMP Dart
    if (p.emp <= 0) {
      spawnText(p.x, p.y - 24, "EMP RECHARGING", PALETTE.amber);
      return;
    }
    p.emp -= 1;
    const speed = 740;
    const a = p.angle;
    game.projectiles.push({
      from: "player",
      x: p.x + Math.cos(a) * 16,
      y: p.y + Math.sin(a) * 16,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      life: 1.4,
      color: PALETTE.cyan,
      radius: 4.5,
    });
    p.muzzleFlash = 0.1;
    addShake(2.2);
    spawnParticles(p.x + Math.cos(a) * 16, p.y + Math.sin(a) * 16, 6, PALETTE.cyan, 40, 130, 0.2, 2);
    audio.playEmpFire();
  }

  function triggerBlackout() {
    const p = game.player;
    if (!p || game.mode !== "playing") return;
    if (game.blackoutTimer > 0) return;
    if (p.blackoutEnergy < PLAYER_CFG.blackoutCost) {
      spawnText(p.x, p.y - 24, "LOW BLACKOUT ENERGY", "#c3a6ff");
      return;
    }
    p.blackoutEnergy -= PLAYER_CFG.blackoutCost;
    game.blackoutTimer = PLAYER_CFG.blackoutDuration;
    const rad = PLAYER_CFG.blackoutRadius;

    let blindedCount = 0;
    for (const g of game.guards) {
      if (dist(p.x, p.y, g.x, g.y) <= rad) {
        g.blindTimer = PLAYER_CFG.blackoutDuration;
        g.suspicion = 0;
        g.telegraph = 0;
        if (g.state === "alert") g.state = "suspicious";
        blindedCount += 1;
        spawnParticles(g.x, g.y, 10, "#9f7aea", 40, 140, 0.4, 2.2);
      }
    }
    let camDisabledCount = 0;
    for (const c of game.cameras) {
      if (dist(p.x, p.y, c.x, c.y) <= rad) {
        c.disabledTimer = Math.max(c.disabledTimer, PLAYER_CFG.blackoutDuration);
        c.suspicion = 0;
        camDisabledCount += 1;
      }
    }
    const blkBonus = blindedCount * 100 + camDisabledCount * 50;
    if (blkBonus > 0) {
      game.score += blkBonus;
    }
    for (const l of game.lights) {
      if (dist(p.x, p.y, l.x, l.y) <= rad) {
        l.disabledTimer = Math.max(l.disabledTimer, PLAYER_CFG.blackoutDuration);
      }
    }

    spawnRing(p.x, p.y, rad, "rgba(159, 122, 234, 0.85)", 0.75, 3);
    spawnParticles(p.x, p.y, 26, "#9f7aea", 70, 240, 0.55, 2.8);
    spawnText(p.x, p.y - 28, blkBonus > 0 ? `BLACKOUT +${blkBonus}` : "BLACKOUT ACTIVE", "#c3a6ff");
    addShake(5);
    audio.playEmpHit();
    syncHUD();
  }

  function triggerLure() {
    const p = game.player;
    if (!p || game.mode !== "playing") return;
    if (p.lureCooldown > 0) return;

    const maxRange = 280;
    const dx = input.worldMouseX - p.x;
    const dy = input.worldMouseY - p.y;
    const d = Math.hypot(dx, dy);
    const len = Math.min(d, maxRange);
    const a = d > 1 ? Math.atan2(dy, dx) : p.angle;
    let tx = p.x + Math.cos(a) * len;
    let ty = p.y + Math.sin(a) * len;

    // Clamp lure target before walls along the ray
    const segs = game.segments;
    let bestT = len;
    for (let i = 0; i < segs.length; i++) {
      const t = raySegmentIntersect(p.x, p.y, Math.cos(a), Math.sin(a), segs[i], bestT);
      if (t !== null && t < bestT) bestT = Math.max(10, t - 14);
    }
    tx = p.x + Math.cos(a) * bestT;
    ty = p.y + Math.sin(a) * bestT;

    p.lureCooldown = PLAYER_CFG.lureCooldown;
    emitSound(tx, ty, 240, true, "rgba(255, 190, 77, 0.85)");
    spawnParticles(tx, ty, 10, PALETTE.amber, 20, 90, 0.4, 2);
    spawnText(tx, ty - 16, "PING", PALETTE.amber);
    audio.playLure();
  }

  // ---------------------------------------------------------------------------
  // Visibility / Light Exposure Calculation
  // ---------------------------------------------------------------------------
  function isPointInCone(px, py, ox, oy, dirAngle, halfFov, range) {
    const dx = px - ox;
    const dy = py - oy;
    const d = Math.hypot(dx, dy);
    if (d > range) return false;
    const a = Math.atan2(dy, dx);
    if (Math.abs(normalizeAngle(a - dirAngle)) > halfFov) return false;
    return hasLineOfSight(ox, oy, px, py, game.level.walls);
  }

  function evaluatePlayerExposure(p) {
    let lit = false;
    let detected = false;
    let maxSusp = 0;

    for (const l of game.lights) {
      if (l.disabledTimer > 0) continue;
      const d = dist(p.x, p.y, l.x, l.y);
      if (d < l.radius * 0.72 && hasLineOfSight(l.x, l.y, p.x, p.y, game.level.walls)) {
        lit = true;
      }
    }

    for (const c of game.cameras) {
      if (c.disabledTimer > 0) continue;
      if (c.suspicion > maxSusp) maxSusp = c.suspicion;
      if (isPointInCone(p.x, p.y, c.x, c.y, c.angle, c.fov, c.range)) {
        lit = true;
        detected = true;
      }
    }

    for (const g of game.guards) {
      if (g.state === "stunned") continue;
      if (g.suspicion > maxSusp) maxSusp = g.suspicion;
      if (g.state === "alert") maxSusp = 1;
      if (isPointInCone(p.x, p.y, g.x, g.y, g.angle, g.fov, g.range)) {
        lit = true;
        detected = true;
      }
    }

    p.inLight = lit;
    game.exposureLevel = maxSusp;
    return { lit, detected };
  }

  // ---------------------------------------------------------------------------
  // Simulation Update
  // ---------------------------------------------------------------------------
  function updateTitleDemo(dt) {
    game.globalTime += dt;
    // Gently sweep cameras and patrol guards in the live background!
    for (const c of game.cameras) {
      c.sweepPhase += dt * c.sweepSpeed;
      c.angle = c.baseAngle + Math.sin(c.sweepPhase) * c.sweepHalf;
    }
    for (const g of game.guards) {
      const wp = g.patrol[g.patrolIdx];
      const dx = wp.x - g.x;
      const dy = wp.y - g.y;
      const d = Math.hypot(dx, dy);
      if (d < 10) {
        g.patrolIdx = (g.patrolIdx + 1) % g.patrol.length;
      } else {
        g.x += (dx / d) * g.speed * 0.72 * dt;
        g.y += (dy / d) * g.speed * 0.72 * dt;
        g.angle = lerpAngle(g.angle, Math.atan2(dy, dx), dt * 4);
        g.walkCycle += dt * 5;
      }
    }
    updateDust(dt);
    // Gentle camera drift over the center of sector 1
    const lvl = game.level;
    game.cam.x = lvl.width * 0.5 + Math.sin(game.globalTime * 0.22) * 110;
    game.cam.y = lvl.height * 0.5 + Math.cos(game.globalTime * 0.16) * 55;
  }

  function updateDust(dt) {
    const lvl = game.level;
    for (const d of game.dust) {
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.x < 32) d.x = lvl.width - 34;
      if (d.x > lvl.width - 32) d.x = 34;
      if (d.y < 32) d.y = lvl.height - 34;
      if (d.y > lvl.height - 32) d.y = 34;
    }
  }

  function update(dt) {
    if (game.mode === "title") {
      updateTitleDemo(dt);
      return;
    }
    if (game.mode !== "playing") {
      updateParticlesAndRings(dt * 0.35);
      return;
    }

    if (game.hitstop > 0) {
      game.hitstop -= dt;
      return;
    }

    game.time += dt;
    game.globalTime += dt;
    if (game.countdownRemaining !== null) {
      game.countdownRemaining = Math.max(0, game.countdownRemaining - dt);
      if (game.countdownRemaining <= 0) {
        damagePlayer(PLAYER_CFG.maxHealth, "Time expired — sector lockdown initiated.");
        return;
      }
    }
    if (game.bannerTimer > 0) {
      game.bannerTimer -= dt;
      if (game.bannerTimer <= 0) {
        const banner = document.getElementById("objective-banner");
        if (banner) banner.classList.add("fade-out");
      }
    }

    const p = game.player;
    const lvl = game.level;

    // Update world mouse coordinates using responsive single-screen transform
    const t = getSceneTransform(lvl);
    input.worldMouseX = (input.mouseX - t.offsetX) / t.scale;
    input.worldMouseY = (input.mouseY - t.offsetY) / t.scale;

    // Player cooldowns & regen
    p.dashCooldown = Math.max(0, p.dashCooldown - dt);
    p.invuln = Math.max(0, p.invuln - dt);
    p.lureCooldown = Math.max(0, p.lureCooldown - dt);
    p.muzzleFlash = Math.max(0, p.muzzleFlash - dt);
    if (game.blackoutTimer > 0) {
      game.blackoutTimer = Math.max(0, game.blackoutTimer - dt);
    } else {
      p.blackoutEnergy = Math.min(PLAYER_CFG.maxBlackoutEnergy, p.blackoutEnergy + PLAYER_CFG.blackoutRecharge * dt);
    }
    p.energy = Math.min(PLAYER_CFG.maxEnergy, p.energy + PLAYER_CFG.energyRegen * dt);

    if (p.emp < PLAYER_CFG.maxEmp) {
      p.empTimer += dt;
      if (p.empTimer >= PLAYER_CFG.empRecharge) {
        p.empTimer = 0;
        p.emp += 1;
        spawnText(p.x, p.y - 26, "EMP +1", PALETTE.cyan);
      }
    } else {
      p.empTimer = 0;
    }

    // Player movement
    let ix = 0;
    let iy = 0;
    if (input.keys.has("KeyW") || input.keys.has("ArrowUp")) iy -= 1;
    if (input.keys.has("KeyS") || input.keys.has("ArrowDown")) iy += 1;
    if (input.keys.has("KeyA") || input.keys.has("ArrowLeft")) ix -= 1;
    if (input.keys.has("KeyD") || input.keys.has("ArrowRight")) ix += 1;
    if (Math.abs(input.joyX) > 0.08 || Math.abs(input.joyY) > 0.08) {
      ix += input.joyX;
      iy += input.joyY;
    }
    if (ix !== 0 || iy !== 0) {
      const m = Math.hypot(ix, iy);
      ix /= m;
      iy /= m;
    }

    p.sprinting = (input.keys.has("ShiftLeft") || input.keys.has("ShiftRight")) && (ix !== 0 || iy !== 0) && p.dashTime <= 0;

    if (p.dashTime > 0) {
      p.dashTime -= dt;
      p.vx = p.dashDirX * PLAYER_CFG.dashSpeed;
      p.vy = p.dashDirY * PLAYER_CFG.dashSpeed;
      p.afterimages.push({ x: p.x, y: p.y, angle: p.angle, life: 0.24, maxLife: 0.24 });
    } else {
      const targetSpeed = p.sprinting ? PLAYER_CFG.sprintSpeed : PLAYER_CFG.walkSpeed;
      const t = clamp(dt * PLAYER_CFG.accel, 0, 1);
      p.vx = lerp(p.vx, ix * targetSpeed, t);
      p.vy = lerp(p.vy, iy * targetSpeed, t);
    }

    p.x += p.vx * dt;
    p.y += p.vy * dt;
    resolveCircleWalls(p, lvl.walls);

    // Animate shifting walls & moving platforms (Level 2+ hazards)
    if (game.shiftingWalls && game.shiftingWalls.length > 0) {
      for (const sw of game.shiftingWalls) {
        const off = Math.sin(game.globalTime * sw.speed + sw.phase) * sw.amp;
        sw.x = sw.axis === "x" ? sw.baseX + off : sw.baseX;
        sw.y = sw.axis === "y" ? sw.baseY + off : sw.baseY;
      }
      resolveCircleWalls(p, game.shiftingWalls);
    }
    if (game.movingPlatforms && game.movingPlatforms.length > 0) {
      for (const mp of game.movingPlatforms) {
        const prevX = mp.x;
        const prevY = mp.y;
        const off = Math.sin(game.globalTime * mp.speed + mp.phase) * mp.amp;
        mp.x = mp.axis === "x" ? mp.baseX + off : mp.baseX;
        mp.y = mp.axis === "y" ? mp.baseY + off : mp.baseY;
        if (pointInRect(p.x, p.y, mp)) {
          p.x += mp.x - prevX;
          p.y += mp.y - prevY;
        }
      }
    }

    const speed = Math.hypot(p.vx, p.vy);
    if (speed > 20) {
      p.walkCycle += dt * (p.sprinting ? 14 : 9);
      audio.stepAccum += dt * (p.sprinting ? 3.2 : 1.9);
      if (audio.stepAccum >= 1) {
        audio.stepAccum = 0;
        audio.playStep(p.sprinting);
        if (p.sprinting) {
          emitSound(p.x, p.y, 175, true, "rgba(255, 190, 77, 0.34)");
        } else {
          spawnRing(p.x, p.y, 34, "rgba(62, 226, 255, 0.16)", 0.35, 1.2);
        }
      }
    }

    // Aim toward mouse
    p.angle = Math.atan2(input.worldMouseY - p.y, input.worldMouseX - p.x);

    // Trailing cloak ribbon physics
    if (p.cloak.length > 0) {
      p.cloak[0].x = p.x - Math.cos(p.angle) * 6;
      p.cloak[0].y = p.y - Math.sin(p.angle) * 6;
      for (let i = 1; i < p.cloak.length; i++) {
        const prev = p.cloak[i - 1];
        const curr = p.cloak[i];
        const dx = curr.x - prev.x;
        const dy = curr.y - prev.y;
        const d = Math.hypot(dx, dy);
        const segLen = 6.2;
        if (d > segLen) {
          curr.x = prev.x + (dx / d) * segLen;
          curr.y = prev.y + (dy / d) * segLen;
        }
      }
    }

    for (let i = p.afterimages.length - 1; i >= 0; i--) {
      p.afterimages[i].life -= dt;
      if (p.afterimages[i].life <= 0) p.afterimages.splice(i, 1);
    }

    // Light disable timers
    for (const l of game.lights) {
      if (l.disabledTimer > 0) l.disabledTimer = Math.max(0, l.disabledTimer - dt);
    }

    // Evaluate player stealth status
    evaluatePlayerExposure(p);

    // Update cameras
    let anyAlert = 0;
    for (const c of game.cameras) {
      if (c.disabledTimer > 0) {
        c.disabledTimer = Math.max(0, c.disabledTimer - dt);
        c.suspicion = Math.max(0, c.suspicion - dt * 1.5);
        if (Math.random() < dt * 7) {
          spawnParticles(c.x, c.y, 1, PALETTE.cyan, 15, 70, 0.25, 1.8);
        }
        continue;
      }

      c.sweepPhase += dt * c.sweepSpeed;
      c.angle = c.baseAngle + Math.sin(c.sweepPhase) * c.sweepHalf;

      const sees = p.dashTime <= 0 && isPointInCone(p.x, p.y, c.x, c.y, c.angle, c.fov, c.range);
      if (sees) {
        c.suspicion = Math.min(1, c.suspicion + dt * 1.35);
        if (c.suspicion > 0.35 && c.suspicion < 0.38) {
          audio.playSuspicious();
        }
        if (c.suspicion >= 1) {
          // Camera triggers nearby guards!
          emitSound(p.x, p.y, 440, false, "rgba(255, 71, 87, 0.7)");
          for (const g of game.guards) {
            if (g.state !== "stunned" && dist(g.x, g.y, p.x, p.y) <= 520) {
              triggerGuardAlert(g, p.x, p.y);
            }
          }
          c.suspicion = 0.85;
          spawnText(c.x, c.y - 22, "ALARM!", PALETTE.danger);
        }
      } else {
        c.suspicion = Math.max(0, c.suspicion - dt * 0.55);
      }
      if (c.suspicion > anyAlert) anyAlert = c.suspicion;
    }

    // Update guards
    for (const g of game.guards) {
      if (g.blindTimer > 0) {
        g.blindTimer = Math.max(0, g.blindTimer - dt);
        g.suspicion = Math.max(0, g.suspicion - dt * 1.2);
      }
      if (g.state === "stunned") {
        g.stunTimer -= dt;
        if (Math.random() < dt * 5) {
          spawnParticles(g.x, g.y, 1, PALETTE.cyan, 15, 65, 0.25, 1.6);
        }
        if (g.stunTimer <= 0) {
          g.state = "suspicious";
          g.suspicion = 0.25;
          g.investigateTimer = 2.0;
          g.lastSeenX = g.x;
          g.lastSeenY = g.y;
        }
        continue;
      }

      const blinded = g.blindTimer > 0;
      const sees = !blinded && p.dashTime <= 0 && isPointInCone(p.x, p.y, g.x, g.y, g.angle, g.fov, g.range);
      const proximitySense = !blinded && p.dashTime <= 0 && dist(p.x, p.y, g.x, g.y) < 38 && hasLineOfSight(g.x, g.y, p.x, p.y, lvl.walls);

      if (sees || proximitySense) {
        g.lastSeenX = p.x;
        g.lastSeenY = p.y;
        const fillRate = proximitySense ? 3.5 : p.inLight ? 1.85 : 1.05;
        const distFactor = clamp(1.35 - dist(g.x, g.y, p.x, p.y) / g.range, 0.55, 1.65);
        g.suspicion = Math.min(1, g.suspicion + dt * fillRate * distFactor);

        if (g.suspicion >= 1 && g.state !== "alert") {
          triggerGuardAlert(g, p.x, p.y);
        } else if (g.suspicion > 0.25 && g.state === "patrol") {
          g.state = "suspicious";
          g.investigateTimer = 3.5;
          audio.playSuspicious();
        }
      } else {
        if (g.state === "alert") {
          g.alertTimer -= dt;
          if (g.alertTimer <= 0) {
            g.state = "suspicious";
            g.suspicion = 0.65;
            g.investigateTimer = 3.2;
          }
        } else {
          g.suspicion = Math.max(0, g.suspicion - dt * 0.28);
          if (g.suspicion <= 0.02 && g.state === "suspicious" && g.investigateTimer <= 0) {
            g.state = "patrol";
            g.wasCountedSpot = false;
          }
        }
      }

      if (g.state === "alert") {
        anyAlert = 1;
        g.alertTimer = sees ? 4.2 : g.alertTimer;
        if (!blinded && p.dashTime <= 0 && dist(g.x, g.y, p.x, p.y) < 30) {
          damagePlayer(PLAYER_CFG.maxHealth, "Captured by sector security.");
          return;
        }
        const angToTarget = Math.atan2(g.lastSeenY - g.y, g.lastSeenX - g.x);
        g.angle = lerpAngle(g.angle, angToTarget, dt * 8.5);

        const dTarget = dist(g.x, g.y, g.lastSeenX, g.lastSeenY);
        if (sees && dTarget < g.range * 1.15) {
          g.fireCooldown -= dt;
          g.telegraph = clamp(1 - g.fireCooldown / 0.55, 0, 1);
          if (g.fireCooldown <= 0) {
            g.fireCooldown = 1.05;
            g.telegraph = 0;
            const spread = rand(-0.04, 0.04);
            const fa = angToTarget + spread;
            game.projectiles.push({
              from: "guard",
              x: g.x + Math.cos(fa) * 16,
              y: g.y + Math.sin(fa) * 16,
              vx: Math.cos(fa) * 520,
              vy: Math.sin(fa) * 520,
              life: 1.5,
              color: PALETTE.danger,
              radius: 4.5,
            });
            spawnParticles(g.x + Math.cos(fa) * 16, g.y + Math.sin(fa) * 16, 6, PALETTE.danger, 60, 160, 0.18, 2);
            audio.playLaser();
          }
          // Strafe / keep distance slightly
          if (dTarget < 110) {
            moveGuardToward(g, g.x - Math.cos(angToTarget) * 40, g.y - Math.sin(angToTarget) * 40, g.speed * 0.65, dt);
          }
        } else {
          g.telegraph = Math.max(0, g.telegraph - dt * 3);
          moveGuardToward(g, g.lastSeenX, g.lastSeenY, g.speed * 1.28, dt);
        }
      } else if (g.state === "suspicious") {
        anyAlert = Math.max(anyAlert, g.suspicion * 0.85);
        g.telegraph = 0;
        g.investigateTimer -= dt;
        const dTarget = dist(g.x, g.y, g.lastSeenX, g.lastSeenY);
        if (dTarget > 22) {
          moveGuardToward(g, g.lastSeenX, g.lastSeenY, g.speed * 0.92, dt);
        } else {
          // Look around cautiously
          g.angle += Math.sin(game.globalTime * 2.8 + g.id) * dt * 1.6;
        }
      } else {
        // Patrol
        g.telegraph = 0;
        if (g.waitTimer > 0) {
          g.waitTimer -= dt;
          g.angle += Math.sin(game.globalTime * 1.8 + g.id) * dt * 0.85;
        } else {
          const wp = g.patrol[g.patrolIdx];
          if (dist(g.x, g.y, wp.x, wp.y) < 12) {
            g.patrolIdx = (g.patrolIdx + 1) % g.patrol.length;
            g.waitTimer = 0.75;
          } else {
            moveGuardToward(g, wp.x, wp.y, g.speed, dt);
          }
        }
      }

      resolveCircleWalls(g, lvl.walls);

      // Stuck safeguard
      if (dist(g.x, g.y, g.prevX, g.prevY) < 10 * dt && g.waitTimer <= 0 && !sees) {
        g.stuckTimer += dt;
        if (g.stuckTimer > 1.4 && g.state === "suspicious") {
          g.state = "patrol";
          g.investigateTimer = 0;
          g.stuckTimer = 0;
        } else if (g.stuckTimer > 2.2 && g.state === "patrol") {
          g.patrolIdx = (g.patrolIdx + 1) % g.patrol.length;
          g.stuckTimer = 0;
        }
      } else {
        g.stuckTimer = 0;
      }
      g.prevX = g.x;
      g.prevY = g.y;
    }

    game.alertGlobal = lerp(game.alertGlobal, anyAlert, clamp(dt * 7, 0, 1));
    audio.updateAmbient(game.alertGlobal, true);

    // Update projectiles
    for (let i = game.projectiles.length - 1; i >= 0; i--) {
      const pr = game.projectiles[i];
      pr.life -= dt;
      const nx = pr.x + pr.vx * dt;
      const ny = pr.y + pr.vy * dt;

      // Wall collision
      let hitWall = false;
      for (const w of lvl.walls) {
        if (pointInRect(nx, ny, w) || segmentIntersectsRect(pr.x, pr.y, nx, ny, w)) {
          hitWall = true;
          break;
        }
      }
      if (hitWall) {
        spawnParticles(pr.x, pr.y, 10, pr.color, 50, 180, 0.3, 2);
        if (pr.from === "player") {
          // Small electric splash ring can also stun very close targets
          spawnRing(pr.x, pr.y, 44, PALETTE.cyan, 0.3, 2);
          audio.playEmpHit();
        }
        game.projectiles.splice(i, 1);
        continue;
      }

      pr.x = nx;
      pr.y = ny;

      if (pr.from === "player") {
        let hit = false;
        // Check guards
        for (const g of game.guards) {
          if (dist(pr.x, pr.y, g.x, g.y) <= g.radius + pr.radius + 4) {
            g.state = "stunned";
            g.stunTimer = 6.5;
            g.suspicion = 0;
            g.telegraph = 0;
            game.empHits += 1;
            game.score += 100;
            spawnParticles(g.x, g.y, 18, PALETTE.cyan, 70, 240, 0.45, 2.8);
            spawnRing(g.x, g.y, 64, PALETTE.cyan, 0.4, 2.4);
            spawnText(g.x, g.y - 24, "EMP STUN +100", PALETTE.cyan);
            audio.playEmpHit();
            addShake(4);
            hit = true;
            break;
          }
        }
        // Check cameras
        if (!hit) {
          for (const c of game.cameras) {
            if (c.disabledTimer <= 0 && dist(pr.x, pr.y, c.x, c.y) <= c.radius + pr.radius + 6) {
              c.disabledTimer = 8.5;
              c.suspicion = 0;
              game.empHits += 1;
              game.score += 75;
              spawnParticles(c.x, c.y, 16, PALETTE.cyan, 60, 200, 0.4, 2.6);
              spawnRing(c.x, c.y, 58, PALETTE.cyan, 0.38, 2);
              spawnText(c.x, c.y - 20, "CAM OFFLINE +75", PALETTE.cyan);
              audio.playEmpHit();
              hit = true;
              break;
            }
          }
        }
        // Check facility overhead lights (shoot out lights to create shadow!)
        if (!hit) {
          for (const l of game.lights) {
            if (l.disabledTimer <= 0 && dist(pr.x, pr.y, l.x, l.y) <= 22) {
              l.disabledTimer = 8.0;
              spawnParticles(l.x, l.y, 16, l.color, 60, 200, 0.45, 2.4);
              spawnRing(l.x, l.y, 70, l.color, 0.45, 2);
              spawnText(l.x, l.y - 18, "LIGHT OUT", PALETTE.amber);
              audio.playEmpHit();
              hit = true;
              break;
            }
          }
        }
        if (hit) {
          game.projectiles.splice(i, 1);
          continue;
        }
      } else if (pr.from === "guard") {
        if (p.dashTime <= 0 && p.invuln <= 0 && dist(pr.x, pr.y, p.x, p.y) <= p.radius + pr.radius) {
          damagePlayer(1, "Eliminated by sector security fire.");
          game.projectiles.splice(i, 1);
          continue;
        }
      }

      if (pr.life <= 0) {
        game.projectiles.splice(i, 1);
      }
    }

    // Update Data Cores hacking
    let hackedCount = 0;
    const boost = input.keys.has("KeyE");
    for (const c of game.cores) {
      c.pulse += dt * 3.1;
      if (c.hacked) {
        hackedCount += 1;
        continue;
      }
      const d = dist(p.x, p.y, c.x, c.y);
      if (d <= 62) {
        const rate = boost ? 0.85 : 0.46;
        c.progress = Math.min(1, c.progress + dt * rate);
        game.lastHackTick -= dt;
        if (game.lastHackTick <= 0) {
          game.lastHackTick = 0.14;
          audio.playHackTick(c.progress);
        }
        if (c.progress >= 1) {
          c.hacked = true;
          hackedCount += 1;
          game.score += 300;
          spawnParticles(c.x, c.y, 28, PALETTE.success, 70, 250, 0.6, 3);
          spawnRing(c.x, c.y, 130, PALETTE.success, 0.7, 2.8);
          spawnText(c.x, c.y - 30, "CORE UPLOADED +300", PALETTE.success);
          addShake(4);
          audio.playCoreComplete();
        }
      } else if (c.progress > 0) {
        c.progress = Math.max(0, c.progress - dt * 0.12);
      }
    }

    if (!game.airlockOpen && hackedCount >= game.cores.length) {
      game.airlockOpen = true;
      const al = lvl.airlock;
      spawnRing(al.x + al.w * 0.5, al.y + al.h * 0.5, 190, PALETTE.success, 0.9, 3);
      spawnText(al.x + al.w * 0.5, al.y - 16, "EXTRACTION OPEN", PALETTE.success);
      audio.playAirlockOpen();
    }

    // Check extraction victory
    if (game.airlockOpen) {
      const al = lvl.airlock;
      if (
        p.x >= al.x - 4 &&
        p.x <= al.x + al.w + 4 &&
        p.y >= al.y - 4 &&
        p.y <= al.y + al.h + 4
      ) {
        completeSector();
        return;
      }
    }

    updateParticlesAndRings(dt);
    updateDust(dt);

    // Smooth camera follow with subtle look-ahead toward mouse
    const lookX = clamp((input.mouseX - view.w * 0.5) * 0.14, -75, 75);
    const lookY = clamp((input.mouseY - view.h * 0.5) * 0.14, -55, 55);
    const targetCamX = p.x + lookX;
    const targetCamY = p.y + lookY;
    game.cam.x = lerp(game.cam.x, targetCamX, clamp(dt * 7.2, 0, 1));
    game.cam.y = lerp(game.cam.y, targetCamY, clamp(dt * 7.2, 0, 1));

    // Clamp camera neatly within level bounds when viewport < level size
    if (lvl.width > view.w) {
      game.cam.x = clamp(game.cam.x, view.w * 0.5, lvl.width - view.w * 0.5);
    } else {
      game.cam.x = lvl.width * 0.5;
    }
    if (lvl.height > view.h) {
      game.cam.y = clamp(game.cam.y, view.h * 0.5, lvl.height - view.h * 0.5);
    } else {
      game.cam.y = lvl.height * 0.5;
    }

    game.cam.shake = Math.max(0, game.cam.shake - dt * 28);
    syncHUD();
  }

  function triggerGuardAlert(g, tx, ty) {
    if (g.state !== "alert") {
      g.state = "alert";
      g.suspicion = 1;
      g.alertTimer = 4.5;
      g.fireCooldown = 0.55;
      if (!g.wasCountedSpot) {
        g.wasCountedSpot = true;
        game.spottedCount += 1;
      }
      spawnText(g.x, g.y - 28, "SPOTTED!", PALETTE.danger);
      spawnRing(g.x, g.y, 120, PALETTE.danger, 0.5, 2.4);
      addShake(4);
      audio.playAlert();
    }
    g.lastSeenX = tx;
    g.lastSeenY = ty;
  }

  function moveGuardToward(g, tx, ty, speed, dt) {
    const dx = tx - g.x;
    const dy = ty - g.y;
    const d = Math.hypot(dx, dy);
    if (d < 2) return;
    const nx = dx / d;
    const ny = dy / d;
    g.x += nx * speed * dt;
    g.y += ny * speed * dt;
    g.angle = lerpAngle(g.angle, Math.atan2(ny, nx), clamp(dt * 6.5, 0, 1));
    g.walkCycle += dt * (speed / 14);
  }

  function damagePlayer(amount, reason) {
    const p = game.player;
    p.health = Math.max(0, p.health - amount);
    p.invuln = PLAYER_CFG.invulnAfterHit;
    addShake(11);
    spawnParticles(p.x, p.y, 20, PALETTE.danger, 80, 260, 0.45, 3);
    audio.playHit();
    syncHUD();

    if (p.health <= 0) {
      game.mode = "game_over";
      audio.playFail();
      audio.updateAmbient(0, false);
      ui.failReason.textContent = reason;
      const hacked = game.cores.filter((c) => c.hacked).length;
      ui.failStats.innerHTML = `
        <div class="stat-box"><div class="stat-label">CORES</div><div class="stat-val">${hacked} / ${game.cores.length}</div></div>
        <div class="stat-box"><div class="stat-label">TIME</div><div class="stat-val">${formatTime(game.time)}</div></div>
      `;
      updateOverlays();
    }
  }

  function completeSector() {
    game.mode = "sector_clear";
    audio.playVictory();
    audio.updateAmbient(0, false);

    const lvl = game.level;
    const ghostBonus = game.spottedCount === 0 ? 500 : 0;
    const timeBonus = Math.max(0, Math.round((lvl.parTime - game.time) * 15));
    const totalScore = game.score + ghostBonus + timeBonus;

    let rank = "C";
    if (game.spottedCount === 0 && game.time <= lvl.parTime * 1.15) rank = "S";
    else if (game.spottedCount <= 1 && game.time <= lvl.parTime * 1.45) rank = "A";
    else if (game.spottedCount <= 2) rank = "B";

    // Persist progression
    saveData.unlocked = Math.max(saveData.unlocked, Math.min(SECTORS.length, game.sectorIndex + 2));
    if (!saveData.completed.includes(lvl.code)) {
      saveData.completed.push(lvl.code);
    }
    const prev = saveData.best[lvl.code];
    if (!prev || totalScore > prev.score) {
      saveData.best[lvl.code] = { score: totalScore, rank, time: game.time };
    }
    writeSave(saveData);

    const isFinal = game.sectorIndex >= SECTORS.length - 1;
    const clearedBoth = game.sectorIndex === 1;
    ui.clearTag.textContent = isFinal ? "CAMPAIGN COMPLETE // G0344" : clearedBoth ? "VICTORY // BOTH LEVELS CLEARED" : `${lvl.code} // EXTRACTION COMPLETE`;
    ui.clearTitle.textContent = isFinal ? "BLACK-SITE CLEARED" : clearedBoth ? "VICTORY" : "SECTOR CLEARED";
    ui.clearSub.textContent = game.spottedCount === 0 ? "PHANTOM RUN — Zero detections." : `Extracted with ${game.spottedCount} alert${game.spottedCount === 1 ? "" : "s"}.`;
    ui.clearRank.textContent = rank;
    ui.clearRank.classList.toggle("rank-s", rank === "S");

    ui.clearStats.innerHTML = `
      <div class="stat-box"><div class="stat-label">TOTAL SCORE</div><div class="stat-val">${totalScore}</div></div>
      <div class="stat-box"><div class="stat-label">CLEAR TIME</div><div class="stat-val">${formatTime(game.time)}</div></div>
      <div class="stat-box"><div class="stat-label">GHOST BONUS</div><div class="stat-val">${ghostBonus > 0 ? "+500" : "0"}</div></div>
      <div class="stat-box"><div class="stat-label">TIME BONUS</div><div class="stat-val">+${timeBonus}</div></div>
      <div class="stat-box"><div class="stat-label">DETECTIONS</div><div class="stat-val">${game.spottedCount}</div></div>
      <div class="stat-box"><div class="stat-label">EMP / TAKEDOWNS</div><div class="stat-val">${game.empHits} / ${game.takedowns}</div></div>
    `;

    ui.btnNextSector.textContent = game.sectorIndex === 0 ? "CONTINUE TO LEVEL 2" : "NEXT SECTOR";
    ui.btnNextSector.classList.toggle("hidden", isFinal);
    renderSectorSelect();
    updateOverlays();
  }

  function updateParticlesAndRings(dt) {
    for (let i = game.particles.length - 1; i >= 0; i--) {
      const pt = game.particles[i];
      pt.life -= dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= Math.pow(0.08, dt);
      pt.vy *= Math.pow(0.08, dt);
      if (pt.life <= 0) game.particles.splice(i, 1);
    }

    for (let i = game.rings.length - 1; i >= 0; i--) {
      const r = game.rings[i];
      r.life -= dt;
      const p = 1 - r.life / r.maxLife;
      r.r = lerp(6, r.maxR, 1 - Math.pow(1 - p, 2));
      if (r.life <= 0) game.rings.splice(i, 1);
    }

    for (let i = game.floatingTexts.length - 1; i >= 0; i--) {
      const t = game.floatingTexts[i];
      t.life -= dt;
      t.y -= 28 * dt;
      if (t.life <= 0) game.floatingTexts.splice(i, 1);
    }
  }

  // ---------------------------------------------------------------------------
  // Rendering Pipeline (Dynamic Raycast Lighting + Crisp Tactical Graphics)
  // ---------------------------------------------------------------------------
  function tracePoly(targetCtx, pts) {
    if (!pts || pts.length < 3) return;
    targetCtx.beginPath();
    targetCtx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      targetCtx.lineTo(pts[i].x, pts[i].y);
    }
    targetCtx.closePath();
  }

  function getSceneTransform(lvl) {
    const padX = 18;
    const padTop = game.mode === "title" ? 18 : 66;
    const padBottom = game.mode === "title" ? 18 : 40;
    const availW = Math.max(200, view.w - padX * 2);
    const availH = Math.max(160, view.h - padTop - padBottom);
    const scale = Math.min(availW / lvl.width, availH / lvl.height);
    const offsetX = Math.round((view.w - lvl.width * scale) * 0.5);
    const offsetY = Math.round(padTop + (availH - lvl.height * scale) * 0.5);
    return { scale, offsetX, offsetY };
  }

  function render() {
    const lvl = game.level;
    if (!lvl) return;

    const shakeX = game.cam.shake > 0 ? rand(-game.cam.shake, game.cam.shake) : 0;
    const shakeY = game.cam.shake > 0 ? rand(-game.cam.shake, game.cam.shake) : 0;
    const tf = getSceneTransform(lvl);
    const scale = tf.scale;
    const offsetX = tf.offsetX + shakeX;
    const offsetY = tf.offsetY + shakeY;

    ctx.fillStyle = "#05080d";
    ctx.fillRect(0, 0, view.w, view.h);

    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);

    // 1. Baked facility floor
    ctx.drawImage(floorCanvas, 0, 0);

    // 2. Extraction airlock animated beacon
    renderAirlock(ctx, lvl.airlock);

    // 3. Data cores (floor pads + glowing terminals)
    renderCores(ctx);

    // 4. Sound rings & lure ripples (under actors)
    for (const r of game.rings) {
      const alpha = clamp(r.life / r.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.lw;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Compute raycast vision cones once per frame (reused for darkness + beams!)
    const guardCones = game.guards.map((g) => {
      if (g.state === "stunned" || g.blindTimer > 0) return null;
      return computeConeVisibility(g.x, g.y, g.angle, g.fov, g.range, game.segments, 22);
    });
    const camCones = game.cameras.map((c) => {
      if (c.disabledTimer > 0) return null;
      return computeConeVisibility(c.x, c.y, c.angle, c.fov, c.range, game.segments, 18);
    });

    // 6. Volumetric tinted flashlight & camera beams on floor
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < game.guards.length; i++) {
      const g = game.guards[i];
      const poly = guardCones[i];
      if (!poly) continue;
      const grad = ctx.createRadialGradient(g.x, g.y, 6, g.x, g.y, g.range);
      if (g.state === "alert") {
        grad.addColorStop(0, "rgba(255, 71, 87, 0.34)");
        grad.addColorStop(1, "rgba(255, 71, 87, 0)");
      } else if (g.state === "suspicious") {
        grad.addColorStop(0, "rgba(255, 190, 77, 0.28)");
        grad.addColorStop(1, "rgba(255, 190, 77, 0)");
      } else {
        grad.addColorStop(0, "rgba(255, 222, 148, 0.21)");
        grad.addColorStop(1, "rgba(255, 200, 110, 0)");
      }
      tracePoly(ctx, poly);
      ctx.fillStyle = grad;
      ctx.fill();
    }

    for (let i = 0; i < game.cameras.length; i++) {
      const c = game.cameras[i];
      const poly = camCones[i];
      if (!poly) continue;
      const grad = ctx.createRadialGradient(c.x, c.y, 4, c.x, c.y, c.range);
      const hot = c.suspicion > 0.25;
      grad.addColorStop(0, hot ? "rgba(255, 71, 87, 0.30)" : "rgba(255, 175, 72, 0.19)");
      grad.addColorStop(1, "rgba(255, 100, 72, 0)");
      tracePoly(ctx, poly);
      ctx.fillStyle = grad;
      ctx.fill();
    }
    ctx.restore();

    // 7. Guards & Player & Cameras
    renderGuards(ctx);
    if (game.mode !== "title") {
      renderPlayer(ctx);
    }
    renderCameras(ctx);

    // 8. Projectiles & sparks
    for (const pr of game.projectiles) {
      ctx.save();
      ctx.fillStyle = pr.color;
      ctx.shadowColor = pr.color;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, pr.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pr.x, pr.y);
      ctx.lineTo(pr.x - pr.vx * 0.025, pr.y - pr.vy * 0.025);
      ctx.stroke();
      ctx.restore();
    }

    for (const pt of game.particles) {
      ctx.save();
      ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x - pt.size * 0.5, pt.y - pt.size * 0.5, pt.size, pt.size);
      ctx.restore();
    }

    // 9. Atmospheric floating dust
    for (const d of game.dust) {
      ctx.fillStyle = `rgba(180, 225, 255, ${d.a})`;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 10. Raised 3D-beveled facility walls
    renderWalls(ctx, lvl.walls);

    ctx.restore();

    // 11. Dynamic Darkness & Raycast Lighting Composite Layer
    renderLightingOverlay(offsetX, offsetY, scale, guardCones, camCones);

    // 12. Crisp post-lighting glowing accents (visors, alertness icons, edge nav, floating text)
    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);

    renderWallBlueprintEdges(ctx, lvl.walls);
    renderLightFixtures(ctx);
    renderDiegeticUI(ctx);

    if (game.mode !== "title") {
      renderPlayerVisorGlow(ctx);
      renderAimReticle(ctx);
    }

    for (const t of game.floatingTexts) {
      const a = clamp(t.life / t.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = '700 12px "Cascadia Code", "Consolas", monospace';
      ctx.textAlign = "center";
      ctx.fillStyle = "#04080e";
      ctx.fillText(t.text, t.x + 1, t.y + 1);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
      ctx.restore();
    }

    ctx.restore();

    // 13. Off-screen objective directional chevron
    if (game.mode === "playing") {
      renderObjectivePointer(ctx, offsetX, offsetY);
    }
  }

  function renderLightingOverlay(offsetX, offsetY, scale, guardCones, camCones) {
    const lc = lightCtx;
    lc.globalCompositeOperation = "source-over";
    lc.clearRect(0, 0, view.w, view.h);
    const inBlackout = game.blackoutTimer > 0;
    lc.fillStyle = game.mode === "title" ? "rgba(3, 6, 12, 0.72)" : inBlackout ? "rgba(2, 3, 9, 0.92)" : PALETTE.shadowDarkness;
    lc.fillRect(0, 0, view.w, view.h);

    lc.save();
    lc.translate(offsetX, offsetY);
    lc.scale(scale, scale);
    lc.globalCompositeOperation = "destination-out";

    const punchRadial = (x, y, r, strength = 1) => {
      const g = lc.createRadialGradient(x, y, r * 0.08, x, y, r);
      g.addColorStop(0, `rgba(255,255,255,${strength})`);
      g.addColorStop(0.65, `rgba(255,255,255,${strength * 0.48})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      lc.fillStyle = g;
      lc.beginPath();
      lc.arc(x, y, r, 0, Math.PI * 2);
      lc.fill();
    };

    // Player tactical night-vision aura (raycast-clipped so shadows stay meaningful!)
    if (game.mode !== "title" && game.player) {
      const p = game.player;
      const pPoly = computeRadialVisibility(p.x, p.y, 330, game.segments);
      lc.save();
      tracePoly(lc, pPoly);
      lc.clip();
      punchRadial(p.x, p.y, 330, 0.92);
      lc.restore();
      // Small crisp personal glow around agent silhouette
      punchRadial(p.x, p.y, 88, 0.65);
    }

    // Overhead facility lights (precomputed raycast polygons)
    for (const l of game.lights) {
      if (l.disabledTimer > 0) continue;
      const flicker = 0.96 + Math.sin(game.globalTime * 11 + l.flickerSeed) * 0.04;
      lc.save();
      tracePoly(lc, l.poly);
      lc.clip();
      punchRadial(l.x, l.y, l.radius * flicker, clamp(l.intensity * 1.45, 0.3, 0.95));
      lc.restore();
    }

    // Data cores glow
    for (const c of game.cores) {
      punchRadial(c.x, c.y, c.hacked ? 120 : 145, 0.78);
    }

    // Airlock glow
    const al = game.level.airlock;
    punchRadial(al.x + al.w * 0.5, al.y + al.h * 0.5, game.airlockOpen ? 190 : 110, game.airlockOpen ? 0.92 : 0.45);

    // Guard flashlights
    for (let i = 0; i < game.guards.length; i++) {
      const poly = guardCones[i];
      if (!poly) continue;
      const g = game.guards[i];
      lc.save();
      tracePoly(lc, poly);
      lc.clip();
      punchRadial(g.x, g.y, g.range, 0.95);
      lc.restore();
    }

    // Camera sweeps
    for (let i = 0; i < game.cameras.length; i++) {
      const poly = camCones[i];
      if (!poly) continue;
      const c = game.cameras[i];
      lc.save();
      tracePoly(lc, poly);
      lc.clip();
      punchRadial(c.x, c.y, c.range, 0.9);
      lc.restore();
    }

    lc.restore();

    // Draw darkness sheet onto main canvas
    ctx.drawImage(lightCanvas, 0, 0);

    // Subtle additive color wash for facility lights
    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);
    ctx.globalCompositeOperation = "lighter";
    if (inBlackout && game.player) {
      const pulse = 0.5 + 0.5 * Math.sin(game.globalTime * 8);
      const bg = ctx.createRadialGradient(
        game.player.x,
        game.player.y,
        18,
        game.player.x,
        game.player.y,
        PLAYER_CFG.blackoutRadius * (0.9 + pulse * 0.08)
      );
      bg.addColorStop(0, "rgba(159, 122, 234, 0.16)");
      bg.addColorStop(0.55, "rgba(85, 50, 150, 0.08)");
      bg.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(game.player.x, game.player.y, PLAYER_CFG.blackoutRadius, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const l of game.lights) {
      if (l.disabledTimer > 0) continue;
      const grad = ctx.createRadialGradient(l.x, l.y, 4, l.x, l.y, l.radius * 0.78);
      grad.addColorStop(0, l.color + "22");
      grad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(l.x, l.y, l.radius * 0.78, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function renderWalls(target, walls) {
    target.imageSmoothingEnabled = false;

    // 1. Pixel-art Security Room consoles & blinking surveillance monitors
    const sr = getSecurityRoom(game.level);
    // Monitor console desk
    target.fillStyle = "#162230";
    target.fillRect(sr.x + 18, sr.y + 24, sr.w - 36, 26);
    target.fillStyle = "#26384d";
    target.fillRect(sr.x + 20, sr.y + 26, sr.w - 40, 20);
    // Dual animated pixel CRT radar/CCTV screens
    for (let i = 0; i < 3; i++) {
      const mx = sr.x + 28 + i * 38;
      const my = sr.y + 29;
      target.fillStyle = "#08121c";
      target.fillRect(mx, my, 28, 14);
      const blink = Math.floor(game.globalTime * 4 + i * 1.3) % 2 === 0;
      target.fillStyle = i === 1 ? (blink ? "#ffbe4d" : "#b87f24") : (blink ? "#3ee2ff" : "#1c7e99");
      target.fillRect(mx + 2, my + 2, 24, 10);
      // Scanline bars
      target.fillStyle = "rgba(5, 12, 20, 0.45)";
      target.fillRect(mx + 2, my + 5, 24, 2);
      target.fillRect(mx + 2, my + 9, 24, 2);
    }
    // Small pixel operator chair
    target.fillStyle = "#1b2735";
    target.fillRect(sr.x + sr.w * 0.5 - 10, sr.y + 62, 20, 16);
    target.fillStyle = "#2c3f54";
    target.fillRect(sr.x + sr.w * 0.5 - 8, sr.y + 64, 16, 10);

    // 2. Animated pixel-art sliding bulkhead doors
    const doors = getPixelDoors(game.level);
    for (const d of doors) {
      const near = game.player && dist(game.player.x, game.player.y, d.x + d.w * 0.5, d.y + d.h * 0.5) < 76;
      const slide = near ? d.h * 0.36 : 0;
      // Frame posts
      target.fillStyle = "#213042";
      target.fillRect(d.x - 2, d.y - 6, d.w + 4, 8);
      target.fillRect(d.x - 2, d.y + d.h - 2, d.w + 4, 8);
      // Sliding door leaves
      target.fillStyle = "#1a2634";
      target.fillRect(d.x + 4, d.y + 2, d.w - 8, Math.max(4, d.h * 0.5 - 2 - slide));
      target.fillRect(d.x + 4, d.y + d.h * 0.5 + slide, d.w - 8, Math.max(4, d.h * 0.5 - 2 - slide));
      // Status LED strip
      target.fillStyle = near ? PALETTE.success : PALETTE.amber;
      target.fillRect(d.x + d.w * 0.5 - 2, d.y - 4, 4, 4);
      target.fillRect(d.x + d.w * 0.5 - 2, d.y + d.h, 4, 4);
    }

    // 3. Raised pixel-art industrial walls & obstacles with rivets and bevels
    if (game.movingPlatforms) {
      for (const mp of game.movingPlatforms) {
        target.fillStyle = "#142232";
        target.fillRect(mp.x, mp.y, mp.w, mp.h);
        target.strokeStyle = PALETTE.cyan;
        target.lineWidth = 2;
        target.strokeRect(mp.x + 1, mp.y + 1, mp.w - 2, mp.h - 2);
        target.fillStyle = "rgba(62, 226, 255, 0.2)";
        for (let lx = mp.x + 12; lx < mp.x + mp.w - 10; lx += 18) {
          target.fillRect(lx, mp.y + 8, 6, mp.h - 16);
        }
      }
    }
    const allWalls = game.shiftingWalls && game.shiftingWalls.length ? walls.concat(game.shiftingWalls) : walls;
    for (const w of allWalls) {
      // Lower 3D front face
      target.fillStyle = "#0e151f";
      target.fillRect(w.x, w.y, w.w, w.h);

      // Vertical steel ribs on front face
      if (w.h >= 24) {
        target.fillStyle = "#15202e";
        for (let rx = w.x + 4; rx < w.x + w.w - 6; rx += 12) {
          target.fillRect(rx, w.y + w.h - 8, 6, 6);
        }
      }

      // Raised top pixel cap
      target.fillStyle = "#1c2838";
      target.fillRect(w.x + 2, w.y + 2, Math.max(0, w.w - 4), Math.max(0, w.h - 10));

      // Top highlight pixel edge
      target.fillStyle = "rgba(165, 224, 255, 0.18)";
      target.fillRect(w.x + 2, w.y + 2, Math.max(0, w.w - 4), 2);
      target.fillRect(w.x + 2, w.y + 2, 2, Math.max(0, w.h - 10));

      // Corner rivets
      target.fillStyle = "rgba(130, 195, 240, 0.22)";
      if (w.w >= 20 && w.h >= 20) {
        target.fillRect(w.x + 5, w.y + 5, 2, 2);
        target.fillRect(w.x + w.w - 7, w.y + 5, 2, 2);
        target.fillRect(w.x + 5, w.y + w.h - 12, 2, 2);
        target.fillRect(w.x + w.w - 7, w.y + w.h - 12, 2, 2);
      }

      // Server rack LEDs / tactical crate cross-brace on interior obstacles
      if (w.w >= 48 && w.h >= 48) {
        // Tactical crate pixel cross-brace
        target.fillStyle = "#131c28";
        target.fillRect(w.x + 8, w.y + 8, w.w - 16, w.h - 22);
        target.fillStyle = "rgba(62, 226, 255, 0.12)";
        target.fillRect(w.x + 10, w.y + 10, w.w - 20, 2);
        // Animated LED status dots
        const on = Math.floor(game.globalTime * 3 + w.x) % 2 === 0;
        target.fillStyle = on ? PALETTE.cyan : PALETTE.amber;
        target.fillRect(w.x + 12, w.y + 14, 3, 3);
        target.fillStyle = on ? PALETTE.success : "#1d3d33";
        target.fillRect(w.x + 18, w.y + 14, 3, 3);
      }
    }
  }

  function renderWallBlueprintEdges(target, walls) {
    // Faint tactical NVG outline so maze layout reads cleanly even in deep dark
    target.strokeStyle = "rgba(74, 178, 232, 0.2)";
    target.lineWidth = 1;
    for (const w of walls) {
      target.strokeRect(w.x + 0.5, w.y + 0.5, w.w - 1, w.h - 1);
    }
  }

  function renderLightFixtures(target) {
    for (const l of game.lights) {
      target.save();
      target.fillStyle = l.disabledTimer > 0 ? "#1f2a38" : l.color;
      if (l.disabledTimer <= 0) {
        target.shadowColor = l.color;
        target.shadowBlur = 12;
      }
      target.beginPath();
      target.arc(l.x, l.y, 4.5, 0, Math.PI * 2);
      target.fill();
      target.restore();
    }
  }

  function renderAirlock(target, al) {
    const open = game.airlockOpen;
    const pulse = 0.5 + 0.5 * Math.sin(game.globalTime * 4.5);
    const col = open ? PALETTE.success : PALETTE.amber;

    target.save();
    target.fillStyle = open
      ? `rgba(57, 240, 164, ${0.16 + pulse * 0.14})`
      : "rgba(255, 190, 77, 0.08)";
    target.fillRect(al.x, al.y, al.w, al.h);

    target.strokeStyle = col;
    target.lineWidth = open ? 3 : 2;
    target.shadowColor = col;
    target.shadowBlur = open ? 18 : 6;
    target.strokeRect(al.x, al.y, al.w, al.h);

    target.font = '700 11px "Cascadia Code", "Consolas", monospace';
    target.fillStyle = col;
    target.textAlign = "center";
    target.save();
    target.translate(al.x + al.w * 0.5, al.y + al.h * 0.5);
    target.rotate(-Math.PI / 2);
    target.fillText(open ? "EXTRACT" : "LOCKED", 0, 4);
    target.restore();
    target.restore();
  }

  function renderCores(target) {
    for (const c of game.cores) {
      const pulse = 0.5 + 0.5 * Math.sin(c.pulse);
      const col = c.hacked ? PALETTE.success : PALETTE.cyan;

      target.save();
      // Hack radius ring
      target.strokeStyle = c.hacked
        ? "rgba(57, 240, 164, 0.25)"
        : `rgba(62, 226, 255, ${0.22 + pulse * 0.25})`;
      target.lineWidth = 1.5;
      target.setLineDash([7, 6]);
      target.beginPath();
      target.arc(c.x, c.y, 58, 0, Math.PI * 2);
      target.stroke();
      target.setLineDash([]);

      // Progress arc
      if (!c.hacked && c.progress > 0) {
        target.strokeStyle = PALETTE.success;
        target.lineWidth = 4;
        target.shadowColor = PALETTE.success;
        target.shadowBlur = 12;
        target.beginPath();
        target.arc(c.x, c.y, 58, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * c.progress);
        target.stroke();
      }

      // Pedestal
      target.fillStyle = "#101b29";
      target.strokeStyle = col;
      target.lineWidth = 2;
      target.shadowColor = col;
      target.shadowBlur = c.hacked ? 10 : 18;
      target.beginPath();
      target.arc(c.x, c.y, 17, 0, Math.PI * 2);
      target.fill();
      target.stroke();

      // Inner crystal diamond
      target.save();
      target.translate(c.x, c.y);
      target.rotate(game.globalTime * (c.hacked ? 0.5 : 1.4));
      target.fillStyle = col;
      target.fillRect(-6, -6, 12, 12);
      target.restore();

      target.restore();
    }
  }

  function renderGuards(target) {
    // Draw subtle predefined patrol path lines for tactical readability
    target.save();
    target.strokeStyle = "rgba(255, 190, 77, 0.12)";
    target.lineWidth = 1.5;
    target.setLineDash([6, 8]);
    for (const g of game.guards) {
      if (g.state === "stunned" || !g.patrol || g.patrol.length < 2) continue;
      target.beginPath();
      target.moveTo(g.patrol[0].x, g.patrol[0].y);
      for (let i = 1; i < g.patrol.length; i++) {
        target.lineTo(g.patrol[i].x, g.patrol[i].y);
      }
      target.closePath();
      target.stroke();
    }
    target.restore();

    for (const g of game.guards) {
      target.save();
      target.translate(g.x, g.y);

      if (g.state === "stunned") {
        target.rotate(g.angle);
        target.fillStyle = "#1c2836";
        target.strokeStyle = "rgba(62, 226, 255, 0.5)";
        target.lineWidth = 2;
        target.beginPath();
        target.ellipse(0, 0, 15, 11, 0, 0, Math.PI * 2);
        target.fill();
        target.stroke();
        target.restore();
        continue;
      }

      // Telegraph laser sight right before firing
      if (g.telegraph > 0.15 && g.state === "alert") {
        target.save();
        target.strokeStyle = `rgba(255, 71, 87, ${0.28 + g.telegraph * 0.6})`;
        target.lineWidth = 1.5;
        target.beginPath();
        target.moveTo(0, 0);
        target.lineTo(Math.cos(g.angle) * g.range, Math.sin(g.angle) * g.range);
        target.stroke();
        target.restore();
      }

      target.rotate(g.angle);
      const bob = Math.sin(g.walkCycle) * 1.6;
      const stride = g.waitTimer > 0 ? 0 : Math.sin(g.walkCycle) * 4.5;

      // Ground shadow
      target.fillStyle = "rgba(0,0,0,0.45)";
      target.beginPath();
      target.ellipse(-2, 4, 15, 12, 0, 0, Math.PI * 2);
      target.fill();

      // Animated patrolling boots/legs
      target.fillStyle = "#121a24";
      target.fillRect(-4 + stride, -9, 7, 5);
      target.fillRect(-4 - stride, 4, 7, 5);

      // Swinging left arm
      const armor = g.state === "alert" ? "#5e222a" : g.state === "suspicious" ? "#4e3c20" : "#283444";
      target.fillStyle = armor;
      target.fillRect(-1 - stride * 0.5, -15, 9, 4);

      // Shoulders
      target.strokeStyle = g.state === "alert" ? PALETTE.danger : g.state === "suspicious" ? PALETTE.amber : "#56708a";
      target.lineWidth = 1.6;
      target.beginPath();
      target.roundRect(-8, -13 + bob * 0.3, 15, 26, 6);
      target.fill();
      target.stroke();

      // Weapon barrel
      target.fillStyle = "#11161e";
      target.fillRect(6, 5, 15, 4);

      // Helmet
      target.fillStyle = "#1b2430";
      target.beginPath();
      target.arc(1, 0, 8.5, 0, Math.PI * 2);
      target.fill();
      target.stroke();

      // Guard optic lens
      target.fillStyle = g.state === "alert" ? PALETTE.danger : PALETTE.amber;
      target.fillRect(5.5, -4, 3.5, 8);

      target.restore();
    }
  }

  function renderCameras(target) {
    for (const c of game.cameras) {
      target.save();
      target.translate(c.x, c.y);

      // Mount base
      target.fillStyle = "#18222e";
      target.strokeStyle = c.disabledTimer > 0 ? "rgba(62, 226, 255, 0.35)" : "#617c96";
      target.lineWidth = 1.5;
      target.beginPath();
      target.arc(0, 0, 10, 0, Math.PI * 2);
      target.fill();
      target.stroke();

      // Rotating housing
      target.rotate(c.angle);
      target.fillStyle = "#0e151f";
      target.fillRect(-3, -6, 17, 12);
      target.strokeRect(-3, -6, 17, 12);

      // Status LED
      const col = c.disabledTimer > 0 ? "#435366" : c.suspicion > 0.25 ? PALETTE.danger : PALETTE.amber;
      target.fillStyle = col;
      target.beginPath();
      target.arc(11, 0, 3, 0, Math.PI * 2);
      target.fill();

      target.restore();
    }
  }

  function renderPlayer(target) {
    const p = game.player;
    if (!p) return;

    // Dash afterimages
    for (const img of p.afterimages) {
      const a = clamp(img.life / img.maxLife, 0, 1) * 0.45;
      target.save();
      target.globalAlpha = a;
      target.translate(img.x, img.y);
      target.rotate(img.angle);
      target.fillStyle = PALETTE.cyan;
      target.beginPath();
      target.arc(0, 0, 12, 0, Math.PI * 2);
      target.fill();
      target.restore();
    }

    // Trailing shadow scarf/cloak ribbon
    if (p.cloak.length > 1) {
      target.save();
      target.strokeStyle = p.inLight ? "rgba(38, 62, 88, 0.85)" : "rgba(18, 30, 52, 0.9)";
      target.lineCap = "round";
      target.lineJoin = "round";
      for (let i = 0; i < p.cloak.length - 1; i++) {
        target.lineWidth = 10 - i * 1.4;
        target.beginPath();
        target.moveTo(p.cloak[i].x, p.cloak[i].y);
        target.lineTo(p.cloak[i + 1].x, p.cloak[i + 1].y);
        target.stroke();
      }
      target.restore();
    }

    target.save();
    target.translate(p.x, p.y);

    if (p.invuln > 0 && Math.floor(game.globalTime * 20) % 2 === 0) {
      target.globalAlpha = 0.45;
    }

    target.rotate(p.angle);
    const moveMag = clamp(Math.hypot(p.vx, p.vy) / PLAYER_CFG.walkSpeed, 0, 1.3);
    const stride = Math.sin(p.walkCycle) * 5.2 * Math.min(1, moveMag);
    const sway = Math.cos(p.walkCycle) * 1.4 * Math.min(1, moveMag);
    const breathe = moveMag < 0.08 ? Math.sin(game.globalTime * 3.2) * 0.65 : 0;
    const lean = p.sprinting ? 2.2 : p.dashTime > 0 ? 3.5 : 0;

    // Grounded contact shadow
    target.fillStyle = "rgba(0, 0, 0, 0.5)";
    target.beginPath();
    target.ellipse(-2, 4, 13, 10, 0, 0, Math.PI * 2);
    target.fill();

    // Animated stealth boots/legs
    target.fillStyle = "#0f1926";
    target.fillRect(-4 + stride, -9, 7, 5);
    target.fillRect(-4 - stride, 4, 7, 5);

    // Subtle left swinging arm
    target.fillStyle = p.inLight ? "#1b2b3e" : "#0e192a";
    target.fillRect(-1 - stride * 0.6 + lean, -14 + sway * 0.3, 10, 4);

    // Tactical armor torso & cloak shoulders
    const accent = p.dashTime > 0 ? "#ffffff" : PALETTE.cyan;
    target.fillStyle = p.inLight ? "#192638" : "#0b1322";
    target.strokeStyle = accent;
    target.lineWidth = p.dashTime > 0 ? 2.4 : 1.7;
    target.beginPath();
    target.roundRect(-8 + lean, -12 + sway * 0.25 - breathe * 0.4, 14, 24, 5);
    target.fill();
    target.stroke();

    // Right arm holding silenced EMP pistol
    target.fillStyle = p.inLight ? "#1b2b3e" : "#0e192a";
    target.fillRect(0 + lean, 7, 10, 4);
    target.fillStyle = "#1f2e3f";
    target.fillRect(6 + lean, 5, 13, 3.5);
    target.fillStyle = PALETTE.cyan;
    target.fillRect(15 + lean, 5.5, 4, 2.5);

    if (p.muzzleFlash > 0) {
      target.fillStyle = "#c8f8ff";
      target.beginPath();
      target.arc(21 + lean, 6.5, 6, 0, Math.PI * 2);
      target.fill();
    }

    // Hood / Helmet with subtle breathing offset
    target.fillStyle = p.inLight ? "#152030" : "#090f1c";
    target.beginPath();
    target.arc(1 + lean + breathe * 0.3, 0, 8.2, 0, Math.PI * 2);
    target.fill();
    target.stroke();

    target.restore();
  }

  function renderPlayerVisorGlow(target) {
    const p = game.player;
    if (!p) return;
    target.save();
    target.translate(p.x, p.y);
    target.rotate(p.angle);
    target.fillStyle = p.inLight ? PALETTE.amber : PALETTE.cyan;
    target.shadowColor = p.inLight ? PALETTE.amber : PALETTE.cyan;
    target.shadowBlur = 12;
    target.fillRect(5.5, -4.5, 3, 3.5);
    target.fillRect(5.5, 1, 3, 3.5);
    target.restore();
  }

  function renderDiegeticUI(target) {
    const p = game.player;

    // Takedown prompt on closest unaware guard
    if (game.mode === "playing" && p) {
      for (const g of game.guards) {
        if (g.state === "stunned") continue;
        if (dist(p.x, p.y, g.x, g.y) <= PLAYER_CFG.takedownRange && hasLineOfSight(p.x, p.y, g.x, g.y, game.level.walls)) {
          target.save();
          target.strokeStyle = PALETTE.cyan;
          target.lineWidth = 2;
          target.beginPath();
          target.arc(g.x, g.y, 24, 0, Math.PI * 2);
          target.stroke();
          target.font = '700 10px "Cascadia Code", "Consolas", monospace';
          target.fillStyle = PALETTE.cyan;
          target.textAlign = "center";
          target.fillText("[LMB] TAKEDOWN", g.x, g.y - 32);
          target.restore();
          break;
        }
      }

      // Data core hack hint
      for (const c of game.cores) {
        if (!c.hacked && dist(p.x, p.y, c.x, c.y) <= 72) {
          target.save();
          target.font = '700 10px "Cascadia Code", "Consolas", monospace';
          target.fillStyle = PALETTE.success;
          target.textAlign = "center";
          const pct = Math.round(c.progress * 100);
          target.fillText(pct > 0 ? `UPLOADING ${pct}%  [E] BOOST` : "[E] BOOST HACK", c.x, c.y - 30);
          target.restore();
        }
      }
    }

    // Guard alertness indicators (? / ! / STUN)
    for (const g of game.guards) {
      if (g.state === "stunned") {
        target.save();
        target.font = '700 10px "Cascadia Code", "Consolas", monospace';
        target.fillStyle = PALETTE.cyan;
        target.textAlign = "center";
        target.fillText(`ZZZ ${g.stunTimer.toFixed(1)}s`, g.x, g.y - 22);
        target.restore();
        continue;
      }

      if (g.blindTimer > 0) {
        target.save();
        target.font = '700 9px "Cascadia Code", "Consolas", monospace';
        target.fillStyle = "#c3a6ff";
        target.textAlign = "center";
        target.fillText(`BLIND ${g.blindTimer.toFixed(1)}s`, g.x, g.y - 22);
        target.restore();
        continue;
      }

      if (g.state === "suspicious") {
        target.save();
        target.strokeStyle = "rgba(255, 190, 77, 0.35)";
        target.lineWidth = 1.5;
        target.setLineDash([4, 4]);
        target.beginPath();
        target.arc(g.lastSeenX, g.lastSeenY, 12, 0, Math.PI * 2);
        target.stroke();
        target.restore();
      }

      if (g.suspicion > 0.08 || g.state === "alert") {
        const isAlert = g.state === "alert";
        const col = isAlert ? PALETTE.danger : PALETTE.amber;
        target.save();
        target.fillStyle = "rgba(8, 12, 20, 0.85)";
        target.beginPath();
        target.arc(g.x, g.y - 28, 10, 0, Math.PI * 2);
        target.fill();
        target.strokeStyle = col;
        target.lineWidth = 2.2;
        target.beginPath();
        target.arc(g.x, g.y - 28, 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (isAlert ? 1 : g.suspicion));
        target.stroke();
        target.font = '900 13px "Cascadia Code", "Consolas", monospace';
        target.fillStyle = col;
        target.textAlign = "center";
        target.textBaseline = "middle";
        target.fillText(isAlert ? "!" : "?", g.x, g.y - 27.5);
        target.font = '700 8px "Cascadia Code", "Consolas", monospace';
        target.fillText(isAlert ? "ALERT" : "SUSPICIOUS", g.x, g.y - 43);
        target.restore();
      }
    }

    // Camera disabled timer
    for (const c of game.cameras) {
      if (c.disabledTimer > 0) {
        target.save();
        target.font = '700 10px "Cascadia Code", "Consolas", monospace';
        target.fillStyle = PALETTE.cyan;
        target.textAlign = "center";
        target.fillText(`OFF ${c.disabledTimer.toFixed(1)}s`, c.x, c.y - 16);
        target.restore();
      } else if (c.suspicion > 0.15) {
        target.save();
        target.font = '900 12px "Cascadia Code", "Consolas", monospace';
        target.fillStyle = PALETTE.danger;
        target.textAlign = "center";
        target.fillText("!", c.x, c.y - 18);
        target.restore();
      }
    }
  }

  function renderAimReticle(target) {
    const mx = input.worldMouseX;
    const my = input.worldMouseY;
    target.save();
    target.strokeStyle = game.player.emp > 0 ? "rgba(62, 226, 255, 0.8)" : "rgba(255, 190, 77, 0.5)";
    target.lineWidth = 1.4;
    target.beginPath();
    target.arc(mx, my, 9, 0, Math.PI * 2);
    target.stroke();
    target.beginPath();
    target.moveTo(mx - 14, my);
    target.lineTo(mx - 6, my);
    target.moveTo(mx + 6, my);
    target.lineTo(mx + 14, my);
    target.moveTo(mx, my - 14);
    target.lineTo(mx, my - 6);
    target.moveTo(mx, my + 6);
    target.lineTo(mx, my + 14);
    target.stroke();
    target.restore();
  }

  function renderObjectivePointer(target, offsetX, offsetY) {
    let tx;
    let ty;
    let col;
    if (game.airlockOpen) {
      const al = game.level.airlock;
      tx = al.x + al.w * 0.5;
      ty = al.y + al.h * 0.5;
      col = PALETTE.success;
    } else {
      let bestD = Infinity;
      for (const c of game.cores) {
        if (c.hacked) continue;
        const d = dist(game.player.x, game.player.y, c.x, c.y);
        if (d < bestD) {
          bestD = d;
          tx = c.x;
          ty = c.y;
        }
      }
      col = PALETTE.cyan;
    }
    if (tx === undefined) return;

    const sx = tx + offsetX;
    const sy = ty + offsetY;
    const pad = 42;
    if (sx > pad && sx < view.w - pad && sy > pad && sy < view.h - pad) return;

    const ang = Math.atan2(sy - view.h * 0.5, sx - view.w * 0.5);
    const ex = clamp(sx, pad, view.w - pad);
    const ey = clamp(sy, 72, view.h - pad);

    target.save();
    target.translate(ex, ey);
    target.rotate(ang);
    target.fillStyle = col;
    target.shadowColor = col;
    target.shadowBlur = 12;
    target.beginPath();
    target.moveTo(10, 0);
    target.lineTo(-7, -7);
    target.lineTo(-3, 0);
    target.lineTo(-7, 7);
    target.closePath();
    target.fill();
    target.restore();
  }

  // ---------------------------------------------------------------------------
  // HUD & Overlay Synchronization
  // ---------------------------------------------------------------------------
  function syncHUD() {
    const lvl = game.level;
    const p = game.player;
    if (!lvl || !p) return;

    ui.sectorCode.textContent = lvl.code;
    ui.sectorName.textContent = lvl.name;

    // Health pips
    let hHtml = "";
    for (let i = 0; i < PLAYER_CFG.maxHealth; i++) {
      const on = i < p.health;
      const cls = on ? (p.health === 1 ? "pip health-low" : "pip health-on") : "pip";
      hHtml += `<span class="${cls}"></span>`;
    }
    ui.health.innerHTML = hHtml;

    // Energy bar
    ui.energyFill.style.width = `${Math.round((p.energy / PLAYER_CFG.maxEnergy) * 100)}%`;

    // EMP pips
    let eHtml = "";
    for (let i = 0; i < PLAYER_CFG.maxEmp; i++) {
      const cls = i < p.emp ? "pip emp-on" : i === p.emp && p.empTimer > 0 ? "pip emp-charging" : "pip";
      eHtml += `<span class="${cls}"></span>`;
    }
    ui.emp.innerHTML = eHtml;

    // Blackout energy bar + on-screen ability button
    const blkPct = Math.round((p.blackoutEnergy / PLAYER_CFG.maxBlackoutEnergy) * 100);
    const blkFill = document.getElementById("hud-blackout-fill");
    if (blkFill) {
      blkFill.style.width = `${blkPct}%`;
    }
    const blkBtn = document.getElementById("btn-blackout");
    const blkBtnFill = document.getElementById("btn-blackout-fill");
    const blkBtnStatus = document.getElementById("btn-blackout-status");
    const blkReadout = document.getElementById("hud-blackout-readout");
    if (blkBtn && blkBtnFill && blkBtnStatus) {
      blkBtnFill.style.width = `${blkPct}%`;
      if (game.blackoutTimer > 0) {
        blkBtn.classList.add("active");
        blkBtn.classList.remove("low");
        blkBtnStatus.textContent = `ACTIVE · ${game.blackoutTimer.toFixed(1)}s`;
        if (blkReadout) blkReadout.textContent = `${game.blackoutTimer.toFixed(1)}s`;
      } else if (p.blackoutEnergy < PLAYER_CFG.blackoutCost) {
        blkBtn.classList.remove("active");
        blkBtn.classList.add("low");
        const eta = ((PLAYER_CFG.blackoutCost - p.blackoutEnergy) / PLAYER_CFG.blackoutRecharge).toFixed(1);
        blkBtnStatus.textContent = `${blkPct}% · ${eta}s`;
        if (blkReadout) blkReadout.textContent = `${eta}s`;
      } else {
        blkBtn.classList.remove("active", "low");
        blkBtnStatus.textContent = `${blkPct}% · READY`;
        if (blkReadout) blkReadout.textContent = "RDY";
      }
    }

    const hacked = game.cores.filter((c) => c.hacked).length;
    ui.cores.textContent = `${hacked} / ${game.cores.length}`;
    ui.airlock.textContent = game.airlockOpen ? "EXTRACTION OPEN" : "AIRLOCK LOCKED";
    ui.airlock.classList.toggle("open", game.airlockOpen);

    // Alert bar
    ui.alertWrap.classList.toggle("visible", game.alertGlobal > 0.04);
    ui.alertFill.style.width = `${Math.round(clamp(game.alertGlobal, 0, 1) * 100)}%`;

    // Stealth pill
    ui.stealth.classList.remove("shadow", "caution", "alert");
    if (game.alertGlobal >= 0.85) {
      ui.stealth.classList.add("alert");
      ui.stealthText.textContent = "ALERT";
    } else if (p.inLight || game.exposureLevel > 0.15) {
      ui.stealth.classList.add("caution");
      ui.stealthText.textContent = p.inLight ? "EXPOSED" : "CAUTION";
    } else {
      ui.stealth.classList.add("shadow");
      ui.stealthText.textContent = "SHADOW";
    }

    if (game.countdownRemaining !== null) {
      ui.timer.textContent = formatTime(game.countdownRemaining);
      ui.timer.classList.add("countdown-active");
      ui.timer.classList.toggle("countdown-low", game.countdownRemaining <= 15);
    } else {
      ui.timer.textContent = formatTime(game.time);
      ui.timer.classList.remove("countdown-active", "countdown-low");
    }
    ui.score.textContent = String(game.score).padStart(4, "0");
    ui.btnMute.classList.toggle("muted", audio.muted);
    ui.btnMute.textContent = audio.muted ? "OFF" : "SFX";
  }

  function updateOverlays() {
    const showHud = game.mode === "playing" || game.mode === "paused";
    ui.hud.classList.toggle("hidden", !showHud);
    ui.controlsBar.classList.toggle("hidden", game.mode !== "playing");
    const banner = document.getElementById("objective-banner");
    if (banner) banner.classList.toggle("hidden", game.mode !== "playing");
    const blkBtn = document.getElementById("btn-blackout");
    if (blkBtn) blkBtn.classList.toggle("hidden", game.mode !== "playing");
    const joyEl = document.getElementById("virtual-joystick");
    if (joyEl) joyEl.classList.toggle("hidden", game.mode !== "playing");
    ui.overlayTitle.classList.toggle("hidden", game.mode !== "title");
    ui.overlayPause.classList.toggle("hidden", game.mode !== "paused");
    ui.overlayClear.classList.toggle("hidden", game.mode !== "sector_clear");
    ui.overlayFail.classList.toggle("hidden", game.mode !== "game_over");
  }

  function renderSectorSelect() {
    ui.sectorSelect.innerHTML = "";
    SECTORS.forEach((s, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sector-chip" + (idx === game.sectorIndex ? " active" : "");
      const best = saveData.best[s.code];
      const badge = best ? `BEST ${best.rank} · ${best.score}` : `${s.cores.length} CORES`;
      btn.innerHTML = `
        <div class="sector-chip-top"><span>${s.code}</span><span>${badge}</span></div>
        <div class="sector-chip-name">${s.name}</div>
      `;
      btn.addEventListener("click", () => {
        audio.unlock();
        game.sectorIndex = idx;
        loadSector(idx, true);
        game.mode = "title";
        updateOverlays();
        renderSectorSelect();
      });
      ui.sectorSelect.appendChild(btn);
    });
  }

  function togglePause() {
    if (game.mode === "playing") {
      game.mode = "paused";
      input.keys.clear();
      audio.updateAmbient(0, false);
      updateOverlays();
    } else if (game.mode === "paused") {
      game.mode = "playing";
      input.keys.clear();
      updateOverlays();
    }
  }

  // ---------------------------------------------------------------------------
  // Input Listeners
  // ---------------------------------------------------------------------------
  window.addEventListener("keydown", (e) => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
      e.preventDefault();
    }
    audio.unlock();

    if (e.code === "KeyM") {
      audio.setMuted(!audio.muted);
      syncHUD();
      return;
    }

    if (e.code === "Escape" || e.code === "KeyP") {
      if (game.mode === "playing" || game.mode === "paused") {
        togglePause();
      }
      return;
    }

    if (e.code === "KeyR" && (game.mode === "playing" || game.mode === "paused" || game.mode === "game_over")) {
      loadSector(game.sectorIndex);
      return;
    }

    if (game.mode !== "playing") return;

    if (e.code === "Space" && !e.repeat) {
      triggerBlackout();
    } else if ((e.code === "KeyF" || e.code === "KeyB") && !e.repeat) {
      triggerBlackout();
    } else if (e.code === "KeyQ" && !e.repeat) {
      triggerLure();
    }

    input.keys.add(e.code);
  });

  window.addEventListener("keyup", (e) => {
    input.keys.delete(e.code);
  });

  window.addEventListener("blur", () => {
    input.keys.clear();
  });

  canvas.addEventListener("mousemove", (e) => {
    const rect = canvas.getBoundingClientRect();
    input.mouseX = e.clientX - rect.left;
    input.mouseY = e.clientY - rect.top;
  });

  canvas.addEventListener("mousedown", (e) => {
    audio.unlock();
    if (game.mode !== "playing") return;
    if (e.button === 0) triggerPrimaryAction();
    else if (e.button === 2) triggerDash();
  });

  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  // UI buttons
  ui.btnDeploy.addEventListener("click", () => {
    audio.unlock();
    loadSector(game.sectorIndex);
  });

  ui.btnBriefing.addEventListener("click", () => {
    ui.controlsDrawer.classList.toggle("hidden");
  });

  const btnBlackout = document.getElementById("btn-blackout");
  if (btnBlackout) {
    btnBlackout.addEventListener("click", (e) => {
      e.preventDefault();
      audio.unlock();
      triggerBlackout();
    });
    btnBlackout.addEventListener("touchstart", (e) => {
      e.preventDefault();
      audio.unlock();
      triggerBlackout();
    }, { passive: false });
  }

  // Virtual Joystick (Touch & Pointer support for Android / Tablets)
  const joyWrap = document.getElementById("virtual-joystick");
  const joyKnob = document.getElementById("joystick-knob");
  if (joyWrap && joyKnob) {
    const maxR = 38;
    let joyPointerId = null;

    const updateJoy = (clientX, clientY) => {
      const rect = joyWrap.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const d = Math.hypot(dx, dy);
      if (d > maxR) {
        dx = (dx / d) * maxR;
        dy = (dy / d) * maxR;
      }
      input.joyX = dx / maxR;
      input.joyY = dy / maxR;
      joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
    };

    const resetJoy = () => {
      joyPointerId = null;
      input.joyX = 0;
      input.joyY = 0;
      joyKnob.style.transform = "translate(0px, 0px)";
    };

    joyWrap.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      audio.unlock();
      joyPointerId = e.pointerId;
      joyWrap.setPointerCapture(e.pointerId);
      updateJoy(e.clientX, e.clientY);
    });
    joyWrap.addEventListener("pointermove", (e) => {
      if (e.pointerId !== joyPointerId) return;
      e.preventDefault();
      updateJoy(e.clientX, e.clientY);
    });
    joyWrap.addEventListener("pointerup", (e) => {
      if (e.pointerId === joyPointerId) resetJoy();
    });
    joyWrap.addEventListener("pointercancel", resetJoy);
  }

  const volSlider = document.getElementById("volume-slider");
  if (volSlider) {
    volSlider.value = String(Math.round(saveData.audio.volume * 100));
    audio.setVolume(saveData.audio.volume);
    audio.setMuted(saveData.audio.muted);
    volSlider.addEventListener("input", () => {
      audio.unlock();
      audio.setVolume(Number(volSlider.value) / 100);
      saveData.audio = { muted: audio.muted, volume: audio.volume };
      writeSave(saveData);
      syncHUD();
    });
  }

  ui.btnMute.addEventListener("click", () => {
    audio.unlock();
    audio.setMuted(!audio.muted);
    saveData.audio = { muted: audio.muted, volume: audio.volume };
    writeSave(saveData);
    syncHUD();
  });

  const btnResetProgress = document.getElementById("btn-reset-progress");
  if (btnResetProgress) {
    btnResetProgress.addEventListener("click", () => {
      try { localStorage.removeItem(STORAGE_KEY); } catch {}
      saveData = loadSave();
      audio.setVolume(saveData.audio.volume);
      audio.setMuted(saveData.audio.muted);
      if (volSlider) volSlider.value = String(Math.round(saveData.audio.volume * 100));
      game.sectorIndex = 0;
      loadSector(0, true);
      game.mode = "title";
      renderSectorSelect();
      updateOverlays();
    });
  }

  ui.btnPause.addEventListener("click", togglePause);
  ui.btnResume.addEventListener("click", togglePause);

  ui.btnRestartPause.addEventListener("click", () => loadSector(game.sectorIndex));
  const btnRestartTitle = document.getElementById("btn-restart-title");
  if (btnRestartTitle) {
    btnRestartTitle.addEventListener("click", () => {
      audio.unlock();
      loadSector(game.sectorIndex);
    });
  }
  ui.btnRetryClear.addEventListener("click", () => loadSector(game.sectorIndex));
  ui.btnRetryFail.addEventListener("click", () => loadSector(game.sectorIndex));

  ui.btnNextSector.addEventListener("click", () => {
    loadSector(game.sectorIndex + 1);
  });

  const goTitle = () => {
    game.mode = "title";
    loadSector(game.sectorIndex, true);
    audio.updateAmbient(0, false);
    renderSectorSelect();
    updateOverlays();
  };
  ui.btnTitlePause.addEventListener("click", goTitle);
  ui.btnTitleClear.addEventListener("click", goTitle);
  ui.btnTitleFail.addEventListener("click", goTitle);

  // ---------------------------------------------------------------------------
  // Main Loop
  // ---------------------------------------------------------------------------
  let lastTs = performance.now();
  function frame(ts) {
    const dt = clamp((ts - lastTs) / 1000, 0, 0.05);
    lastTs = ts;

    update(dt);
    render();
    requestAnimationFrame(frame);
  }

  // Boot directly into live animated title background
  renderSectorSelect();
  loadSector(0, true);
  game.mode = "title";
  updateOverlays();
  requestAnimationFrame(frame);
})();
