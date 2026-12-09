// Neuro Racer
// A neuro-evolution experiment for the FUM Website.
//
// A population of tiny MLP drivers is evolved with a genetic algorithm on a
// closed checkpoint circuit. Each genome controls steering and throttle from
// its sensors; fitness rewards checkpoints reached and punishes time spent
// off the road. The evolved champion is then saved and raced live by you.
//
// Core ideas shown to the player:
//   - neuro-evolution (no backpropagation, no hand-coded racing line)
//   - fitness shaping (checkpoints, off-road penalty, progress reward)
//   - elitism + crossover + mutation
//   - a persistent champion genome stored in localStorage

(function () {
    'use strict';

    const W = 960;
    const H = 600;

    const INPUT_SIZE = 10;
    const HIDDEN_SIZE = 18;
    const OUTPUT_SIZE = 2;

    const POPULATION = 30;
    const EVOLVE_GENERATIONS = 4;
    const EVAL_TIME = 8;
    const EVAL_DT = 1 / 60;
    const EVAL_STEPS = Math.floor(EVAL_TIME / EVAL_DT);
    const ELITE_RATIO = 0.2;

    const RACE_TIME = 60;
    const RACE_LAPS = 2;

    const MAX_SPEED = 250;
    const ACCEL = 300;
    const BRAKE = 430;
    const DRAG = 0.7;
    const STEER_RATE = 3.0;
    const CAR_LEN = 26;
    const CAR_W = 14;
    const TRACK_HALF = 52;
    const CP_RADIUS = 54;

    const BRAIN_KEY = 'NeuroRacer_Champion_v1';
    const RECORD_KEY = 'NeuroRacer_Record_v1';

    // Closed circuit. The car must reach the waypoints in order to score.
    const WAYPOINTS = [
        { x: 180, y: 130 },
        { x: 470, y: 110 },
        { x: 780, y: 150 },
        { x: 820, y: 330 },
        { x: 700, y: 470 },
        { x: 470, y: 500 },
        { x: 230, y: 470 },
        { x: 140, y: 300 }
    ];
    const N_WP = WAYPOINTS.length;

    const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
    const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

    function makeBrain(seed) {
        return new window.NeuralCore.MLP([INPUT_SIZE, HIDDEN_SIZE, OUTPUT_SIZE], {
            hiddenAct: 'tanh',
            outputAct: 'tanh',
            seed: seed == null ? 1 : seed
        });
    }

    class NeuroRacer {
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
            this.championBrain = null;
            this.record = { wins: 0, losses: 0 };

            this.player = this.makeCar(1);
            this.ai = this.makeCar(-1);
            this.trail = [];
            this.fitTimer = 0;
            this.raceTime = 0;
            this.won = false;
            this.message = 'Evolve a champion, then race it around the circuit.';
            this.pendingGenerations = 0;

            this.evalBrain = makeBrain(12345);
            this.pendingGenerations = 0;

            this.running = true;
            this.bindEvents();

            this.load();
            this.emitHud();
            this.raf = requestAnimationFrame((t) => this.loop(t));
        }

        // ------------------------------------------------------------- Setup

        makeCar(offsetSign) {
            const a = WAYPOINTS[0];
            const b = WAYPOINTS[1];
            const heading = Math.atan2(b.y - a.y, b.x - a.x);
            const px = -Math.sin(heading);
            const py = Math.cos(heading);
            const off = (offsetSign || 0) * 16;
            const car = {
                x: a.x + px * off,
                y: a.y + py * off,
                heading: heading,
                speed: 0,
                next: 1,
                reached: 0,
                offTime: 0,
                off: false,
                lateral: 0
            };
            const near = this.nearestOnTrack(car.x, car.y);
            car.lateral = near.dist * near.side;
            car.off = near.dist > TRACK_HALF;
            return car;
        }

        // Signed distance to the centreline plus the nearest segment index.
        nearestOnTrack(x, y) {
            let best = { dist: Infinity, side: 1, index: 0 };
            for (let i = 0; i < N_WP; i++) {
                const a = WAYPOINTS[i];
                const b = WAYPOINTS[(i + 1) % N_WP];
                const dx = b.x - a.x;
                const dy = b.y - a.y;
                const len2 = dx * dx + dy * dy || 1;
                let t = ((x - a.x) * dx + (y - a.y) * dy) / len2;
                t = clamp(t, 0, 1);
                const px = a.x + dx * t;
                const py = a.y + dy * t;
                const d = Math.hypot(x - px, y - py);
                if (d < best.dist) {
                    const cross = dx * (y - a.y) - dy * (x - a.x);
                    best = { dist: d, side: cross >= 0 ? 1 : -1, index: i };
                }
            }
            return best;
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
            this.championBrain = null;
            this.message = 'A random population is ready. Evolve to create a driver.';
        }

        load() {
            let saved = null;
            try {
                const raw = localStorage.getItem(BRAIN_KEY);
                if (raw) {
                    const data = JSON.parse(raw);
                    const brain = makeBrain(1);
                    const flat = data.flat;
                    if (Array.isArray(flat) && flat.length === brain.flatSize()) {
                        saved = {
                            flat: new Float32Array(flat),
                            generation: Number(data.generation) || 0,
                            bestFitness: Number(data.bestFitness) || 0,
                            history: Array.isArray(data.history) ? data.history.slice(-80) : []
                        };
                    }
                }
                const rawRecord = localStorage.getItem(RECORD_KEY);
                if (rawRecord) {
                    const rec = JSON.parse(rawRecord);
                    this.record = {
                        wins: Number(rec.wins) || 0,
                        losses: Number(rec.losses) || 0
                    };
                }
            } catch (error) {
                console.warn('Neuro Racer: could not load champion', error);
            }

            this.initPopulation();
            if (saved) {
                this.championFlat = saved.flat;
                this.generation = saved.generation;
                this.bestFitness = saved.bestFitness;
                this.history = saved.history;
                this.message = 'Champion Gen.' + this.generation + ' loaded from this browser.';
            }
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
                localStorage.setItem(RECORD_KEY, JSON.stringify(this.record));
            } catch (error) {
                console.warn('Neuro Racer: could not save', error);
            }
        }

        resetAll() {
            try {
                localStorage.removeItem(BRAIN_KEY);
                localStorage.removeItem(RECORD_KEY);
            } catch (error) { /* ignore */ }
            this.record = { wins: 0, losses: 0 };
            this.initPopulation();
            this.phase = 'idle';
            this.player = this.makeCar(1);
            this.ai = this.makeCar(-1);
            this.trail = [];
            this.won = false;
            this.raceTime = 0;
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

        startRace() {
            this.player = this.makeCar(1);
            this.ai = this.makeCar(-1);
            this.trail = [];
            this.raceTime = 0;
            this.won = false;
            this.phase = 'race';
            this.message = this.championFlat
                ? 'Champion Gen.' + this.generation + ' is on the grid.'
                : 'This champion is untrained. Evolve it first!';
            this.emitHud();
        }

        evolve() {
            if (this.phase === 'race') return;
            if (!this.population.length) this.initPopulation();
            this.pendingGenerations = EVOLVE_GENERATIONS;
            this.phase = 'evolving';
            this.message = 'Simulating the population on the circuit...';
            this.emitHud();
        }

        // ------------------------------------------------------------ Sensing

        sense(car) {
            const t = WAYPOINTS[car.next];
            const dx = t.x - car.x;
            const dy = t.y - car.y;
            const dist = Math.hypot(dx, dy);
            const rel = wrapAngle(Math.atan2(dy, dx) - car.heading);
            return [
                Math.sin(rel),
                Math.cos(rel),
                clamp(car.speed / MAX_SPEED, 0, 1),
                clamp(dist / 420, 0, 1),
                clamp(car.lateral / TRACK_HALF, -1, 1),
                car.off ? 1 : 0,
                Math.sin(car.heading),
                Math.cos(car.heading),
                clamp(car.reached / (N_WP * RACE_LAPS), 0, 1),
                1
            ];
        }

        // ------------------------------------------------------------- Physics

        stepCar(car, steer, throttle, dt) {
            if (!Number.isFinite(steer)) steer = 0;
            if (!Number.isFinite(throttle)) throttle = 0;
            steer = clamp(steer, -1, 1);
            throttle = clamp(throttle, -1, 1);

            car.speed += (throttle > 0 ? throttle * ACCEL : throttle * BRAKE) * dt;
            car.speed -= car.speed * DRAG * dt;
            car.speed = clamp(car.speed, 0, MAX_SPEED);

            const grip = clamp(car.speed / (MAX_SPEED * 0.35), 0, 1);
            car.heading += steer * STEER_RATE * dt * grip;

            car.x += Math.cos(car.heading) * car.speed * dt;
            car.y += Math.sin(car.heading) * car.speed * dt;

            if (car.x < CAR_LEN) { car.x = CAR_LEN; car.speed *= 0.4; }
            if (car.x > W - CAR_LEN) { car.x = W - CAR_LEN; car.speed *= 0.4; }
            if (car.y < CAR_LEN) { car.y = CAR_LEN; car.speed *= 0.4; }
            if (car.y > H - CAR_LEN) { car.y = H - CAR_LEN; car.speed *= 0.4; }

            const near = this.nearestOnTrack(car.x, car.y);
            car.lateral = near.dist * near.side;
            car.off = near.dist > TRACK_HALF;
            if (car.off) {
                car.speed *= Math.max(0, 1 - 3.5 * dt);
                car.offTime += dt;
            }

            const target = WAYPOINTS[car.next];
            if (Math.hypot(target.x - car.x, target.y - car.y) < CP_RADIUS) {
                car.reached += 1;
                car.next = (car.next + 1) % N_WP;
            }
        }

        // ----------------------------------------------------------- Evolution

        evaluate(flat, seed) {
            this.evalBrain.setFlat(flat);
            const car = this.makeCar(0);
            const rng = window.NeuralCore.mulberry32(seed * 7919 + 17);

            // Small jitter on the spawn lane keeps genomes from overfitting one line.
            car.lateral = 0;
            car.heading += (rng() * 2 - 1) * 0.05;

            for (let step = 0; step < EVAL_STEPS; step++) {
                const input = this.sense(car);
                const out = this.evalBrain.forward(input);
                this.stepCar(car, out[0], out[1], EVAL_DT);
            }

            let fitness = car.reached * 100 - car.offTime * 30;
            const target = WAYPOINTS[car.next];
            const d = Math.hypot(target.x - car.x, target.y - car.y);
            fitness += clamp(1 - d / 500, 0, 1) * 40;
            return fitness;
        }

        runGeneration() {
            for (let i = 0; i < this.population.length; i++) {
                const fitness = this.evaluate(this.population[i].flat, i + 1 + this.generation * 31);
                this.population[i].fitness = fitness;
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
                        this.message = 'Generation ' + this.generation + ' champion is ready to race.';
                        this.save();
                        this.emitHud();
                    } else {
                        this.message = 'Evolving... ' + this.generation + ' generations.';
                    }
                }
            }

            if (this.phase === 'race') {
                this.updateRace(dt);
            }

            this.hudTimer -= dt;
            if (this.hudTimer <= 0) {
                this.hudTimer = 0.1;
                this.emitHud();
            }
        }

        playerInput() {
            const p = this.player;
            let steer = 0;
            let throttle = 0;
            if (this.pointer.active) {
                const dx = this.pointer.x - p.x;
                const dy = this.pointer.y - p.y;
                if (Math.hypot(dx, dy) > 8) {
                    const rel = wrapAngle(Math.atan2(dy, dx) - p.heading);
                    steer = clamp(rel * 1.6, -1, 1);
                }
                throttle = 1;
            } else {
                if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) steer -= 1;
                if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) steer += 1;
                if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) throttle += 1;
                if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) throttle -= 1;
            }
            return { steer: steer, throttle: throttle };
        }

        updateRace(dt) {
            this.raceTime += dt;

            const input = this.playerInput();
            this.stepCar(this.player, input.steer, input.throttle, dt);

            const brain = this.championFlat
                ? (this.championBrain || (this.championBrain = makeBrain(1)))
                : null;
            if (brain) {
                if (this.championFlat) brain.setFlat(this.championFlat);
                const out = brain.forward(this.sense(this.ai));
                this.stepCar(this.ai, out[0], out[1], dt);
            } else {
                this.stepCar(this.ai, 0, 0.4, dt);
            }

            this.trail.unshift({ x: this.player.x, y: this.player.y });
            if (this.trail.length > 16) this.trail.pop();

            const total = N_WP * RACE_LAPS;
            if (this.player.reached >= total) {
                this.finishRace(true);
                return;
            }
            if (this.ai.reached >= total) {
                this.finishRace(false);
                return;
            }
            if (this.raceTime >= RACE_TIME) {
                this.finishRace(this.compareProgress());
            }
        }

        compareProgress() {
            if (this.player.reached !== this.ai.reached) {
                return this.player.reached > this.ai.reached;
            }
            const pTarget = WAYPOINTS[this.player.next];
            const aTarget = WAYPOINTS[this.ai.next];
            const pd = Math.hypot(pTarget.x - this.player.x, pTarget.y - this.player.y);
            const ad = Math.hypot(aTarget.x - this.ai.x, aTarget.y - this.ai.y);
            return pd <= ad;
        }

        finishRace(won) {
            this.phase = 'over';
            this.won = !!won;
            if (this.won) this.record.wins += 1;
            else this.record.losses += 1;
            this.message = this.won
                ? 'You beat the evolved champion!'
                : 'The evolved champion takes the flag.';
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

            ctx.strokeStyle = 'rgba(90, 150, 230, 0.08)';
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

            if (this.phase === 'race' || this.phase === 'over') {
                this.renderRace(ctx);
            } else {
                this.renderBrainView(ctx);
            }
        }

        traceTrack(ctx) {
            ctx.beginPath();
            for (let i = 0; i < N_WP; i++) {
                const p = WAYPOINTS[i];
                if (i === 0) ctx.moveTo(p.x, p.y);
                else ctx.lineTo(p.x, p.y);
            }
            ctx.closePath();
        }

        renderTrack(ctx) {
            ctx.save();
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            this.traceTrack(ctx);
            ctx.strokeStyle = '#16233b';
            ctx.lineWidth = TRACK_HALF * 2;
            ctx.stroke();

            this.traceTrack(ctx);
            ctx.strokeStyle = 'rgba(90, 150, 230, 0.20)';
            ctx.lineWidth = TRACK_HALF * 2 - 6;
            ctx.stroke();

            this.traceTrack(ctx);
            ctx.strokeStyle = 'rgba(120, 190, 255, 0.55)';
            ctx.lineWidth = 2;
            ctx.setLineDash([16, 18]);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();

            // Start / finish gate at waypoint 0.
            const a = WAYPOINTS[0];
            const b = WAYPOINTS[1];
            const heading = Math.atan2(b.y - a.y, b.x - a.x);
            const px = -Math.sin(heading);
            const py = Math.cos(heading);
            ctx.save();
            ctx.strokeStyle = '#e2e8f0';
            ctx.lineWidth = 4;
            ctx.setLineDash([10, 10]);
            ctx.beginPath();
            ctx.moveTo(a.x - px * TRACK_HALF, a.y - py * TRACK_HALF);
            ctx.lineTo(a.x + px * TRACK_HALF, a.y + py * TRACK_HALF);
            ctx.stroke();
            ctx.restore();
        }

        drawCheckpoint(ctx, car, color, animOffset) {
            const t = WAYPOINTS[car.next];
            const pulse = 0.6 + 0.4 * Math.sin(this.animTime * 3 + animOffset);
            ctx.beginPath();
            ctx.arc(t.x, t.y, CP_RADIUS * 0.7, 0, Math.PI * 2);
            ctx.strokeStyle = color;
            ctx.globalAlpha = 0.25 + pulse * 0.4;
            ctx.lineWidth = 3;
            ctx.stroke();
            ctx.globalAlpha = 1;
        }

        drawCar(ctx, car, color, glow) {
            ctx.save();
            ctx.translate(car.x, car.y);
            ctx.rotate(car.heading);

            const w = CAR_LEN;
            const h = CAR_W;
            const r = 5;
            ctx.beginPath();
            ctx.moveTo(-w / 2 + r, -h / 2);
            ctx.lineTo(w / 2 - r, -h / 2);
            ctx.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
            ctx.lineTo(w / 2, h / 2 - r);
            ctx.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
            ctx.lineTo(-w / 2 + r, h / 2);
            ctx.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
            ctx.lineTo(-w / 2, -h / 2 + r);
            ctx.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
            ctx.closePath();
            ctx.fillStyle = '#0b1626';
            ctx.strokeStyle = color;
            ctx.lineWidth = 3;
            if (glow) {
                ctx.shadowColor = color;
                ctx.shadowBlur = 14;
            }
            ctx.fill();
            ctx.stroke();
            ctx.shadowBlur = 0;

            // Windshield toward the front.
            ctx.beginPath();
            ctx.moveTo(w / 2 - 9, -h / 2 + 3);
            ctx.lineTo(w / 2 - 3, 0);
            ctx.lineTo(w / 2 - 9, h / 2 - 3);
            ctx.closePath();
            ctx.fillStyle = color;
            ctx.globalAlpha = 0.8;
            ctx.fill();
            ctx.globalAlpha = 1;
            ctx.restore();
        }

        renderRace(ctx) {
            this.renderTrack(ctx);
            this.drawCheckpoint(ctx, this.player, '#50e3ff', 0);
            this.drawCheckpoint(ctx, this.ai, '#ff8095', 1.7);

            // Player trail.
            for (let i = this.trail.length - 1; i >= 1; i--) {
                const a = 1 - i / this.trail.length;
                ctx.beginPath();
                ctx.arc(this.trail[i].x, this.trail[i].y, 2 + a * 4, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(80, 227, 255, ' + (a * 0.16) + ')';
                ctx.fill();
            }

            this.drawCar(ctx, this.ai, '#ff8095', true);
            this.drawCar(ctx, this.player, '#50e3ff', true);

            // Live HUD banner.
            const total = N_WP * RACE_LAPS;
            const left = Math.max(0, RACE_TIME - this.raceTime);
            ctx.fillStyle = 'rgba(200, 225, 255, 0.9)';
            ctx.font = '700 13px system-ui, sans-serif';
            ctx.fillText('TIME ' + left.toFixed(1) + 's', 24, 34);
            ctx.fillText('YOU  ' + this.player.reached + ' / ' + total, 24, 54);
            ctx.fillStyle = '#ff8095';
            ctx.fillText('AI   ' + this.ai.reached + ' / ' + total, 24, 74);
            ctx.fillStyle = 'rgba(200, 225, 255, 0.55)';
            ctx.font = '600 12px system-ui, sans-serif';
            ctx.fillText('CHAMPION GEN.' + this.generation, W - 190, 34);
        }

        renderBrainView(ctx) {
            // Faint circuit preview behind the chart.
            ctx.save();
            ctx.globalAlpha = 0.16;
            this.renderTrack(ctx);
            ctx.restore();

            // Fitness history chart.
            ctx.save();
            const x0 = 90;
            const y0 = 110;
            const cw = W - 180;
            const ch = H - 290;
            ctx.fillStyle = 'rgba(8, 16, 32, 0.72)';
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

            this.renderBrainDiagram(ctx, W / 2, y0 + ch + 100);
        }

        renderBrainDiagram(ctx, cx, cy) {
            const layers = [INPUT_SIZE, HIDDEN_SIZE, OUTPUT_SIZE];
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
            ctx.fillText('STEER / THROTTLE', layerX[2], cy + 94);
            ctx.textAlign = 'left';
        }

        // --------------------------------------------------------------- HUD

        emitHud() {
            const total = N_WP * RACE_LAPS;
            this.onHud({
                phase: this.phase,
                generation: this.generation,
                bestFitness: this.bestFitness,
                avgFitness: this.avgFitness,
                population: POPULATION,
                championReady: !!this.championFlat,
                timeLeft: Math.max(0, RACE_TIME - this.raceTime),
                playerLaps: Math.floor(this.player.reached / N_WP),
                aiLaps: Math.floor(this.ai.reached / N_WP),
                playerCP: this.player.reached,
                aiCP: this.ai.reached,
                totalCP: total,
                won: this.won,
                recordWins: this.record.wins,
                recordLosses: this.record.losses,
                message: this.message,
                historyLength: this.history.length
            });
        }
    }

    window.NeuroRacer = NeuroRacer;
})();
