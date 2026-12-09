// Doppelganger
// An adaptive rival AI: the player and the rival race for a shared pool of
// orbs. The rival learns a small online model of which orb the player is
// likely to choose, predicts the player's movement, and uses level-k
// reasoning to deny the player's best orbs while deferring its own safe ones.
//
// Core ideas shown to the player:
//   - online learning from demonstrated choices (softmax preference model)
//   - movement prediction from position, velocity and target inference
//   - level-k / opponent modelling (reading the counter-play)
//   - resource denial (taking the orb the player could take)

(function () {
    'use strict';

    const W = 960;
    const H = 600;
    const RADIUS = 14;
    const SPEED = 238;
    const ORB_COUNT = 5;
    const ORB_POOL = 44;
    const DUEL_TIME = 30;
    const MAX_LEVEL = 12;

    const SAVE_KEY = 'Doppelganger_Rival_v2';
    const LEGACY_BRAIN_KEY = 'Doppelganger_Brain_v1';
    const LEGACY_SCORE_KEY = 'Doppelganger_BestScore_v1';

    // Prior preference weights. [bias, closeness, velocity alignment,
    // distance from the player's forward point, sideways distance]
    const PRIOR_W = [0, 2.0, 1.3, 1.1, 0.7];

    const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
    const lerp = (a, b, t) => a + (b - a) * t;
    const rand = (min, max) => min + Math.random() * (max - min);
    const dist2 = (ax, ay, bx, by) => {
        const dx = ax - bx;
        const dy = ay - by;
        return dx * dx + dy * dy;
    };
    const dist = (ax, ay, bx, by) => Math.sqrt(dist2(ax, ay, bx, by));
    const sigmoid = (x) => 1 / (1 + Math.exp(-x));

    function softmax(scores, temperature) {
        let max = -Infinity;
        for (let i = 0; i < scores.length; i++) if (scores[i] > max) max = scores[i];
        let total = 0;
        const out = new Array(scores.length);
        for (let i = 0; i < scores.length; i++) {
            const v = Math.exp((scores[i] - max) * temperature);
            out[i] = v;
            total += v;
        }
        if (total <= 0) {
            for (let i = 0; i < out.length; i++) out[i] = 1 / out.length;
            return out;
        }
        for (let i = 0; i < out.length; i++) out[i] /= total;
        return out;
    }

    function argmax(values) {
        if (!values || !values.length) return -1;
        let best = 0;
        for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
        return best;
    }

    function levelT(level) {
        return clamp((level - 1) / (MAX_LEVEL - 1), 0, 1);
    }

    function aiSpeedFor(level) {
        return SPEED * (0.84 + 0.16 * levelT(level));
    }

    function tacticForLevel(level) {
        if (level <= 1) return 'Greedy: races for the nearest orb.';
        if (level === 2) return 'Observes: learns which orbs you prefer.';
        if (level === 3) return 'Contests: predicts your target and challenges it.';
        if (level === 4) return 'Intercepts: uses your velocity to cut you off.';
        if (level === 5) return 'Denies: prioritises orbs you could reach.';
        if (level === 6) return 'Defers: saves its safe orbs to block yours.';
        if (level === 7) return 'Anticipates: expects you to switch targets.';
        if (level === 8) return 'Reads you: models your reaction to its raids.';
        if (level === 9) return 'Reads your read: counters your counter-play.';
        if (level === 10) return 'Chains: links denials into sustained pressure.';
        if (level === 11) return 'Adapts: rewrites its model of you every round.';
        return 'Mirror master: deep look-ahead and full denial priority.';
    }

    class Doppelganger {
        constructor(canvas, onHud) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.onHud = onHud || function () { };
            this.canvas.width = W;
            this.canvas.height = H;

            this.keys = new Set();
            this.pointer = { active: false, x: 0, y: 0 };
            this.phase = 'idle';
            this.animTime = 0;
            this.lastTimestamp = 0;
            this.hudTimer = 0;

            this.level = 1;
            this.wins = 0;
            this.losses = 0;
            this.draws = 0;
            this.bestMargin = 0;
            this.model = {
                w: PRIOR_W.slice(),
                samples: 0,
                predHits: 0,
                predTotal: 0
            };
            this.loaded = false;
            this.levelUp = false;
            this.result = '';

            this.player = this.makeEntity(W * 0.28, H * 0.55);
            this.rival = this.makeEntity(W * 0.72, H * 0.45);
            this.ai = {
                target: -1,
                predicted: -1,
                decisionTimer: 0,
                aimX: 0,
                aimY: 0,
                seed: rand(0, 1000)
            };
            this.orbs = [];
            this.orbPool = 0;
            this.history = [];
            this.historyTimer = 0;
            this.effects = [];

            this.youScore = 0;
            this.rivalScore = 0;
            this.duelTime = 0;
            this.duelLeft = 0;
            this.message = 'Teach the rival by moving. It will learn to cut you off.';

            this.running = true;
            this.bindEvents();
            this.load();
            this.resetArena();
            this.message = this.loaded
                ? 'The rival remembers your previous matches. It levels up after every duel.'
                : 'Teach the rival by moving. It learns which orbs you want.';
            this.emitHud();
            this.raf = requestAnimationFrame((t) => this.loop(t));
        }

        // ------------------------------------------------------------- Setup

        makeEntity(x, y) {
            return { x: x, y: y, vx: 0, vy: 0 };
        }

        resetArena() {
            this.player = this.makeEntity(W * 0.28, H * 0.55);
            this.rival = this.makeEntity(W * 0.72, H * 0.45);
            this.ai.target = -1;
            this.ai.predicted = -1;
            this.ai.decisionTimer = 0;
            this.ai.aimX = 0;
            this.ai.aimY = 0;
            this.orbs = [];
            this.orbPool = ORB_POOL - ORB_COUNT;
            this.history = [];
            this.historyTimer = 0;
            this.effects = [];
            for (let i = 0; i < ORB_COUNT; i++) this.spawnOrb();
        }

        spawnOrb() {
            const entities = [this.player, this.rival];
            for (let tries = 0; tries < 120; tries++) {
                const x = rand(70, W - 70);
                const y = rand(70, H - 70);
                let ok = true;
                for (const entity of entities) {
                    if (dist2(x, y, entity.x, entity.y) < 115 * 115) {
                        ok = false;
                        break;
                    }
                }
                if (ok) {
                    for (const orb of this.orbs) {
                        if (dist2(x, y, orb.x, orb.y) < 80 * 80) {
                            ok = false;
                            break;
                        }
                    }
                }
                if (!ok) continue;
                this.orbs.push({ x: x, y: y, phase: Math.random() * Math.PI * 2 });
                return true;
            }
            this.orbs.push({
                x: rand(70, W - 70),
                y: rand(70, H - 70),
                phase: Math.random() * Math.PI * 2
            });
            return true;
        }

        // ------------------------------------------------------------ Persist

        load() {
            try {
                const raw = localStorage.getItem(SAVE_KEY);
                if (raw) {
                    const data = JSON.parse(raw);
                    const level = clamp(Math.round(Number(data.level) || 1), 1, MAX_LEVEL);
                    let w = PRIOR_W.slice();
                    if (Array.isArray(data.w) && data.w.length === PRIOR_W.length) {
                        const candidate = data.w.map(Number);
                        if (candidate.every(Number.isFinite)) w = candidate;
                    }
                    this.level = level;
                    this.wins = Math.max(0, Math.floor(Number(data.wins) || 0));
                    this.losses = Math.max(0, Math.floor(Number(data.losses) || 0));
                    this.draws = Math.max(0, Math.floor(Number(data.draws) || 0));
                    this.bestMargin = Number(data.bestMargin) || 0;
                    this.model = {
                        w: w,
                        samples: Math.max(0, Math.floor(Number(data.samples) || 0)),
                        predHits: Math.max(0, Math.floor(Number(data.predHits) || 0)),
                        predTotal: Math.max(0, Math.floor(Number(data.predTotal) || 0))
                    };
                    this.loaded = true;
                }
            } catch (error) {
                console.warn('Doppelganger: could not load rival', error);
            }
        }

        save() {
            try {
                localStorage.setItem(SAVE_KEY, JSON.stringify({
                    level: this.level,
                    wins: this.wins,
                    losses: this.losses,
                    draws: this.draws,
                    bestMargin: this.bestMargin,
                    w: this.model.w,
                    samples: this.model.samples,
                    predHits: this.model.predHits,
                    predTotal: this.model.predTotal
                }));
            } catch (error) {
                console.warn('Doppelganger: could not save', error);
            }
        }

        resetAll() {
            try {
                localStorage.removeItem(SAVE_KEY);
                localStorage.removeItem(LEGACY_BRAIN_KEY);
                localStorage.removeItem(LEGACY_SCORE_KEY);
            } catch (error) { /* ignore */ }
            this.level = 1;
            this.wins = 0;
            this.losses = 0;
            this.draws = 0;
            this.bestMargin = 0;
            this.model = {
                w: PRIOR_W.slice(),
                samples: 0,
                predHits: 0,
                predTotal: 0
            };
            this.loaded = false;
            this.levelUp = false;
            this.result = '';
            this.phase = 'idle';
            this.duelTime = 0;
            this.duelLeft = 0;
            this.youScore = 0;
            this.rivalScore = 0;
            this.message = 'Rival erased. It returns to Level 1 and must learn you again.';
            this.resetArena();
            this.emitHud();
        }

        // ------------------------------------------------------------ Events

        bindEvents() {
            this.onKeyDown = (e) => {
                if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
                if (/^(Arrow|Key[WASD]|Space)$/.test(e.code)) e.preventDefault();
                this.keys.add(e.code);
            };
            this.onKeyUp = (e) => this.keys.delete(e.code);
            this.onPointerDown = (e) => {
                this.pointer.active = true;
                this.updatePointer(e);
                this.canvas.setPointerCapture && this.canvas.setPointerCapture(e.pointerId);
            };
            this.onPointerMove = (e) => {
                if (this.pointer.active) this.updatePointer(e);
            };
            this.onPointerUp = () => { this.pointer.active = false; };
            window.addEventListener('keydown', this.onKeyDown);
            window.addEventListener('keyup', this.onKeyUp);
            this.canvas.addEventListener('pointerdown', this.onPointerDown);
            this.canvas.addEventListener('pointermove', this.onPointerMove);
            this.canvas.addEventListener('pointerup', this.onPointerUp);
            this.canvas.addEventListener('pointercancel', this.onPointerUp);
        }

        updatePointer(e) {
            const rect = this.canvas.getBoundingClientRect();
            this.pointer.x = (e.clientX - rect.left) / rect.width * W;
            this.pointer.y = (e.clientY - rect.top) / rect.height * H;
        }

        destroy() {
            this.running = false;
            cancelAnimationFrame(this.raf);
            window.removeEventListener('keydown', this.onKeyDown);
            window.removeEventListener('keyup', this.onKeyUp);
            this.canvas.removeEventListener('pointerdown', this.onPointerDown);
            this.canvas.removeEventListener('pointermove', this.onPointerMove);
            this.canvas.removeEventListener('pointerup', this.onPointerUp);
            this.canvas.removeEventListener('pointercancel', this.onPointerUp);
            if (this.model.samples > 0) this.save();
        }

        // --------------------------------------------------------------- API

        startDuel() {
            this.resetArena();
            this.youScore = 0;
            this.rivalScore = 0;
            this.duelTime = 0;
            this.duelLeft = DUEL_TIME;
            this.phase = 'duel';
            this.result = '';
            this.levelUp = false;
            this.message = 'Collect more orbs than the rival. The orb pool is shared.';
            this.pushHistory();
            this.emitHud();
        }

        finishDuel() {
            if (this.phase !== 'duel') return;
            this.phase = 'over';
            this.duelLeft = Math.max(0, DUEL_TIME - this.duelTime);
            const margin = this.youScore - this.rivalScore;
            if (margin > this.bestMargin) this.bestMargin = margin;
            if (margin > 0) {
                this.wins += 1;
                this.result = 'win';
            } else if (margin < 0) {
                this.losses += 1;
                this.result = 'lose';
            } else {
                this.draws += 1;
                this.result = 'draw';
            }
            this.levelUp = this.level < MAX_LEVEL;
            if (this.levelUp) this.level += 1;
            if (this.levelUp) {
                this.message = 'The rival studied this match and reached Lv ' + this.level + '. ' + tacticForLevel(this.level);
            } else {
                this.message = 'The rival is at maximum level. Set a new best margin.';
            }
            this.save();
            this.emitHud();
        }

        // ------------------------------------------------------------- Input

        playerInput() {
            let ix = 0;
            let iy = 0;
            if (this.pointer.active) {
                const dx = this.pointer.x - this.player.x;
                const dy = this.pointer.y - this.player.y;
                const l = Math.hypot(dx, dy);
                if (l > 6) {
                    ix = dx / l;
                    iy = dy / l;
                }
            } else {
                if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) ix -= 1;
                if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) ix += 1;
                if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) iy -= 1;
                if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) iy += 1;
                const l = Math.hypot(ix, iy);
                if (l > 0) {
                    ix /= l;
                    iy /= l;
                }
            }
            return { x: ix, y: iy };
        }

        // ------------------------------------------------------- Prediction

        orbFeatures(state, orb) {
            const dx = orb.x - state.x;
            const dy = orb.y - state.y;
            const d = Math.hypot(dx, dy) || 1;
            const speed = Math.hypot(state.vx, state.vy);
            const align = speed > 12 ? (state.vx * dx + state.vy * dy) / (speed * d) : 0;
            const fx = state.x + state.vx * 0.45;
            const fy = state.y + state.vy * 0.45;
            const forwardDist = Math.hypot(orb.x - fx, orb.y - fy);
            const lateral = Math.abs(state.vx * dy - state.vy * dx) / (Math.max(1, speed) * 800);
            return [1, -d / 800, align, -forwardDist / 800, -lateral];
        }

        modelProbs(state, orbs, avoid, readStrength, level) {
            const temperature = 2.4 + 0.14 * level;
            const scores = orbs.map((orb, i) => {
                const features = this.orbFeatures(state, orb);
                let score = 0;
                for (let k = 0; k < features.length; k++) {
                    score += this.model.w[k] * features[k];
                }
                if (avoid) score -= avoid[i] * readStrength;
                return score;
            });
            return softmax(scores, temperature);
        }

        trainPreference(snapshot, targetIndex) {
            if (targetIndex < 0 || targetIndex >= snapshot.orbs.length) return;
            const features = snapshot.orbs.map((orb) => this.orbFeatures(snapshot, orb));
            const raw = features.map((phi) => {
                let score = 0;
                for (let k = 0; k < phi.length; k++) score += this.model.w[k] * phi[k];
                return score;
            });
            const probs = softmax(raw, 2.4);
            const lr = 0.12;
            for (let k = 0; k < this.model.w.length; k++) {
                let expected = 0;
                for (let i = 0; i < features.length; i++) expected += probs[i] * features[i][k];
                let w = this.model.w[k] + lr * (features[targetIndex][k] - expected);
                // Pull gently back towards the prior so one odd match cannot
                // permanently distort the model.
                w = w * (1 - 0.004) + PRIOR_W[k] * 0.004;
                this.model.w[k] = clamp(w, -8, 8);
            }
            this.model.samples += 1;
        }

        pushHistory() {
            const state = {
                x: this.player.x,
                y: this.player.y,
                vx: this.player.vx,
                vy: this.player.vy
            };
            const probs = this.modelProbs(state, this.orbs, null, 0, this.level);
            const predicted = argmax(probs);
            this.history.push({
                t: this.duelTime,
                x: state.x,
                y: state.y,
                vx: state.vx,
                vy: state.vy,
                orbs: this.orbs.map((orb) => ({ x: orb.x, y: orb.y })),
                pred: predicted >= 0 && this.orbs[predicted]
                    ? { x: this.orbs[predicted].x, y: this.orbs[predicted].y }
                    : null
            });
            if (this.history.length > 30) this.history.shift();
        }

        learnFromCollection(collected) {
            if (!this.history.length) return;
            const cutoff = this.duelTime - 0.45;
            let snapshot = this.history[0];
            for (let i = 0; i < this.history.length; i++) {
                if (this.history[i].t >= cutoff) {
                    snapshot = this.history[i];
                    break;
                }
            }
            if (snapshot.pred) {
                this.model.predTotal += 1;
                if (dist2(snapshot.pred.x, snapshot.pred.y, collected.x, collected.y) < 70 * 70) {
                    this.model.predHits += 1;
                }
            }
            let targetIndex = -1;
            let best = Infinity;
            for (let i = 0; i < snapshot.orbs.length; i++) {
                const d = dist2(snapshot.orbs[i].x, snapshot.orbs[i].y, collected.x, collected.y);
                if (d < best) {
                    best = d;
                    targetIndex = i;
                }
            }
            if (targetIndex >= 0 && best < 70 * 70) {
                this.trainPreference(snapshot, targetIndex);
            }
        }

        // ------------------------------------------------------------ Rival

        timeToReach(entity, orb, speed) {
            const dx = orb.x - entity.x;
            const dy = orb.y - entity.y;
            const d = Math.hypot(dx, dy);
            if (d < 1) return 0;
            const dirX = dx / d;
            const dirY = dy / d;
            const v = Math.hypot(entity.vx, entity.vy);
            let turnPenalty = 0;
            let closing = 0;
            if (v > 20) {
                const dot = clamp((entity.vx * dirX + entity.vy * dirY) / v, -1, 1);
                turnPenalty = (1 - dot) * 0.09;
                closing = Math.max(0, entity.vx * dirX + entity.vy * dirY);
            }
            const effective = Math.max(speed * 0.7, speed + closing * 0.35);
            return d / effective + turnPenalty;
        }

        chooseTarget(level) {
            if (!this.orbs.length) return -1;
            const t = levelT(level);
            const speed = aiSpeedFor(level);
            const playerState = {
                x: this.player.x,
                y: this.player.y,
                vx: this.player.vx,
                vy: this.player.vy
            };
            const rivalState = {
                x: this.rival.x,
                y: this.rival.y,
                vx: this.rival.vx,
                vy: this.rival.vy
            };
            const readStrength = clamp((level - 3) / 8, 0, 1) * 1.8;
            const lookahead = level >= 9 ? 2 : level >= 5 ? 1 : 0;
            const deferW = clamp((level - 5) / 7, 0, 1);
            let probs = this.modelProbs(playerState, this.orbs, null, 0, level);
            let bestIndex = -1;

            for (let iter = 0; iter <= lookahead; iter++) {
                const evals = this.orbs.map((orb, i) => {
                    const tAI = this.timeToReach(rivalState, orb, speed);
                    const tPlayer = this.timeToReach(playerState, orb, SPEED);
                    const win = sigmoid((tPlayer - tAI) / 0.08);
                    const p = probs[i];
                    const urgency = 1 / (0.30 + tAI);
                    const ownW = 1 - 0.45 * deferW;
                    const denyW = 0.25 + 2.2 * deferW;
                    const own = 1 - p * (1 - win);
                    const deny = p * Math.max(0, win - 0.5) * 2;
                    return {
                        i: i,
                        win: win,
                        p: p,
                        score: urgency * (ownW * own + denyW * deny)
                    };
                });

                let maxThreat = 0;
                for (const e of evals) maxThreat = Math.max(maxThreat, e.p * e.win);
                if (deferW > 0 && maxThreat > 0.16) {
                    for (const e of evals) {
                        if (e.p < 0.16) e.score *= 1 - 0.55 * deferW;
                    }
                }
                // Mild hysteresis keeps the rival from twitching between orbs
                // with almost identical value.
                for (const e of evals) {
                    if (e.i === this.ai.target) e.score *= 1 + 0.06 * (1 - t);
                }

                let bestScore = -Infinity;
                for (const e of evals) {
                    if (e.score > bestScore) {
                        bestScore = e.score;
                        bestIndex = e.i;
                    }
                }

                if (iter < lookahead) {
                    // The player is assumed to abandon orbs the rival can win.
                    // Recomputing the choice lets the rival steal the orb the
                    // player would switch to.
                    const avoid = evals.map((e) => e.win);
                    probs = this.modelProbs(playerState, this.orbs, avoid, readStrength, level);
                }
            }
            return bestIndex;
        }

        updateRivalDecision(dt) {
            this.ai.decisionTimer -= dt;
            const invalid = this.ai.target < 0 || this.ai.target >= this.orbs.length;
            if (this.ai.decisionTimer > 0 && !invalid) return;

            const t = levelT(this.level);
            this.ai.decisionTimer = 0.28 - 0.20 * t;
            const playerState = {
                x: this.player.x,
                y: this.player.y,
                vx: this.player.vx,
                vy: this.player.vy
            };
            const probs = this.modelProbs(playerState, this.orbs, null, 0, this.level);
            this.ai.predicted = argmax(probs);
            this.ai.target = this.chooseTarget(this.level);
            const error = (1 - t) * 12;
            this.ai.aimX = rand(-error, error);
            this.ai.aimY = rand(-error, error);
        }

        rivalInput(dt) {
            this.updateRivalDecision(dt);
            const index = this.ai.target;
            if (index < 0 || index >= this.orbs.length) return { x: 0, y: 0 };
            const orb = this.orbs[index];
            const dx = orb.x + this.ai.aimX - this.rival.x;
            const dy = orb.y + this.ai.aimY - this.rival.y;
            const length = Math.hypot(dx, dy) || 1;
            let ix = dx / length;
            let iy = dy / length;
            const noise = (1 - levelT(this.level)) * 0.30;
            ix += Math.sin(this.ai.seed * 3.1 + this.animTime * 1.7) * noise;
            iy += Math.cos(this.ai.seed * 2.3 + this.animTime * 2.1) * noise;
            const norm = Math.hypot(ix, iy) || 1;
            return { x: ix / norm, y: iy / norm };
        }

        // ------------------------------------------------------------ Update

        loop(timestamp) {
            if (!this.running) return;
            const now = timestamp / 1000;
            let dt = this.lastTimestamp ? now - this.lastTimestamp : 0;
            this.lastTimestamp = now;
            dt = clamp(dt, 0, 0.05);
            this.animTime += dt;
            this.update(dt);
            this.render();
            this.raf = requestAnimationFrame((t) => this.loop(t));
        }

        update(dt) {
            if (this.phase === 'duel') this.updateDuel(dt);

            this.hudTimer -= dt;
            if (this.hudTimer <= 0) {
                this.hudTimer = 0.1;
                this.emitHud();
            }
        }

        moveEntity(entity, input, dt, speed) {
            entity.vx = lerp(entity.vx, input.x * speed, Math.min(1, dt * 15));
            entity.vy = lerp(entity.vy, input.y * speed, Math.min(1, dt * 15));
            entity.x = clamp(entity.x + entity.vx * dt, RADIUS, W - RADIUS);
            entity.y = clamp(entity.y + entity.vy * dt, RADIUS, H - RADIUS);
        }

        collectOrbs(entity, who) {
            for (let i = this.orbs.length - 1; i >= 0; i--) {
                const orb = this.orbs[i];
                if (dist2(orb.x, orb.y, entity.x, entity.y) < (RADIUS + 11) * (RADIUS + 11)) {
                    this.orbs.splice(i, 1);
                    if (who === 'you') {
                        this.youScore += 1;
                        this.learnFromCollection(orb);
                    } else {
                        this.rivalScore += 1;
                    }
                    this.effects.push({
                        x: orb.x,
                        y: orb.y,
                        age: 0,
                        life: 0.45,
                        color: who === 'you' ? '80,227,255' : '244,114,182'
                    });
                    if (this.orbPool > 0) {
                        this.spawnOrb();
                        this.orbPool -= 1;
                    }
                    this.ai.target = -1;
                    this.ai.predicted = -1;
                    this.ai.decisionTimer = Math.min(this.ai.decisionTimer, 0.02);
                }
            }
        }

        updateDuel(dt) {
            this.duelTime += dt;
            this.duelLeft = Math.max(0, DUEL_TIME - this.duelTime);

            this.historyTimer += dt;
            if (this.historyTimer >= 0.05) {
                this.historyTimer -= 0.05;
                this.pushHistory();
            }

            const input = this.playerInput();
            this.moveEntity(this.player, input, dt, SPEED);
            this.collectOrbs(this.player, 'you');

            const rivalInput = this.rivalInput(dt);
            this.moveEntity(this.rival, rivalInput, dt, aiSpeedFor(this.level));
            this.collectOrbs(this.rival, 'rival');

            for (let i = this.effects.length - 1; i >= 0; i--) {
                this.effects[i].age += dt;
                if (this.effects[i].age >= this.effects[i].life) this.effects.splice(i, 1);
            }

            if (this.duelTime >= DUEL_TIME || (this.orbs.length === 0 && this.orbPool === 0)) {
                this.finishDuel();
            }
        }

        // ------------------------------------------------------------ Render

        render() {
            const ctx = this.ctx;
            const grad = ctx.createRadialGradient(W * 0.5, H * 0.42, 60, W * 0.5, H * 0.5, W * 0.72);
            grad.addColorStop(0, '#101a33');
            grad.addColorStop(1, '#040812');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, W, H);

            ctx.strokeStyle = 'rgba(90, 150, 230, 0.10)';
            for (let x = 0; x <= W; x += 60) {
                ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
            }
            for (let y = 0; y <= H; y += 60) {
                ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
            }

            if (this.phase === 'duel') this.drawPrediction(ctx);

            for (const orb of this.orbs) {
                const pulse = 1 + Math.sin(this.animTime * 4 + orb.phase) * 0.12;
                ctx.beginPath();
                ctx.arc(orb.x, orb.y, 9 * pulse, 0, Math.PI * 2);
                ctx.fillStyle = '#ffd166';
                ctx.shadowColor = 'rgba(255, 209, 102, 0.75)';
                ctx.shadowBlur = 12;
                ctx.fill();
                ctx.shadowBlur = 0;
                ctx.beginPath();
                ctx.arc(orb.x, orb.y, 3, 0, Math.PI * 2);
                ctx.fillStyle = '#fff6dd';
                ctx.fill();
            }

            for (const effect of this.effects) {
                const k = effect.age / effect.life;
                ctx.beginPath();
                ctx.arc(effect.x, effect.y, RADIUS + 4 + k * 28, 0, Math.PI * 2);
                ctx.strokeStyle = 'rgba(' + effect.color + ',' + (1 - k).toFixed(2) + ')';
                ctx.lineWidth = 2;
                ctx.stroke();
            }

            this.drawRival(ctx);
            this.drawPlayer(ctx);

            if (this.phase === 'duel') this.drawDuelBanner(ctx);
        }

        drawPrediction(ctx) {
            if (this.level >= 2 && this.ai.predicted >= 0 && this.ai.predicted < this.orbs.length) {
                const orb = this.orbs[this.ai.predicted];
                ctx.save();
                ctx.setLineDash([3, 5]);
                ctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.arc(orb.x, orb.y, 17, 0, Math.PI * 2);
                ctx.stroke();
                ctx.restore();
                if (this.level >= 3) {
                    ctx.fillStyle = 'rgba(125, 211, 252, 0.7)';
                    ctx.font = '700 9px system-ui, sans-serif';
                    ctx.fillText('PREDICTED', orb.x - 28, orb.y - 24);
                }
            }

            if (this.ai.target >= 0 && this.ai.target < this.orbs.length) {
                const orb = this.orbs[this.ai.target];
                ctx.save();
                ctx.setLineDash([5, 4]);
                ctx.strokeStyle = 'rgba(244, 114, 182, 0.40)';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.moveTo(this.rival.x, this.rival.y);
                ctx.lineTo(orb.x, orb.y);
                ctx.stroke();
                ctx.restore();
                ctx.beginPath();
                ctx.arc(orb.x, orb.y, 14, 0, Math.PI * 2);
                ctx.strokeStyle = 'rgba(244, 114, 182, 0.75)';
                ctx.lineWidth = 2;
                ctx.stroke();
            }
        }

        drawPlayer(ctx) {
            const p = this.player;
            ctx.beginPath();
            ctx.arc(p.x, p.y, RADIUS, 0, Math.PI * 2);
            ctx.fillStyle = '#0b2233';
            ctx.strokeStyle = '#50e3ff';
            ctx.lineWidth = 3;
            ctx.fill();
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
            ctx.fillStyle = '#bff4ff';
            ctx.fill();
            ctx.fillStyle = 'rgba(125, 211, 252, 0.85)';
            ctx.font = '700 11px system-ui, sans-serif';
            ctx.fillText('YOU', p.x - 12, p.y - RADIUS - 8);
        }

        drawRival(ctx) {
            const c = this.rival;
            ctx.save();
            ctx.setLineDash([6, 5]);
            ctx.beginPath();
            ctx.arc(c.x, c.y, RADIUS + 4, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(244, 114, 182, 0.45)';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.restore();
            ctx.beginPath();
            ctx.arc(c.x, c.y, RADIUS, 0, Math.PI * 2);
            ctx.fillStyle = '#2a0d22';
            ctx.strokeStyle = '#f472b6';
            ctx.lineWidth = 3;
            ctx.fill();
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(c.x, c.y, 4, 0, Math.PI * 2);
            ctx.fillStyle = '#ffd1e8';
            ctx.fill();
            ctx.fillStyle = 'rgba(244, 114, 182, 0.9)';
            ctx.font = '700 11px system-ui, sans-serif';
            ctx.fillText('RIVAL', c.x - 17, c.y - RADIUS - 10);
        }

        drawDuelBanner(ctx) {
            ctx.fillStyle = 'rgba(8, 16, 32, 0.72)';
            ctx.fillRect(0, 0, W, 54);
            ctx.fillStyle = '#7dd3fc';
            ctx.font = '700 13px system-ui, sans-serif';
            ctx.fillText('YOU  ' + this.youScore, 22, 34);
            ctx.fillStyle = '#f472b6';
            ctx.fillText('RIVAL  ' + this.rivalScore, 120, 34);
            ctx.fillStyle = 'rgba(200, 225, 255, 0.65)';
            ctx.font = '11px system-ui, sans-serif';
            ctx.fillText('AI LV ' + this.level, 250, 34);
            ctx.fillText('ORBS LEFT ' + (this.orbs.length + this.orbPool), 330, 34);
            ctx.fillText('TIME ' + this.duelLeft.toFixed(1) + 's', W - 100, 34);
        }

        // --------------------------------------------------------------- HUD

        emitHud() {
            const prediction = this.model.predTotal > 0
                ? clamp(Math.round(this.model.predHits / this.model.predTotal * 100), 0, 100)
                : 0;
            this.onHud({
                phase: this.phase,
                level: this.level,
                maxLevel: MAX_LEVEL,
                wins: this.wins,
                losses: this.losses,
                draws: this.draws,
                prediction: prediction,
                learned: this.model.samples,
                duelLeft: this.duelLeft,
                youScore: this.youScore,
                rivalScore: this.rivalScore,
                bestMargin: this.bestMargin,
                orbsLeft: this.orbs.length + this.orbPool,
                orbMax: ORB_POOL,
                result: this.result,
                levelUp: this.levelUp,
                tactic: tacticForLevel(this.level),
                message: this.message
            });
        }
    }

    window.Doppelganger = Doppelganger;
})();
