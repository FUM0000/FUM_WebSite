// Mind Reader
// A tiny Elman recurrent network watches the player's movement sequence and
// telegraphs where it expects the player to be next. The player has to stay
// unpredictable.
//
// The model is intentionally small (10 inputs, 16 hidden units, 5 actions) and
// is trained online in the browser with truncated BPTT. Predictions are made
// from the current sample, so every warning blast is a visible consequence of
// the player's own habits.
//
// Public API:
//   new MindReader(canvas, onHud)
//   .startRun() .resetAll() .emitHud() .destroy()
//
// Persistence:
//   MindReader_Brain_v1  (SimpleRNN weights)
//   MindReader_Meta_v1   (best time, lifetime samples, smoothed loss)

(function () {
    'use strict';

    const W = 960;
    const H = 600;
    const PLAYER_R = 13;
    const PLAYER_SPEED = 242;
    const MAX_HP = 3;

    const IN_SIZE = 10;
    const HIDDEN_SIZE = 16;
    const OUT_SIZE = 5;

    const SAMPLE_INTERVAL = 0.08;
    const WINDOW_SIZE = 40;
    const TRAIN_WINDOW = 24;
    const TRAIN_LR = 0.02;
    const TRAIN_CLIP = 5;

    const PREDICT_DELAY = 0.24;
    const RECENT_MAX = 40;

    const LEVEL_SECONDS = 15;
    const MAX_LEVEL = 8;

    const WARN_TIME = 0.45;
    const ATTACK_INTERVAL = 0.95;
    const INVULN_TIME = 1.0;
    const BLAST_BASE = 36;
    const PROJECT_MIN = 120;
    const PROJECT_MAX = 150;

    const BRAIN_KEY = 'MindReader_Brain_v1';
    const META_KEY = 'MindReader_Meta_v1';

    // Actions: 0 up, 1 down, 2 left, 3 right, 4 stay.
    const ACTION_VECTORS = [
        [0, -1],
        [0, 1],
        [-1, 0],
        [1, 0],
        [0, 0]
    ];
    const ACTION_NAMES = ['UP', 'DOWN', 'LEFT', 'RIGHT', 'STAY'];
    const ACTION_ARROWS = ['↑', '↓', '←', '→', '•'];

    function clamp(value, min, max) {
        return value < min ? min : value > max ? max : value;
    }

    function dist2(ax, ay, bx, by) {
        const dx = ax - bx;
        const dy = ay - by;
        return dx * dx + dy * dy;
    }

    class MindReader {
        constructor(canvas, onHud) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.onHud = onHud || null;

            this.dpr = Math.min(2, window.devicePixelRatio || 1);
            canvas.width = Math.round(W * this.dpr);
            canvas.height = Math.round(H * this.dpr);
            this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

            this.rnn = new NeuralCore.SimpleRNN(IN_SIZE, HIDDEN_SIZE, OUT_SIZE, { seed: 11 });
            this.meta = { bestTime: 0 };
            this.samples = 0;
            this.loss = 0;
            this.savedSamples = -1;
            this.lastSaveAt = -10000;
            this.loadBrain();
            this.loadMeta();

            this.keys = new Set();
            this.pointer = { active: false, x: W / 2, y: H / 2 };

            this.phase = 'idle';
            this.playTime = 0;
            this.time = 0;
            this.animTime = 0;
            this.hp = MAX_HP;
            this.level = 1;
            this.live = null;
            this.currentAction = 4;
            this.prevAction = 4;
            this.inputX = 0;
            this.inputY = 0;
            this.readRate = 0;
            this.predictionCount = 0;

            this.pairs = [];
            this.pendingPredictions = [];
            this.recent = [];
            this.readHistory = [];
            this.lossHistory = [];

            this.sampleTimer = SAMPLE_INTERVAL;
            this.trainingDue = 0;
            this.trainQueue = 0;
            this.trainingNow = false;
            this.trainFlash = 0;
            this.frameStart = 0;

            this.attackTimer = ATTACK_INTERVAL;
            this.telegraph = null;
            this.invuln = 0;
            this.hitFlash = 0;
            this.shake = 0;

            this.player = this.createPlayer(W / 2, H / 2);
            this.trail = [];
            this.particles = [];
            this.explosions = [];
            this.texts = [];

            this.hudTimer = 0;
            this.saveTimer = 4.5;
            this.finalTime = 0;
            this.message = 'Move to feed the network. The red telegraph is its guess.';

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
            return { x: x, y: y, vx: 0, vy: 0 };
        }

        // ---------------------------------------------------------------- Persistence

        loadBrain() {
            try {
                const raw = localStorage.getItem(BRAIN_KEY);
                if (!raw) return;
                const data = JSON.parse(raw);
                if (!this.validBrain(data)) return;
                this.rnn = NeuralCore.SimpleRNN.fromJSON(data);
            } catch (error) {
                this.rnn = new NeuralCore.SimpleRNN(IN_SIZE, HIDDEN_SIZE, OUT_SIZE, { seed: 11 });
            }
        }

        validBrain(data) {
            if (!data || typeof data !== 'object') return false;
            if (data.inSize !== IN_SIZE || data.hiddenSize !== HIDDEN_SIZE || data.outSize !== OUT_SIZE) return false;
            const expected = {
                Wx: HIDDEN_SIZE * IN_SIZE,
                Wh: HIDDEN_SIZE * HIDDEN_SIZE,
                Wy: OUT_SIZE * HIDDEN_SIZE,
                bh: HIDDEN_SIZE,
                by: OUT_SIZE
            };
            for (const key of Object.keys(expected)) {
                const values = data[key];
                if (!Array.isArray(values) || values.length !== expected[key]) return false;
                for (let i = 0; i < values.length; i++) {
                    if (!Number.isFinite(values[i])) return false;
                }
            }
            return true;
        }

        loadMeta() {
            try {
                const raw = localStorage.getItem(META_KEY);
                if (!raw) return;
                const data = JSON.parse(raw);
                if (!data || typeof data !== 'object') return;
                const bestTime = Number(data.bestTime);
                const samples = Number(data.samples);
                const loss = Number(data.loss);
                if (Number.isFinite(bestTime) && bestTime > 0) this.meta.bestTime = bestTime;
                if (Number.isFinite(samples) && samples > 0) this.samples = Math.floor(samples);
                if (Number.isFinite(loss) && loss >= 0) this.loss = loss;
                this.savedSamples = this.samples;
            } catch (error) {
                this.meta = { bestTime: 0 };
                this.samples = 0;
                this.loss = 0;
            }
        }

        saveState(force) {
            const now = performance.now();
            if (!force && now - this.lastSaveAt < 4500) return;
            if (!force && this.samples === this.savedSamples) return;
            this.lastSaveAt = now;
            this.savedSamples = this.samples;
            try {
                localStorage.setItem(BRAIN_KEY, JSON.stringify(this.rnn.toJSON()));
                localStorage.setItem(META_KEY, JSON.stringify({
                    v: 1,
                    bestTime: this.meta.bestTime,
                    samples: this.samples,
                    loss: this.loss
                }));
            } catch (error) {
                // Storage may be unavailable in private mode; the game still works.
            }
        }

        resetAll() {
            this.rnn = new NeuralCore.SimpleRNN(IN_SIZE, HIDDEN_SIZE, OUT_SIZE, { seed: 11 });
            this.meta = { bestTime: 0 };
            this.samples = 0;
            this.loss = 0;
            this.savedSamples = 0;
            this.lastSaveAt = -10000;
            this.recent = [];
            this.readHistory = [];
            this.lossHistory = [];
            this.pairs = [];
            this.pendingPredictions = [];
            this.predictionCount = 0;
            this.trainQueue = 0;
            this.trainingDue = 0;
            this.trainFlash = 0;
            this.live = null;
            this.telegraph = null;
            this.phase = 'idle';
            this.playTime = 0;
            this.finalTime = 0;
            this.hp = MAX_HP;
            this.level = 1;
            this.prevAction = 4;
            this.currentAction = 4;
            this.inputX = 0;
            this.inputY = 0;
            this.readRate = 0;
            this.player = this.createPlayer(W / 2, H / 2);
            this.trail = [];
            this.particles = [];
            this.explosions = [];
            this.texts = [];
            this.keys.clear();
            this.pointer.active = false;
            this.invuln = 0;
            this.hitFlash = 0;
            this.shake = 0;
            this.attackTimer = ATTACK_INTERVAL;
            this.sampleTimer = SAMPLE_INTERVAL;
            this.message = 'Brain and records cleared. A fresh network is ready.';
            try {
                localStorage.removeItem(BRAIN_KEY);
                localStorage.removeItem(META_KEY);
            } catch (error) {
                // Ignore storage errors.
            }
            this.emitHud();
        }

        // ---------------------------------------------------------------- Input

        onKeyDown(event) {
            const codes = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD'];
            if (codes.indexOf(event.code) !== -1 && this.phase === 'play') event.preventDefault();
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
            if (this.phase !== 'play') return;
            this.pointer.active = true;
            this.updatePointer(event);
            if (event.preventDefault) event.preventDefault();
        }

        onPointerMove(event) {
            if (!this.pointer.active) return;
            this.updatePointer(event);
            if (event.preventDefault) event.preventDefault();
        }

        onPointerUp() {
            this.pointer.active = false;
        }

        onContextMenu(event) {
            event.preventDefault();
        }

        // ---------------------------------------------------------------- Run lifecycle

        startRun() {
            this.phase = 'play';
            this.playTime = 0;
            this.finalTime = 0;
            this.hp = MAX_HP;
            this.level = 1;
            this.live = null;
            this.currentAction = 4;
            this.prevAction = 4;
            this.inputX = 0;
            this.inputY = 0;
            this.readRate = 0;
            this.predictionCount = 0;
            this.pairs = [];
            this.pendingPredictions = [];
            this.recent = [];
            this.sampleTimer = SAMPLE_INTERVAL;
            this.trainingDue = 0;
            this.trainQueue = 0;
            this.trainingNow = false;
            this.trainFlash = 0;
            this.attackTimer = ATTACK_INTERVAL;
            this.telegraph = null;
            this.invuln = 1.2;
            this.hitFlash = 0;
            this.shake = 0;
            this.player = this.createPlayer(W / 2, H / 2);
            this.trail = [];
            this.particles = [];
            this.explosions = [];
            this.texts = [];
            this.keys.clear();
            this.pointer.active = false;
            this.rnn.reset();
            this.message = 'Watch the red telegraph. Move somewhere it does not expect.';
            this.addText('READY', W / 2, H / 2 - 64, '#7dd3fc', 1.1);
            this.emitHud();
        }

        endRun() {
            if (this.phase !== 'play') return;
            this.phase = 'over';
            this.finalTime = this.playTime;
            this.telegraph = null;
            this.pendingPredictions = [];
            this.keys.clear();
            this.pointer.active = false;
            if (this.finalTime > this.meta.bestTime) this.meta.bestTime = this.finalTime;
            const readRate = this.computeReadRate();
            this.readRate = readRate;
            if (this.recent.length > 0) {
                this.message = 'It read ' + Math.round(readRate * 100) + '% of your matured moves. New best or new lesson?';
            } else {
                this.message = 'It never got a clean read before the blasts landed.';
            }
            this.addBurst(this.player.x, this.player.y, '#ff8095', 30, 240);
            this.addText('READ', this.player.x, this.player.y - 30, '#ff8095', 1.5);
            this.saveState(true);
            this.emitHud();
        }

        levelInfo() {
            return Math.min(MAX_LEVEL, 1 + Math.floor(this.playTime / LEVEL_SECONDS));
        }

        blastRadius() {
            return Math.min(52, BLAST_BASE + (this.level - 1) * 2);
        }

        attackInterval() {
            return Math.max(0.72, ATTACK_INTERVAL - (this.level - 1) * 0.03);
        }

        projectionDistance() {
            const value = PROJECT_MIN + (this.level - 1) * 4 + (this.blastRadius() - BLAST_BASE);
            return clamp(value, PROJECT_MIN, PROJECT_MAX);
        }

        // ---------------------------------------------------------------- Loop

        loop(timestamp) {
            if (!this.running) return;
            const now = timestamp / 1000;
            let dt = this.lastTimestamp ? now - this.lastTimestamp : 0;
            this.lastTimestamp = now;
            dt = clamp(dt, 0, 0.05);
            this.time += dt;
            this.animTime += dt;
            this.frameStart = performance.now();

            this.update(dt);
            this.render();

            this.raf = requestAnimationFrame(this.loop);
        }

        update(dt) {
            this.updateEffects(dt);

            if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt);
            if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 3);
            if (this.trainFlash > 0) this.trainFlash = Math.max(0, this.trainFlash - dt);

            if (this.phase === 'play') {
                this.playTime += dt;
                this.updatePlayer(dt);
                this.updateLevel();

                if (this.invuln > 0) this.invuln = Math.max(0, this.invuln - dt);

                this.updateAttack(dt);

                this.sampleTimer -= dt;
                if (this.sampleTimer <= 0) {
                    this.sampleTimer += SAMPLE_INTERVAL;
                    if (this.sampleTimer <= 0) this.sampleTimer = SAMPLE_INTERVAL;
                    this.sampleNow();
                }

                this.processTraining();
                this.drainPredictions();
            }

            this.saveTimer -= dt;
            if (this.saveTimer <= 0) {
                this.saveTimer = 4.5;
                this.saveState(false);
            }

            this.hudTimer -= dt;
            if (this.hudTimer <= 0) {
                this.hudTimer = 0.1;
                this.emitHud();
            }
        }

        updateLevel() {
            const next = this.levelInfo();
            if (next !== this.level) {
                this.level = next;
                this.message = 'AI level ' + next + '. Predictions sharpen and blasts grow.';
                this.addText('LEVEL ' + next, W / 2, 96, '#ffd166', 1.1);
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
                if (length > 7) {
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

            this.inputX = inputX;
            this.inputY = inputY;
            this.currentAction = this.deriveAction();

            const smoothing = Math.min(1, dt * 16);
            player.vx += (inputX * PLAYER_SPEED - player.vx) * smoothing;
            player.vy += (inputY * PLAYER_SPEED - player.vy) * smoothing;

            player.x += player.vx * dt;
            player.y += player.vy * dt;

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

            this.trail.push({ x: player.x, y: player.y, life: 1 });
            if (this.trail.length > 22) this.trail.shift();
        }

        deriveAction() {
            const ax = Math.abs(this.inputX);
            const ay = Math.abs(this.inputY);
            if (ax < 0.22 && ay < 0.22) return 4;
            if (ax >= ay) return this.inputX < 0 ? 2 : 3;
            return this.inputY < 0 ? 0 : 1;
        }

        // ---------------------------------------------------------------- RNN sampling

        buildFeatures() {
            const player = this.player;
            const prev = ACTION_VECTORS[this.prevAction];
            return [
                clamp(player.x / W, 0, 1),
                clamp(player.y / H, 0, 1),
                clamp(player.vx / 320, -1, 1),
                clamp(player.vy / 320, -1, 1),
                clamp(player.x / 300, 0, 1),
                clamp((W - player.x) / 300, 0, 1),
                clamp(player.y / 300, 0, 1),
                clamp((H - player.y) / 300, 0, 1),
                prev[0],
                prev[1]
            ];
        }

        sampleNow() {
            const features = this.buildFeatures();
            const action = this.deriveAction();
            const probs = this.rnn.predict(features);
            let top = 0;
            for (let i = 1; i < probs.length; i++) {
                if (probs[i] > probs[top]) top = i;
            }
            const confidence = probs[top];

            this.live = { probs: probs, top: top, confidence: confidence };
            this.pairs.push({ features: features, action: action });
            if (this.pairs.length > WINDOW_SIZE) this.pairs.shift();

            this.pendingPredictions.push({ top: top, at: this.time });
            this.prevAction = action;
            this.currentAction = action;
            this.samples += 1;
            this.predictionCount += 1;
            this.trainingDue += 1;

            if (this.trainingDue >= TRAIN_WINDOW) {
                this.trainingDue = 0;
                this.trainQueue = Math.min(3, this.trainQueue + 1);
            }

            this.drainPredictions();
        }

        processTraining() {
            if (this.trainQueue <= 0 || this.trainingNow) return;
            // Guard: if this frame already used its budget, defer the tiny update
            // by one frame. The network is small, but this keeps frames smooth.
            if (performance.now() - this.frameStart > 9) return;
            if (this.pairs.length < 3) {
                this.trainQueue = 0;
                return;
            }

            const window = this.pairs.slice(-TRAIN_WINDOW);
            const length = window.length;
            const inputs = [];
            const targets = [];
            for (let i = 0; i < length - 1; i++) {
                inputs.push(window[i].features);
                targets.push(window[i + 1].action);
            }
            if (inputs.length === 0) {
                this.trainQueue = 0;
                return;
            }

            this.trainingNow = true;
            try {
                const loss = this.rnn.trainSequence(inputs, targets, TRAIN_LR, TRAIN_CLIP);
                if (Number.isFinite(loss) && loss >= 0) {
                    this.loss = this.loss > 0 ? this.loss * 0.8 + loss * 0.2 : loss;
                    this.lossHistory.push(loss);
                    if (this.lossHistory.length > 60) this.lossHistory.shift();
                }
                this.trainQueue = Math.max(0, this.trainQueue - 1);
                this.trainFlash = 0.5;
            } catch (error) {
                this.trainQueue = 0;
            } finally {
                this.trainingNow = false;
            }
        }

        drainPredictions() {
            while (this.pendingPredictions.length > 0) {
                const prediction = this.pendingPredictions[0];
                if (this.time - prediction.at < PREDICT_DELAY) break;
                this.pendingPredictions.shift();
                const hit = prediction.top === this.currentAction ? 1 : 0;
                this.recent.push(hit);
                if (this.recent.length > RECENT_MAX) this.recent.shift();
                this.readHistory.push(this.computeReadRate());
                if (this.readHistory.length > 80) this.readHistory.shift();
            }
        }

        computeReadRate() {
            if (this.recent.length === 0) return 0;
            let hits = 0;
            for (let i = 0; i < this.recent.length; i++) hits += this.recent[i];
            return hits / this.recent.length;
        }

        // ---------------------------------------------------------------- Attacks

        updateAttack(dt) {
            if (this.telegraph) {
                this.telegraph.timer -= dt;
                if (this.telegraph.timer <= 0) this.detonate();
                return;
            }

            this.attackTimer -= dt;
            if (this.attackTimer > 0) return;

            const live = this.live;
            if (live && live.confidence >= 0.30) {
                this.castTelegraph(live.top, live.confidence);
                this.attackTimer = this.attackInterval();
            } else {
                this.attackTimer = 0.3;
            }
        }

        castTelegraph(action, confidence) {
            const player = this.player;
            const vector = ACTION_VECTORS[action];
            const distance = this.projectionDistance();
            const radius = this.blastRadius();
            let x = player.x + vector[0] * distance;
            let y = player.y + vector[1] * distance;
            x = clamp(x, radius, W - radius);
            y = clamp(y, radius, H - radius);

            this.telegraph = {
                x: x,
                y: y,
                originX: player.x,
                originY: player.y,
                radius: radius,
                timer: WARN_TIME,
                duration: WARN_TIME,
                action: action,
                confidence: confidence
            };
        }

        detonate() {
            const telegraph = this.telegraph;
            if (!telegraph) return;
            this.telegraph = null;

            this.explosions.push({ x: telegraph.x, y: telegraph.y, radius: telegraph.radius, life: 1 });
            this.addBurst(telegraph.x, telegraph.y, '#ff4d6d', 22, 220);
            this.shake = 0.35;

            const player = this.player;
            if (this.invuln <= 0 && dist2(player.x, player.y, telegraph.x, telegraph.y) <= telegraph.radius * telegraph.radius) {
                this.hp -= 1;
                this.invuln = INVULN_TIME;
                this.hitFlash = 0.35;
                this.addBurst(player.x, player.y, '#ff8095', 18, 200);
                this.addText('-1 HP', player.x, player.y - 26, '#ff8095', 1.0);
                if (this.hp <= 0) {
                    this.endRun();
                } else {
                    this.message = 'Blast landed. Change direction instead of repeating a habit.';
                }
            }
        }

        // ---------------------------------------------------------------- Effects

        addBurst(x, y, color, count, speed) {
            const power = speed || 170;
            for (let i = 0; i < count; i++) {
                const angle = Math.random() * Math.PI * 2;
                const velocity = power * (0.25 + Math.random() * 0.75);
                this.particles.push({
                    x: x,
                    y: y,
                    vx: Math.cos(angle) * velocity,
                    vy: Math.sin(angle) * velocity,
                    life: 0.45 + Math.random() * 0.5,
                    maxLife: 0.95,
                    size: 1.5 + Math.random() * 2.6,
                    color: color
                });
            }
        }

        addText(text, x, y, color, scale) {
            this.texts.push({
                text: text,
                x: x,
                y: y,
                color: color,
                scale: scale || 1,
                life: 1.15
            });
        }

        updateEffects(dt) {
            for (let i = this.trail.length - 1; i >= 0; i--) {
                const point = this.trail[i];
                point.life -= dt * 2.8;
                if (point.life <= 0) this.trail.splice(i, 1);
            }
            for (let i = this.particles.length - 1; i >= 0; i--) {
                const particle = this.particles[i];
                particle.x += particle.vx * dt;
                particle.y += particle.vy * dt;
                particle.vx *= 0.96;
                particle.vy *= 0.96;
                particle.life -= dt;
                if (particle.life <= 0) this.particles.splice(i, 1);
            }
            for (let i = this.explosions.length - 1; i >= 0; i--) {
                const explosion = this.explosions[i];
                explosion.life -= dt * 2.4;
                if (explosion.life <= 0) this.explosions.splice(i, 1);
            }
            for (let i = this.texts.length - 1; i >= 0; i--) {
                const text = this.texts[i];
                text.y -= 24 * dt;
                text.life -= dt * 0.95;
                if (text.life <= 0) this.texts.splice(i, 1);
            }
        }

        // ---------------------------------------------------------------- HUD

        emitHud() {
            if (!this.onHud) return;
            const readRate = this.computeReadRate();
            this.readRate = readRate;
            const live = this.live;
            const top = live ? live.top : 4;
            const confidence = live ? live.confidence : 0;

            this.onHud({
                phase: this.phase,
                time: this.phase === 'over' ? this.finalTime : this.playTime,
                hp: this.hp,
                readRate: readRate,
                predictions: this.predictionCount,
                confidence: confidence,
                samples: this.samples,
                loss: this.loss,
                level: this.level,
                bestTime: this.meta.bestTime,
                recent: this.recent.slice(-RECENT_MAX),
                message: this.message,
                training: this.trainQueue > 0 || this.trainingNow || this.trainFlash > 0,
                topAction: top,
                topArrow: ACTION_ARROWS[top],
                topName: ACTION_NAMES[top]
            });
        }

        // ---------------------------------------------------------------- Rendering

        render() {
            const ctx = this.ctx;
            ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
            ctx.clearRect(0, 0, W, H);

            if (this.shake > 0) {
                const amount = this.shake * 9;
                ctx.save();
                ctx.translate((Math.random() - 0.5) * amount, (Math.random() - 0.5) * amount);
                this.drawScene(ctx);
                ctx.restore();
            } else {
                this.drawScene(ctx);
            }
        }

        drawScene(ctx) {
            this.drawArena(ctx);

            if (this.phase === 'play') {
                this.drawTelegraph(ctx);
                this.drawTrail(ctx);
                this.drawPrediction(ctx);
                this.drawPlayer(ctx);
                this.drawEffects(ctx);
                this.drawTexts(ctx);
                this.drawBanner(ctx);
                this.drawSparkline(ctx);
            } else {
                this.drawTrail(ctx);
                this.drawPlayer(ctx);
                this.drawEffects(ctx);
                this.drawTexts(ctx);
                this.drawBanner(ctx);
            }

            this.drawHitFlash(ctx);
        }

        drawHitFlash(ctx) {
            if (this.hitFlash <= 0) return;
            const alpha = clamp(this.hitFlash / 0.35, 0, 1) * 0.24;
            const gradient = ctx.createRadialGradient(W / 2, H / 2, H * 0.2, W / 2, H / 2, H * 0.76);
            gradient.addColorStop(0, 'rgba(255, 64, 96, 0)');
            gradient.addColorStop(1, 'rgba(255, 64, 96, ' + alpha.toFixed(3) + ')');
            ctx.save();
            ctx.fillStyle = gradient;
            ctx.fillRect(0, 0, W, H);
            ctx.restore();
        }

        drawArena(ctx) {
            const background = ctx.createLinearGradient(0, 0, W, H);
            background.addColorStop(0, '#060d1a');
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

            // Centre cross so the empty arena still reads as a place.
            ctx.save();
            ctx.strokeStyle = 'rgba(80, 227, 255, 0.05)';
            ctx.beginPath();
            ctx.moveTo(W / 2, 0);
            ctx.lineTo(W / 2, H);
            ctx.moveTo(0, H / 2);
            ctx.lineTo(W, H / 2);
            ctx.stroke();
            ctx.restore();

            const scanY = (this.animTime * 38) % H;
            ctx.save();
            ctx.strokeStyle = 'rgba(90, 190, 255, 0.07)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, scanY);
            ctx.lineTo(W, scanY);
            ctx.stroke();
            ctx.restore();

            const vignette = ctx.createRadialGradient(W / 2, H / 2, H * 0.16, W / 2, H / 2, H * 0.8);
            vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
            vignette.addColorStop(1, 'rgba(0, 0, 0, 0.52)');
            ctx.fillStyle = vignette;
            ctx.fillRect(0, 0, W, H);
        }

        drawTrail(ctx) {
            if (this.trail.length < 2) return;
            ctx.save();
            for (let i = 0; i < this.trail.length; i++) {
                const point = this.trail[i];
                const alpha = clamp(point.life, 0, 1) * 0.34;
                ctx.fillStyle = 'rgba(80, 227, 255, ' + alpha.toFixed(3) + ')';
                ctx.beginPath();
                ctx.arc(point.x, point.y, PLAYER_R * (0.25 + point.life * 0.45), 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.restore();
        }

        drawPrediction(ctx) {
            if (this.phase !== 'play' || !this.live) return;
            const player = this.player;
            const confidence = this.live.confidence;
            const top = this.live.top;
            const vector = ACTION_VECTORS[top];
            const alpha = clamp(0.22 + confidence * 0.85, 0.22, 0.85);

            ctx.save();
            ctx.strokeStyle = 'rgba(80, 227, 255, ' + alpha.toFixed(3) + ')';
            ctx.fillStyle = 'rgba(80, 227, 255, ' + alpha.toFixed(3) + ')';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([6, 6]);

            if (top === 4) {
                const radius = 42 + confidence * 12;
                ctx.beginPath();
                ctx.arc(player.x, player.y, radius, 0, Math.PI * 2);
                ctx.stroke();
                ctx.setLineDash([]);
                ctx.font = '700 10px "Space Mono", monospace';
                ctx.textAlign = 'center';
                ctx.fillText('STAY?', player.x, player.y - radius - 8);
            } else {
                const length = 74 + confidence * 36;
                const ex = player.x + vector[0] * length;
                const ey = player.y + vector[1] * length;
                ctx.beginPath();
                ctx.moveTo(player.x + vector[0] * 18, player.y + vector[1] * 18);
                ctx.lineTo(ex, ey);
                ctx.stroke();
                ctx.setLineDash([]);

                // Reticle at the predicted point.
                ctx.beginPath();
                ctx.arc(ex, ey, 7, 0, Math.PI * 2);
                ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(ex - 12, ey);
                ctx.lineTo(ex + 12, ey);
                ctx.moveTo(ex, ey - 12);
                ctx.lineTo(ex, ey + 12);
                ctx.stroke();

                // Arrow head.
                const angle = Math.atan2(vector[1], vector[0]);
                ctx.beginPath();
                ctx.moveTo(ex, ey);
                ctx.lineTo(ex - Math.cos(angle - 0.42) * 12, ey - Math.sin(angle - 0.42) * 12);
                ctx.lineTo(ex - Math.cos(angle + 0.42) * 12, ey - Math.sin(angle + 0.42) * 12);
                ctx.closePath();
                ctx.fill();

                ctx.font = '700 10px "Space Mono", monospace';
                ctx.textAlign = 'center';
                ctx.fillText(ACTION_NAMES[top] + ' ' + Math.round(confidence * 100) + '%', ex, ey - 18);
            }
            ctx.restore();
        }

        drawTelegraph(ctx) {
            const telegraph = this.telegraph;
            if (!telegraph) return;
            const pulse = 0.5 + 0.5 * Math.sin(this.animTime * 22);
            const ratio = clamp(telegraph.timer / telegraph.duration, 0, 1);

            ctx.save();
            ctx.setLineDash([5, 7]);
            ctx.strokeStyle = 'rgba(255, 77, 109, ' + (0.28 + pulse * 0.18).toFixed(3) + ')';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(telegraph.originX, telegraph.originY);
            ctx.lineTo(telegraph.x, telegraph.y);
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.fillStyle = 'rgba(255, 64, 96, ' + (0.07 + pulse * 0.05).toFixed(3) + ')';
            ctx.beginPath();
            ctx.arc(telegraph.x, telegraph.y, telegraph.radius, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = 'rgba(255, 96, 120, ' + (0.55 + pulse * 0.35).toFixed(3) + ')';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(telegraph.x, telegraph.y, telegraph.radius, 0, Math.PI * 2);
            ctx.stroke();

            // Countdown ring races inward as the blast approaches.
            ctx.strokeStyle = 'rgba(255, 209, 102, 0.85)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(telegraph.x, telegraph.y, telegraph.radius + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
            ctx.stroke();

            ctx.font = '700 10px "Space Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillStyle = 'rgba(255, 180, 190, 0.92)';
            ctx.fillText('PREDICTED ' + Math.round(telegraph.confidence * 100) + '%', telegraph.x, telegraph.y - telegraph.radius - 12);
            ctx.restore();
        }

        drawPlayer(ctx) {
            const player = this.player;
            let alpha = 1;
            if (this.invuln > 0) {
                alpha = 0.45 + 0.55 * Math.abs(Math.sin(this.animTime * 24));
            }
            ctx.save();
            ctx.globalAlpha = alpha;

            const glow = ctx.createRadialGradient(player.x, player.y, 2, player.x, player.y, PLAYER_R * 2.6);
            glow.addColorStop(0, 'rgba(80, 227, 255, 0.42)');
            glow.addColorStop(1, 'rgba(80, 227, 255, 0)');
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(player.x, player.y, PLAYER_R * 2.6, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = '#0b2130';
            ctx.strokeStyle = '#8ef0ff';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(player.x, player.y, PLAYER_R, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = '#d6fbff';
            ctx.beginPath();
            ctx.arc(player.x, player.y, PLAYER_R * 0.42, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }

        drawEffects(ctx) {
            for (let i = 0; i < this.explosions.length; i++) {
                const explosion = this.explosions[i];
                const progress = 1 - explosion.life;
                const radius = explosion.radius * (0.55 + progress * 1.1);
                ctx.save();
                ctx.globalAlpha = clamp(explosion.life, 0, 1);
                ctx.strokeStyle = '#ff4d6d';
                ctx.lineWidth = 3;
                ctx.beginPath();
                ctx.arc(explosion.x, explosion.y, radius, 0, Math.PI * 2);
                ctx.stroke();
                ctx.globalAlpha = clamp(explosion.life, 0, 1) * 0.3;
                ctx.fillStyle = '#ff4d6d';
                ctx.beginPath();
                ctx.arc(explosion.x, explosion.y, radius, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }

            for (let i = 0; i < this.particles.length; i++) {
                const particle = this.particles[i];
                ctx.save();
                ctx.globalAlpha = clamp(particle.life / particle.maxLife, 0, 1);
                ctx.fillStyle = particle.color;
                ctx.beginPath();
                ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }
        }

        drawTexts(ctx) {
            ctx.save();
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            for (let i = 0; i < this.texts.length; i++) {
                const text = this.texts[i];
                ctx.globalAlpha = clamp(text.life, 0, 1);
                ctx.fillStyle = text.color;
                ctx.font = '800 ' + Math.round(18 * text.scale) + 'px "Space Mono", monospace';
                ctx.fillText(text.text, text.x, text.y);
            }
            ctx.restore();
        }

        drawHeart(ctx, x, y, size, filled) {
            ctx.save();
            ctx.translate(x, y);
            ctx.beginPath();
            ctx.moveTo(0, size * 0.28);
            ctx.bezierCurveTo(0, 0, -size * 0.5, 0, -size * 0.5, size * 0.32);
            ctx.bezierCurveTo(-size * 0.5, size * 0.62, 0, size * 0.82, 0, size);
            ctx.bezierCurveTo(0, size * 0.82, size * 0.5, size * 0.62, size * 0.5, size * 0.32);
            ctx.bezierCurveTo(size * 0.5, 0, 0, 0, 0, size * 0.28);
            if (filled) {
                ctx.fillStyle = '#ff5d7a';
                ctx.fill();
            } else {
                ctx.strokeStyle = 'rgba(255, 128, 149, 0.38)';
                ctx.lineWidth = 1.5;
                ctx.stroke();
            }
            ctx.restore();
        }

        drawBanner(ctx) {
            const total = Math.max(1, MAX_HP);
            for (let i = 0; i < total; i++) {
                this.drawHeart(ctx, 32 + i * 24, 18, 18, i < this.hp);
            }

            ctx.save();
            ctx.font = '700 10px "Space Mono", monospace';
            ctx.textAlign = 'left';
            ctx.fillStyle = 'rgba(160, 205, 235, 0.55)';
            ctx.fillText('LV.' + this.level + ' / ' + MAX_LEVEL, 104, 25);

            if (this.phase === 'play') {
                const rate = Math.round(this.readRate * 100);
                ctx.textAlign = 'center';
                ctx.fillStyle = 'rgba(160, 205, 235, 0.6)';
                ctx.fillText('SURVIVE', W / 2, 21);
                ctx.fillStyle = '#f8fbff';
                ctx.font = '800 20px "Space Mono", monospace';
                ctx.fillText(this.playTime.toFixed(1) + 's', W / 2, 42);

                ctx.textAlign = 'right';
                ctx.font = '700 10px "Space Mono", monospace';
                ctx.fillStyle = 'rgba(160, 205, 235, 0.6)';
                ctx.fillText('READ RATE', W - 24, 21);
                ctx.fillStyle = rate >= 55 ? '#ff8095' : rate >= 30 ? '#ffd166' : '#6ee7a8';
                ctx.font = '800 20px "Space Mono", monospace';
                ctx.fillText(this.recent.length ? rate + '%' : '--', W - 24, 42);

                const width = 84;
                ctx.fillStyle = 'rgba(120, 140, 160, 0.22)';
                this.roundRect(ctx, W - 24 - width, 50, width, 4, 2);
                ctx.fill();
                if (this.recent.length) {
                    ctx.fillStyle = rate >= 55 ? '#ff8095' : rate >= 30 ? '#ffd166' : '#6ee7a8';
                    this.roundRect(ctx, W - 24 - width, 50, width * this.readRate, 4, 2);
                    ctx.fill();
                }
            }
            ctx.restore();
        }

        drawSparkline(ctx) {
            const width = 176;
            const height = 66;
            const x = W - width - 18;
            const y = H - height - 16;

            ctx.save();
            ctx.fillStyle = 'rgba(4, 9, 19, 0.55)';
            this.roundRect(ctx, x, y, width, height, 8);
            ctx.fill();
            ctx.strokeStyle = 'rgba(120, 180, 255, 0.16)';
            ctx.lineWidth = 1;
            this.roundRect(ctx, x, y, width, height, 8);
            ctx.stroke();

            ctx.font = '700 8px "Space Mono", monospace';
            ctx.fillStyle = 'rgba(160, 205, 235, 0.55)';
            ctx.textAlign = 'left';
            ctx.fillText('RNN TELEMETRY', x + 9, y + 12);

            this.drawSparkGraph(
                ctx,
                x + 9,
                y + 20,
                72,
                34,
                this.lossHistory,
                '#50e3ff',
                'LOSS'
            );
            this.drawSparkGraph(
                ctx,
                x + 95,
                y + 20,
                72,
                34,
                this.readHistory,
                '#6ee7a8',
                'READ'
            );
            ctx.restore();
        }

        drawSparkGraph(ctx, x, y, width, height, values, color, label) {
            ctx.save();
            ctx.strokeStyle = 'rgba(120, 180, 255, 0.12)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x, y + height);
            ctx.lineTo(x + width, y + height);
            ctx.stroke();

            ctx.font = '700 7px "Space Mono", monospace';
            ctx.fillStyle = 'rgba(160, 205, 235, 0.5)';
            ctx.textAlign = 'left';
            ctx.fillText(label, x, y + height + 8);

            if (values.length >= 2) {
                let min = values[0];
                let max = values[0];
                for (let i = 1; i < values.length; i++) {
                    if (values[i] < min) min = values[i];
                    if (values[i] > max) max = values[i];
                }
                if (max - min < 1e-6) max = min + 1e-6;
                const recent = values.slice(-40);
                ctx.strokeStyle = color;
                ctx.lineWidth = 1.4;
                ctx.beginPath();
                for (let i = 0; i < recent.length; i++) {
                    const px = x + (i / Math.max(1, recent.length - 1)) * width;
                    const norm = (recent[i] - min) / (max - min);
                    const py = y + height - norm * height;
                    if (i === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                }
                ctx.stroke();
            }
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

        // ---------------------------------------------------------------- Cleanup

        destroy() {
            this.running = false;
            if (this.raf) cancelAnimationFrame(this.raf);
            this.saveState(true);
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
            this.saveState(true);
        }
    }

    window.MindReader = MindReader;
})();
