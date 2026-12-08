// Neuro Hunter
// The hunter is not scripted: its brain is a small MLP evolved with a
// genetic algorithm. Each generation is simulated against a scripted prey,
// then you fight the current champion.
//
// Core ideas shown to the player:
//   - neuro-evolution (no backpropagation, no hand-coded chase logic)
//   - fitness shaping (distance, tags, wall penalties)
//   - elitism + crossover + mutation
//   - a persistent champion genome stored in localStorage

(function () {
    'use strict';

    const W = 960;
    const H = 600;
    const PLAYER_R = 13;
    const HUNTER_R = 16;
    const PLAYER_SPEED = 248;
    const HUNTER_SPEED = 238;
    const INPUT_SIZE = 10;
    const HIDDEN_SIZE = 18;
    const OUTPUT_SIZE = 3;

    const POPULATION = 30;
    const EVOLVE_GENERATIONS = 4;
    const EVAL_TIME = 7;
    const EVAL_DT = 1 / 24;
    const EVAL_STEPS = Math.floor(EVAL_TIME / EVAL_DT);
    const ELITE_RATIO = 0.2;

    const FIGHT_TIME = 30;
    const ORB_COUNT = 5;

    const BRAIN_KEY = 'NeuroHunter_Champion_v1';
    const SCORE_KEY = 'NeuroHunter_BestScore_v1';

    const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
    const lerp = (a, b, t) => a + (b - a) * t;
    const rand = (min, max) => min + Math.random() * (max - min);
    const dist2 = (ax, ay, bx, by) => {
        const dx = ax - bx;
        const dy = ay - by;
        return dx * dx + dy * dy;
    };

    function makeBrain(seed) {
        return new window.NeuralCore.MLP([INPUT_SIZE, HIDDEN_SIZE, OUTPUT_SIZE], {
            hiddenAct: 'tanh',
            outputAct: 'tanh',
            seed: seed == null ? 1 : seed
        });
    }

    class NeuroHunter {
        constructor(canvas, onHud) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.onHud = onHud || function () { };
            this.canvas.width = W;
            this.canvas.height = H;

            this.keys = new Set();
            this.pointer = { active: false, x: 0, y: 0 };
            this.phase = 'idle';
            this.time = 0;
            this.animTime = 0;
            this.lastTimestamp = 0;
            this.hudTimer = 0;

            this.generation = 0;
            this.population = [];
            this.bestFitness = 0;
            this.avgFitness = 0;
            this.history = [];
            this.championFlat = null;
            this.bestScore = 0;

            this.player = this.makePlayer();
            this.hunter = this.makeHunter();
            this.orbs = [];
            this.trail = [];
            this.fitTimer = 0;
            this.fightTime = 0;
            this.orbsCollected = 0;
            this.finalScore = 0;
            this.caught = false;
            this.message = 'Evolve a few generations, then fight the champion.';
            this.pendingGenerations = 0;

            this.evalBrain = makeBrain(12345);
            this.evalTime = 0;

            this.running = true;
            this.bindEvents();

            this.load();
            this.emitHud();
            this.raf = requestAnimationFrame((t) => this.loop(t));
        }

        // ------------------------------------------------------------- Setup

        makePlayer() {
            return { x: 170, y: H / 2, vx: 0, vy: 0, lastTurnAt: 0 };
        }

        makeHunter() {
            return { x: W - 170, y: H / 2, vx: 0, vy: 0, dash: 0, dashCd: 0 };
        }

        newOrbs() {
            this.orbs = [];
            for (let i = 0; i < ORB_COUNT; i++) this.spawnOrb();
        }

        spawnOrb() {
            for (let tries = 0; tries < 40; tries++) {
                const x = rand(60, W - 60);
                const y = rand(60, H - 60);
                if (dist2(x, y, this.player.x, this.player.y) < 120 * 120) continue;
                if (dist2(x, y, this.hunter.x, this.hunter.y) < 120 * 120) continue;
                let ok = true;
                for (const orb of this.orbs) {
                    if (dist2(x, y, orb.x, orb.y) < 90 * 90) {
                        ok = false;
                        break;
                    }
                }
                if (!ok) continue;
                this.orbs.push({ x: x, y: y, phase: Math.random() * Math.PI * 2 });
                return;
            }
            this.orbs.push({ x: rand(80, W - 80), y: rand(80, H - 80), phase: 0 });
        }

        initPopulation() {
            this.population = [];
            for (let i = 0; i < POPULATION; i++) {
                this.population.push({
                    flat: makeBrain(i + 1).getFlat(),
                    fitness: 0
                });
            }
            this.generation = 0;
            this.bestFitness = 0;
            this.avgFitness = 0;
            this.history = [];
            this.championFlat = null;
            this.message = 'A random population is ready. Evolve to create a hunter.';
        }

        load() {
            try {
                const raw = localStorage.getItem(BRAIN_KEY);
                if (raw) {
                    const data = JSON.parse(raw);
                    const brain = makeBrain(1);
                    const flat = data.flat;
                    if (Array.isArray(flat) && flat.length === brain.flatSize()) {
                        this.championFlat = new Float32Array(flat);
                        this.generation = Number(data.generation) || 0;
                        this.bestFitness = Number(data.bestFitness) || 0;
                        this.history = Array.isArray(data.history) ? data.history.slice(-80) : [];
                        this.message = 'Champion Lv.' + this.generation + ' loaded from this browser.';
                    }
                }
                const score = Number(localStorage.getItem(SCORE_KEY));
                if (Number.isFinite(score)) this.bestScore = score;
            } catch (error) {
                console.warn('Neuro Hunter: could not load champion', error);
            }
            if (!this.population.length) this.initPopulation();
        }

        save() {
            try {
                if (this.championFlat) {
                    localStorage.setItem(BRAIN_KEY, JSON.stringify({
                        flat: Array.from(this.championFlat),
                        generation: this.generation,
                        bestFitness: this.bestFitness,
                        history: this.history.slice(-80)
                    }));
                }
                localStorage.setItem(SCORE_KEY, String(this.bestScore));
            } catch (error) {
                console.warn('Neuro Hunter: could not save', error);
            }
        }

        resetAll() {
            try {
                localStorage.removeItem(BRAIN_KEY);
                localStorage.removeItem(SCORE_KEY);
            } catch (error) { /* ignore */ }
            this.bestScore = 0;
            this.initPopulation();
            this.phase = 'idle';
            this.player = this.makePlayer();
            this.hunter = this.makeHunter();
            this.orbs = [];
            this.emitHud();
        }

        // ------------------------------------------------------------ Events

        bindEvents() {
            this.onKeyDown = (e) => {
                if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
                const key = e.code;
                if (/^(Arrow|Key[WASD]|Space)$/.test(key)) e.preventDefault();
                this.keys.add(key);
            };
            this.onKeyUp = (e) => {
                this.keys.delete(e.code);
            };
            this.onPointerDown = (e) => {
                this.pointer.active = true;
                this.updatePointer(e);
                this.canvas.setPointerCapture && this.canvas.setPointerCapture(e.pointerId);
            };
            this.onPointerMove = (e) => {
                if (this.pointer.active) this.updatePointer(e);
            };
            this.onPointerUp = () => {
                this.pointer.active = false;
            };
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
        }

        // --------------------------------------------------------------- API

        startFight() {
            this.player = this.makePlayer();
            this.hunter = this.makeHunter();
            this.hunter.x = W - 220;
            this.fightTime = 0;
            this.orbsCollected = 0;
            this.finalScore = 0;
            this.caught = false;
            this.trail = [];
            this.newOrbs();
            this.phase = 'fight';
            this.message = this.championFlat
                ? 'Champion Lv.' + this.generation + ' is hunting.'
                : 'This champion is untrained. Evolve it first!';
            this.emitHud();
        }

        evolve() {
            if (this.phase === 'fight') return;
            if (!this.population.length) this.initPopulation();
            this.pendingGenerations = EVOLVE_GENERATIONS;
            this.phase = 'evolving';
            this.message = 'Simulating the population...';
            this.emitHud();
        }

        // ---------------------------------------------------------- Evolution

        evaluate(flat, seed) {
            this.evalBrain.setFlat(flat);
            const rng = window.NeuralCore.mulberry32(seed * 7919 + 17);
            const prey = {
                x: W * 0.5 + (rng() * 2 - 1) * 120,
                y: H * 0.5 + (rng() * 2 - 1) * 100,
                vx: 0,
                vy: 0,
                wx: W * 0.3 + rng() * W * 0.4,
                wy: H * 0.3 + rng() * H * 0.4,
                retarget: 0
            };
            const hunter = { x: 120, y: H / 2, vx: 0, vy: 0, dash: 0, dashCd: 0 };
            let fitness = 0;
            let tagged = false;

            for (let step = 0; step < EVAL_STEPS; step++) {
                // Scripted prey: flee when close, otherwise wander to waypoints.
                const dx = prey.x - hunter.x;
                const dy = prey.y - hunter.y;
                const d = Math.hypot(dx, dy) || 1;
                let px = 0;
                let py = 0;
                if (d < 230) {
                    px = dx / d;
                    py = dy / d;
                } else {
                    prey.retarget -= EVAL_DT;
                    if (prey.retarget <= 0 || dist2(prey.x, prey.y, prey.wx, prey.wy) < 60 * 60) {
                        prey.wx = 80 + rng() * (W - 160);
                        prey.wy = 80 + rng() * (H - 160);
                        prey.retarget = 1.2 + rng() * 1.4;
                    }
                    const wx = prey.wx - prey.x;
                    const wy = prey.wy - prey.y;
                    const wl = Math.hypot(wx, wy) || 1;
                    px = wx / wl;
                    py = wy / wl;
                }
                // Wall repulsion.
                const margin = 90;
                if (prey.x < margin) px += (margin - prey.x) / margin;
                if (prey.x > W - margin) px -= (prey.x - (W - margin)) / margin;
                if (prey.y < margin) py += (margin - prey.y) / margin;
                if (prey.y > H - margin) py -= (prey.y - (H - margin)) / margin;
                const pl = Math.hypot(px, py) || 1;
                const preySpeed = 226;
                prey.vx = lerp(prey.vx, px / pl * preySpeed, 0.35);
                prey.vy = lerp(prey.vy, py / pl * preySpeed, 0.35);
                prey.x = clamp(prey.x + prey.vx * EVAL_DT, PLAYER_R, W - PLAYER_R);
                prey.y = clamp(prey.y + prey.vy * EVAL_DT, PLAYER_R, H - PLAYER_R);

                const input = this.hunterInput(hunter, prey);
                const out = this.evalBrain.forward(input);
                let ax = out[0];
                let ay = out[1];
                const al = Math.hypot(ax, ay);
                if (al > 1) {
                    ax /= al;
                    ay /= al;
                }
                hunter.dashCd = Math.max(0, hunter.dashCd - EVAL_DT);
                hunter.dash = Math.max(0, hunter.dash - EVAL_DT);
                if (out[2] > 0.35 && hunter.dashCd <= 0) {
                    hunter.dash = 0.18;
                    hunter.dashCd = 1.7;
                }
                const hSpeed = HUNTER_SPEED * (hunter.dash > 0 ? 1.85 : 1);
                hunter.vx = lerp(hunter.vx, ax * hSpeed, 0.30);
                hunter.vy = lerp(hunter.vy, ay * hSpeed, 0.30);
                hunter.x += hunter.vx * EVAL_DT;
                hunter.y += hunter.vy * EVAL_DT;
                if (hunter.x < HUNTER_R) { hunter.x = HUNTER_R; hunter.vx = Math.abs(hunter.vx) * 0.2; }
                if (hunter.x > W - HUNTER_R) { hunter.x = W - HUNTER_R; hunter.vx = -Math.abs(hunter.vx) * 0.2; }
                if (hunter.y < HUNTER_R) { hunter.y = HUNTER_R; hunter.vy = Math.abs(hunter.vy) * 0.2; }
                if (hunter.y > H - HUNTER_R) { hunter.y = H - HUNTER_R; hunter.vy = -Math.abs(hunter.vy) * 0.2; }

                const nd = Math.hypot(prey.x - hunter.x, prey.y - hunter.y);
                fitness += (1 - clamp(nd / 640, 0, 1)) * EVAL_DT * 2.0;
                if (nd < 70) fitness += EVAL_DT * 1.6;
                if (nd < PLAYER_R + HUNTER_R + 4) {
                    fitness += 45;
                    tagged = true;
                    break;
                }
            }
            return { fitness: fitness, tagged: tagged };
        }

        hunterInput(hunter, prey) {
            const dx = prey.x - hunter.x;
            const dy = prey.y - hunter.y;
            const d = Math.hypot(dx, dy);
            return [
                clamp(dx / 360, -1, 1),
                clamp(dy / 360, -1, 1),
                clamp(d / 700, 0, 1),
                clamp(hunter.vx / 420, -1, 1),
                clamp(hunter.vy / 420, -1, 1),
                clamp(hunter.x / 260, 0, 1),
                clamp((W - hunter.x) / 260, 0, 1),
                clamp(hunter.y / 220, 0, 1),
                clamp((H - hunter.y) / 220, 0, 1),
                1
            ];
        }

        runGeneration() {
            for (let i = 0; i < this.population.length; i++) {
                const result = this.evaluate(this.population[i].flat, i + 1 + this.generation * 31);
                this.population[i].fitness = result.fitness;
            }
            this.population.sort((a, b) => b.fitness - a.fitness);

            const best = this.population[0];
            this.bestFitness = best.fitness;
            let total = 0;
            for (const agent of this.population) total += agent.fitness;
            this.avgFitness = total / this.population.length;
            this.generation += 1;
            this.championFlat = new Float32Array(best.flat);
            this.history.push(Number(best.fitness.toFixed(2)));
            if (this.history.length > 80) this.history.shift();

            const eliteCount = Math.max(2, Math.round(POPULATION * ELITE_RATIO));
            const next = [];
            for (let i = 0; i < eliteCount; i++) {
                next.push({ flat: this.population[i].flat.slice(), fitness: 0 });
            }
            while (next.length < POPULATION) {
                const a = this.population[Math.floor(Math.random() * eliteCount)];
                const b = this.population[Math.floor(Math.random() * eliteCount)];
                const parentA = makeBrain(1).setFlat(a.flat);
                const parentB = makeBrain(2).setFlat(b.flat);
                const child = window.NeuralCore.MLP.crossover(parentA, parentB, Math.random);
                child.mutate(0.08, 0.35, Math.random);
                next.push({ flat: child.getFlat(), fitness: 0 });
            }
            this.population = next;
        }

        // ------------------------------------------------------------ Update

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
            this.raf = requestAnimationFrame((t) => this.loop(t));
        }

        update(dt) {
            if (this.phase === 'evolving') {
                this.fitTimer += dt;
                if (this.fitTimer > 0.03) {
                    this.fitTimer = 0;
                    this.runGeneration();
                    this.pendingGenerations -= 1;
                    if (this.pendingGenerations <= 0) {
                        this.phase = 'idle';
                        this.message = 'Generation ' + this.generation + ' champion is ready.';
                        this.save();
                        this.emitHud();
                    } else {
                        this.message = 'Evolving... ' + this.generation + ' generations.';
                    }
                }
            }

            if (this.phase === 'fight') {
                this.updateFight(dt);
            }

            this.hudTimer -= dt;
            if (this.hudTimer <= 0) {
                this.hudTimer = 0.1;
                this.emitHud();
            }
        }

        updateFight(dt) {
            const p = this.player;
            const h = this.hunter;
            this.fightTime += dt;

            let ix = 0;
            let iy = 0;
            if (this.pointer.active) {
                const dx = this.pointer.x - p.x;
                const dy = this.pointer.y - p.y;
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
            p.vx = lerp(p.vx, ix * PLAYER_SPEED, Math.min(1, dt * 15));
            p.vy = lerp(p.vy, iy * PLAYER_SPEED, Math.min(1, dt * 15));
            p.x = clamp(p.x + p.vx * dt, PLAYER_R, W - PLAYER_R);
            p.y = clamp(p.y + p.vy * dt, PLAYER_R, H - PLAYER_R);

            this.trail.unshift({ x: p.x, y: p.y });
            if (this.trail.length > 18) this.trail.pop();

            // Hunter brain.
            const brain = this.championBrain || (this.championBrain = makeBrain(1));
            if (this.championFlat) brain.setFlat(this.championFlat);
            const input = this.hunterInput(h, p);
            const out = brain.forward(input);
            let ax = out[0];
            let ay = out[1];
            const al = Math.hypot(ax, ay);
            if (al > 1) {
                ax /= al;
                ay /= al;
            }
            h.dashCd = Math.max(0, h.dashCd - dt);
            h.dash = Math.max(0, h.dash - dt);
            if (out[2] > 0.35 && h.dashCd <= 0) {
                h.dash = 0.18;
                h.dashCd = 1.8;
            }
            const speed = HUNTER_SPEED * (h.dash > 0 ? 1.85 : 1);
            h.vx = lerp(h.vx, ax * speed, Math.min(1, dt * 9));
            h.vy = lerp(h.vy, ay * speed, Math.min(1, dt * 9));
            h.x = clamp(h.x + h.vx * dt, HUNTER_R, W - HUNTER_R);
            h.y = clamp(h.y + h.vy * dt, HUNTER_R, H - HUNTER_R);

            for (let i = this.orbs.length - 1; i >= 0; i--) {
                const orb = this.orbs[i];
                if (dist2(orb.x, orb.y, p.x, p.y) < (PLAYER_R + 11) * (PLAYER_R + 11)) {
                    this.orbs.splice(i, 1);
                    this.orbsCollected += 1;
                    this.spawnOrb();
                }
            }

            if (dist2(h.x, h.y, p.x, p.y) < (PLAYER_R + HUNTER_R) * (PLAYER_R + HUNTER_R)) {
                this.caught = true;
                this.finishFight();
                return;
            }
            if (this.fightTime >= FIGHT_TIME) {
                this.finishFight();
            }
        }

        finishFight() {
            this.phase = 'over';
            const survived = Math.min(FIGHT_TIME, this.fightTime);
            this.finalScore = Math.floor(this.orbsCollected * 12 + survived * 3 + (this.caught ? 0 : 40));
            if (this.finalScore > this.bestScore) this.bestScore = this.finalScore;
            this.message = this.caught
                ? 'Caught by generation ' + this.generation + '.'
                : 'You survived. The champion was not enough.';
            this.save();
            this.emitHud();
        }

        // ------------------------------------------------------------ Render

        render() {
            const ctx = this.ctx;
            ctx.clearRect(0, 0, W, H);

            const grad = ctx.createRadialGradient(W / 2, H / 2, 80, W / 2, H / 2, W * 0.72);
            grad.addColorStop(0, '#0d1c35');
            grad.addColorStop(1, '#040812');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, W, H);

            ctx.strokeStyle = 'rgba(90, 150, 230, 0.10)';
            ctx.lineWidth = 1;
            for (let x = 0; x <= W; x += 60) {
                ctx.beginPath();
                ctx.moveTo(x, 0);
                ctx.lineTo(x, H);
                ctx.stroke();
            }
            for (let y = 0; y <= H; y += 60) {
                ctx.beginPath();
                ctx.moveTo(0, y);
                ctx.lineTo(W, y);
                ctx.stroke();
            }

            if (this.phase === 'fight') {
                this.renderFight(ctx);
            } else {
                this.renderBrainView(ctx);
            }
        }

        renderBrainView(ctx) {
            // Fitness history chart.
            ctx.save();
            const x0 = 90;
            const y0 = 120;
            const cw = W - 180;
            const ch = H - 300;
            ctx.fillStyle = 'rgba(8, 16, 32, 0.6)';
            ctx.strokeStyle = 'rgba(120, 180, 255, 0.20)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.rect(x0, y0, cw, ch);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = 'rgba(200, 225, 255, 0.55)';
            ctx.font = '11px system-ui, sans-serif';
            ctx.fillText('FITNESS / GENERATION', x0 + 10, y0 + 18);

            if (this.history.length > 1) {
                let max = 1;
                for (const value of this.history) max = Math.max(max, value);
                const stepX = cw / Math.max(1, this.history.length - 1);
                ctx.beginPath();
                for (let i = 0; i < this.history.length; i++) {
                    const px = x0 + i * stepX;
                    const py = y0 + ch - (this.history[i] / max) * (ch - 24) - 8;
                    if (i === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                }
                ctx.strokeStyle = '#50e3ff';
                ctx.lineWidth = 2;
                ctx.shadowColor = 'rgba(80, 227, 255, 0.6)';
                ctx.shadowBlur = 8;
                ctx.stroke();
                ctx.shadowBlur = 0;
                ctx.fillStyle = 'rgba(200, 225, 255, 0.5)';
                ctx.font = '10px system-ui, sans-serif';
                ctx.fillText('max ' + max.toFixed(1), x0 + cw - 66, y0 + 18);
            } else {
                ctx.fillStyle = 'rgba(200, 225, 255, 0.35)';
                ctx.font = '12px system-ui, sans-serif';
                ctx.fillText('No generations yet. Press EVOLVE.', x0 + cw / 2 - 120, y0 + ch / 2);
            }
            ctx.restore();

            // Neural diagram of the champion.
            this.renderBrainDiagram(ctx, W / 2, y0 + ch + 86);
        }

        renderBrainDiagram(ctx, cx, cy) {
            const layers = [10, 18, 3];
            const gap = 150;
            const startX = cx - gap;
            const layerX = [startX, startX + gap, startX + gap * 2];
            const colors = ['#7dd3fc', '#a5b4fc', '#ff8095'];
            for (let l = 0; l < layers.length; l++) {
                const n = layers[l];
                const span = Math.min(150, (n - 1) * 14);
                for (let i = 0; i < n; i++) {
                    const y = cy - span / 2 + (n === 1 ? 0 : i * (span / (n - 1)));
                    const pulse = 0.55 + 0.45 * Math.sin(this.animTime * 2.4 + i * 0.4 + l);
                    ctx.beginPath();
                    ctx.arc(layerX[l], y, 3.2, 0, Math.PI * 2);
                    ctx.fillStyle = colors[l];
                    ctx.globalAlpha = 0.25 + pulse * 0.55;
                    ctx.fill();
                    ctx.globalAlpha = 1;
                }
            }
            for (let l = 0; l < layerX.length - 1; l++) {
                ctx.strokeStyle = 'rgba(120, 180, 255, 0.10)';
                ctx.lineWidth = 1;
                for (let i = 0; i < layers[l]; i += 2) {
                    const y1 = cy - Math.min(150, (layers[l] - 1) * 14) / 2 + i * (layers[l] > 1 ? 14 : 0);
                    for (let j = 0; j < layers[l + 1]; j += 2) {
                        const y2 = cy - Math.min(150, (layers[l + 1] - 1) * 14) / 2 + j * (layers[l + 1] > 1 ? 14 : 0);
                        ctx.beginPath();
                        ctx.moveTo(layerX[l], y1);
                        ctx.lineTo(layerX[l + 1], y2);
                        ctx.stroke();
                    }
                }
            }
            ctx.fillStyle = 'rgba(200, 225, 255, 0.45)';
            ctx.font = '10px system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('SENSORS', layerX[0], cy + 94);
            ctx.fillText('HIDDEN', layerX[1], cy + 94);
            ctx.fillText('MOVE / DASH', layerX[2], cy + 94);
            ctx.textAlign = 'left';
        }

        renderFight(ctx) {
            // Trail.
            for (let i = this.trail.length - 1; i >= 1; i--) {
                const a = 1 - i / this.trail.length;
                ctx.beginPath();
                ctx.arc(this.trail[i].x, this.trail[i].y, 3 + a * 5, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(125, 211, 252, ' + (a * 0.18) + ')';
                ctx.fill();
            }

            for (const orb of this.orbs) {
                const pulse = 1 + Math.sin(this.animTime * 4 + orb.phase) * 0.12;
                ctx.beginPath();
                ctx.arc(orb.x, orb.y, 9 * pulse, 0, Math.PI * 2);
                ctx.fillStyle = '#ffd166';
                ctx.shadowColor = 'rgba(255, 209, 102, 0.8)';
                ctx.shadowBlur = 14;
                ctx.fill();
                ctx.shadowBlur = 0;
                ctx.beginPath();
                ctx.arc(orb.x, orb.y, 3, 0, Math.PI * 2);
                ctx.fillStyle = '#fff6dd';
                ctx.fill();
            }

            // Hunter.
            const h = this.hunter;
            if (h.dash > 0) {
                ctx.beginPath();
                ctx.arc(h.x, h.y, HUNTER_R + 12, 0, Math.PI * 2);
                ctx.strokeStyle = 'rgba(255, 128, 149, 0.45)';
                ctx.lineWidth = 2;
                ctx.stroke();
            }
            ctx.beginPath();
            ctx.arc(h.x, h.y, HUNTER_R, 0, Math.PI * 2);
            ctx.fillStyle = '#2a0d18';
            ctx.strokeStyle = '#ff8095';
            ctx.lineWidth = 3;
            ctx.fill();
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(h.x, h.y, 6, 0, Math.PI * 2);
            ctx.fillStyle = '#ff8095';
            ctx.shadowColor = 'rgba(255, 128, 149, 0.8)';
            ctx.shadowBlur = 12;
            ctx.fill();
            ctx.shadowBlur = 0;

            // Player.
            const p = this.player;
            ctx.beginPath();
            ctx.arc(p.x, p.y, PLAYER_R, 0, Math.PI * 2);
            ctx.fillStyle = '#0b2233';
            ctx.strokeStyle = '#50e3ff';
            ctx.lineWidth = 3;
            ctx.fill();
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
            ctx.fillStyle = '#bff4ff';
            ctx.fill();

            // Heading line.
            const vlen = Math.hypot(p.vx, p.vy);
            if (vlen > 20) {
                ctx.beginPath();
                ctx.moveTo(p.x, p.y);
                ctx.lineTo(p.x + p.vx / vlen * 28, p.y + p.vy / vlen * 28);
                ctx.strokeStyle = 'rgba(80, 227, 255, 0.5)';
                ctx.lineWidth = 2;
                ctx.stroke();
            }

            // Fight HUD.
            ctx.fillStyle = 'rgba(200, 225, 255, 0.85)';
            ctx.font = '700 13px system-ui, sans-serif';
            const left = Math.max(0, FIGHT_TIME - this.fightTime);
            ctx.fillText('TIME ' + left.toFixed(1) + 's', 24, 34);
            ctx.fillText('ORBS ' + this.orbsCollected, 24, 54);
            ctx.fillText('CHAMPION LV.' + this.generation, 24, 74);
        }

        // --------------------------------------------------------------- HUD

        emitHud() {
            this.onHud({
                phase: this.phase,
                generation: this.generation,
                bestFitness: this.bestFitness,
                avgFitness: this.avgFitness,
                population: POPULATION,
                championReady: !!this.championFlat,
                time: this.fightTime,
                timeLeft: Math.max(0, FIGHT_TIME - this.fightTime),
                orbs: this.orbsCollected,
                score: this.finalScore,
                bestScore: this.bestScore,
                caught: this.caught,
                message: this.message,
                historyLength: this.history.length
            });
        }
    }

    window.NeuroHunter = NeuroHunter;
})();
