// Dream Levels
// A tiny variational autoencoder dreams dungeon maps in the browser.
// The player explores each dream, collects data orbs, reaches the exit,
// and rates the result. Good dreams are folded back into the training pool.
(function () {
    'use strict';

    const W = 960;
    const H = 600;
    const COLS = 20;
    const ROWS = 12;
    const CELL_W = W / COLS;
    const CELL_H = H / ROWS;
    const MAP_SIZE = COLS * ROWS;
    const LATENT = 8;

    const PLAYER_R = 12;
    const PLAYER_SPEED = 225;
    const TIME_LIMIT = 60;
    const ORBS_MAX = 3;
    const GOOD_BONUS = 25;

    const BETA = 0.02;
    const LR = 0.002;
    const BATCH_SIZE = 6;
    const BATCHES_PER_FRAME = 2;
    const WARMUP_BATCHES = 360;
    const WARMUP_BATCHES_PER_FRAME = 6;

    const POOL_START = 48;
    const POOL_CAP = 80;

    const META_KEY = 'DreamLevels_Meta_v1';

    function clamp(value, min, max) {
        return value < min ? min : value > max ? max : value;
    }

    function shuffle(array) {
        for (let i = array.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            const tmp = array[i];
            array[i] = array[j];
            array[j] = tmp;
        }
        return array;
    }

    function idx(x, y) {
        return y * COLS + x;
    }

    function inBounds(x, y) {
        return x >= 0 && x < COLS && y >= 0 && y < ROWS;
    }

    function carveCell(grid, x, y) {
        if (x > 0 && x < COLS - 1 && y > 0 && y < ROWS - 1) {
            grid[idx(x, y)] = 0;
        }
    }

    function enforceBorders(grid) {
        for (let x = 0; x < COLS; x++) {
            grid[idx(x, 0)] = 1;
            grid[idx(x, ROWS - 1)] = 1;
        }
        for (let y = 0; y < ROWS; y++) {
            grid[idx(0, y)] = 1;
            grid[idx(COLS - 1, y)] = 1;
        }
    }

    function carveCorridor(grid, x1, y1, x2, y2) {
        let x = x1;
        let y = y1;
        const dx = x2 >= x1 ? 1 : -1;
        const dy = y2 >= y1 ? 1 : -1;
        while (x !== x2) {
            carveCell(grid, x, y);
            x += dx;
        }
        while (y !== y2) {
            carveCell(grid, x, y);
            y += dy;
        }
        carveCell(grid, x2, y2);
    }

    function reachableCells(grid, start) {
        const out = [];
        if (!inBounds(start.x, start.y) || grid[idx(start.x, start.y)] === 1) {
            return out;
        }
        const seen = new Uint8Array(MAP_SIZE);
        const queue = [start.x, start.y];
        seen[idx(start.x, start.y)] = 1;
        for (let head = 0; head < queue.length; head += 2) {
            const x = queue[head];
            const y = queue[head + 1];
            out.push({ x: x, y: y });
            const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
            for (let i = 0; i < dirs.length; i++) {
                const nx = x + dirs[i][0];
                const ny = y + dirs[i][1];
                if (!inBounds(nx, ny)) continue;
                const ni = idx(nx, ny);
                if (seen[ni] || grid[ni] === 1) continue;
                seen[ni] = 1;
                queue.push(nx, ny);
            }
        }
        return out;
    }

    function canReach(grid, start, goal) {
        const cells = reachableCells(grid, start);
        for (let i = 0; i < cells.length; i++) {
            if (cells[i].x === goal.x && cells[i].y === goal.y) return true;
        }
        return false;
    }

    function ensurePath(grid, start, goal) {
        carveCell(grid, start.x, start.y);
        carveCell(grid, goal.x, goal.y);
        if (canReach(grid, start, goal)) return;
        carveCorridor(grid, start.x, start.y, goal.x, goal.y);
        enforceBorders(grid);
    }

    function generateRealMap() {
        const grid = new Array(MAP_SIZE);
        for (let i = 0; i < MAP_SIZE; i++) grid[i] = 1;

        const rooms = [];
        const roomCount = 4 + Math.floor(Math.random() * 4);
        for (let i = 0; i < roomCount; i++) {
            const rw = 2 + Math.floor(Math.random() * 4);
            const rh = 2 + Math.floor(Math.random() * 3);
            const rx = 1 + Math.floor(Math.random() * Math.max(1, COLS - 2 - rw));
            const ry = 1 + Math.floor(Math.random() * Math.max(1, ROWS - 2 - rh));
            const room = {
                x: rx,
                y: ry,
                w: rw,
                h: rh,
                cx: Math.floor(rx + rw / 2),
                cy: Math.floor(ry + rh / 2)
            };
            rooms.push(room);
            for (let y = ry; y < ry + rh; y++) {
                for (let x = rx; x < rx + rw; x++) {
                    carveCell(grid, x, y);
                }
            }
        }

        if (rooms.length === 0) {
            rooms.push({ cx: 2, cy: 2 });
            carveCell(grid, 2, 2);
        }

        rooms.sort((a, b) => (a.cx + a.cy) - (b.cx + b.cy));
        for (let i = 1; i < rooms.length; i++) {
            const a = rooms[i - 1];
            const b = rooms[i];
            carveCorridor(grid, a.cx, a.cy, b.cx, b.cy);
        }

        for (let i = 0; i < 18; i++) {
            const x = 2 + Math.floor(Math.random() * (COLS - 4));
            const y = 2 + Math.floor(Math.random() * (ROWS - 4));
            if (grid[idx(x, y)] !== 0) continue;
            const neighbors = (
                (grid[idx(x - 1, y)] === 0 ? 1 : 0) +
                (grid[idx(x + 1, y)] === 0 ? 1 : 0) +
                (grid[idx(x, y - 1)] === 0 ? 1 : 0) +
                (grid[idx(x, y + 1)] === 0 ? 1 : 0)
            );
            if (neighbors >= 3 && Math.random() < 0.45) {
                grid[idx(x, y)] = 1;
            }
        }

        carveCell(grid, 1, 1);
        carveCell(grid, 2, 1);
        carveCell(grid, 1, 2);
        carveCell(grid, COLS - 2, ROWS - 2);
        carveCell(grid, COLS - 3, ROWS - 2);
        carveCell(grid, COLS - 2, ROWS - 3);
        enforceBorders(grid);
        ensurePath(grid, { x: 1, y: 1 }, { x: COLS - 2, y: ROWS - 2 });
        return grid;
    }

    class DreamLevels {
        constructor(canvas, onHud) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.onHud = onHud || null;

            this.dpr = Math.min(2, window.devicePixelRatio || 1);
            canvas.width = Math.round(W * this.dpr);
            canvas.height = Math.round(H * this.dpr);
            this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

            this.meta = { bestScore: 0, levels: 0 };
            this.loadMeta();

            this.keys = new Set();
            this.pointer = { active: false, x: 0, y: 0 };

            this.phase = 'training';
            this.message = 'Training the dream engine...';
            this.timeLeft = TIME_LIMIT;
            this.score = 0;
            this.orbsCollected = 0;
            this.levelWon = false;
            this.map = new Array(MAP_SIZE).fill(1);
            this.mapSource = 'real';
            this.player = { x: CELL_W * 1.5, y: CELL_H * 1.5, vx: 0, vy: 0 };
            this.exit = { x: (COLS - 1.5) * CELL_W, y: (ROWS - 1.5) * CELL_H, cellX: COLS - 2, cellY: ROWS - 2, r: 14 };
            this.orbs = [];

            this.buildBrain();
            this.pool = [];
            this.seedPool();
            this.warmupDone = 0;
            this.warmupTotal = WARMUP_BATCHES;

            this.hudTimer = 0;
            this.animTime = 0;
            this.lastTimestamp = 0;

            this.loop = this.loop.bind(this);
            this.onKeyDown = this.onKeyDown.bind(this);
            this.onKeyUp = this.onKeyUp.bind(this);
            this.onBlur = this.onBlur.bind(this);
            this.onPointerDown = this.onPointerDown.bind(this);
            this.onPointerMove = this.onPointerMove.bind(this);
            this.onPointerUp = this.onPointerUp.bind(this);
            this.onContextMenu = this.onContextMenu.bind(this);

            window.addEventListener('keydown', this.onKeyDown);
            window.addEventListener('keyup', this.onKeyUp);
            window.addEventListener('blur', this.onBlur);
            canvas.addEventListener('pointerdown', this.onPointerDown);
            canvas.addEventListener('pointermove', this.onPointerMove);
            canvas.addEventListener('pointerup', this.onPointerUp);
            canvas.addEventListener('pointercancel', this.onPointerUp);
            canvas.addEventListener('pointerleave', this.onPointerUp);
            canvas.addEventListener('contextmenu', this.onContextMenu);

            this.prepareLevel(false);

            this.running = true;
            this.raf = requestAnimationFrame(this.loop);
            this.emitHud(true);
        }

        // ---------------------------------------------------------- Persistence

        loadMeta() {
            try {
                const raw = localStorage.getItem(META_KEY);
                if (!raw) return;
                const data = JSON.parse(raw);
                const bestScore = Number(data.bestScore);
                const levels = Number(data.levels);
                if (Number.isFinite(bestScore) && bestScore >= 0) this.meta.bestScore = Math.floor(bestScore);
                if (Number.isFinite(levels) && levels >= 0) this.meta.levels = Math.floor(levels);
            } catch (error) {
                this.meta = { bestScore: 0, levels: 0 };
            }
        }

        saveMeta() {
            try {
                localStorage.setItem(META_KEY, JSON.stringify(this.meta));
            } catch (error) {
                // Ignore storage errors.
            }
        }

        clearMeta() {
            try {
                localStorage.removeItem(META_KEY);
            } catch (error) {
                // Ignore storage errors.
            }
        }

        // ---------------------------------------------------------------- Brain

        buildBrain() {
            this.encoder = new NeuralCore.MLP([MAP_SIZE, 64, 16], {
                hiddenAct: 'tanh',
                outputAct: 'linear',
                seed: 11
            });
            this.decoder = new NeuralCore.MLP([LATENT, 64, MAP_SIZE], {
                hiddenAct: 'tanh',
                outputAct: 'sigmoid',
                seed: 29
            });
            this.epoch = 0;
            this.lastLoss = 0;
            this.lastKl = 0;
            this.lossHistory = [];
            this.klHistory = [];
        }

        seedPool() {
            this.pool = [];
            for (let i = 0; i < POOL_START; i++) {
                this.pool.push(generateRealMap());
            }
        }

        trainOne(map) {
            const encOut = this.encoder.forward(map);
            const mu = new Float32Array(LATENT);
            const logvar = new Float32Array(LATENT);
            const eps = new Float32Array(LATENT);
            const z = new Float32Array(LATENT);

            for (let i = 0; i < LATENT; i++) {
                mu[i] = encOut[i];
                const lv = clamp(encOut[LATENT + i], -4, 4);
                logvar[i] = lv;
                eps[i] = NeuralCore.gaussian(Math.random);
                z[i] = mu[i] + eps[i] * Math.exp(0.5 * lv);
            }

            const rec = this.decoder.forward(z);
            const gradOut = new Float32Array(MAP_SIZE);
            let loss = 0;
            for (let i = 0; i < MAP_SIZE; i++) {
                const diff = rec[i] - map[i];
                loss += diff * diff;
                gradOut[i] = 2 * diff / MAP_SIZE;
            }
            loss /= MAP_SIZE;

            const gradZ = this.decoder.backwardWithGrad(gradOut);

            let kl = 0;
            const dMu = new Float32Array(LATENT);
            const dLogvar = new Float32Array(LATENT);
            for (let i = 0; i < LATENT; i++) {
                const lv = logvar[i];
                const expLv = Math.exp(lv);
                kl += -0.5 * (1 + lv - mu[i] * mu[i] - expLv);
                const gz = gradZ ? gradZ[i] : 0;
                dMu[i] = gz + BETA * mu[i];
                dLogvar[i] = gz * eps[i] * 0.5 * Math.exp(0.5 * lv) + BETA * 0.5 * (expLv - 1);
            }

            const encGrad = new Float32Array(16);
            encGrad.set(dMu, 0);
            encGrad.set(dLogvar, LATENT);
            this.encoder.backwardWithGrad(encGrad);

            return { loss: loss, kl: kl };
        }

        trainBatch(batchSize) {
            if (!this.pool.length) return;
            this.encoder.zeroGrad();
            this.decoder.zeroGrad();

            let lossSum = 0;
            let klSum = 0;
            const count = Math.max(1, batchSize);
            for (let i = 0; i < count; i++) {
                const sample = this.pool[Math.floor(Math.random() * this.pool.length)];
                const result = this.trainOne(sample);
                lossSum += result.loss;
                klSum += result.kl;
            }

            this.encoder.step(LR);
            this.decoder.step(LR);

            this.epoch += 1;
            this.lastLoss = lossSum / count;
            this.lastKl = klSum / count;
            this.lossHistory.push(this.lastLoss);
            this.klHistory.push(this.lastKl);
            if (this.lossHistory.length > 140) this.lossHistory.shift();
            if (this.klHistory.length > 140) this.klHistory.shift();
        }

        trainBackground() {
            for (let i = 0; i < BATCHES_PER_FRAME; i++) {
                this.trainBatch(BATCH_SIZE);
            }
        }

        // ----------------------------------------------------------------- Maps

        generateDreamGrid() {
            const z = new Float32Array(LATENT);
            for (let i = 0; i < LATENT; i++) {
                z[i] = NeuralCore.gaussian(Math.random);
            }
            const rec = this.decoder.forward(z);
            const grid = new Array(MAP_SIZE);
            for (let y = 0; y < ROWS; y++) {
                for (let x = 0; x < COLS; x++) {
                    const i = idx(x, y);
                    if (x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1) {
                        grid[i] = 1;
                    } else {
                        grid[i] = rec[i] >= 0.55 ? 1 : 0;
                    }
                }
            }

            enforceBorders(grid);
            const start = { x: 1, y: 1 };
            const exit = { x: COLS - 2, y: ROWS - 2 };
            carveCell(grid, start.x, start.y);
            carveCell(grid, start.x + 1, start.y);
            carveCell(grid, start.x, start.y + 1);
            carveCell(grid, exit.x, exit.y);
            carveCell(grid, exit.x - 1, exit.y);
            carveCell(grid, exit.x, exit.y - 1);
            ensurePath(grid, start, exit);

            const reachable = reachableCells(grid, start);
            if (reachable.length < 24 || !canReach(grid, start, exit)) {
                return { grid: generateRealMap(), source: 'fallback' };
            }
            return { grid: grid, source: 'dream' };
        }

        prepareLevel(fromDream) {
            let result = null;
            if (fromDream) {
                result = this.generateDreamGrid();
            } else {
                result = { grid: generateRealMap(), source: 'real' };
            }

            this.map = result.grid;
            this.mapSource = result.source;
            this.startCell = { x: 1, y: 1 };
            this.map[idx(this.startCell.x, this.startCell.y)] = 0;

            const reachable = reachableCells(this.map, this.startCell);
            let exitCell = null;
            let bestDist = -1;
            for (let i = 0; i < reachable.length; i++) {
                const c = reachable[i];
                const d = (c.x - this.startCell.x) * (c.x - this.startCell.x) + (c.y - this.startCell.y) * (c.y - this.startCell.y);
                if (d > bestDist && (c.x !== this.startCell.x || c.y !== this.startCell.y)) {
                    bestDist = d;
                    exitCell = c;
                }
            }
            if (!exitCell) {
                exitCell = { x: COLS - 2, y: ROWS - 2 };
                carveCell(this.map, exitCell.x, exitCell.y);
                ensurePath(this.map, this.startCell, exitCell);
            }

            this.exit = {
                x: exitCell.x * CELL_W + CELL_W / 2,
                y: exitCell.y * CELL_H + CELL_H / 2,
                cellX: exitCell.x,
                cellY: exitCell.y,
                r: 14
            };

            this.player = {
                x: this.startCell.x * CELL_W + CELL_W / 2,
                y: this.startCell.y * CELL_H + CELL_H / 2,
                vx: 0,
                vy: 0
            };

            this.orbs = [];
            const candidates = reachableCells(this.map, this.startCell).filter((c) => {
                const startDist = Math.abs(c.x - this.startCell.x) + Math.abs(c.y - this.startCell.y);
                const exitDist = Math.abs(c.x - exitCell.x) + Math.abs(c.y - exitCell.y);
                return startDist > 2 && exitDist > 1;
            });
            shuffle(candidates);

            for (let i = 0; i < candidates.length && this.orbs.length < ORBS_MAX; i++) {
                const c = candidates[i];
                const px = c.x * CELL_W + CELL_W / 2;
                const py = c.y * CELL_H + CELL_H / 2;
                let tooClose = false;
                for (let j = 0; j < this.orbs.length; j++) {
                    const o = this.orbs[j];
                    if (Math.abs(o.x - px) + Math.abs(o.y - py) < CELL_W * 1.4) {
                        tooClose = true;
                        break;
                    }
                }
                if (tooClose) continue;
                this.orbs.push({
                    x: px,
                    y: py,
                    r: 9,
                    collected: false,
                    phase: Math.random() * Math.PI * 2
                });
            }

            if (this.orbs.length < ORBS_MAX) {
                for (let i = 0; i < candidates.length && this.orbs.length < ORBS_MAX; i++) {
                    const c = candidates[i];
                    const px = c.x * CELL_W + CELL_W / 2;
                    const py = c.y * CELL_H + CELL_H / 2;
                    const exists = this.orbs.some((o) => o.x === px && o.y === py);
                    if (exists) continue;
                    this.orbs.push({
                        x: px,
                        y: py,
                        r: 9,
                        collected: false,
                        phase: Math.random() * Math.PI * 2
                    });
                }
            }

            this.orbsCollected = 0;
            this.timeLeft = TIME_LIMIT;
            this.levelWon = false;
            this.score = 0;
            this.keys.clear();
            this.pointer.active = false;
        }

        currentMapAsPoolSample() {
            const out = new Array(MAP_SIZE);
            for (let y = 0; y < ROWS; y++) {
                for (let x = 0; x < COLS; x++) {
                    const i = idx(x, y);
                    if (x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1) {
                        out[i] = 1;
                    } else {
                        out[i] = this.map[i] === 1 ? 1 : 0;
                    }
                }
            }
            return out;
        }

        // ----------------------------------------------------------------- Play

        start() {
            if (this.phase === 'training') return;
            this.prepareLevel(true);
            this.phase = 'play';
            this.message = 'Collect 3 orbs, then reach the glowing exit.';
            this.emitHud(true);
        }

        nextLevel() {
            if (this.phase === 'training') return;
            this.prepareLevel(true);
            this.phase = 'play';
            this.message = 'New dream sampled from latent noise.';
            this.emitHud(true);
        }

        keepLevel() {
            if (this.phase !== 'result') return;
            const sample = this.currentMapAsPoolSample();
            this.pool.push(sample);
            while (this.pool.length > POOL_CAP) {
                this.pool.shift();
            }
            this.score += GOOD_BONUS;
            if (this.score > this.meta.bestScore) {
                this.meta.bestScore = this.score;
            }
            this.saveMeta();
            this.message = 'Dream kept. The training pool shifted toward this map.';
            this.prepareLevel(true);
            this.phase = 'play';
            this.emitHud(true);
        }

        resetAll() {
            this.phase = 'training';
            this.clearMeta();
            this.meta = { bestScore: 0, levels: 0 };
            this.buildBrain();
            this.seedPool();
            this.warmupDone = 0;
            this.warmupTotal = WARMUP_BATCHES;
            this.prepareLevel(false);
            this.score = 0;
            this.orbsCollected = 0;
            this.timeLeft = TIME_LIMIT;
            this.message = 'Dream engine reset. Training again...';
            this.emitHud(true);
        }        // ---------------------------------------------------------------- Input

        onKeyDown(event) {
            const codes = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'];
            if (codes.indexOf(event.code) !== -1 && this.phase === 'play') {
                event.preventDefault();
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
            if (this.phase !== 'play') return;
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

        // ---------------------------------------------------------------- Update

        loop(timestamp) {
            if (!this.running) return;
            const now = timestamp / 1000;
            let dt = this.lastTimestamp ? now - this.lastTimestamp : 0;
            this.lastTimestamp = now;
            dt = clamp(dt, 0, 0.05);
            this.animTime += dt;

            this.update(dt);
            this.render();

            this.raf = requestAnimationFrame(this.loop);
        }

        update(dt) {
            if (this.phase === 'training') {
                for (let i = 0; i < WARMUP_BATCHES_PER_FRAME && this.warmupDone < this.warmupTotal; i++) {
                    this.trainBatch(BATCH_SIZE);
                    this.warmupDone++;
                }
                if (this.warmupDone >= this.warmupTotal) {
                    this.phase = 'idle';
                    this.message = 'Dream engine warmed up. Press START to play a generated map.';
                    this.emitHud(true);
                } else {
                    this.emitHud();
                }
                return;
            }

            this.trainBackground();

            if (this.phase === 'play') {
                this.updatePlayer(dt);
                this.updateOrbs(dt);
                this.timeLeft = Math.max(0, this.timeLeft - dt);
                if (this.timeLeft <= 0) {
                    this.finishLevel(false);
                }
                this.checkExit();
            }

            this.emitHud();
        }

        updatePlayer(dt) {
            let inputX = 0;
            let inputY = 0;

            if (this.pointer.active) {
                const dx = this.pointer.x - this.player.x;
                const dy = this.pointer.y - this.player.y;
                const len = Math.hypot(dx, dy);
                if (len > 8) {
                    inputX = dx / len;
                    inputY = dy / len;
                }
            } else {
                if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) inputX -= 1;
                if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) inputX += 1;
                if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) inputY -= 1;
                if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) inputY += 1;
                const len = Math.hypot(inputX, inputY);
                if (len > 0) {
                    inputX /= len;
                    inputY /= len;
                }
            }

            this.player.vx = inputX * PLAYER_SPEED;
            this.player.vy = inputY * PLAYER_SPEED;

            this.player.x += this.player.vx * dt;
            this.collidePlayer('x');
            this.player.y += this.player.vy * dt;
            this.collidePlayer('y');

            this.player.x = clamp(this.player.x, PLAYER_R, W - PLAYER_R);
            this.player.y = clamp(this.player.y, PLAYER_R, H - PLAYER_R);
        }

        collidePlayer(axis) {
            const r = PLAYER_R;
            const minCol = clamp(Math.floor((this.player.x - r) / CELL_W), 0, COLS - 1);
            const maxCol = clamp(Math.floor((this.player.x + r) / CELL_W), 0, COLS - 1);
            const minRow = clamp(Math.floor((this.player.y - r) / CELL_H), 0, ROWS - 1);
            const maxRow = clamp(Math.floor((this.player.y + r) / CELL_H), 0, ROWS - 1);

            for (let row = minRow; row <= maxRow; row++) {
                for (let col = minCol; col <= maxCol; col++) {
                    if (this.map[idx(col, row)] !== 1) continue;
                    const rx = col * CELL_W;
                    const ry = row * CELL_H;
                    const rw = CELL_W;
                    const rh = CELL_H;
                    const cx = clamp(this.player.x, rx, rx + rw);
                    const cy = clamp(this.player.y, ry, ry + rh);
                    const dx = this.player.x - cx;
                    const dy = this.player.y - cy;
                    if (dx * dx + dy * dy >= r * r) continue;

                    if (axis === 'x') {
                        if (this.player.vx > 0) this.player.x = rx - r;
                        else if (this.player.vx < 0) this.player.x = rx + rw + r;
                        else this.player.x = this.player.x < rx + rw / 2 ? rx - r : rx + rw + r;
                        this.player.vx = 0;
                    } else {
                        if (this.player.vy > 0) this.player.y = ry - r;
                        else if (this.player.vy < 0) this.player.y = ry + rh + r;
                        else this.player.y = this.player.y < ry + rh / 2 ? ry - r : ry + rh + r;
                        this.player.vy = 0;
                    }
                }
            }
        }

        updateOrbs(dt) {
            for (let i = 0; i < this.orbs.length; i++) {
                const orb = this.orbs[i];
                if (orb.collected) continue;
                orb.phase += dt * 3;
                const dx = this.player.x - orb.x;
                const dy = this.player.y - orb.y;
                const reach = PLAYER_R + orb.r + 2;
                if (dx * dx + dy * dy < reach * reach) {
                    orb.collected = true;
                    this.orbsCollected += 1;
                    this.message = this.orbsCollected >= ORBS_MAX
                        ? 'All orbs collected. Reach the exit!'
                        : 'Orb collected (' + this.orbsCollected + '/' + ORBS_MAX + ').';
                }
            }
        }

        checkExit() {
            if (this.phase !== 'play') return;
            if (this.orbsCollected < ORBS_MAX) return;
            const dx = this.player.x - this.exit.x;
            const dy = this.player.y - this.exit.y;
            const reach = PLAYER_R + this.exit.r;
            if (dx * dx + dy * dy < reach * reach) {
                this.finishLevel(true);
            }
        }

        finishLevel(won) {
            if (this.phase !== 'play') return;
            this.levelWon = won;
            this.phase = 'result';
            const timeBonus = Math.floor(this.timeLeft * 2);
            this.score = this.orbsCollected * 20 + (won ? timeBonus : 0);
            if (won) {
                this.meta.levels += 1;
            }
            if (this.score > this.meta.bestScore) {
                this.meta.bestScore = this.score;
            }
            this.saveMeta();
            if (won) {
                this.message = 'Dream cleared. Rate it to shape the next dream.';
            } else {
                this.message = 'Time up. You can still rate this dream or sample another.';
            }
            this.emitHud(true);
        }
        // ---------------------------------------------------------------- Render

        render() {
            const ctx = this.ctx;
            ctx.save();
            ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
            ctx.clearRect(0, 0, W, H);

            // Background
            ctx.fillStyle = '#07101f';
            ctx.fillRect(0, 0, W, H);

            // Subtle glow
            const glow = ctx.createRadialGradient(W * 0.5, H * 0.45, 40, W * 0.5, H * 0.45, 420);
            glow.addColorStop(0, 'rgba(80, 120, 255, 0.10)');
            glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
            ctx.fillStyle = glow;
            ctx.fillRect(0, 0, W, H);

            this.drawMap(ctx);
            this.drawExit(ctx);
            this.drawOrbs(ctx);
            this.drawPlayer(ctx);
            this.drawTopHud(ctx);
            this.drawChart(ctx);

            ctx.restore();
        }

        drawMap(ctx) {
            for (let y = 0; y < ROWS; y++) {
                for (let x = 0; x < COLS; x++) {
                    const v = this.map[idx(x, y)];
                    const px = x * CELL_W;
                    const py = y * CELL_H;
                    if (v === 1) {
                        ctx.fillStyle = '#162845';
                        ctx.fillRect(px + 1, py + 1, CELL_W - 2, CELL_H - 2);
                        ctx.strokeStyle = 'rgba(120, 170, 255, 0.10)';
                        ctx.strokeRect(px + 1.5, py + 1.5, CELL_W - 3, CELL_H - 3);
                    } else {
                        ctx.fillStyle = '#0b1730';
                        ctx.fillRect(px + 1, py + 1, CELL_W - 2, CELL_H - 2);
                    }
                }
            }

            // Grid lines
            ctx.strokeStyle = 'rgba(120, 160, 220, 0.06)';
            ctx.lineWidth = 1;
            for (let x = 0; x <= COLS; x++) {
                ctx.beginPath();
                ctx.moveTo(x * CELL_W + 0.5, 0);
                ctx.lineTo(x * CELL_W + 0.5, H);
                ctx.stroke();
            }
            for (let y = 0; y <= ROWS; y++) {
                ctx.beginPath();
                ctx.moveTo(0, y * CELL_H + 0.5);
                ctx.lineTo(W, y * CELL_H + 0.5);
                ctx.stroke();
            }
        }

        drawOrbs(ctx) {
            for (let i = 0; i < this.orbs.length; i++) {
                const orb = this.orbs[i];
                if (orb.collected) continue;
                const pulse = 1 + Math.sin(this.animTime * 3 + orb.phase) * 0.12;
                const r = orb.r * pulse;

                ctx.save();
                ctx.shadowColor = 'rgba(80, 227, 255, 0.9)';
                ctx.shadowBlur = 18;
                ctx.fillStyle = '#50e3ff';
                ctx.beginPath();
                ctx.arc(orb.x, orb.y, r, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();

                ctx.strokeStyle = 'rgba(220, 250, 255, 0.9)';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.arc(orb.x, orb.y, r + 4, 0, Math.PI * 2);
                ctx.stroke();
            }
        }

        drawExit(ctx) {
            const allCollected = this.orbsCollected >= ORBS_MAX;
            const pulse = 1 + Math.sin(this.animTime * 2.4) * 0.08;
            const r = this.exit.r * pulse;
            const color = allCollected ? '#6ee7a8' : '#6b7c93';
            const glowColor = allCollected ? 'rgba(110, 231, 168, 0.9)' : 'rgba(120, 140, 170, 0.4)';

            ctx.save();
            ctx.shadowColor = glowColor;
            ctx.shadowBlur = allCollected ? 24 : 8;
            ctx.strokeStyle = color;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(this.exit.x, this.exit.y, r, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(this.exit.x, this.exit.y, r * 0.45, 0, Math.PI * 2);
            ctx.fillStyle = color;
            ctx.fill();
            ctx.restore();

            ctx.fillStyle = 'rgba(255,255,255,0.8)';
            ctx.font = '10px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('EXIT', this.exit.x, this.exit.y - 20);
        }

        drawPlayer(ctx) {
            const p = this.player;
            ctx.save();
            ctx.shadowColor = 'rgba(255, 209, 102, 0.9)';
            ctx.shadowBlur = 18;
            ctx.fillStyle = '#ffd166';
            ctx.beginPath();
            ctx.arc(p.x, p.y, PLAYER_R, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();

            ctx.strokeStyle = 'rgba(255, 245, 210, 0.95)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(p.x, p.y, PLAYER_R - 2, 0, Math.PI * 2);
            ctx.stroke();
        }

        drawTopHud(ctx) {
            ctx.save();
            ctx.fillStyle = 'rgba(4, 10, 22, 0.55)';
            ctx.fillRect(10, 10, 360, 54);
            ctx.strokeStyle = 'rgba(120, 180, 255, 0.18)';
            ctx.strokeRect(10.5, 10.5, 359, 53);

            ctx.fillStyle = '#d9ecff';
            ctx.font = 'bold 12px sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            const sourceLabel = this.mapSource === 'dream' ? 'DREAM' : (this.mapSource === 'fallback' ? 'FALLBACK' : 'REAL');
            ctx.fillText('MAP: ' + sourceLabel + '    ORBS: ' + this.orbsCollected + '/' + ORBS_MAX + '    TIME: ' + this.timeLeft.toFixed(1) + 's', 20, 18);

            ctx.fillStyle = 'rgba(200, 225, 255, 0.72)';
            ctx.font = '11px sans-serif';
            const msg = this.message || '';
            ctx.fillText(msg.slice(0, 64), 20, 40);
            ctx.restore();
        }

        drawChart(ctx) {
            const x = W - 260;
            const y = H - 130;
            const w = 240;
            const h = 110;
            ctx.save();
            ctx.fillStyle = 'rgba(4, 10, 22, 0.62)';
            ctx.fillRect(x, y, w, h);
            ctx.strokeStyle = 'rgba(120, 180, 255, 0.18)';
            ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

            ctx.fillStyle = '#d9ecff';
            ctx.font = '10px sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText('VAE TRAINING (loss / KL)', x + 8, y + 6);

            this.drawSeries(ctx, this.lossHistory, x + 8, y + 24, w - 16, 34, '#50e3ff', 0.25);
            this.drawSeries(ctx, this.klHistory, x + 8, y + 68, w - 16, 28, '#ffd166', 0.2);

            ctx.fillStyle = '#50e3ff';
            ctx.fillText('recon ' + this.lastLoss.toFixed(4), x + 8, y + 58);
            ctx.fillStyle = '#ffd166';
            ctx.fillText('KL ' + this.lastKl.toFixed(4), x + 120, y + 58);
            ctx.restore();
        }

        drawSeries(ctx, series, x, y, w, h, color, minMax) {
            ctx.strokeStyle = 'rgba(255,255,255,0.08)';
            ctx.strokeRect(x, y, w, h);
            if (!series || series.length < 2) return;
            let maxV = minMax;
            for (let i = 0; i < series.length; i++) {
                if (series[i] > maxV) maxV = series[i];
            }
            if (maxV <= 0) maxV = 1;
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            for (let i = 0; i < series.length; i++) {
                const px = x + (i / (series.length - 1)) * w;
                const v = clamp(series[i] / maxV, 0, 1);
                const py = y + h - v * h;
                if (i === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
            }
            ctx.stroke();
        }
        // ------------------------------------------------------------------- HUD

        emitHud(force) {
            if (!this.onHud) return;
            const now = Date.now();
            if (!force && now - this._lastHudAt < 100) return;
            this._lastHudAt = now;

            const progress = this.warmupTotal > 0 ? clamp(this.warmupDone / this.warmupTotal, 0, 1) : 1;
            this.onHud({
                phase: this.phase,
                timeLeft: this.timeLeft,
                score: this.score,
                bestScore: this.meta.bestScore,
                levels: this.meta.levels,
                orbs: this.orbsCollected,
                orbsMax: ORBS_MAX,
                loss: this.lastLoss,
                kl: this.lastKl,
                epoch: this.epoch,
                poolSize: this.pool.length,
                message: this.message,
                training: this.phase === 'training',
                warmupProgress: progress,
                warmupDone: this.warmupDone,
                warmupTotal: this.warmupTotal,
                levelWon: this.levelWon,
                mapSource: this.mapSource
            });
        }

        destroy() {
            this.running = false;
            if (this.raf) {
                cancelAnimationFrame(this.raf);
                this.raf = null;
            }
            window.removeEventListener('keydown', this.onKeyDown);
            window.removeEventListener('keyup', this.onKeyUp);
            window.removeEventListener('blur', this.onBlur);
            this.canvas.removeEventListener('pointerdown', this.onPointerDown);
            this.canvas.removeEventListener('pointermove', this.onPointerMove);
            this.canvas.removeEventListener('pointerup', this.onPointerUp);
            this.canvas.removeEventListener('pointercancel', this.onPointerUp);
            this.canvas.removeEventListener('pointerleave', this.onPointerUp);
            this.canvas.removeEventListener('contextmenu', this.onContextMenu);
        }
    }

    window.DreamLevels = DreamLevels;
})();
