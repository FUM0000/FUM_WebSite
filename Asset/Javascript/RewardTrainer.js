// Reward Trainer
// A small reinforcement-learning sandbox: the player shapes a grid world with
// food, hazards and walls, while a tiny DQN learns a policy from rewards.
(function () {
    'use strict';

    const W = 960;
    const H = 600;
    const COLS = 16;
    const ROWS = 10;
    const CELL = 60;

    const ACTIONS = [
        { dx: 0, dy: -1, name: 'up' },
        { dx: 0, dy: 1, name: 'down' },
        { dx: -1, dy: 0, name: 'left' },
        { dx: 1, dy: 0, name: 'right' }
    ];

    const MAX_STEPS = 220;
    const STEP_REWARD = -0.01;
    const FOOD_REWARD = 1;
    const GOAL_REWARD = 3;
    const HAZARD_REWARD = -1;

    const REPLAY_MAX = 2500;
    const BATCH_SIZE = 32;
    const GAMMA = 0.95;
    const LR = 0.002;
    const EPS_START = 1.0;
    const EPS_END = 0.05;
    const EPS_DECAY_STEPS = 4000;
    const TARGET_SYNC = 200;

    const TRAIN_CHUNK_STEPS = 180;
    const WATCH_STEPS_PER_FRAME = 2;
    const WATCH_STEP_INTERVAL = 0.09;

    const META_KEY = 'RewardTrainer_Meta_v1';
    const BRAIN_KEY = 'RewardTrainer_Brain_v1';

    function clamp(value, min, max) {
        return value < min ? min : value > max ? max : value;
    }

    function randInt(max) {
        return Math.floor(Math.random() * max);
    }

    class RewardTrainer {
        constructor(canvas, onHud) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.onHud = onHud || null;

            this.dpr = Math.min(2, window.devicePixelRatio || 1);
            canvas.width = Math.round(W * this.dpr);
            canvas.height = Math.round(H * this.dpr);
            this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

            this.phase = 'idle';
            this.placeMode = 'FOOD';
            this.message = 'Place rewards, then train or watch the agent learn.';
            this.showPolicy = false;

            this.meta = { bestReturn: -Infinity, goals: 0 };
            this.metaDirty = false;
            this.loadMeta();

            this.rngLayout = Math.floor(Math.random() * 100000);
            this.buildWorld();
            this.initAgent();

            this.trainingRemaining = 0;
            this.watchAccumulator = 0;
            this.overTimer = 0;
            this.resumePhase = 'watch';
            this.policyTimer = 0;
            this.policyArrows = [];
            this.hudTimer = 0;
            this.saveTimer = 0;

            this.pointer = { active: false, lastX: -1, lastY: -1 };

            this.loop = this.loop.bind(this);
            this.onPointerDown = this.onPointerDown.bind(this);
            this.onPointerMove = this.onPointerMove.bind(this);
            this.onPointerUp = this.onPointerUp.bind(this);
            this.onPointerLeave = this.onPointerLeave.bind(this);

            canvas.addEventListener('pointerdown', this.onPointerDown);
            canvas.addEventListener('pointermove', this.onPointerMove);
            canvas.addEventListener('pointerup', this.onPointerUp);
            canvas.addEventListener('pointerleave', this.onPointerLeave);

            this.running = true;
            this.lastTimestamp = 0;
            this.raf = requestAnimationFrame(this.loop);
            this.emitHud();
        }

        // ------------------------------------------------------------------ World

        buildWorld() {
            this.grid = [];
            for (let y = 0; y < ROWS; y++) {
                const row = [];
                for (let x = 0; x < COLS; x++) {
                    row.push({ wall: false, food: false, hazard: false });
                }
                this.grid.push(row);
            }

            this.start = { x: 1, y: ROWS - 2 };
            this.goal = { x: COLS - 2, y: 1 };

            const layouts = [
                [
                    [4, 1], [4, 2], [4, 3], [4, 5], [4, 6], [4, 7],
                    [8, 2], [8, 3], [8, 4], [8, 6], [8, 7], [8, 8],
                    [11, 1], [11, 2], [11, 4], [11, 5], [11, 7], [11, 8],
                    [2, 5], [3, 5], [5, 3], [6, 3], [9, 6], [10, 6], [12, 3], [13, 3]
                ],
                [
                    [3, 0], [3, 1], [3, 2], [3, 4], [3, 5],
                    [6, 4], [6, 5], [6, 6], [6, 7], [6, 8],
                    [9, 1], [9, 2], [9, 3], [9, 5], [9, 6],
                    [12, 3], [12, 4], [12, 5], [12, 7], [12, 8],
                    [1, 6], [2, 6], [7, 2], [8, 2], [13, 2], [14, 2]
                ],
                [
                    [2, 2], [3, 2], [4, 2], [5, 2], [5, 3], [5, 4],
                    [7, 5], [7, 6], [7, 7], [8, 7], [9, 7], [10, 7],
                    [10, 2], [10, 3], [11, 2], [12, 2],
                    [2, 7], [3, 7], [4, 7], [13, 5], [13, 6], [13, 7]
                ]
            ];

            const layout = layouts[this.rngLayout % layouts.length];
            for (const pair of layout) {
                const x = pair[0];
                const y = pair[1];
                if (x < 0 || x >= COLS || y < 0 || y >= ROWS) continue;
                if ((x === this.start.x && y === this.start.y) || (x === this.goal.x && y === this.goal.y)) continue;
                this.grid[y][x].wall = true;
            }

            this.clearCell(this.start.x + 1, this.start.y);
            this.clearCell(this.start.x, this.start.y - 1);
            this.clearCell(this.goal.x - 1, this.goal.y);
            this.clearCell(this.goal.x, this.goal.y + 1);
            this.grid[this.start.y][this.start.x].wall = false;
            this.grid[this.goal.y][this.goal.x].wall = false;

            if (!this.isReachable(this.start, this.goal)) {
                this.carveCorridor(this.start, this.goal);
            }

            this.agent = { x: this.start.x, y: this.start.y };
            this.placeRandomItems('food', 5);
            this.placeRandomItems('hazard', 4);

            this.episodeSteps = 0;
            this.episodeReturn = 0;
        }

        clearCell(x, y) {
            if (!this.inBounds(x, y)) return;
            this.grid[y][x].wall = false;
        }

        inBounds(x, y) {
            return x >= 0 && x < COLS && y >= 0 && y < ROWS;
        }

        cellAt(x, y) {
            if (!this.inBounds(x, y)) return null;
            return this.grid[y][x];
        }

        isBlocked(x, y) {
            if (!this.inBounds(x, y)) return true;
            return this.grid[y][x].wall;
        }

        isReachable(from, to) {
            const seen = new Array(COLS * ROWS).fill(false);
            const queue = [from];
            seen[from.y * COLS + from.x] = true;
            while (queue.length > 0) {
                const cur = queue.shift();
                if (cur.x === to.x && cur.y === to.y) return true;
                for (const a of ACTIONS) {
                    const nx = cur.x + a.dx;
                    const ny = cur.y + a.dy;
                    if (!this.inBounds(nx, ny) || seen[ny * COLS + nx]) continue;
                    if (this.grid[ny][nx].wall) continue;
                    seen[ny * COLS + nx] = true;
                    queue.push({ x: nx, y: ny });
                }
            }
            return false;
        }

        carveCorridor(from, to) {
            let x = from.x;
            let y = from.y;
            while (x !== to.x) {
                this.grid[y][x].wall = false;
                x += x < to.x ? 1 : -1;
            }
            while (y !== to.y) {
                this.grid[y][x].wall = false;
                y += y < to.y ? 1 : -1;
            }
            this.grid[to.y][to.x].wall = false;
        }

        randomFreeCell() {
            const cells = [];
            for (let y = 0; y < ROWS; y++) {
                for (let x = 0; x < COLS; x++) {
                    const cell = this.grid[y][x];
                    if (cell.wall || cell.food || cell.hazard) continue;
                    if (x === this.start.x && y === this.start.y) continue;
                    if (x === this.goal.x && y === this.goal.y) continue;
                    if (x === this.agent.x && y === this.agent.y) continue;
                    cells.push({ x: x, y: y });
                }
            }
            if (cells.length === 0) return null;
            return cells[randInt(cells.length)];
        }

        placeRandomItems(kind, count) {
            for (let i = 0; i < count; i++) {
                const cell = this.randomFreeCell();
                if (!cell) return;
                this.grid[cell.y][cell.x][kind] = true;
            }
        }

        countItems(kind) {
            let total = 0;
            for (let y = 0; y < ROWS; y++) {
                for (let x = 0; x < COLS; x++) {
                    if (this.grid[y][x][kind]) total++;
                }
            }
            return total;
        }

        resetWorld() {
            this.rngLayout = Math.floor(Math.random() * 100000);
            this.buildWorld();
            this.policyArrows = [];
            this.policyTimer = 0;
            this.overTimer = 0;
            if (this.phase === 'over') this.phase = this.resumePhase || 'watch';
            this.message = 'World reset. The layout and items were regenerated.';
            this.emitHud();
        }

        // ------------------------------------------------------------------- DQN

        createNet() {
            return new window.NeuralCore.MLP([10, 24, 4], {
                hiddenAct: 'tanh',
                outputAct: 'linear',
                seed: Math.floor(Math.random() * 100000)
            });
        }

        initAgent() {
            this.online = this.createNet();
            this.target = this.online.clone();
            this.replay = [];
            this.epsilon = EPS_START;
            this.envSteps = 0;
            this.trainStepsDone = 0;
            this.episodes = 0;
            this.goals = 0;
            this.lastReturn = 0;
            this.episodeReturn = 0;
            this.episodeSteps = 0;
            this.agent = { x: this.start.x, y: this.start.y };
            this.returnHistory = [];
            this.trainingRemaining = 0;
            this.overTimer = 0;
            this.loadBrain();
        }

        resetAgent() {
            this.online = this.createNet();
            this.target = this.online.clone();
            this.replay = [];
            this.epsilon = EPS_START;
            this.envSteps = 0;
            this.trainStepsDone = 0;
            this.episodes = 0;
            this.goals = 0;
            this.lastReturn = 0;
            this.episodeReturn = 0;
            this.episodeSteps = 0;
            this.agent = { x: this.start.x, y: this.start.y };
            this.returnHistory = [];
            this.trainingRemaining = 0;
            this.overTimer = 0;
            this.phase = 'idle';
            this.policyArrows = [];
            this.policyTimer = 0;

            this.clearPersistedBrain();
            this.clearMeta();

            this.message = 'Agent reset. Q-network and scores cleared.';
            this.emitHud();
        }

        getState() {
            const ax = this.agent.x;
            const ay = this.agent.y;
            const goalDx = (this.goal.x - ax) / (COLS - 1);
            const goalDy = (this.goal.y - ay) / (ROWS - 1);

            const wallUp = this.isBlocked(ax, ay - 1) ? 1 : 0;
            const wallDown = this.isBlocked(ax, ay + 1) ? 1 : 0;
            const wallLeft = this.isBlocked(ax - 1, ay) ? 1 : 0;
            const wallRight = this.isBlocked(ax + 1, ay) ? 1 : 0;

            let foodDx = 0;
            let foodDy = 0;
            let bestDist = Infinity;
            for (let y = 0; y < ROWS; y++) {
                for (let x = 0; x < COLS; x++) {
                    if (!this.grid[y][x].food) continue;
                    const d = Math.abs(x - ax) + Math.abs(y - ay);
                    if (d < bestDist) {
                        bestDist = d;
                        foodDx = (x - ax) / (COLS - 1);
                        foodDy = (y - ay) / (ROWS - 1);
                    }
                }
            }

            return [
                ax / (COLS - 1),
                ay / (ROWS - 1),
                goalDx,
                goalDy,
                wallUp,
                wallDown,
                wallLeft,
                wallRight,
                foodDx,
                foodDy
            ];
        }

        argmax(values) {
            let best = 0;
            let bestValue = -Infinity;
            for (let i = 0; i < values.length; i++) {
                const v = values[i];
                if (v > bestValue) {
                    bestValue = v;
                    best = i;
                }
            }
            return best;
        }

        maxValue(values) {
            let best = -Infinity;
            for (let i = 0; i < values.length; i++) {
                if (values[i] > best) best = values[i];
            }
            return best;
        }

        chooseAction(state) {
            if (Math.random() < this.epsilon) {
                return randInt(ACTIONS.length);
            }
            const q = this.online.forward(state);
            return this.argmax(q);
        }

        pushReplay(transition) {
            this.replay.push(transition);
            if (this.replay.length > REPLAY_MAX) {
                this.replay.shift();
            }
        }

        sampleBatch() {
            if (this.replay.length < BATCH_SIZE) return null;
            const batch = [];
            for (let i = 0; i < BATCH_SIZE; i++) {
                batch.push(this.replay[randInt(this.replay.length)]);
            }
            return batch;
        }

        trainFromReplay() {
            const batch = this.sampleBatch();
            if (!batch) return;

            const samples = [];
            for (const t of batch) {
                const qCurrent = Array.from(this.online.forward(t.s));
                let targetValue = t.r;
                if (!t.done) {
                    const qNextTarget = this.target.forward(t.s2);
                    targetValue = t.r + GAMMA * this.maxValue(qNextTarget);
                }
                qCurrent[t.a] = targetValue;
                samples.push({ x: t.s, y: qCurrent });
            }

            this.online.trainBatch(samples, LR);
            this.trainStepsDone++;
        }

        syncTarget() {
            this.target = this.online.clone();
        }

        decayEpsilon() {
            const t = clamp(this.envSteps / EPS_DECAY_STEPS, 0, 1);
            this.epsilon = EPS_START + (EPS_END - EPS_START) * t;
        }

        stepEnvironment() {
            if (this.phase === 'over') {
                return;
            }

            const state = this.getState();
            const action = this.chooseAction(state);
            const move = ACTIONS[action];

            let nx = this.agent.x + move.dx;
            let ny = this.agent.y + move.dy;
            if (this.isBlocked(nx, ny)) {
                nx = this.agent.x;
                ny = this.agent.y;
            }

            this.agent.x = nx;
            this.agent.y = ny;
            this.episodeSteps += 1;
            this.envSteps += 1;

            let reward = STEP_REWARD;
            let done = false;
            let reason = '';

            const cell = this.grid[ny][nx];
            if (cell.hazard) {
                reward = HAZARD_REWARD;
                done = true;
                reason = 'Hazard hit (-1). Episode ended.';
            } else if (nx === this.goal.x && ny === this.goal.y) {
                reward = GOAL_REWARD;
                done = true;
                this.goals += 1;
                this.meta.goals += 1;
                reason = 'Goal reached (+3).';
            } else if (cell.food) {
                reward = FOOD_REWARD;
                cell.food = false;
                this.placeRandomItems('food', 1);
                reason = 'Food collected (+1).';
            } else if (this.episodeSteps >= MAX_STEPS) {
                done = true;
                reason = 'Step limit reached.';
            }

            this.episodeReturn += reward;

            const nextState = this.getState();
            this.pushReplay({ s: state, a: action, r: reward, s2: nextState, done: done });

            this.trainFromReplay();
            if (this.envSteps % TARGET_SYNC === 0) {
                this.syncTarget();
            }
            this.decayEpsilon();

            if (reason) {
                this.message = reason;
            }

            if (done) {
                this.finishEpisode(reason);
            }
        }

        finishEpisode(reason) {
            this.lastReturn = this.episodeReturn;
            this.episodes += 1;
            this.returnHistory.push(this.lastReturn);
            if (this.returnHistory.length > 60) this.returnHistory.shift();

            if (this.meta.bestReturn === -Infinity || this.lastReturn > this.meta.bestReturn) {
                this.meta.bestReturn = this.lastReturn;
            }
            this.metaDirty = true;

            this.message = reason || 'Episode ended.';
            this.resumePhase = (this.phase === 'training') ? 'training' : 'watch';
            this.phase = 'over';
            this.overTimer = 0.45;

            this.agent.x = this.start.x;
            this.agent.y = this.start.y;
            this.episodeSteps = 0;
            this.episodeReturn = 0;
        }

        // ----------------------------------------------------------------- Modes

        startWatch() {
            this.phase = 'watch';
            this.trainingRemaining = 0;
            this.watchAccumulator = 0;
            this.overTimer = 0;
            this.message = 'Watching the current policy. Press TRAIN to speed-learn.';
            this.emitHud();
        }

        trainSteps(n) {
            const amount = Math.max(0, Math.floor(n || 0));
            if (amount <= 0) return;
            this.trainingRemaining += amount;
            this.phase = 'training';
            this.overTimer = 0;
            this.message = 'Training for ' + this.trainingRemaining + ' more env steps...';
            this.emitHud();
        }

        stopTraining() {
            this.trainingRemaining = 0;
            if (this.phase === 'training') {
                this.phase = 'watch';
                this.message = 'Training stopped. Watching the current policy.';
                this.saveBrain();
                this.saveMeta(true);
                this.emitHud();
            }
        }

        stop() {
            this.trainingRemaining = 0;
            this.overTimer = 0;
            this.phase = 'idle';
            this.message = 'Paused. Edit the world or press WATCH / TRAIN.';
            this.saveBrain();
            this.saveMeta(true);
            this.emitHud();
        }

        setMode(mode) {
            const allowed = ['FOOD', 'HAZARD', 'WALL', 'ERASE'];
            if (allowed.indexOf(mode) === -1) return;
            this.placeMode = mode;
            this.message = 'Placement mode: ' + mode + '. Click the grid to edit the world.';
            this.emitHud();
        }

        togglePolicy() {
            this.showPolicy = !this.showPolicy;
            this.policyTimer = 0;
            if (this.showPolicy) {
                this.computePolicyArrows();
                this.message = 'Policy arrows enabled.';
            } else {
                this.policyArrows = [];
                this.message = 'Policy arrows hidden.';
            }
            this.emitHud();
        }

        // --------------------------------------------------------------- Input

        getCanvasPos(event) {
            const rect = this.canvas.getBoundingClientRect();
            const scaleX = this.canvas.width / this.dpr / rect.width;
            const scaleY = this.canvas.height / this.dpr / rect.height;
            return {
                x: (event.clientX - rect.left) * scaleX,
                y: (event.clientY - rect.top) * scaleY
            };
        }

        applyPlacementAt(pos) {
            const x = Math.floor(pos.x / CELL);
            const y = Math.floor(pos.y / CELL);
            if (!this.inBounds(x, y)) return;
            if ((x === this.start.x && y === this.start.y) || (x === this.goal.x && y === this.goal.y)) {
                this.message = 'Start and goal cells are reserved.';
                this.emitHud();
                return;
            }

            const cell = this.grid[y][x];

            if (this.placeMode === 'ERASE') {
                cell.food = false;
                cell.hazard = false;
                cell.wall = false;
            } else if (this.placeMode === 'WALL') {
                const wasWall = cell.wall;
                cell.wall = !wasWall;
                if (cell.wall) {
                    cell.food = false;
                    cell.hazard = false;
                    if (this.agent.x === x && this.agent.y === y) {
                        this.agent.x = this.start.x;
                        this.agent.y = this.start.y;
                    }
                    if (!this.isReachable(this.start, this.goal)) {
                        cell.wall = false;
                        this.message = 'That wall would block the path to the goal.';
                        this.emitHud();
                        return;
                    }
                }
            } else if (this.placeMode === 'FOOD') {
                if (cell.wall) cell.wall = false;
                cell.food = !cell.food;
                if (cell.food) cell.hazard = false;
            } else if (this.placeMode === 'HAZARD') {
                if (cell.wall) cell.wall = false;
                cell.hazard = !cell.hazard;
                if (cell.hazard) cell.food = false;
            }

            this.policyArrows = [];
            this.policyTimer = 0;
            this.emitHud();
        }

        onPointerDown(event) {
            this.pointer.active = true;
            this.pointer.lastX = -1;
            this.pointer.lastY = -1;
            const pos = this.getCanvasPos(event);
            this.applyPlacementAt(pos);
        }

        onPointerMove(event) {
            if (!this.pointer.active) return;
            if (this.placeMode !== 'WALL' && this.placeMode !== 'ERASE') return;
            const pos = this.getCanvasPos(event);
            const x = Math.floor(pos.x / CELL);
            const y = Math.floor(pos.y / CELL);
            if (x === this.pointer.lastX && y === this.pointer.lastY) return;
            this.pointer.lastX = x;
            this.pointer.lastY = y;
            this.applyPlacementAt(pos);
        }

        onPointerUp() {
            this.pointer.active = false;
        }

        onPointerLeave() {
            this.pointer.active = false;
        }

        // -------------------------------------------------------------- Persistence

        loadMeta() {
            try {
                const raw = localStorage.getItem(META_KEY);
                if (!raw) return;
                const data = JSON.parse(raw);
                if (data && typeof data.bestReturn === 'number' && Number.isFinite(data.bestReturn)) {
                    this.meta.bestReturn = data.bestReturn;
                }
                if (data && typeof data.goals === 'number' && Number.isFinite(data.goals) && data.goals >= 0) {
                    this.meta.goals = Math.floor(data.goals);
                }
            } catch (error) {
                this.meta = { bestReturn: -Infinity, goals: 0 };
            }
        }

        saveMeta(force) {
            if (!this.metaDirty && !force) return;
            this.metaDirty = false;
            try {
                localStorage.setItem(META_KEY, JSON.stringify(this.meta));
            } catch (error) {
                // Ignore storage errors.
            }
        }

        loadBrain() {
            try {
                const raw = localStorage.getItem(BRAIN_KEY);
                if (!raw) return;
                const data = JSON.parse(raw);
                if (!data || !Array.isArray(data.flat)) return;
                const net = this.createNet();
                if (data.flat.length !== net.flatSize()) return;
                net.setFlat(data.flat);
                this.online = net;
                this.target = net.clone();
                if (typeof data.epsilon === 'number' && Number.isFinite(data.epsilon)) {
                    this.epsilon = clamp(data.epsilon, EPS_END, EPS_START);
                }
                if (typeof data.envSteps === 'number' && Number.isFinite(data.envSteps) && data.envSteps >= 0) {
                    this.envSteps = Math.floor(data.envSteps);
                }
            } catch (error) {
                // Ignore invalid saved brain.
            }
        }

        saveBrain() {
            try {
                const payload = {
                    flat: Array.from(this.online.getFlat()),
                    epsilon: this.epsilon,
                    envSteps: this.envSteps
                };
                localStorage.setItem(BRAIN_KEY, JSON.stringify(payload));
            } catch (error) {
                // Ignore storage errors.
            }
        }

        clearPersistedBrain() {
            try {
                localStorage.removeItem(BRAIN_KEY);
            } catch (error) {
                // Ignore storage errors.
            }
        }

        clearMeta() {
            this.meta = { bestReturn: -Infinity, goals: 0 };
            this.metaDirty = false;
            try {
                localStorage.removeItem(META_KEY);
            } catch (error) {
                // Ignore storage errors.
            }
        }

        // ---------------------------------------------------------------- Update

        loop(timestamp) {
            if (!this.running) return;
            const dt = Math.min(0.05, this.lastTimestamp ? (timestamp - this.lastTimestamp) / 1000 : 0.016);
            this.lastTimestamp = timestamp;

            this.update(dt);
            this.render();

            this.raf = requestAnimationFrame(this.loop);
        }

        update(dt) {
            if (this.phase === 'over') {
                this.overTimer -= dt;
                if (this.overTimer <= 0) {
                    this.overTimer = 0;
                    this.phase = this.resumePhase || 'watch';
                }
            } else if (this.phase === 'training') {
                this.runTrainingChunk();
            } else if (this.phase === 'watch') {
                this.watchAccumulator += dt;
                let steps = 0;
                while (this.watchAccumulator >= WATCH_STEP_INTERVAL && steps < WATCH_STEPS_PER_FRAME) {
                    this.watchAccumulator -= WATCH_STEP_INTERVAL;
                    this.stepEnvironment();
                    steps++;
                    if (this.phase === 'over') break;
                }
                if (steps === 0 && this.watchAccumulator > WATCH_STEP_INTERVAL * 4) {
                    this.watchAccumulator = 0;
                }
            }

            if (this.showPolicy) {
                this.policyTimer -= dt;
                if (this.policyTimer <= 0) {
                    this.computePolicyArrows();
                    this.policyTimer = 0.5;
                }
            }

            this.saveTimer += dt;
            if (this.saveTimer >= 5) {
                this.saveTimer = 0;
                this.saveMeta(false);
                this.saveBrain();
            }

            this.hudTimer += dt;
            if (this.hudTimer >= 0.1) {
                this.hudTimer = 0;
                this.emitHud();
            }
        }

        runTrainingChunk() {
            const budget = Math.min(TRAIN_CHUNK_STEPS, this.trainingRemaining);
            const start = performance.now();
            let done = 0;
            while (done < budget && this.trainingRemaining > 0 && this.phase === 'training') {
                this.stepEnvironment();
                if (this.phase === 'over') {
                    // Count the step, then let the brief over flash happen; training will resume after.
                    this.trainingRemaining--;
                    done++;
                    this.resumePhase = 'training';
                    break;
                }
                this.trainingRemaining--;
                done++;
                if ((done % 25) === 0 && (performance.now() - start) > 20) {
                    break;
                }
            }

            if (this.trainingRemaining <= 0 && this.phase !== 'over') {
                this.trainingRemaining = 0;
                this.phase = 'watch';
                this.message = 'Training batch finished. Watching the learned policy.';
                this.saveBrain();
                this.saveMeta(true);
            } else if (this.phase === 'training') {
                this.message = 'Training... ' + this.trainingRemaining + ' steps remaining.';
            }
        }

        computePolicyArrows() {
            const arrows = [];
            for (let y = 0; y < ROWS; y++) {
                for (let x = 0; x < COLS; x++) {
                    if (this.grid[y][x].wall) continue;
                    if (x === this.goal.x && y === this.goal.y) continue;
                    const state = this.stateForCell(x, y);
                    const q = this.online.forward(state);
                    const action = this.argmax(q);
                    arrows.push({ x: x, y: y, action: action });
                }
            }
            this.policyArrows = arrows;
        }

        stateForCell(x, y) {
            const goalDx = (this.goal.x - x) / (COLS - 1);
            const goalDy = (this.goal.y - y) / (ROWS - 1);
            const wallUp = this.isBlocked(x, y - 1) ? 1 : 0;
            const wallDown = this.isBlocked(x, y + 1) ? 1 : 0;
            const wallLeft = this.isBlocked(x - 1, y) ? 1 : 0;
            const wallRight = this.isBlocked(x + 1, y) ? 1 : 0;
            let foodDx = 0;
            let foodDy = 0;
            let bestDist = Infinity;
            for (let yy = 0; yy < ROWS; yy++) {
                for (let xx = 0; xx < COLS; xx++) {
                    if (!this.grid[yy][xx].food) continue;
                    const d = Math.abs(xx - x) + Math.abs(yy - y);
                    if (d < bestDist) {
                        bestDist = d;
                        foodDx = (xx - x) / (COLS - 1);
                        foodDy = (yy - y) / (ROWS - 1);
                    }
                }
            }
            return [
                x / (COLS - 1),
                y / (ROWS - 1),
                goalDx,
                goalDy,
                wallUp,
                wallDown,
                wallLeft,
                wallRight,
                foodDx,
                foodDy
            ];
        }

        // --------------------------------------------------------------- Rendering

        render() {
            const ctx = this.ctx;
            ctx.clearRect(0, 0, W, H);

            this.drawBackground(ctx);
            this.drawGrid(ctx);
            this.drawItems(ctx);
            this.drawGoal(ctx);
            if (this.showPolicy) this.drawPolicy(ctx);
            this.drawAgent(ctx);
            this.drawTopBar(ctx);
            this.drawSparkline(ctx);
            this.drawMessage(ctx);
        }

        drawBackground(ctx) {
            const grad = ctx.createLinearGradient(0, 0, 0, H);
            grad.addColorStop(0, '#0a1730');
            grad.addColorStop(1, '#09101f');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, W, H);

            const vignette = ctx.createRadialGradient(W * 0.5, H * 0.45, 80, W * 0.5, H * 0.5, 520);
            vignette.addColorStop(0, 'rgba(80, 227, 255, 0.05)');
            vignette.addColorStop(1, 'rgba(0, 0, 0, 0.35)');
            ctx.fillStyle = vignette;
            ctx.fillRect(0, 0, W, H);
        }

        drawGrid(ctx) {
            for (let y = 0; y < ROWS; y++) {
                for (let x = 0; x < COLS; x++) {
                    const px = x * CELL;
                    const py = y * CELL;
                    const cell = this.grid[y][x];

                    if (cell.wall) {
                        ctx.fillStyle = '#2f3f57';
                        ctx.fillRect(px + 1, py + 1, CELL - 2, CELL - 2);
                        ctx.strokeStyle = 'rgba(140, 170, 210, 0.25)';
                        ctx.strokeRect(px + 1, py + 1, CELL - 2, CELL - 2);
                        ctx.strokeStyle = 'rgba(255,255,255,0.05)';
                        ctx.beginPath();
                        ctx.moveTo(px + 8, py + CELL - 8);
                        ctx.lineTo(px + CELL - 8, py + 8);
                        ctx.stroke();
                    } else {
                        ctx.fillStyle = ((x + y) % 2 === 0) ? 'rgba(255,255,255,0.025)' : 'rgba(255,255,255,0.05)';
                        ctx.fillRect(px + 1, py + 1, CELL - 2, CELL - 2);
                    }

                    ctx.strokeStyle = 'rgba(120, 160, 220, 0.12)';
                    ctx.strokeRect(px, py, CELL, CELL);
                }
            }

            // Start marker
            const sx = this.start.x * CELL;
            const sy = this.start.y * CELL;
            ctx.fillStyle = 'rgba(120, 220, 255, 0.10)';
            ctx.fillRect(sx + 2, sy + 2, CELL - 4, CELL - 4);
            ctx.fillStyle = '#8ad7ff';
            ctx.font = 'bold 13px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('S', sx + CELL / 2, sy + CELL / 2);
        }

        drawItems(ctx) {
            for (let y = 0; y < ROWS; y++) {
                for (let x = 0; x < COLS; x++) {
                    const cell = this.grid[y][x];
                    const cx = x * CELL + CELL / 2;
                    const cy = y * CELL + CELL / 2;

                    if (cell.food) {
                        ctx.fillStyle = 'rgba(110, 231, 168, 0.18)';
                        ctx.beginPath();
                        ctx.arc(cx, cy, 16, 0, Math.PI * 2);
                        ctx.fill();
                        ctx.strokeStyle = '#6ee7a8';
                        ctx.lineWidth = 2.5;
                        ctx.beginPath();
                        ctx.moveTo(cx - 8, cy);
                        ctx.lineTo(cx + 8, cy);
                        ctx.moveTo(cx, cy - 8);
                        ctx.lineTo(cx, cy + 8);
                        ctx.stroke();
                        ctx.lineWidth = 1;
                    }

                    if (cell.hazard) {
                        ctx.fillStyle = 'rgba(255, 107, 129, 0.18)';
                        ctx.beginPath();
                        ctx.arc(cx, cy, 16, 0, Math.PI * 2);
                        ctx.fill();
                        ctx.fillStyle = '#ff6b81';
                        ctx.beginPath();
                        ctx.moveTo(cx, cy - 11);
                        ctx.lineTo(cx + 10, cy + 9);
                        ctx.lineTo(cx - 10, cy + 9);
                        ctx.closePath();
                        ctx.fill();
                        ctx.fillStyle = '#2a0f16';
                        ctx.font = 'bold 10px sans-serif';
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillText('!', cx, cy + 3);
                    }
                }
            }
        }

        drawGoal(ctx) {
            const cx = this.goal.x * CELL + CELL / 2;
            const cy = this.goal.y * CELL + CELL / 2;
            const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 250);
            const r = 16 + pulse * 2;

            const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 26);
            glow.addColorStop(0, 'rgba(255, 215, 120, 0.9)');
            glow.addColorStop(1, 'rgba(255, 160, 60, 0.05)');
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(cx, cy, 26, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = '#ffd166';
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(cx, cy, r * 0.45, 0, Math.PI * 2);
            ctx.stroke();
            ctx.lineWidth = 1;

            ctx.fillStyle = '#ffd166';
            ctx.font = 'bold 11px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('G', cx, cy);
        }

        drawPolicy(ctx) {
            ctx.save();
            ctx.strokeStyle = 'rgba(255, 209, 102, 0.75)';
            ctx.fillStyle = 'rgba(255, 209, 102, 0.75)';
            ctx.lineWidth = 1.5;
            for (const arrow of this.policyArrows) {
                const cx = arrow.x * CELL + CELL / 2;
                const cy = arrow.y * CELL + CELL / 2;
                const move = ACTIONS[arrow.action];
                const len = 12;
                const ex = cx + move.dx * len;
                const ey = cy + move.dy * len;
                ctx.beginPath();
                ctx.moveTo(cx - move.dx * 4, cy - move.dy * 4);
                ctx.lineTo(ex, ey);
                ctx.stroke();

                // Arrow head
                const angle = Math.atan2(move.dy, move.dx);
                ctx.beginPath();
                ctx.moveTo(ex, ey);
                ctx.lineTo(ex - 5 * Math.cos(angle - 0.6), ey - 5 * Math.sin(angle - 0.6));
                ctx.lineTo(ex - 5 * Math.cos(angle + 0.6), ey - 5 * Math.sin(angle + 0.6));
                ctx.closePath();
                ctx.fill();
            }
            ctx.restore();
        }

        drawAgent(ctx) {
            const cx = this.agent.x * CELL + CELL / 2;
            const cy = this.agent.y * CELL + CELL / 2;

            const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 22);
            glow.addColorStop(0, 'rgba(120, 235, 255, 0.95)');
            glow.addColorStop(1, 'rgba(80, 227, 255, 0.05)');
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(cx, cy, 22, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = '#50e3ff';
            ctx.beginPath();
            ctx.arc(cx, cy, 13, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = '#062a35';
            ctx.beginPath();
            ctx.arc(cx - 4, cy - 2, 2.2, 0, Math.PI * 2);
            ctx.arc(cx + 4, cy - 2, 2.2, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = '#062a35';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(cx, cy + 2, 4, 0.15 * Math.PI, 0.85 * Math.PI);
            ctx.stroke();
            ctx.lineWidth = 1;
        }

        drawTopBar(ctx) {
            ctx.fillStyle = 'rgba(6, 12, 24, 0.72)';
            ctx.fillRect(0, 0, W, 34);
            ctx.strokeStyle = 'rgba(120, 160, 220, 0.2)';
            ctx.beginPath();
            ctx.moveTo(0, 34);
            ctx.lineTo(W, 34);
            ctx.stroke();

            ctx.font = 'bold 12px sans-serif';
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            ctx.fillStyle = '#9edcff';
            ctx.fillText('Steps: ' + this.episodeSteps + '/' + MAX_STEPS, 12, 17);

            ctx.fillStyle = '#c8d8ef';
            ctx.fillText('Episode: ' + this.episodes, 170, 17);

            ctx.fillStyle = '#ffd166';
            ctx.fillText('Epsilon: ' + this.epsilon.toFixed(2), 300, 17);

            ctx.fillStyle = '#b7f5d0';
            const last = Number.isFinite(this.lastReturn) ? this.lastReturn.toFixed(2) : '0.00';
            const best = (this.meta.bestReturn === -Infinity) ? '--' : this.meta.bestReturn.toFixed(2);
            ctx.fillText('Last: ' + last + '   Best: ' + best, 450, 17);

            ctx.textAlign = 'right';
            ctx.fillStyle = this.phase === 'training' ? '#ffcf7a' : (this.phase === 'watch' ? '#7dd3fc' : '#9fb2c9');
            const phaseLabel = this.phase.toUpperCase();
            ctx.fillText(phaseLabel, W - 12, 17);
        }

        drawSparkline(ctx) {
            const data = this.returnHistory;
            const boxX = W - 210;
            const boxY = H - 88;
            const boxW = 200;
            const boxH = 78;

            ctx.fillStyle = 'rgba(6, 12, 24, 0.72)';
            ctx.fillRect(boxX, boxY, boxW, boxH);
            ctx.strokeStyle = 'rgba(120, 160, 220, 0.25)';
            ctx.strokeRect(boxX, boxY, boxW, boxH);

            ctx.fillStyle = '#9fb2c9';
            ctx.font = '10px sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText('Return per episode', boxX + 8, boxY + 6);

            if (!data.length) {
                ctx.fillStyle = 'rgba(200, 220, 245, 0.45)';
                ctx.fillText('No episodes yet', boxX + 8, boxY + 34);
                return;
            }

            let minV = Infinity;
            let maxV = -Infinity;
            for (let i = 0; i < data.length; i++) {
                if (data[i] < minV) minV = data[i];
                if (data[i] > maxV) maxV = data[i];
            }
            if (minV === maxV) {
                minV -= 1;
                maxV += 1;
            }

            const padL = 10;
            const padR = 10;
            const padT = 24;
            const padB = 10;
            const innerW = boxW - padL - padR;
            const innerH = boxH - padT - padB;

            // Zero line
            if (minV < 0 && maxV > 0) {
                const zy = boxY + padT + innerH * (1 - (0 - minV) / (maxV - minV));
                ctx.strokeStyle = 'rgba(255,255,255,0.15)';
                ctx.beginPath();
                ctx.moveTo(boxX + padL, zy);
                ctx.lineTo(boxX + boxW - padR, zy);
                ctx.stroke();
            }

            ctx.strokeStyle = '#6ee7a8';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            for (let i = 0; i < data.length; i++) {
                const t = data.length === 1 ? 0 : i / (data.length - 1);
                const x = boxX + padL + t * innerW;
                const y = boxY + padT + innerH * (1 - (data[i] - minV) / (maxV - minV));
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
            ctx.lineWidth = 1;
        }

        drawMessage(ctx) {
            const msg = this.message || '';
            if (!msg) return;
            ctx.font = '12px sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            const w = Math.min(620, ctx.measureText(msg).width + 20);
            ctx.fillStyle = 'rgba(6, 12, 24, 0.72)';
            ctx.fillRect(10, H - 30, w, 22);
            ctx.fillStyle = '#d9e8fb';
            ctx.fillText(msg, 20, H - 12);
        }

        // ------------------------------------------------------------------- HUD

        emitHud() {
            if (!this.onHud) return;
            const bestReturn = (this.meta.bestReturn === -Infinity) ? null : this.meta.bestReturn;
            this.onHud({
                phase: this.phase,
                steps: this.episodeSteps,
                episodes: this.episodes,
                epsilon: this.epsilon,
                bestReturn: bestReturn,
                goals: this.goals,
                food: this.countItems('food'),
                hazards: this.countItems('hazard'),
                mode: this.placeMode,
                training: this.phase === 'training' || this.trainingRemaining > 0,
                trainingRemaining: this.trainingRemaining,
                message: this.message,
                policy: this.showPolicy,
                lastReturn: this.lastReturn,
                envSteps: this.envSteps,
                totalGoals: this.meta.goals
            });
        }

        destroy() {
            this.running = false;
            if (this.raf) {
                cancelAnimationFrame(this.raf);
                this.raf = null;
            }
            this.canvas.removeEventListener('pointerdown', this.onPointerDown);
            this.canvas.removeEventListener('pointermove', this.onPointerMove);
            this.canvas.removeEventListener('pointerup', this.onPointerUp);
            this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
            this.saveMeta(true);
            this.saveBrain();
        }
    }

    window.RewardTrainer = RewardTrainer;
})();