// Mirror Chase
// A small online-learning experiment for the FUM Website.
// The hunter learns the player's movement habits in the browser and gradually
// starts to predict where the player will go next.
//
// The model is intentionally lightweight and dependency-free:
//   - k-nearest neighbours over contextual movement samples
//   - first and second order Markov chains over recent directions
//   - a coarse arena-zone frequency model
//   - a global direction frequency model
// The four predictors are combined by an exponential-accuracy ensemble.
//
// v2 adds:
//   - a calibration phase where the player must collect data cores
//   - solid obstacles that block both the player and the hunter
//   - a persistent AI level that keeps growing across runs
//   - best score / best time / run count records

(function () {
    'use strict';

    const W = 960;
    const H = 600;
    const PLAYER_R = 13;
    const AI_R = 16;
    const PLAYER_SPEED = 232;
    const CALIBRATE_MAX = 12;
    const CORE_TARGET = 3;
    const CORE_SCORE = 20;
    const FULL_SYNC_BONUS = 60;
    const SAMPLE_INTERVAL = 0.10;
    const LABEL_DELAY = 0.22;
    const MAX_SAMPLES = 700;
    const MIN_LEARN_SPEED = 45;
    const KNN_K = 9;
    const N_DIRS = 9;
    const ZONES_X = 4;
    const ZONES_Y = 3;
    const ZONE_COUNT = ZONES_X * ZONES_Y;
    const DASH_COOLDOWN = 2.1;
    const DASH_TIME = 0.18;

    const BRAIN_KEY = 'MirrorChase_Brain_v1';
    const META_KEY = 'MirrorChase_Meta_v1';

    // Total learned samples needed for each AI level (level 1 starts at 0).
    const LEVEL_STEPS = [0, 120, 300, 560, 900, 1350, 1900, 2600, 3500, 4600];

    // Obstacle layouts in normalized coordinates. Spawn points at the two
    // opposite corners stay clear in every layout, including mirrored variants.
    const OBSTACLE_LAYOUTS = [
        [
            { x: 0.290, y: 0.160, w: 0.048, h: 0.300 },
            { x: 0.662, y: 0.540, w: 0.048, h: 0.300 },
            { x: 0.430, y: 0.455, w: 0.140, h: 0.058 }
        ],
        [
            { x: 0.170, y: 0.210, w: 0.260, h: 0.058 },
            { x: 0.570, y: 0.730, w: 0.260, h: 0.058 },
            { x: 0.472, y: 0.400, w: 0.055, h: 0.200 }
        ],
        [
            { x: 0.235, y: 0.280, w: 0.062, h: 0.220 },
            { x: 0.703, y: 0.500, w: 0.062, h: 0.220 },
            { x: 0.440, y: 0.210, w: 0.120, h: 0.052 },
            { x: 0.440, y: 0.740, w: 0.120, h: 0.052 }
        ],
        [
            { x: 0.360, y: 0.360, w: 0.090, h: 0.280 },
            { x: 0.550, y: 0.360, w: 0.090, h: 0.280 },
            { x: 0.210, y: 0.640, w: 0.190, h: 0.055 },
            { x: 0.600, y: 0.250, w: 0.190, h: 0.055 }
        ]
    ];

    const DIR_VECTORS = [
        [0, -1], [0.7071, -0.7071], [1, 0], [0.7071, 0.7071],
        [0, 1], [-0.7071, 0.7071], [-1, 0], [-0.7071, -0.7071],
        [0, 0]
    ];
    const DIR_ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖', '•'];
    const MODEL_KEYS = ['knn', 'm1', 'm2', 'zone', 'freq'];
    const MODEL_NAMES = { knn: 'k-NN', m1: 'Markov 1', m2: 'Markov 2', zone: 'Zone', freq: 'Frequency' };

    function clamp(value, min, max) {
        return value < min ? min : value > max ? max : value;
    }

    function lerp(a, b, t) {
        return a + (b - a) * t;
    }

    function dist2(ax, ay, bx, by) {
        const dx = ax - bx;
        const dy = ay - by;
        return dx * dx + dy * dy;
    }

    function circleOverlapsRect(x, y, radius, rect) {
        const cx = clamp(x, rect.x, rect.x + rect.w);
        const cy = clamp(y, rect.y, rect.y + rect.h);
        const dx = x - cx;
        const dy = y - cy;
        return dx * dx + dy * dy < radius * radius;
    }

    function distanceToRect(x, y, rect) {
        const cx = clamp(x, rect.x, rect.x + rect.w);
        const cy = clamp(y, rect.y, rect.y + rect.h);
        return Math.hypot(x - cx, y - cy);
    }

    // Direction index: 0 up, 1 up-right, 2 right, ... 7 up-left, 8 stay.
    function quantizeDir(dx, dy, minLength) {
        const min = minLength == null ? 3 : minLength;
        if (dx * dx + dy * dy < min * min) return 8;
        const angle = Math.atan2(dy, dx);
        let index = Math.round((angle + Math.PI / 2) / (Math.PI / 4));
        index = ((index % 8) + 8) % 8;
        return index;
    }

    function dirDistance(a, b) {
        if (a === 8 || b === 8) return a === b ? 0 : 1;
        const diff = Math.abs(a - b);
        return Math.min(diff, 8 - diff) / 4;
    }

    function zoneDistance(a, b) {
        const ax = a % ZONES_X;
        const ay = Math.floor(a / ZONES_X);
        const bx = b % ZONES_X;
        const by = Math.floor(b / ZONES_X);
        return (Math.abs(ax - bx) / (ZONES_X - 1) + Math.abs(ay - by) / (ZONES_Y - 1)) / 2;
    }

    function normalize(values) {
        let total = 0;
        for (let i = 0; i < values.length; i++) total += values[i];
        if (total <= 0) {
            const uniform = 1 / N_DIRS;
            for (let i = 0; i < N_DIRS; i++) values[i] = uniform;
            return values;
        }
        for (let i = 0; i < values.length; i++) values[i] /= total;
        return values;
    }

    function argmax(values) {
        let best = 0;
        for (let i = 1; i < values.length; i++) {
            if (values[i] > values[best]) best = i;
        }
        return best;
    }

    function copyArray(target, source) {
        if (!Array.isArray(source) || source.length !== target.length) return;
        for (let i = 0; i < target.length; i++) {
            const value = Number(source[i]);
            if (Number.isFinite(value)) target[i] = value;
        }
    }

    class Brain {
        constructor(data) {
            this.samples = [];
            this.m1 = new Float32Array(N_DIRS * N_DIRS);
            this.m2 = new Float32Array(N_DIRS * N_DIRS * N_DIRS);
            this.zone = new Float32Array(ZONE_COUNT * N_DIRS);
            this.freq = new Float32Array(N_DIRS);
            this.scores = { knn: 1 / N_DIRS, m1: 1 / N_DIRS, m2: 1 / N_DIRS, zone: 1 / N_DIRS, freq: 1 / N_DIRS };
            this.updates = 0;
            if (data) this.load(data);
        }

        load(data) {
            if (!data || typeof data !== 'object') return;
            if (Array.isArray(data.samples)) {
                const valid = [];
                for (const sample of data.samples) {
                    if (!sample || !Array.isArray(sample.f) || sample.f.length !== 11) continue;
                    const label = Number(sample.y);
                    if (!Number.isInteger(label) || label < 0 || label >= N_DIRS) continue;
                    valid.push({ f: sample.f.map(Number), y: label });
                }
                this.samples = valid.slice(-MAX_SAMPLES);
            }
            copyArray(this.m1, data.m1);
            copyArray(this.m2, data.m2);
            copyArray(this.zone, data.zone);
            copyArray(this.freq, data.freq);
            if (data.scores && typeof data.scores === 'object') {
                for (const key of MODEL_KEYS) {
                    const value = Number(data.scores[key]);
                    if (Number.isFinite(value) && value > 0) this.scores[key] = value;
                }
            }
            const updates = Number(data.updates);
            if (Number.isFinite(updates) && updates >= 0) this.updates = Math.floor(updates);
        }

        serialize() {
            return {
                v: 1,
                samples: this.samples.map(sample => ({ f: sample.f, y: sample.y })),
                m1: Array.from(this.m1),
                m2: Array.from(this.m2),
                zone: Array.from(this.zone),
                freq: Array.from(this.freq),
                scores: {
                    knn: this.scores.knn,
                    m1: this.scores.m1,
                    m2: this.scores.m2,
                    zone: this.scores.zone,
                    freq: this.scores.freq
                },
                updates: this.updates
            };
        }

        featureVector(context) {
            return [
                context.zone,
                context.relAI,
                context.distBand,
                context.wallBand,
                context.speedBand,
                context.turnBand,
                context.orbDir,
                context.dashBand,
                context.d1,
                context.d2,
                context.d3
            ];
        }

        featureDistance(a, b) {
            let total = 0;
            total += zoneDistance(a[0], b[0]) * 1.0;
            total += dirDistance(a[1], b[1]) * 1.4;
            total += (Math.abs(a[2] - b[2]) / 2) * 1.3;
            total += (Math.abs(a[3] - b[3]) / 2) * 0.7;
            total += (Math.abs(a[4] - b[4]) / 2) * 0.5;
            total += (Math.abs(a[5] - b[5]) / 2) * 0.6;
            total += dirDistance(a[6], b[6]) * 0.9;
            total += (Math.abs(a[7] - b[7]) / 2) * 0.7;
            total += dirDistance(a[8], b[8]) * 2.0;
            total += dirDistance(a[9], b[9]) * 1.4;
            total += dirDistance(a[10], b[10]) * 0.9;
            return total / 11.4;
        }

        knnDistribution(features) {
            const out = new Float32Array(N_DIRS);
            for (let i = 0; i < N_DIRS; i++) out[i] = 0.04;
            const count = this.samples.length;
            if (count === 0) return normalize(out);

            const bestDistance = new Float32Array(KNN_K);
            const bestLabel = new Int8Array(KNN_K);
            bestDistance.fill(Infinity);
            bestLabel.fill(-1);

            for (let i = 0; i < count; i++) {
                const sample = this.samples[i];
                const recency = 1 - i / count;
                const distance = this.featureDistance(features, sample.f) + recency * 0.03;
                if (distance >= bestDistance[KNN_K - 1]) continue;
                let slot = KNN_K - 1;
                while (slot > 0 && bestDistance[slot - 1] > distance) {
                    bestDistance[slot] = bestDistance[slot - 1];
                    bestLabel[slot] = bestLabel[slot - 1];
                    slot--;
                }
                bestDistance[slot] = distance;
                bestLabel[slot] = sample.y;
            }

            for (let i = 0; i < KNN_K; i++) {
                if (bestLabel[i] < 0) continue;
                out[bestLabel[i]] += 1 / (0.018 + bestDistance[i]);
            }
            return normalize(out);
        }

        frequencyDistribution() {
            const out = new Float32Array(N_DIRS);
            for (let i = 0; i < N_DIRS; i++) out[i] = this.freq[i] + 0.25;
            return normalize(out);
        }

        rowDistribution(counts, offset, fallback, minimum) {
            const out = new Float32Array(N_DIRS);
            let total = 0;
            for (let i = 0; i < N_DIRS; i++) {
                const value = counts[offset + i];
                out[i] = value;
                total += value;
            }

            if (total < minimum) {
                for (let i = 0; i < N_DIRS; i++) {
                    out[i] = out[i] + (fallback ? fallback[i] * 2.2 : 0.5) + 0.08;
                }
            } else {
                for (let i = 0; i < N_DIRS; i++) out[i] += 0.22;
            }
            return normalize(out);
        }

        markov1Distribution(context, frequency) {
            return this.rowDistribution(this.m1, context.d1 * N_DIRS, frequency, 2);
        }

        markov2Distribution(context, markov1) {
            const key = context.d2 * N_DIRS + context.d1;
            return this.rowDistribution(this.m2, key * N_DIRS, markov1, 6);
        }

        zoneDistribution(context, frequency) {
            return this.rowDistribution(this.zone, context.zone * N_DIRS, frequency, 4);
        }

        predict(context) {
            const features = this.featureVector(context);
            const frequency = this.frequencyDistribution();
            const markov1 = this.markov1Distribution(context, frequency);
            const markov2 = this.markov2Distribution(context, markov1);
            const zone = this.zoneDistribution(context, frequency);
            const knn = this.knnDistribution(features);
            return { knn: knn, m1: markov1, m2: markov2, zone: zone, freq: frequency };
        }

        combine(distributions) {
            const out = new Float32Array(N_DIRS);
            let weightTotal = 0;
            const weights = {};
            for (const key of MODEL_KEYS) {
                const weight = Math.max(0.015, this.scores[key]);
                weights[key] = weight;
                weightTotal += weight;
            }
            for (const key of MODEL_KEYS) {
                const distribution = distributions[key];
                const weight = weights[key] / weightTotal;
                for (let i = 0; i < N_DIRS; i++) out[i] += distribution[i] * weight;
            }
            return normalize(out);
        }

        learn(context, label, distributions) {
            if (this.samples.length >= MAX_SAMPLES) this.samples.shift();
            this.samples.push({ f: this.featureVector(context), y: label });

            this.freq[label] += 1;
            this.m1[context.d1 * N_DIRS + label] += 1;
            this.m2[(context.d2 * N_DIRS + context.d1) * N_DIRS + label] += 1;
            this.zone[context.zone * N_DIRS + label] += 1;

            if (distributions) {
                for (const key of MODEL_KEYS) {
                    const distribution = distributions[key];
                    const probability = distribution ? Math.min(1, distribution[label]) : 1 / N_DIRS;
                    this.scores[key] = Math.min(0.8, this.scores[key] * 0.96 + probability * 0.04);
                }
            }

            this.updates += 1;
            if (this.updates % 250 === 0) this.decay();
        }

        decay() {
            for (let i = 0; i < this.m1.length; i++) this.m1[i] *= 0.85;
            for (let i = 0; i < this.m2.length; i++) this.m2[i] *= 0.85;
            for (let i = 0; i < this.zone.length; i++) this.zone[i] *= 0.85;
            for (let i = 0; i < this.freq.length; i++) this.freq[i] *= 0.85;
        }
    }

    class MirrorChase {
        constructor(canvas, onHud) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.onHud = onHud || null;

            this.dpr = Math.min(2, window.devicePixelRatio || 1);
            canvas.width = Math.round(W * this.dpr);
            canvas.height = Math.round(H * this.dpr);
            this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

            this.brain = new Brain();
            this.meta = { bestScore: 0, bestTime: 0, runs: 0 };
            this.metaDirty = false;
            this.loadBrain();
            this.loadMeta();

            this.keys = new Set();
            this.pointer = { active: false, x: 0, y: 0 };

            this.phase = 'idle';
            this.time = 0;
            this.animTime = 0;
            this.calibrateLeft = 0;
            this.huntTime = 0;
            this.huntAnnounce = 0;
            this.orbsCollected = 0;
            this.coresCollected = 0;
            this.coreBonus = 0;
            this.fullSync = false;
            this.finalScore = 0;
            this.message = '';
            this.aiSpeed = 0;
            this.moving = false;
            this.levelAtStart = 1;

            this.player = this.createPlayer(W * 0.14, H * 0.80);
            this.ai = { x: W * 0.86, y: H * 0.20, vx: 0, vy: 0 };
            this.orbs = [];
            this.cores = [];
            this.obstacles = [];
            this.particles = [];
            this.texts = [];
            this.trail = [];
            this.pending = [];
            this.recent = [];
            this.live = null;
            this.predictedPoint = { x: this.player.x, y: this.player.y };
            this.dashTimer = 0;
            this.dashCooldown = 0;
            this.lungeTimer = 0;
            this.lungeCooldown = 0;
            this.sampleTimer = 0;
            this.hudTimer = 0;
            this.saveTimer = 0;
            this.lastSaveAt = 0;
            this.savedUpdates = this.brain.updates;
            this.lastReadAt = -10;
            this.levelAtStart = this.levelInfo().level;

            this.buildObstacles();
            this.spawnStartingOrbs();

            this.loop = this.loop.bind(this);
            this.onKeyDown = this.onKeyDown.bind(this);
            this.onKeyUp = this.onKeyUp.bind(this);
            this.onBlur = this.onBlur.bind(this);
            this.onPointerDown = this.onPointerDown.bind(this);
            this.onPointerMove = this.onPointerMove.bind(this);
            this.onPointerUp = this.onPointerUp.bind(this);
            this.onContextMenu = this.onContextMenu.bind(this);
            this.onBeforeUnload = this.onBeforeUnload.bind(this);

            window.addEventListener('keydown', this.onKeyDown);
            window.addEventListener('keyup', this.onKeyUp);
            window.addEventListener('blur', this.onBlur);
            window.addEventListener('beforeunload', this.onBeforeUnload);
            canvas.addEventListener('pointerdown', this.onPointerDown);
            canvas.addEventListener('pointermove', this.onPointerMove);
            canvas.addEventListener('pointerup', this.onPointerUp);
            canvas.addEventListener('pointercancel', this.onPointerUp);
            canvas.addEventListener('pointerleave', this.onPointerUp);
            canvas.addEventListener('contextmenu', this.onContextMenu);

            this.running = true;
            this.lastTimestamp = 0;
            this.raf = requestAnimationFrame(this.loop);
            this.emitHud();
        }

        createPlayer(x, y) {
            return {
                x: x,
                y: y,
                vx: 0,
                vy: 0,
                dir: 8,
                lastDirs: [8, 8, 8],
                lastTurnAt: this.time || 0
            };
        }

        // ---------------------------------------------------------------- Persistence

        loadBrain() {
            try {
                const raw = localStorage.getItem(BRAIN_KEY);
                if (!raw) return;
                const data = JSON.parse(raw);
                this.brain = new Brain(data);
            } catch (error) {
                this.brain = new Brain();
            }
        }

        saveBrain(force) {
            const now = Date.now();
            if (!force) {
                if (this.brain.updates === this.savedUpdates) return;
                if (now - this.lastSaveAt < 4500) return;
            }
            this.lastSaveAt = now;
            this.savedUpdates = this.brain.updates;
            try {
                localStorage.setItem(BRAIN_KEY, JSON.stringify(this.brain.serialize()));
            } catch (error) {
                // Storage can be unavailable in private mode; the game still works.
            }
        }

        loadMeta() {
            try {
                const raw = localStorage.getItem(META_KEY);
                if (!raw) return;
                const data = JSON.parse(raw);
                const bestScore = Number(data.bestScore);
                const bestTime = Number(data.bestTime);
                const runs = Number(data.runs);
                if (Number.isFinite(bestScore) && bestScore > 0) this.meta.bestScore = Math.floor(bestScore);
                if (Number.isFinite(bestTime) && bestTime > 0) this.meta.bestTime = bestTime;
                if (Number.isFinite(runs) && runs > 0) this.meta.runs = Math.floor(runs);
            } catch (error) {
                this.meta = { bestScore: 0, bestTime: 0, runs: 0 };
            }
        }

        flushMeta() {
            if (!this.metaDirty) return;
            this.metaDirty = false;
            try {
                localStorage.setItem(META_KEY, JSON.stringify(this.meta));
            } catch (error) {
                // Ignore storage errors.
            }
        }

        recordBest() {
            let changed = false;
            const score = this.phase === 'gameover' ? this.finalScore : this.scoreValue();
            if (score > this.meta.bestScore) {
                this.meta.bestScore = score;
                changed = true;
            }
            if (this.huntTime > this.meta.bestTime) {
                this.meta.bestTime = this.huntTime;
                changed = true;
            }
            if (changed) this.metaDirty = true;
        }

        resetBrain() {
            this.brain = new Brain();
            this.recent = [];
            this.savedUpdates = -1;
            this.levelAtStart = 1;
            this.saveBrain(true);
            this.message = 'AI brain reset. It is starting from zero again.';
            this.emitHud();
        }

        levelInfo() {
            const updates = this.brain.updates;
            const max = LEVEL_STEPS.length;
            let level = 1;
            for (let i = 1; i < LEVEL_STEPS.length; i++) {
                if (updates >= LEVEL_STEPS[i]) level = i + 1;
            }
            let progress = 1;
            let next = null;
            if (level < max) {
                const base = LEVEL_STEPS[level - 1];
                next = LEVEL_STEPS[level];
                progress = clamp((updates - base) / (next - base), 0, 1);
            }
            return { level: level, max: max, progress: progress, next: next };
        }

        // ---------------------------------------------------------------- Input

        onKeyDown(event) {
            const codes = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'];
            if (codes.indexOf(event.code) !== -1 && (this.phase === 'calibrate' || this.phase === 'hunt')) {
                event.preventDefault();
            }
            if (event.code === 'Space') {
                if (!event.repeat) this.tryDash();
                return;
            }
            this.keys.add(event.code);
        }

        onKeyUp(event) {
            this.keys.delete(event.code);
        }

        onBlur() {
            this.keys.clear();
            this.pointer.active = false;
        }

        updatePointer(event) {
            const rect = this.canvas.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            this.pointer.x = (event.clientX - rect.left) * W / rect.width;
            this.pointer.y = (event.clientY - rect.top) * H / rect.height;
        }

        onPointerDown(event) {
            if (this.phase !== 'calibrate' && this.phase !== 'hunt') return;
            this.pointer.active = true;
            this.updatePointer(event);
            event.preventDefault();
        }

        onPointerMove(event) {
            if (!this.pointer.active) return;
            this.updatePointer(event);
            event.preventDefault();
        }

        onPointerUp() {
            this.pointer.active = false;
        }

        onContextMenu(event) {
            event.preventDefault();
        }

        tryDash() {
            if (this.phase !== 'calibrate' && this.phase !== 'hunt') return false;
            if (this.dashTimer > 0 || this.dashCooldown > 0) return false;
            this.dashTimer = DASH_TIME;
            this.dashCooldown = DASH_COOLDOWN;
            this.addBurst(this.player.x, this.player.y, '#50e3ff', 10);
            return true;
        }

        // ---------------------------------------------------------------- Run lifecycle

        startRun() {
            this.meta.runs += 1;
            this.metaDirty = true;
            this.phase = 'calibrate';
            this.calibrateLeft = CALIBRATE_MAX;
            this.huntTime = 0;
            this.huntAnnounce = 0;
            this.orbsCollected = 0;
            this.coresCollected = 0;
            this.coreBonus = 0;
            this.fullSync = false;
            this.finalScore = 0;
            this.dashTimer = 0;
            this.dashCooldown = 0;
            this.lungeTimer = 0;
            this.lungeCooldown = 2.5;
            this.sampleTimer = 0;
            this.hudTimer = 0;
            this.saveTimer = 4.5;
            this.recent = [];
            this.pending = [];
            this.particles = [];
            this.texts = [];
            this.trail = [];
            this.live = null;
            this.moving = false;
            this.keys.clear();
            this.pointer.active = false;
            this.levelAtStart = this.levelInfo().level;

            this.buildObstacles();
            this.player = this.createPlayer(W * 0.14, H * 0.80);
            this.ai = { x: W * 0.86, y: H * 0.20, vx: 0, vy: 0 };
            this.orbs = [];
            this.cores = [];
            while (this.cores.length < CORE_TARGET) {
                if (!this.spawnCore()) break;
            }
            this.predictedPoint = { x: this.player.x, y: this.player.y };
            this.message = 'Calibration: collect the 3 data cores. Moving also feeds the AI samples.';
            this.aiSpeed = 0;

            this.addText('CALIBRATE', W / 2, H / 2 - 30, '#7dd3fc', 1.3);
            this.emitHud();
        }

        beginHunt() {
            if (this.phase !== 'calibrate') return;
            this.phase = 'hunt';
            this.calibrateLeft = 0;
            this.huntTime = 0;
            this.huntAnnounce = 2.2;
            this.cores = [];
            this.orbs = [];
            this.spawnStartingOrbs();
            if (this.fullSync) {
                this.message = 'FULL SYNC +' + FULL_SYNC_BONUS + '. The hunt begins with a complete read on you.';
                this.addText('FULL SYNC +' + FULL_SYNC_BONUS, W / 2, H / 2 - 64, '#ffd166', 1.8);
            } else {
                this.message = 'Hunt begins. It learned less about you, but it is still hunting.';
            }
            this.addText('HUNT!', W / 2, H / 2 - 30, '#ff4d6d', 1.5);
            this.emitHud();
        }

        endRun() {
            if (this.phase === 'gameover') return;
            const score = this.scoreValue();
            const levelBefore = this.levelAtStart;
            this.phase = 'gameover';
            this.pending = [];
            this.pointer.active = false;
            this.keys.clear();
            this.finalScore = score;
            this.recordBest();
            const levelAfter = this.levelInfo().level;
            if (levelAfter > levelBefore) {
                this.message = 'Caught! The AI reached Lv.' + levelAfter + ' and kept what it learned.';
            } else {
                this.message = 'Caught! The AI kept what it learned.';
            }
            this.addBurst(this.player.x, this.player.y, '#ff4d6d', 34);
            this.addText('CAUGHT', this.player.x, this.player.y - 28, '#ff8095', 1.6);
            this.flushMeta();
            this.saveBrain(true);
            this.emitHud();
        }

        scoreValue() {
            if (this.phase === 'gameover') return this.finalScore;
            return this.coreBonus + this.orbsCollected * 25 + Math.floor(this.huntTime * 4);
        }

        // ---------------------------------------------------------------- Update

        loop(timestamp) {
            if (!this.running) return;
            const now = timestamp / 1000;
            let dt = this.lastTimestamp ? now - this.lastTimestamp : 0;
            this.lastTimestamp = now;
            dt = clamp(dt, 0, 0.05);
            this.time += dt;
            this.animTime += dt;
            this.update(dt);
            this.render();
            this.raf = requestAnimationFrame(this.loop);
        }

        update(dt) {
            this.updateParticles(dt);
            this.updateTexts(dt);

            if (this.phase === 'calibrate' || this.phase === 'hunt') {
                this.updatePlayer(dt);
                this.moving = Math.hypot(this.player.vx, this.player.vy) >= MIN_LEARN_SPEED;
                this.updateAI(dt);
                if (this.phase === 'gameover') return;

                if (this.phase === 'calibrate') {
                    this.updateCores(dt);
                    this.calibrateLeft = Math.max(0, this.calibrateLeft - dt);
                    if (this.phase === 'calibrate' && this.calibrateLeft <= 0) this.beginHunt();
                }

                if (this.phase === 'hunt') {
                    this.huntTime += dt;
                    this.updateOrbs(dt);
                }

                this.sampleTimer -= dt;
                if (this.sampleTimer <= 0) {
                    this.sampleTimer += SAMPLE_INTERVAL;
                    if (this.sampleTimer <= 0) this.sampleTimer = SAMPLE_INTERVAL;
                    this.updateLivePrediction();
                    const live = this.live;
                    if (live && this.moving) {
                        this.pending.push({
                            context: live.context,
                            x: this.player.x,
                            y: this.player.y,
                            time: this.time,
                            distributions: live.distributions,
                            combined: live.combined,
                            top: live.top,
                            confidence: live.confidence
                        });
                    }
                }
                this.finalizePending();

                if (this.huntAnnounce > 0) this.huntAnnounce -= dt;

                this.saveTimer -= dt;
                if (this.saveTimer <= 0) {
                    this.saveTimer = 4.5;
                    this.saveBrain(false);
                    this.flushMeta();
                }
            }

            this.hudTimer -= dt;
            if (this.hudTimer <= 0) {
                this.hudTimer = 0.12;
                this.emitHud();
            }
        }

        updatePlayer(dt) {
            const player = this.player;
            let inputX = 0;
            let inputY = 0;

            if (this.pointer.active) {
                const dx = this.pointer.x - player.x;
                const dy = this.pointer.y - player.y;
                const length = Math.hypot(dx, dy);
                if (length > 8) {
                    inputX = dx / length;
                    inputY = dy / length;
                }
            } else {
                if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) inputX -= 1;
                if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) inputX += 1;
                if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) inputY -= 1;
                if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) inputY += 1;
                const length = Math.hypot(inputX, inputY);
                if (length > 0) {
                    inputX /= length;
                    inputY /= length;
                }
            }

            if (this.dashTimer > 0) this.dashTimer = Math.max(0, this.dashTimer - dt);
            if (this.dashCooldown > 0) this.dashCooldown = Math.max(0, this.dashCooldown - dt);

            let speed = PLAYER_SPEED;
            if (this.dashTimer > 0) speed *= 2.35;

            const smoothing = Math.min(1, dt * 14);
            player.vx += (inputX * speed - player.vx) * smoothing;
            player.vy += (inputY * speed - player.vy) * smoothing;

            player.x += player.vx * dt;
            this.collideObstacles(player, PLAYER_R, 'x');
            player.y += player.vy * dt;
            this.collideObstacles(player, PLAYER_R, 'y');

            if (player.x < PLAYER_R) {
                player.x = PLAYER_R;
                player.vx = Math.max(0, player.vx);
            } else if (player.x > W - PLAYER_R) {
                player.x = W - PLAYER_R;
                player.vx = Math.min(0, player.vx);
            }
            if (player.y < PLAYER_R) {
                player.y = PLAYER_R;
                player.vy = Math.max(0, player.vy);
            } else if (player.y > H - PLAYER_R) {
                player.y = H - PLAYER_R;
                player.vy = Math.min(0, player.vy);
            }

            const direction = quantizeDir(player.vx, player.vy, 24);
            if (direction !== player.dir) {
                player.dir = direction;
                player.lastDirs.unshift(direction);
                if (player.lastDirs.length > 3) player.lastDirs.pop();
                player.lastTurnAt = this.time;
            }

            this.trail.push({ x: player.x, y: player.y, life: 1 });
            if (this.trail.length > 18) this.trail.shift();
        }

        updateAI(dt) {
            const ai = this.ai;
            const player = this.player;

            if (this.phase !== 'hunt') {
                ai.vx *= 0.9;
                ai.vy *= 0.9;
                ai.x += ai.vx * dt;
                ai.y += ai.vy * dt;
                this.aiSpeed = 0;
                return;
            }

            const level = this.levelInfo().level;
            const confidence = this.live ? this.live.confidence : 0;
            const predicted = this.predictedPoint;
            const blend = clamp((confidence - 0.10) / 0.45, 0, 1) * (0.60 + level * 0.035);
            const lead = (0.05 + level * 0.012) * blend;
            let targetX = lerp(player.x, predicted.x, clamp(blend, 0, 0.96)) + player.vx * lead;
            let targetY = lerp(player.y, predicted.y, clamp(blend, 0, 0.96)) + player.vy * lead;

            if (blend < 0.02) {
                targetX = player.x + player.vx * 0.05;
                targetY = player.y + player.vy * 0.05;
            }

            let dx = targetX - ai.x;
            let dy = targetY - ai.y;
            let length = Math.hypot(dx, dy) || 1;
            let dirX = dx / length;
            let dirY = dy / length;
            const avoid = this.avoidVector(ai, AI_R, dirX, dirY);
            dirX += avoid.x;
            dirY += avoid.y;
            const blended = Math.hypot(dirX, dirY) || 1;
            dirX /= blended;
            dirY /= blended;

            if (this.lungeCooldown > 0) this.lungeCooldown -= dt;
            if (this.lungeTimer > 0) this.lungeTimer = Math.max(0, this.lungeTimer - dt);
            const aiDistance = Math.hypot(player.x - ai.x, player.y - ai.y);
            if (level >= 5 && this.lungeTimer <= 0 && this.lungeCooldown <= 0 &&
                aiDistance > 130 && aiDistance < 330 && confidence > 0.18) {
                this.lungeTimer = 0.38;
                this.lungeCooldown = 5.5 - Math.min(2.5, (level - 5) * 0.5);
                this.addBurst(ai.x, ai.y, '#ff4d6d', 8);
            }
            const lunge = this.lungeTimer > 0 ? 1.45 : 1;
            const speed = (112 + level * 5 + confidence * 65 +
                Math.min(18, this.brain.samples.length * 0.026) +
                Math.min(22, this.huntTime * 0.8)) * lunge;
            this.aiSpeed = speed;

            const smoothing = Math.min(1, dt * 5.5);
            ai.vx += (dirX * speed - ai.vx) * smoothing;
            ai.vy += (dirY * speed - ai.vy) * smoothing;

            ai.x += ai.vx * dt;
            this.collideObstacles(ai, AI_R, 'x');
            ai.y += ai.vy * dt;
            this.collideObstacles(ai, AI_R, 'y');

            if (ai.x < AI_R) {
                ai.x = AI_R;
                ai.vx = Math.max(0, ai.vx);
            } else if (ai.x > W - AI_R) {
                ai.x = W - AI_R;
                ai.vx = Math.min(0, ai.vx);
            }
            if (ai.y < AI_R) {
                ai.y = AI_R;
                ai.vy = Math.max(0, ai.vy);
            } else if (ai.y > H - AI_R) {
                ai.y = H - AI_R;
                ai.vy = Math.min(0, ai.vy);
            }

            const catchDistance = PLAYER_R + AI_R + 2;
            if (dist2(ai.x, ai.y, player.x, player.y) < catchDistance * catchDistance) {
                this.endRun();
            }
        }

        updateCores(dt) {
            const player = this.player;
            for (let i = this.cores.length - 1; i >= 0; i--) {
                const core = this.cores[i];
                core.phase += dt * 4;
                const reach = PLAYER_R + core.r + 6;
                if (dist2(player.x, player.y, core.x, core.y) < reach * reach) {
                    this.cores.splice(i, 1);
                    this.coresCollected += 1;
                    this.coreBonus += CORE_SCORE;
                    this.addBurst(core.x, core.y, '#7dd3fc', 16);
                    this.addText('CORE +' + CORE_SCORE, core.x, core.y - 12, '#7dd3fc', 0.9);
                    if (this.coresCollected >= CORE_TARGET) {
                        this.fullSync = true;
                        this.coreBonus += FULL_SYNC_BONUS;
                        this.beginHunt();
                        return;
                    }
                }
            }
        }

        updateOrbs(dt) {
            const player = this.player;
            for (let i = this.orbs.length - 1; i >= 0; i--) {
                const orb = this.orbs[i];
                orb.phase += dt * 3;
                const reach = PLAYER_R + orb.r + 5;
                if (dist2(player.x, player.y, orb.x, orb.y) < reach * reach) {
                    this.orbs.splice(i, 1);
                    this.orbsCollected += 1;
                    this.addBurst(orb.x, orb.y, '#ffd166', 14);
                    this.addText('+25', orb.x, orb.y - 10, '#ffd166', 0.9);
                    this.spawnOrb();
                }
            }
            while (this.orbs.length < 4) {
                if (!this.spawnOrb()) break;
            }
        }

        spawnStartingOrbs() {
            while (this.orbs.length < 4) {
                if (!this.spawnOrb()) break;
            }
        }

        spawnOrb() {
            for (let attempt = 0; attempt < 60; attempt++) {
                const x = 70 + Math.random() * (W - 140);
                const y = 70 + Math.random() * (H - 140);
                if (this.blockedAt(x, y, 22)) continue;
                if (dist2(x, y, this.player.x, this.player.y) < 135 * 135) continue;
                if (dist2(x, y, this.ai.x, this.ai.y) < 110 * 110) continue;
                let overlaps = false;
                for (const orb of this.orbs) {
                    if (dist2(x, y, orb.x, orb.y) < 95 * 95) {
                        overlaps = true;
                        break;
                    }
                }
                if (overlaps) continue;
                this.orbs.push({ x: x, y: y, r: 9, phase: Math.random() * Math.PI * 2 });
                return true;
            }
            return false;
        }

        spawnCore() {
            for (let attempt = 0; attempt < 100; attempt++) {
                const x = 80 + Math.random() * (W - 160);
                const y = 90 + Math.random() * (H - 180);
                if (this.blockedAt(x, y, 28)) continue;
                if (dist2(x, y, this.player.x, this.player.y) < 130 * 130) continue;
                if (dist2(x, y, this.ai.x, this.ai.y) < 120 * 120) continue;
                let overlaps = false;
                for (const core of this.cores) {
                    if (dist2(x, y, core.x, core.y) < 140 * 140) {
                        overlaps = true;
                        break;
                    }
                }
                if (overlaps) continue;
                this.cores.push({ x: x, y: y, r: 10, phase: Math.random() * Math.PI * 2 });
                return true;
            }
            return false;
        }

        // ---------------------------------------------------------------- Obstacles

        buildObstacles() {
            const layout = OBSTACLE_LAYOUTS[Math.floor(Math.random() * OBSTACLE_LAYOUTS.length)];
            const mirror = Math.random() < 0.5;
            this.obstacles = layout.map(block => {
                const x = mirror ? 1 - block.x - block.w : block.x;
                return {
                    x: x * W,
                    y: block.y * H,
                    w: block.w * W,
                    h: block.h * H
                };
            });
        }

        blockedAt(x, y, padding) {
            for (const rect of this.obstacles) {
                if (circleOverlapsRect(x, y, padding, rect)) return true;
            }
            return false;
        }

        collideObstacles(body, radius, axis) {
            for (const rect of this.obstacles) {
                const cx = clamp(body.x, rect.x, rect.x + rect.w);
                const cy = clamp(body.y, rect.y, rect.y + rect.h);
                const dx = body.x - cx;
                const dy = body.y - cy;
                if (dx * dx + dy * dy >= radius * radius) continue;
                if (axis === 'x') {
                    if (body.vx > 0) body.x = rect.x - radius;
                    else if (body.vx < 0) body.x = rect.x + rect.w + radius;
                    else body.x = body.x < rect.x + rect.w / 2 ? rect.x - radius : rect.x + rect.w + radius;
                    body.vx = 0;
                } else {
                    if (body.vy > 0) body.y = rect.y - radius;
                    else if (body.vy < 0) body.y = rect.y + rect.h + radius;
                    else body.y = body.y < rect.y + rect.h / 2 ? rect.y - radius : rect.y + rect.h + radius;
                    body.vy = 0;
                }
            }
        }

        avoidVector(body, radius, dirX, dirY) {
            let ax = 0;
            let ay = 0;
            for (const rect of this.obstacles) {
                const cx = clamp(body.x, rect.x, rect.x + rect.w);
                const cy = clamp(body.y, rect.y, rect.y + rect.h);
                let dx = body.x - cx;
                let dy = body.y - cy;
                let d = Math.hypot(dx, dy);
                const range = radius + 82;
                if (d > range) continue;
                if (d < 0.001) {
                    dx = body.x - W / 2;
                    dy = body.y - H / 2;
                    d = Math.hypot(dx, dy) || 1;
                }
                const nx = dx / d;
                const ny = dy / d;
                const strength = (range - d) / range;
                ax += nx * strength * 1.7;
                ay += ny * strength * 1.7;
                const cross = nx * dirY - ny * dirX;
                const side = cross >= 0 ? 1 : -1;
                ax += -ny * side * strength * 1.15;
                ay += nx * side * strength * 1.15;
            }
            return { x: ax, y: ay };
        }

        // ---------------------------------------------------------------- Learning

        buildContext() {
            const player = this.player;
            const ai = this.ai;

            const gx = clamp(Math.floor(player.x / (W / ZONES_X)), 0, ZONES_X - 1);
            const gy = clamp(Math.floor(player.y / (H / ZONES_Y)), 0, ZONES_Y - 1);
            const zone = gx + ZONES_X * gy;
            const relAI = quantizeDir(ai.x - player.x, ai.y - player.y);
            const aiDistance = Math.hypot(ai.x - player.x, ai.y - player.y);
            const distBand = aiDistance < 150 ? 0 : aiDistance < 320 ? 1 : 2;

            let wallDistance = Math.min(player.x, W - player.x, player.y, H - player.y);
            for (const rect of this.obstacles) {
                wallDistance = Math.min(wallDistance, distanceToRect(player.x, player.y, rect));
            }
            const wallBand = wallDistance < 90 ? 0 : wallDistance < 200 ? 1 : 2;

            const speed = Math.hypot(player.vx, player.vy);
            const speedBand = speed < 35 ? 0 : speed < 185 ? 1 : 2;
            const turnBand = clamp(Math.floor((this.time - player.lastTurnAt) / 0.7), 0, 2);

            let orbDir = 8;
            let nearestOrb = Infinity;
            for (const orb of this.orbs) {
                const distance = dist2(player.x, player.y, orb.x, orb.y);
                if (distance < nearestOrb) {
                    nearestOrb = distance;
                    orbDir = quantizeDir(orb.x - player.x, orb.y - player.y);
                }
            }

            const dashBand = this.dashTimer > 0 ? 2 : this.dashCooldown > 0 ? 1 : 0;
            const lastDirs = player.lastDirs;

            return {
                zone: zone,
                relAI: relAI,
                distBand: distBand,
                wallBand: wallBand,
                speedBand: speedBand,
                turnBand: turnBand,
                orbDir: orbDir,
                dashBand: dashBand,
                d1: lastDirs[0] == null ? 8 : lastDirs[0],
                d2: lastDirs[1] == null ? 8 : lastDirs[1],
                d3: lastDirs[2] == null ? 8 : lastDirs[2]
            };
        }

        updateLivePrediction() {
            const context = this.buildContext();
            const distributions = this.brain.predict(context);
            const combined = this.brain.combine(distributions);
            const top = argmax(combined);
            const confidence = combined[top];
            const vector = DIR_VECTORS[top];
            const lead = 55 + 115 * confidence;

            let pointX = this.player.x + vector[0] * lead;
            let pointY = this.player.y + vector[1] * lead;
            if (top === 8) {
                pointX = this.player.x + this.player.vx * 0.28;
                pointY = this.player.y + this.player.vy * 0.28;
            }
            pointX = clamp(pointX, 10, W - 10);
            pointY = clamp(pointY, 10, H - 10);

            const smooth = this.live ? 0.45 : 1;
            this.predictedPoint = {
                x: lerp(this.predictedPoint.x, pointX, smooth),
                y: lerp(this.predictedPoint.y, pointY, smooth)
            };

            this.live = {
                context: context,
                distributions: distributions,
                combined: combined,
                top: top,
                confidence: confidence
            };
        }

        finalizePending() {
            while (this.pending.length && this.time - this.pending[0].time >= LABEL_DELAY) {
                const sample = this.pending.shift();
                const label = quantizeDir(this.player.x - sample.x, this.player.y - sample.y, 4);
                this.brain.learn(sample.context, label, sample.distributions);

                const predicted = sample.top;
                const hit = predicted === label ? 1 : 0;
                this.recent.push(hit);
                if (this.recent.length > 60) this.recent.shift();

                if (hit && sample.confidence >= 0.24 && this.time - this.lastReadAt > 0.35) {
                    this.lastReadAt = this.time;
                    this.addText('READ!', this.player.x, this.player.y - 26, '#ff8095', 0.8);
                } else if (!hit && sample.confidence >= 0.42 && this.time - this.lastReadAt > 0.5) {
                    this.lastReadAt = this.time;
                    this.addText('MISS', this.player.x, this.player.y - 26, '#7dd3fc', 0.7);
                }
            }
        }

        // ---------------------------------------------------------------- Effects

        addBurst(x, y, color, count) {
            for (let i = 0; i < count; i++) {
                const angle = Math.random() * Math.PI * 2;
                const speed = 40 + Math.random() * 210;
                const life = 0.35 + Math.random() * 0.55;
                this.particles.push({
                    x: x,
                    y: y,
                    vx: Math.cos(angle) * speed,
                    vy: Math.sin(angle) * speed,
                    life: life,
                    maxLife: life,
                    size: 1.5 + Math.random() * 3,
                    color: color
                });
            }
        }

        addText(text, x, y, color, life) {
            this.texts.push({
                text: text,
                x: x,
                y: y,
                color: color,
                life: life == null ? 1 : life,
                maxLife: life == null ? 1 : life
            });
        }

        updateParticles(dt) {
            for (let i = this.particles.length - 1; i >= 0; i--) {
                const particle = this.particles[i];
                particle.x += particle.vx * dt;
                particle.y += particle.vy * dt;
                particle.vx *= 0.97;
                particle.vy *= 0.97;
                particle.life -= dt;
                if (particle.life <= 0) this.particles.splice(i, 1);
            }
        }

        updateTexts(dt) {
            for (let i = this.texts.length - 1; i >= 0; i--) {
                const text = this.texts[i];
                text.y -= 28 * dt;
                text.life -= dt * 1.1;
                if (text.life <= 0) this.texts.splice(i, 1);
            }
        }

        // ---------------------------------------------------------------- HUD

        emitHud() {
            if (!this.onHud) return;
            const recent = this.recent;
            let hits = 0;
            for (const value of recent) hits += value;
            const accuracy = recent.length >= 6 ? hits / recent.length : null;

            let weightTotal = 0;
            const rawWeights = {};
            for (const key of MODEL_KEYS) {
                const value = Math.max(0.001, this.brain.scores[key]);
                rawWeights[key] = value;
                weightTotal += value;
            }
            const weights = {};
            for (const key of MODEL_KEYS) weights[key] = rawWeights[key] / weightTotal;

            const live = this.live;
            const top = live ? live.top : 8;
            const confidence = live ? live.confidence : 0;
            const level = this.levelInfo();

            this.recordBest();

            this.onHud({
                phase: this.phase,
                score: this.scoreValue(),
                bestScore: this.meta.bestScore,
                bestTime: this.meta.bestTime,
                runs: this.meta.runs,
                time: this.huntTime,
                calibrateLeft: this.phase === 'calibrate' ? Math.max(0, this.calibrateLeft) : 0,
                calibrateMax: CALIBRATE_MAX,
                fullSync: this.fullSync,
                cores: this.coresCollected,
                coreTarget: CORE_TARGET,
                moving: this.moving,
                samples: this.brain.samples.length,
                totalSamples: this.brain.updates,
                accuracy: accuracy,
                predictionCount: recent.length,
                confidence: confidence,
                topDir: top,
                topArrow: DIR_ARROWS[top],
                topProb: confidence,
                weights: weights,
                modelNames: MODEL_NAMES,
                recent: recent.slice(-40),
                aiSpeed: this.aiSpeed,
                message: this.message,
                canDash: this.dashCooldown <= 0 && this.dashTimer <= 0,
                dashCooldown: this.dashCooldown,
                dashMax: DASH_COOLDOWN,
                orbs: this.orbsCollected,
                level: level.level,
                levelMax: level.max,
                levelProgress: level.progress
            });
        }

        getHud() {
            const level = this.levelInfo();
            return {
                phase: this.phase,
                score: 0,
                bestScore: this.meta.bestScore,
                bestTime: this.meta.bestTime,
                runs: this.meta.runs,
                time: 0,
                calibrateLeft: 0,
                calibrateMax: CALIBRATE_MAX,
                fullSync: false,
                cores: 0,
                coreTarget: CORE_TARGET,
                moving: false,
                samples: this.brain.samples.length,
                totalSamples: this.brain.updates,
                accuracy: null,
                predictionCount: 0,
                confidence: 0,
                topDir: 8,
                topArrow: '•',
                topProb: 0,
                weights: { knn: 0.2, m1: 0.2, m2: 0.2, zone: 0.2, freq: 0.2 },
                modelNames: MODEL_NAMES,
                recent: [],
                aiSpeed: 0,
                message: '',
                canDash: true,
                dashCooldown: 0,
                dashMax: DASH_COOLDOWN,
                orbs: 0,
                level: level.level,
                levelMax: level.max,
                levelProgress: level.progress
            };
        }

        // ---------------------------------------------------------------- Rendering

        render() {
            const ctx = this.ctx;
            ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
            ctx.clearRect(0, 0, W, H);

            this.drawArena(ctx);
            this.drawObstacles(ctx);
            this.drawOrbs(ctx);
            this.drawCores(ctx);
            this.drawTrail(ctx);
            this.drawPrediction(ctx);
            this.drawAI(ctx);
            this.drawPlayer(ctx);
            this.drawParticles(ctx);
            this.drawTexts(ctx);
            this.drawPhase(ctx);
        }

        drawArena(ctx) {
            const background = ctx.createLinearGradient(0, 0, W, H);
            background.addColorStop(0, '#07101f');
            background.addColorStop(0.55, '#0a1225');
            background.addColorStop(1, '#0d0d20');
            ctx.fillStyle = background;
            ctx.fillRect(0, 0, W, H);

            ctx.save();
            ctx.strokeStyle = 'rgba(90, 160, 255, 0.055)';
            ctx.lineWidth = 1;
            for (let x = 0; x <= W; x += 48) {
                ctx.beginPath();
                ctx.moveTo(x, 0);
                ctx.lineTo(x, H);
                ctx.stroke();
            }
            for (let y = 0; y <= H; y += 48) {
                ctx.beginPath();
                ctx.moveTo(0, y);
                ctx.lineTo(W, y);
                ctx.stroke();
            }
            ctx.restore();

            const scanY = (this.animTime * 42) % H;
            ctx.save();
            ctx.strokeStyle = 'rgba(90, 190, 255, 0.08)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, scanY);
            ctx.lineTo(W, scanY);
            ctx.stroke();
            ctx.restore();

            const vignette = ctx.createRadialGradient(W / 2, H / 2, H * 0.15, W / 2, H / 2, H * 0.78);
            vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
            vignette.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
            ctx.fillStyle = vignette;
            ctx.fillRect(0, 0, W, H);

            ctx.save();
            ctx.strokeStyle = 'rgba(86, 170, 255, 0.28)';
            ctx.lineWidth = 2;
            ctx.strokeRect(1, 1, W - 2, H - 2);
            ctx.strokeStyle = 'rgba(86, 170, 255, 0.5)';
            ctx.lineWidth = 3;
            const corner = 26;
            ctx.beginPath();
            ctx.moveTo(1, corner);
            ctx.lineTo(1, 1);
            ctx.lineTo(corner, 1);
            ctx.moveTo(W - corner, 1);
            ctx.lineTo(W - 1, 1);
            ctx.lineTo(W - 1, corner);
            ctx.moveTo(W - 1, H - corner);
            ctx.lineTo(W - 1, H - 1);
            ctx.lineTo(W - corner, H - 1);
            ctx.moveTo(corner, H - 1);
            ctx.lineTo(1, H - 1);
            ctx.lineTo(1, H - corner);
            ctx.stroke();
            ctx.restore();
        }

        drawObstacles(ctx) {
            for (const rect of this.obstacles) {
                ctx.save();
                const gradient = ctx.createLinearGradient(rect.x, rect.y, rect.x + rect.w, rect.y + rect.h);
                gradient.addColorStop(0, 'rgba(31, 50, 86, 0.96)');
                gradient.addColorStop(1, 'rgba(19, 32, 60, 0.96)');
                ctx.fillStyle = gradient;
                this.roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 8);
                ctx.fill();
                ctx.strokeStyle = 'rgba(120, 175, 255, 0.55)';
                ctx.lineWidth = 1.6;
                ctx.stroke();

                ctx.save();
                this.roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 8);
                ctx.clip();
                ctx.strokeStyle = 'rgba(110, 165, 255, 0.12)';
                ctx.lineWidth = 1;
                for (let offset = -rect.h; offset < rect.w + rect.h; offset += 16) {
                    ctx.beginPath();
                    ctx.moveTo(rect.x + offset, rect.y + rect.h);
                    ctx.lineTo(rect.x + offset + rect.h, rect.y);
                    ctx.stroke();
                }
                ctx.restore();
                ctx.restore();
            }
        }

        drawOrbs(ctx) {
            for (const orb of this.orbs) {
                const pulse = 1 + 0.12 * Math.sin(orb.phase);
                ctx.save();
                ctx.shadowColor = '#ffd166';
                ctx.shadowBlur = 16;
                ctx.fillStyle = '#ffd166';
                ctx.beginPath();
                ctx.arc(orb.x, orb.y, orb.r * pulse, 0, Math.PI * 2);
                ctx.fill();
                ctx.shadowBlur = 0;
                ctx.fillStyle = '#fff8dc';
                ctx.beginPath();
                ctx.arc(orb.x, orb.y, orb.r * 0.42, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = 'rgba(255, 209, 102, 0.45)';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.arc(orb.x, orb.y, orb.r * 2.1 * pulse, 0, Math.PI * 2);
                ctx.stroke();
                ctx.restore();
            }
        }

        drawCores(ctx) {
            for (const core of this.cores) {
                const pulse = 1 + 0.12 * Math.sin(core.phase);
                const size = core.r * pulse;
                ctx.save();
                ctx.translate(core.x, core.y);
                ctx.rotate(core.phase * 0.35);
                ctx.shadowColor = '#7dd3fc';
                ctx.shadowBlur = 18;
                ctx.fillStyle = 'rgba(125, 211, 252, 0.22)';
                ctx.strokeStyle = '#7dd3fc';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.moveTo(0, -size);
                ctx.lineTo(size, 0);
                ctx.lineTo(0, size);
                ctx.lineTo(-size, 0);
                ctx.closePath();
                ctx.fill();
                ctx.stroke();
                ctx.restore();

                ctx.save();
                ctx.fillStyle = '#e8fdff';
                ctx.beginPath();
                ctx.arc(core.x, core.y, 3.2, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = 'rgba(125, 211, 252, 0.45)';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.arc(core.x, core.y, core.r * 2.2 * pulse, 0, Math.PI * 2);
                ctx.stroke();
                ctx.restore();
            }
        }

        drawTrail(ctx) {
            for (let i = 0; i < this.trail.length; i++) {
                const point = this.trail[i];
                point.life -= 0.055;
                if (point.life <= 0) continue;
                const alpha = point.life * (i / this.trail.length) * 0.55;
                ctx.save();
                ctx.fillStyle = 'rgba(80, 227, 255, ' + alpha.toFixed(3) + ')';
                ctx.beginPath();
                ctx.arc(point.x, point.y, PLAYER_R * 0.7 * point.life, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }
        }

        drawPrediction(ctx) {
            if (!this.live || this.brain.samples.length < 3) return;
            if (this.phase !== 'calibrate' && this.phase !== 'hunt') return;

            const confidence = this.live.confidence;
            const point = this.predictedPoint;
            const alpha = 0.18 + confidence * 0.62;
            const hue = 48 - 42 * clamp(confidence, 0, 1);
            const color = 'hsl(' + hue.toFixed(1) + ', 100%, 62%)';

            ctx.save();
            ctx.strokeStyle = 'rgba(255, 128, 149, ' + (alpha * 0.45).toFixed(3) + ')';
            ctx.setLineDash([6, 9]);
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(this.ai.x, this.ai.y);
            ctx.lineTo(point.x, point.y);
            ctx.stroke();

            ctx.strokeStyle = 'hsla(' + hue.toFixed(1) + ', 100%, 62%, ' + alpha.toFixed(3) + ')';
            ctx.fillStyle = 'hsla(' + hue.toFixed(1) + ', 100%, 62%, ' + (alpha * 0.12).toFixed(3) + ')';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([5, 6]);
            const radius = 16 + confidence * 10;
            ctx.beginPath();
            ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(point.x - radius - 5, point.y);
            ctx.lineTo(point.x - radius + 5, point.y);
            ctx.moveTo(point.x + radius - 5, point.y);
            ctx.lineTo(point.x + radius + 5, point.y);
            ctx.moveTo(point.x, point.y - radius - 5);
            ctx.lineTo(point.x, point.y - radius + 5);
            ctx.moveTo(point.x, point.y + radius - 5);
            ctx.lineTo(point.x, point.y + radius + 5);
            ctx.stroke();
            ctx.restore();

            this.drawTag(ctx, Math.round(confidence * 100) + '%', point.x, point.y - radius - 16, color);
        }

        drawAI(ctx) {
            const ai = this.ai;
            const pulse = 1 + 0.06 * Math.sin(this.animTime * 5);
            const confidence = this.live ? this.live.confidence : 0;
            const angle = Math.atan2(this.player.y - ai.y, this.player.x - ai.x);

            ctx.save();
            const glow = ctx.createRadialGradient(ai.x, ai.y, 4, ai.x, ai.y, 54);
            glow.addColorStop(0, 'rgba(255, 77, 109, 0.35)');
            glow.addColorStop(1, 'rgba(255, 77, 109, 0)');
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(ai.x, ai.y, 54, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = 'rgba(255, 77, 109, ' + (0.2 + confidence * 0.5).toFixed(3) + ')';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(ai.x, ai.y, 27 + 5 * pulse, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.06, confidence));
            ctx.stroke();

            ctx.fillStyle = '#2a0b16';
            ctx.strokeStyle = '#ff4d6d';
            ctx.lineWidth = 2.5;
            ctx.shadowColor = '#ff4d6d';
            ctx.shadowBlur = 16;
            ctx.beginPath();
            ctx.arc(ai.x, ai.y, AI_R * pulse, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.shadowBlur = 0;

            ctx.fillStyle = '#ffe4ea';
            ctx.beginPath();
            ctx.arc(ai.x + Math.cos(angle) * 4, ai.y + Math.sin(angle) * 4, 6.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#2a0b16';
            ctx.beginPath();
            ctx.arc(ai.x + Math.cos(angle) * 6, ai.y + Math.sin(angle) * 6, 3.1, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }

        drawPlayer(ctx) {
            const player = this.player;
            const speed = Math.hypot(player.vx, player.vy);
            const angle = speed > 20 ? Math.atan2(player.vy, player.vx) : -Math.PI / 2;

            if (this.dashTimer > 0) {
                ctx.save();
                ctx.strokeStyle = 'rgba(80, 227, 255, 0.8)';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.arc(player.x, player.y, PLAYER_R + 8 + (DASH_TIME - this.dashTimer) * 90, 0, Math.PI * 2);
                ctx.stroke();
                ctx.restore();
            }

            ctx.save();
            const glow = ctx.createRadialGradient(player.x, player.y, 3, player.x, player.y, 38);
            glow.addColorStop(0, 'rgba(80, 227, 255, 0.45)');
            glow.addColorStop(1, 'rgba(80, 227, 255, 0)');
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(player.x, player.y, 38, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = '#0b2f3a';
            ctx.strokeStyle = '#50e3ff';
            ctx.lineWidth = 2.5;
            ctx.shadowColor = '#50e3ff';
            ctx.shadowBlur = 18;
            ctx.beginPath();
            ctx.arc(player.x, player.y, PLAYER_R, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.shadowBlur = 0;

            ctx.fillStyle = '#e8fdff';
            ctx.beginPath();
            ctx.arc(player.x, player.y, 5, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = '#e8fdff';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(player.x + Math.cos(angle) * 8, player.y + Math.sin(angle) * 8);
            ctx.lineTo(player.x + Math.cos(angle) * 17, player.y + Math.sin(angle) * 17);
            ctx.stroke();

            if (this.dashCooldown > 0) {
                ctx.strokeStyle = 'rgba(200, 225, 255, 0.45)';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.arc(player.x, player.y, PLAYER_R + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (this.dashCooldown / DASH_COOLDOWN));
                ctx.stroke();
            }
            ctx.restore();
        }

        drawParticles(ctx) {
            for (const particle of this.particles) {
                const alpha = clamp(particle.life / particle.maxLife, 0, 1);
                ctx.save();
                ctx.globalAlpha = alpha;
                ctx.fillStyle = particle.color;
                ctx.beginPath();
                ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }
        }

        drawTexts(ctx) {
            for (const text of this.texts) {
                const alpha = clamp(text.life / text.maxLife, 0, 1);
                ctx.save();
                ctx.globalAlpha = alpha;
                ctx.fillStyle = text.color;
                ctx.font = '700 20px "Space Mono", monospace';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.shadowColor = text.color;
                ctx.shadowBlur = 10;
                ctx.fillText(text.text, text.x, text.y);
                ctx.restore();
            }
        }

        drawTag(ctx, text, x, y, color) {
            ctx.save();
            ctx.font = '700 13px "Space Mono", monospace';
            const width = ctx.measureText(text).width + 16;
            const height = 20;
            const left = clamp(x - width / 2, 4, W - width - 4);
            const top = clamp(y - height / 2, 4, H - height - 4);
            ctx.fillStyle = 'rgba(4, 9, 19, 0.86)';
            this.roundRect(ctx, left, top, width, height, 6);
            ctx.fill();
            ctx.strokeStyle = color;
            ctx.lineWidth = 1;
            this.roundRect(ctx, left, top, width, height, 6);
            ctx.stroke();
            ctx.fillStyle = color;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(text, left + width / 2, top + height / 2 + 0.5);
            ctx.restore();
        }

        roundRect(ctx, x, y, width, height, radius) {
            const r = Math.min(radius, width / 2, height / 2);
            ctx.beginPath();
            ctx.moveTo(x + r, y);
            ctx.lineTo(x + width - r, y);
            ctx.quadraticCurveTo(x + width, y, x + width, y + r);
            ctx.lineTo(x + width, y + height - r);
            ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
            ctx.lineTo(x + r, y + height);
            ctx.quadraticCurveTo(x, y + height, x, y + height - r);
            ctx.lineTo(x, y + r);
            ctx.quadraticCurveTo(x, y, x + r, y);
            ctx.closePath();
        }

        drawPhase(ctx) {
            if (this.phase === 'calibrate') {
                ctx.save();
                ctx.textAlign = 'center';
                ctx.fillStyle = 'rgba(125, 211, 252, 0.95)';
                ctx.font = '700 20px "Space Mono", monospace';
                ctx.fillText('CALIBRATING', W / 2, 38);
                ctx.fillStyle = 'rgba(205, 230, 255, 0.7)';
                ctx.font = '13px "Space Mono", monospace';
                ctx.fillText(
                    'Data cores ' + this.coresCollected + ' / ' + CORE_TARGET +
                    '   ·   ' + Math.max(0, this.calibrateLeft).toFixed(1) + 's',
                    W / 2, 60
                );
                if (!this.moving) {
                    ctx.fillStyle = 'rgba(255, 209, 102, 0.9)';
                    ctx.font = '700 13px "Space Mono", monospace';
                    ctx.fillText('MOVE to feed the AI movement samples', W / 2, H - 26);
                }
                ctx.restore();
            }

            if (this.phase === 'hunt' && this.huntAnnounce > 0) {
                const alpha = clamp(this.huntAnnounce / 2.2, 0, 1);
                ctx.save();
                ctx.globalAlpha = alpha;
                ctx.textAlign = 'center';
                ctx.fillStyle = '#ff4d6d';
                ctx.font = '800 34px "Space Mono", monospace';
                ctx.shadowColor = '#ff4d6d';
                ctx.shadowBlur = 18;
                ctx.fillText('HUNT!', W / 2, 64);
                ctx.restore();
            }
        }

        // ---------------------------------------------------------------- Cleanup

        destroy() {
            this.running = false;
            if (this.raf) cancelAnimationFrame(this.raf);
            this.recordBest();
            this.flushMeta();
            this.saveBrain(true);
            window.removeEventListener('keydown', this.onKeyDown);
            window.removeEventListener('keyup', this.onKeyUp);
            window.removeEventListener('blur', this.onBlur);
            window.removeEventListener('beforeunload', this.onBeforeUnload);
            this.canvas.removeEventListener('pointerdown', this.onPointerDown);
            this.canvas.removeEventListener('pointermove', this.onPointerMove);
            this.canvas.removeEventListener('pointerup', this.onPointerUp);
            this.canvas.removeEventListener('pointercancel', this.onPointerUp);
            this.canvas.removeEventListener('pointerleave', this.onPointerUp);
            this.canvas.removeEventListener('contextmenu', this.onContextMenu);
        }

        onBeforeUnload() {
            this.recordBest();
            this.flushMeta();
            this.saveBrain(true);
        }
    }

    window.MirrorChase = MirrorChase;
})();
