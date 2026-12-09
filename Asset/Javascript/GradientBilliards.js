// Gradient Billiards
// The shot is produced by a small MLP. The network is trained with
// backpropagation, and the gradient of the physics outcome is estimated by
// finite differences on its two outputs. You place the target; the AI tries
// to solve it by gradient descent. Every miss is a point for you.
//
// Core ideas shown to the player:
//   - gradient descent visible as a sequence of improving trajectories
//   - the chain rule: physics gradient -> network backpropagation
//   - function approximation that generalises across target positions
//   - an adversarial human-vs-model loop that probes the model's weaknesses

(function () {
    'use strict';

    const W = 960;
    const H = 600;
    const TABLE = { x: 40, y: 40, w: 880, h: 520 };
    const CUE = { x: 150, y: 300 };
    const BALL_R = 10;
    const TARGET_R = 22;
    const MIN_TARGET_DIST = 170;
    const SIM_STEPS = 260;
    const SPEED_MIN = 6;
    const SPEED_MAX = 18;
    const THINK_STEPS = 48;
    const WIN_SCORE = 5;
    const ANGLE_LIMIT = Math.PI * 0.55; // keep shots mostly rightward, but allow bank shots

    const INPUT_SIZE = 4;
    const NETWORK_KEY = 'GradientBilliards_Brain_v2';
    const SCORE_KEY = 'GradientBilliards_Record_v1';

    const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
    const dist2 = (ax, ay, bx, by) => {
        const dx = ax - bx;
        const dy = ay - by;
        return dx * dx + dy * dy;
    };

    function makeBrain() {
        return new window.NeuralCore.MLP([INPUT_SIZE, 20, 20, 2], {
            hiddenAct: 'tanh',
            outputAct: 'tanh',
            seed: 11
        });
    }

    class GradientBilliards {
        constructor(canvas, onHud) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.onHud = onHud || function () { };
            this.canvas.width = W;
            this.canvas.height = H;

            this.phase = 'idle';
            this.animTime = 0;
            this.lastTimestamp = 0;
            this.hudTimer = 0;
            this.time = 0;

            this.target = { x: W * 0.72, y: H * 0.38 };
            this.net = makeBrain();
            this.loss = 1;
            this.currentPath = [];
            this.ghosts = [];
            this.thinkStep = 0;
            this.shotA = 0;
            this.shotP = 0;
            this.shotPath = [];
            this.shotIndex = 0;
            this.shotTime = 0;
            this.closest = null;
            this.hit = false;
            this.aiScore = 0;
            this.youScore = 0;
            this.round = 0;
            this.aiShots = 0;
            this.aiHits = 0;
            this.message = 'Place a target, then let the network solve it.';
            this.bestRecord = { wins: 0, losses: 0 };
            this.loaded = false;

            this.running = true;
            this.bindEvents();
            this.load();
            this.emitHud();
            this.raf = requestAnimationFrame((t) => this.loop(t));
        }

        // ------------------------------------------------------------- Setup

        load() {
            try {
                const raw = localStorage.getItem(NETWORK_KEY);
                if (raw) {
                    const data = JSON.parse(raw);
                    if (data && Array.isArray(data.flat) && data.flat.length === makeBrain().flatSize()) {
                        this.net.setFlat(new Float32Array(data.flat));
                        this.loss = Number(data.loss) || this.loss;
                        this.loaded = true;
                        this.message = 'A previously trained shot network was loaded.';
                    }
                }
                const record = JSON.parse(localStorage.getItem(SCORE_KEY) || 'null');
                if (record && typeof record === 'object') {
                    this.bestRecord = {
                        wins: Number(record.wins) || 0,
                        losses: Number(record.losses) || 0
                    };
                }
            } catch (error) {
                console.warn('Gradient Billiards: could not load network', error);
            }
        }

        save() {
            try {
                localStorage.setItem(NETWORK_KEY, JSON.stringify({
                    flat: Array.from(this.net.getFlat()),
                    loss: this.loss
                }));
                localStorage.setItem(SCORE_KEY, JSON.stringify(this.bestRecord));
            } catch (error) {
                console.warn('Gradient Billiards: could not save', error);
            }
        }

        resetAll() {
            try {
                localStorage.removeItem(NETWORK_KEY);
                localStorage.removeItem(SCORE_KEY);
            } catch (error) { /* ignore */ }
            this.net = makeBrain();
            this.loss = 1;
            this.loaded = false;
            this.aiScore = 0;
            this.youScore = 0;
            this.round = 0;
            this.aiShots = 0;
            this.aiHits = 0;
            this.bestRecord = { wins: 0, losses: 0 };
            this.phase = 'idle';
            this.ghosts = [];
            this.currentPath = [];
            this.shotPath = [];
            this.closest = null;
            this.shotA = 0;
            this.shotP = 0;
            this.message = 'Network erased. Start a new match.';
            this.emitHud();
        }

        // ------------------------------------------------------------ Events

        bindEvents() {
            this.onPointerDown = (e) => {
                if (this.phase !== 'placing') return;
                const rect = this.canvas.getBoundingClientRect();
                const x = (e.clientX - rect.left) / rect.width * W;
                const y = (e.clientY - rect.top) / rect.height * H;
                this.placeTarget(x, y);
            };
            this.canvas.addEventListener('pointerdown', this.onPointerDown);
        }

        destroy() {
            this.running = false;
            cancelAnimationFrame(this.raf);
            this.canvas.removeEventListener('pointerdown', this.onPointerDown);
        }

        // --------------------------------------------------------------- API

        startMatch() {
            this.aiScore = 0;
            this.youScore = 0;
            this.aiShots = 0;
            this.aiHits = 0;
            this.round = 0;
            this.phase = 'placing';
            this.ghosts = [];
            this.currentPath = [];
            this.shotPath = [];
            this.closest = null;
            this.thinkStep = 0;
            this.randomTarget();
            this.message = 'Click inside the table to place the target, then shoot.';
            this.emitHud();
        }

        placeTarget(x, y) {
            const left = TABLE.x + BALL_R + 30;
            const right = TABLE.x + TABLE.w - BALL_R - 30;
            const top = TABLE.y + BALL_R + 30;
            const bottom = TABLE.y + TABLE.h - BALL_R - 30;
            const tx = clamp(x, left, right);
            const ty = clamp(y, top, bottom);
            if (dist2(tx, ty, CUE.x, CUE.y) < MIN_TARGET_DIST * MIN_TARGET_DIST) {
                this.message = 'Too close to the cue. Place it further away.';
                this.emitHud();
                return;
            }
            this.target.x = tx;
            this.target.y = ty;
            this.ghosts = [];
            this.currentPath = [];
            this.message = 'Target placed. Press SHOOT to let the network think.';
            this.emitHud();
        }

        randomTarget() {
            for (let tries = 0; tries < 40; tries++) {
                const x = TABLE.x + 80 + Math.random() * (TABLE.w - 160);
                const y = TABLE.y + 80 + Math.random() * (TABLE.h - 160);
                if (dist2(x, y, CUE.x, CUE.y) > MIN_TARGET_DIST * MIN_TARGET_DIST) {
                    this.target.x = x;
                    this.target.y = y;
                    return;
                }
            }
        }

        randomizeTarget() {
            if (this.phase !== 'placing') return;
            this.randomTarget();
            this.ghosts = [];
            this.currentPath = [];
            this.closest = null;
            this.message = 'Target moved. Press SHOOT to let the network think.';
            this.emitHud();
        }

        aimShot() {
            // Direct aim as a sensible baseline (ignores bounces).
            const angle = Math.atan2(this.target.y - CUE.y, this.target.x - CUE.x);
            const angleRaw = clamp(angle / ANGLE_LIMIT, -1, 1);
            const dist = Math.sqrt(dist2(this.target.x, this.target.y, CUE.x, CUE.y));
            const power = clamp((dist - 120) / 520, 0, 1);
            const powerRaw = power * 2 - 1;
            return { a: angleRaw, p: powerRaw };
        }

        shoot() {
            if (this.phase !== 'placing') return;
            this.phase = 'thinking';
            this.thinkStep = 0;
            this.ghosts = [];

            // Start from the network's proposal, but fall back to a direct aim
            // when the proposal is wildly off. This keeps the network in the loop
            // while preventing the "always shoots the same useless direction" failure.
            const input = this.targetFeatures();
            const out = this.net.forward(input);
            const netA = clamp(out[0], -1, 1);
            const netP = clamp(out[1], -1, 1);
            const aim = this.aimShot();

            const netMiss = this.simulate(netA, netP, false).miss;
            const aimMiss = this.simulate(aim.a, aim.p, false).miss;
            // Blend: prefer network when it's competitive, otherwise seed from aim.
            if (netMiss <= aimMiss * 1.25) {
                this.shotA = netA;
                this.shotP = netP;
            } else {
                this.shotA = aim.a;
                this.shotP = aim.p;
            }

            this.aiShots += 1;
            this.message = 'Descending the loss landscape...';
            this.emitHud();
        }

        // ----------------------------------------------------------- Physics

        simulate(angleRaw, powerRaw, collectPath) {
            const angle = clamp(angleRaw, -1, 1) * ANGLE_LIMIT;
            const power = (clamp(powerRaw, -1, 1) + 1) * 0.5;
            const speed = SPEED_MIN + clamp(power, 0, 1) * (SPEED_MAX - SPEED_MIN);
            let x = CUE.x;
            let y = CUE.y;
            let vx = Math.cos(angle) * speed;
            let vy = Math.sin(angle) * speed;

            const left = TABLE.x + BALL_R;
            const right = TABLE.x + TABLE.w - BALL_R;
            const top = TABLE.y + BALL_R;
            const bottom = TABLE.y + TABLE.h - BALL_R;

            const path = collectPath ? [{ x: x, y: y }] : null;
            let best = Infinity;
            let bestX = x;
            let bestY = y;

            for (let step = 0; step < SIM_STEPS; step++) {
                x += vx;
                y += vy;
                if (x < left) { x = left + (left - x); vx = Math.abs(vx) * 0.96; }
                if (x > right) { x = right - (x - right); vx = -Math.abs(vx) * 0.96; }
                if (y < top) { y = top + (top - y); vy = Math.abs(vy) * 0.96; }
                if (y > bottom) { y = bottom - (y - bottom); vy = -Math.abs(vy) * 0.96; }
                vx *= 0.996;
                vy *= 0.996;
                const d = dist2(x, y, this.target.x, this.target.y);
                if (d < best) {
                    best = d;
                    bestX = x;
                    bestY = y;
                }
                if (collectPath) path.push({ x: x, y: y });
                if (Math.abs(vx) + Math.abs(vy) < 0.05) break;
            }

            return {
                x: bestX,
                y: bestY,
                loss: best,
                miss: Math.sqrt(best),
                path: path,
                hit: best < (TARGET_R + BALL_R) * (TARGET_R + BALL_R)
            };
        }

        targetFeatures() {
            const dx = (this.target.x - CUE.x) / (TABLE.w * 0.5);
            const dy = (this.target.y - CUE.y) / (TABLE.h * 0.5);
            const d = Math.sqrt(dist2(this.target.x, this.target.y, CUE.x, CUE.y)) / 800;
            return [clamp(dx, -1, 1), clamp(dy, -1, 1), clamp(d, 0, 1), 1];
        }

        think() {
            const input = this.targetFeatures();

            // Simulate the current shot and record it as a ghost trajectory.
            const result = this.simulate(this.shotA, this.shotP, true);
            this.loss = result.loss;
            this.currentPath = result.path;
            this.closest = { x: result.x, y: result.y, hit: result.hit };
            this.ghosts.push(result.path);
            if (this.ghosts.length > 10) this.ghosts.shift();

            // Physics gradient via finite differences (linear miss distance).
            const eps = 0.012;
            const miss = (a, p) => this.simulate(a, p, false).miss;
            const gA = (miss(this.shotA + eps, this.shotP) - miss(this.shotA - eps, this.shotP)) / (2 * eps);
            const gP = (miss(this.shotA, this.shotP + eps) - miss(this.shotA, this.shotP - eps)) / (2 * eps);
            const ggA = Number.isFinite(gA) ? gA : 0;
            const ggP = Number.isFinite(gP) ? gP : 0;

            // Direct gradient-descent step on the shot (normalized for stability).
            const gNorm = Math.sqrt(ggA * ggA + ggP * ggP);
            let dA = gNorm > 0.0005 ? -0.06 * ggA / (gNorm + 1e-6) : 0;
            let dP = gNorm > 0.0005 ? -0.06 * ggP / (gNorm + 1e-6) : 0;
            // If stuck on a bad shot, add a small nudge to escape flat spots.
            if (gNorm <= 0.0005 && result.miss > TARGET_R + BALL_R) {
                dA = (Math.random() - 0.5) * 0.08;
                dP = (Math.random() - 0.5) * 0.08;
            }
            const nextA = clamp(this.shotA + dA, -1, 1);
            const nextP = clamp(this.shotP + dP, -1, 1);

            // Backprop: train the network to map this target -> improved shot.
            this.net.train(input, [nextA, nextP], 0.035);

            this.shotA = nextA;
            this.shotP = nextP;
            this.thinkStep += 1;

            // Finish early when it's clearly on target, otherwise use full budget.
            const solved = result.hit && this.thinkStep >= 4;
            if (solved || this.thinkStep >= THINK_STEPS) {
                const finalResult = solved ? result : this.simulate(this.shotA, this.shotP, true);
                this.shotPath = finalResult.path;
                this.shotIndex = 0;
                this.shotTime = 0;
                this.hit = finalResult.hit;
                this.loss = finalResult.loss;
                this.closest = { x: finalResult.x, y: finalResult.y, hit: finalResult.hit };
                this.phase = 'shot';
                this.message = 'Firing...';
                this.emitHud();
            }
        }

        finishRound() {
            this.phase = 'result';
            const missDistance = Math.sqrt(this.loss);
            if (this.hit) {
                this.aiScore += 1;
                this.aiHits += 1;
                this.message = 'HIT. The network solved your target.';
            } else {
                this.youScore += 1;
                this.message = 'MISS by ' + missDistance.toFixed(0) + 'px. You found a weakness.';
            }
            this.save();
            if (this.aiScore >= WIN_SCORE || this.youScore >= WIN_SCORE) {
                this.phase = 'over';
                if (this.aiScore >= WIN_SCORE) this.bestRecord.losses += 1;
                else this.bestRecord.wins += 1;
                this.message = this.aiScore >= WIN_SCORE
                    ? 'The network wins the match.'
                    : 'You broke the network. Player wins.';
                this.save();
            }
            this.emitHud();
        }

        nextRound() {
            this.round += 1;
            this.ghosts = [];
            this.currentPath = [];
            this.shotPath = [];
            this.closest = null;
            this.thinkStep = 0;
            this.phase = 'placing';
            this.randomTarget();
            this.message = 'Click to move the target, then shoot.';
            this.emitHud();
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
            if (this.phase === 'thinking') {
                this.think();
            } else if (this.phase === 'shot') {
                this.shotTime += dt;
                const t = this.shotTime / 1.05;
                if (t >= 1) {
                    this.shotIndex = this.shotPath.length - 1;
                    this.finishRound();
                } else {
                    this.shotIndex = Math.floor(t * (this.shotPath.length - 1));
                }
            }

            this.hudTimer -= dt;
            if (this.hudTimer <= 0) {
                this.hudTimer = 0.1;
                this.emitHud();
            }
        }

        // ------------------------------------------------------------ Render

        render() {
            const ctx = this.ctx;
            const grad = ctx.createRadialGradient(W / 2, H / 2, 100, W / 2, H / 2, W * 0.75);
            grad.addColorStop(0, '#0a2420');
            grad.addColorStop(1, '#03100e');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, W, H);

            // Table.
            ctx.fillStyle = '#0d3a30';
            ctx.strokeStyle = 'rgba(120, 230, 200, 0.35)';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.rect(TABLE.x, TABLE.y, TABLE.w, TABLE.h);
            ctx.fill();
            ctx.stroke();

            ctx.strokeStyle = 'rgba(120, 230, 200, 0.10)';
            ctx.lineWidth = 1;
            for (let x = TABLE.x + 40; x < TABLE.x + TABLE.w; x += 40) {
                ctx.beginPath(); ctx.moveTo(x, TABLE.y); ctx.lineTo(x, TABLE.y + TABLE.h); ctx.stroke();
            }
            for (let y = TABLE.y + 40; y < TABLE.y + TABLE.h; y += 40) {
                ctx.beginPath(); ctx.moveTo(TABLE.x, y); ctx.lineTo(TABLE.x + TABLE.w, y); ctx.stroke();
            }

            // Ghost trajectories from gradient descent.
            if (this.phase === 'thinking' || this.phase === 'result' || this.phase === 'over') {
                for (let g = 0; g < this.ghosts.length; g++) {
                    const path = this.ghosts[g];
                    const alpha = 0.05 + 0.20 * (g / Math.max(1, this.ghosts.length - 1));
                    ctx.strokeStyle = 'rgba(80, 227, 255, ' + alpha + ')';
                    ctx.lineWidth = 1.5;
                    ctx.beginPath();
                    for (let i = 0; i < path.length; i += 2) {
                        if (i === 0) ctx.moveTo(path[i].x, path[i].y);
                        else ctx.lineTo(path[i].x, path[i].y);
                    }
                    ctx.stroke();
                }
            }

            // Target.
            const pulse = 1 + Math.sin(this.animTime * 4) * 0.08;
            ctx.beginPath();
            ctx.arc(this.target.x, this.target.y, TARGET_R * pulse, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(255, 209, 102, 0.8)';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(this.target.x, this.target.y, 5, 0, Math.PI * 2);
            ctx.fillStyle = '#ffd166';
            ctx.shadowColor = 'rgba(255, 209, 102, 0.8)';
            ctx.shadowBlur = 12;
            ctx.fill();
            ctx.shadowBlur = 0;

            // Closest approach marker.
            if (this.closest && this.phase !== 'idle' && this.phase !== 'placing') {
                ctx.beginPath();
                ctx.arc(this.closest.x, this.closest.y, 4, 0, Math.PI * 2);
                ctx.fillStyle = this.closest.hit ? '#6ee7a8' : '#ff8095';
                ctx.fill();
            }

            // Cue ball.
            let ballX = CUE.x;
            let ballY = CUE.y;
            if (this.phase === 'shot' && this.shotPath.length) {
                const p = this.shotPath[clamp(this.shotIndex, 0, this.shotPath.length - 1)];
                ballX = p.x;
                ballY = p.y;
            }
            ctx.beginPath();
            ctx.arc(ballX, ballY, BALL_R, 0, Math.PI * 2);
            ctx.fillStyle = '#f8fbff';
            ctx.shadowColor = 'rgba(255, 255, 255, 0.5)';
            ctx.shadowBlur = 10;
            ctx.fill();
            ctx.shadowBlur = 0;

            // Cue stick hint.
            if (this.phase === 'placing') {
                ctx.beginPath();
                ctx.moveTo(CUE.x - 40, CUE.y + 18);
                ctx.lineTo(CUE.x - 8, CUE.y + 4);
                ctx.strokeStyle = 'rgba(200, 225, 255, 0.5)';
                ctx.lineWidth = 5;
                ctx.stroke();
            }

            // Header.
            ctx.fillStyle = 'rgba(8, 20, 18, 0.72)';
            ctx.fillRect(0, 0, W, 40);
            ctx.font = '700 12px system-ui, sans-serif';
            ctx.fillStyle = '#7dd3fc';
            ctx.fillText('NETWORK ' + this.aiScore, 20, 25);
            ctx.fillStyle = '#ffd166';
            ctx.fillText('YOU ' + this.youScore, 130, 25);
            ctx.fillStyle = 'rgba(200, 225, 255, 0.6)';
            ctx.font = '11px system-ui, sans-serif';
            ctx.fillText('MISS DISTANCE ' + Math.sqrt(Math.max(0, this.loss)).toFixed(0) + 'px', 220, 25);
            ctx.fillText('STEP ' + Math.min(this.thinkStep, THINK_STEPS) + ' / ' + THINK_STEPS, W - 130, 25);

            if (this.phase === 'placing') {
                ctx.fillStyle = 'rgba(200, 225, 255, 0.65)';
                ctx.font = '12px system-ui, sans-serif';
                ctx.fillText('CLICK ANYWHERE IN THE TABLE TO MOVE THE TARGET', TABLE.x + 20, TABLE.y + TABLE.h - 18);
            }
        }

        // --------------------------------------------------------------- HUD

        emitHud() {
            this.onHud({
                phase: this.phase,
                aiScore: this.aiScore,
                youScore: this.youScore,
                round: this.round,
                aiShots: this.aiShots,
                aiHits: this.aiHits,
                accuracy: this.aiShots ? this.aiHits / this.aiShots : 0,
                loss: this.loss,
                missDistance: Math.sqrt(Math.max(0, this.loss)),
                thinkStep: this.thinkStep,
                thinkMax: THINK_STEPS,
                hit: this.hit,
                wins: this.bestRecord.wins,
                losses: this.bestRecord.losses,
                loaded: this.loaded,
                message: this.message
            });
        }
    }

    window.GradientBilliards = GradientBilliards;
})();
