/*
 * MiniArcadeGames.js
 * Twenty-five tiny 2D games sharing the ArcadeCore engine.
 */
(function () {
    'use strict';

    const A = window.ArcadeCore;
    const clamp = A.clamp;
    const lerp = A.lerp;
    const rand = A.rand;
    const randInt = A.randInt;
    const pick = A.pick;
    const shuffle = A.shuffle;
    const dist = A.dist;
    const g = A.g;
    const pal = A.pal;
    const games = [];

    function addGame(definition) { games.push(definition); }

    /* ------------------------------------------------------------------ */
    /* 1. NEON SNAKE                                                       */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'snake',
        title: 'NEON SNAKE',
        short: 'Eat. Grow. Do not bite yourself.',
        category: 'ARCADE',
        icon: '◉',
        accent: pal.mint,
        accentRgb: '124,255,203',
        description: 'The classic grid snake with a glow-up and a steadily increasing appetite.',
        controls: 'Arrow keys / WASD or the pad to steer',
        lives: 3,
        touch: true,
        tags: ['classic', 'grid'],
        create(api) {
            const cell = 36;
            const cols = 22;
            const rows = 14;
            const ox = (api.W - cols * cell) / 2;
            const oy = (api.H - rows * cell) / 2;
            let snake;
            let dir;
            let pending;
            let food;
            let acc = 0;
            let step = 0.13;

            function placeFood() {
                do {
                    food = { x: randInt(0, cols - 1), y: randInt(0, rows - 1) };
                } while (snake.some((s) => s.x === food.x && s.y === food.y));
            }

            function reset() {
                snake = [{ x: 10, y: 7 }, { x: 9, y: 7 }, { x: 8, y: 7 }];
                dir = { x: 1, y: 0 };
                pending = { x: 1, y: 0 };
                step = 0.13;
                acc = 0;
                placeFood();
            }
            reset();

            const directions = {
                ArrowLeft: [-1, 0], a: [-1, 0], A: [-1, 0],
                ArrowRight: [1, 0], d: [1, 0], D: [1, 0],
                ArrowUp: [0, -1], w: [0, -1], W: [0, -1],
                ArrowDown: [0, 1], s: [0, 1], S: [0, 1]
            };

            return {
                key(event) {
                    if (event.type !== 'down') return;
                    const d = directions[event.key];
                    if (!d) return;
                    if (d[0] === -dir.x && d[1] === -dir.y) return;
                    pending = { x: d[0], y: d[1] };
                },
                update(dt) {
                    acc += dt;
                    if (acc < step) return;
                    acc = 0;
                    dir = pending;
                    const head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
                    const hitWall = head.x < 0 || head.x >= cols || head.y < 0 || head.y >= rows;
                    const hitSelf = snake.some((s) => s.x === head.x && s.y === head.y);
                    if (hitWall || hitSelf) {
                        api.burst(ox + head.x * cell + cell / 2, oy + head.y * cell + cell / 2, pal.coral, 22);
                        api.loseLife();
                        if (api.status === 'playing') reset();
                        return;
                    }
                    snake.unshift(head);
                    if (head.x === food.x && head.y === food.y) {
                        api.addScore(10);
                        api.burst(ox + food.x * cell + cell / 2, oy + food.y * cell + cell / 2, pal.sun, 16);
                        api.sfx('good');
                        step = Math.max(0.065, step * 0.965);
                        placeFood();
                    } else {
                        snake.pop();
                    }
                },
                draw(ctx) {
                    g.roundRect(ctx, ox - 10, oy - 10, cols * cell + 20, rows * cell + 20, 22, 'rgba(10,18,38,0.92)', 'rgba(124,255,203,0.28)', 2);
                    for (let r = 0; r < rows; r++) {
                        for (let c = 0; c < cols; c++) {
                            ctx.fillStyle = (r + c) % 2 ? 'rgba(255,255,255,0.018)' : 'rgba(255,255,255,0.035)';
                            ctx.fillRect(ox + c * cell + 1, oy + r * cell + 1, cell - 2, cell - 2);
                        }
                    }
                    const fx = ox + food.x * cell + cell / 2;
                    const fy = oy + food.y * cell + cell / 2;
                    ctx.save();
                    ctx.shadowColor = pal.sun;
                    ctx.shadowBlur = 22;
                    g.star(ctx, fx, fy, 13, 5, 5, pal.sun);
                    ctx.restore();
                    snake.forEach((s, i) => {
                        const x = ox + s.x * cell + 3;
                        const y = oy + s.y * cell + 3;
                        const shade = i === 0 ? pal.mint : 'rgba(124,255,203,' + (0.88 - i * 0.018).toFixed(2) + ')';
                        g.roundRect(ctx, x, y, cell - 6, cell - 6, i === 0 ? 12 : 9, shade);
                    });
                    const hx = ox + snake[0].x * cell + cell / 2;
                    const hy = oy + snake[0].y * cell + cell / 2;
                    g.circle(ctx, hx + dir.x * 5 - 4, hy + dir.y * 5 - 4, 2.6, pal.ink);
                    g.circle(ctx, hx + dir.x * 5 + 4, hy + dir.y * 5 + 4, 2.6, pal.ink);
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 2. 2048 SHIFT                                                       */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'shift2048',
        title: '2048 SHIFT',
        short: 'Merge tiles. Chase the impossible.',
        category: 'PUZZLE',
        icon: '▦',
        accent: pal.sun,
        accentRgb: '255,224,102',
        description: 'Slide numbered tiles so equal values fuse. Reach 2048, then keep going.',
        controls: 'Arrow keys / WASD or swipe the stage',
        lives: 1,
        touch: true,
        tags: ['numbers', 'classic'],
        create(api) {
            const size = 4;
            const cell = 104;
            const gap = 10;
            const span = size * cell + (size - 1) * gap;
            const ox = (api.W - span) / 2;
            const oy = (api.H - span) / 2 - 6;
            let board = [];
            let anim = [];
            let swipeStart = null;
            let reached = false;

            function emptyAnim() {
                return Array.from({ length: size }, () => Array.from({ length: size }, () => ({ ox: 0, oy: 0, pop: 0 })));
            }

            function spawn() {
                const empty = [];
                for (let r = 0; r < size; r++) {
                    for (let c = 0; c < size; c++) if (!board[r][c]) empty.push([r, c]);
                }
                if (!empty.length) return;
                const spot = pick(empty);
                board[spot[0]][spot[1]] = Math.random() < 0.9 ? 2 : 4;
                anim[spot[0]][spot[1]] = { ox: 0, oy: 0, pop: 1 };
            }

            function canMove() {
                for (let r = 0; r < size; r++) {
                    for (let c = 0; c < size; c++) {
                        if (!board[r][c]) return true;
                        if (c + 1 < size && board[r][c] === board[r][c + 1]) return true;
                        if (r + 1 < size && board[r][c] === board[r + 1][c]) return true;
                    }
                }
                return false;
            }

            function collapse(line) {
                const items = line.map((v, i) => ({ v, from: i })).filter((o) => o.v > 0);
                const out = [];
                let gain = 0;
                for (let i = 0; i < items.length; i++) {
                    if (i + 1 < items.length && items[i].v === items[i + 1].v) {
                        const merged = items[i].v * 2;
                        out.push({ v: merged, from: items[i].from, pop: 1 });
                        gain += merged;
                        i++;
                    } else {
                        out.push(items[i]);
                    }
                }
                while (out.length < size) out.push({ v: 0, from: 0, pop: 0 });
                return { out, gain };
            }

            function move(dx, dy) {
                let changed = false;
                let gain = 0;
                const next = emptyAnim();
                const forward = !(dx > 0 || dy > 0);
                for (let lineIndex = 0; lineIndex < size; lineIndex++) {
                    const coords = [];
                    for (let i = 0; i < size; i++) coords.push(dx !== 0 ? [lineIndex, i] : [i, lineIndex]);
                    let line = coords.map((c) => board[c[0]][c[1]]);
                    if (!forward) line = line.slice().reverse();
                    const result = collapse(line);
                    gain += result.gain;
                    for (let i = 0; i < size; i++) {
                        const targetLine = forward ? i : size - 1 - i;
                        const dest = coords[targetLine];
                        const value = result.out[i].v;
                        if (board[dest[0]][dest[1]] !== value) changed = true;
                        board[dest[0]][dest[1]] = value;
                        const sourceLine = forward ? result.out[i].from : size - 1 - result.out[i].from;
                        const source = coords[sourceLine];
                        if (value) {
                            next[dest[0]][dest[1]] = {
                                ox: (source[0] - dest[0]) * (cell + gap),
                                oy: (source[1] - dest[1]) * (cell + gap),
                                pop: result.out[i].pop || 0
                            };
                        }
                    }
                }
                anim = next;
                if (!changed) return;
                api.addScore(gain);
                api.sfx(gain ? 'good' : 'flip');
                if (gain) {
                    const fx = ox + span / 2;
                    api.burst(fx, oy + span / 2, pal.sun, Math.min(30, gain / 16 + 8), { gravity: 40 });
                }
                spawn();
                if (!reached && board.some((row) => row.some((v) => v === 2048))) {
                    reached = true;
                    api.setExtra('TARGET', '2048 CLEAR');
                    api.sfx('win');
                }
                if (!canMove()) api.end('NO MOVES LEFT');
            }

            function tileColor(value) {
                const map = {
                    2: '#1D2B4D', 4: '#244269', 8: '#2C6C79', 16: '#3E8C74',
                    32: '#7BAE5C', 64: '#D2B454', 128: '#E89556', 256: '#E86E6E',
                    512: '#D958A0', 1024: '#A86BEE', 2048: '#62E6C8'
                };
                return map[value] || '#F2F6FF';
            }

            board = Array.from({ length: size }, () => Array(size).fill(0));
            anim = emptyAnim();
            spawn();
            spawn();

            return {
                key(event) {
                    if (event.type !== 'down') return;
                    const map = {
                        ArrowLeft: [-1, 0], a: [-1, 0], A: [-1, 0],
                        ArrowRight: [1, 0], d: [1, 0], D: [1, 0],
                        ArrowUp: [0, -1], w: [0, -1], W: [0, -1],
                        ArrowDown: [0, 1], s: [0, 1], S: [0, 1]
                    };
                    const d = map[event.key];
                    if (d) move(d[0], d[1]);
                },
                pointer(event) {
                    if (event.type === 'down') swipeStart = { x: event.x, y: event.y };
                    if (event.type === 'up' && swipeStart) {
                        const dx = event.x - swipeStart.x;
                        const dy = event.y - swipeStart.y;
                        if (Math.max(Math.abs(dx), Math.abs(dy)) > 34) {
                            if (Math.abs(dx) > Math.abs(dy)) move(dx > 0 ? 1 : -1, 0);
                            else move(0, dy > 0 ? 1 : -1);
                        }
                        swipeStart = null;
                    }
                },
                update(dt) {
                    const fade = Math.pow(0.0015, dt);
                    for (let r = 0; r < size; r++) {
                        for (let c = 0; c < size; c++) {
                            const a = anim[r][c];
                            a.ox *= fade;
                            a.oy *= fade;
                            a.pop = Math.max(0, a.pop - dt * 3.4);
                        }
                    }
                },
                draw(ctx) {
                    g.roundRect(ctx, ox - 18, oy - 18, span + 36, span + 36, 26, 'rgba(12,16,34,0.94)', 'rgba(255,224,102,0.25)', 2);
                    for (let r = 0; r < size; r++) {
                        for (let c = 0; c < size; c++) {
                            g.roundRect(ctx, ox + c * (cell + gap), oy + r * (cell + gap), cell, cell, 16, 'rgba(255,255,255,0.055)');
                        }
                    }
                    for (let r = 0; r < size; r++) {
                        for (let c = 0; c < size; c++) {
                            const value = board[r][c];
                            if (!value) continue;
                            const a = anim[r][c];
                            const x = ox + c * (cell + gap) + a.ox;
                            const y = oy + r * (cell + gap) + a.oy;
                            const scale = 1 + Math.sin(a.pop * Math.PI) * 0.12;
                            ctx.save();
                            ctx.translate(x + cell / 2, y + cell / 2);
                            ctx.scale(scale, scale);
                            g.roundRect(ctx, -cell / 2, -cell / 2, cell, cell, 16, tileColor(value), 'rgba(255,255,255,0.16)', 2);
                            const digits = String(value).length;
                            g.text(ctx, value, 0, 8, {
                                size: digits > 3 ? 32 : digits === 3 ? 40 : 48,
                                weight: 800,
                                align: 'center',
                                color: value > 64 ? '#0B1020' : pal.paper
                            });
                            ctx.restore();
                        }
                    }
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 3. BRICK BREAKER                                                    */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'breakout',
        title: 'BRICK BREAKER',
        short: 'One paddle. A wall of bricks.',
        category: 'ARCADE',
        icon: '▤',
        accent: pal.blue,
        accentRgb: '110,231,249',
        description: 'Bounce the ball, carve through the brick wall and keep it alive.',
        controls: 'Move mouse / finger · Arrow keys · Space to nudge',
        lives: 3,
        touch: true,
        tags: ['classic', 'ball'],
        create(api) {
            const paddle = { x: 415, y: 552, w: 130, h: 14 };
            const ball = { x: 480, y: 530, vx: 0, vy: 0, r: 9 };
            const cols = 8;
            const rows = 5;
            const bw = 100;
            const bh = 26;
            const gap = 8;
            const sx = (api.W - (cols * bw + (cols - 1) * gap)) / 2;
            const sy = 86;
            const colors = [pal.coral, '#FF9C73', pal.sun, '#9BE36B', pal.blue];
            let bricks = [];
            let wait = 0.35;

            function buildBricks() {
                bricks = [];
                for (let r = 0; r < rows; r++) {
                    for (let c = 0; c < cols; c++) {
                        bricks.push({ x: sx + c * (bw + gap), y: sy + r * (bh + gap), hp: r < 2 ? 2 : 1, r, c });
                    }
                }
            }

            function serve() {
                ball.x = paddle.x + paddle.w / 2;
                ball.y = paddle.y - ball.r - 2;
                ball.vx = rand(-70, 70);
                ball.vy = -340;
                wait = 0.35;
            }
            buildBricks();
            serve();

            return {
                pointer(event) {
                    if (event.type === 'down' || event.type === 'move') paddle.x = clamp(event.x - paddle.w / 2, 12, api.W - paddle.w - 12);
                },
                update(dt) {
                    if (api.keys.has('ArrowLeft') || api.keys.has('a') || api.keys.has('A')) paddle.x -= 520 * dt;
                    if (api.keys.has('ArrowRight') || api.keys.has('d') || api.keys.has('D')) paddle.x += 520 * dt;
                    paddle.x = clamp(paddle.x, 12, api.W - paddle.w - 12);
                    if (wait > 0) {
                        wait -= dt;
                        ball.x = paddle.x + paddle.w / 2;
                        ball.y = paddle.y - ball.r - 2;
                        if (wait <= 0) ball.vy = -340;
                        return;
                    }
                    ball.x += ball.vx * dt;
                    ball.y += ball.vy * dt;
                    if (ball.x - ball.r < 0) { ball.x = ball.r; ball.vx = Math.abs(ball.vx); }
                    if (ball.x + ball.r > api.W) { ball.x = api.W - ball.r; ball.vx = -Math.abs(ball.vx); }
                    if (ball.y - ball.r < 0) { ball.y = ball.r; ball.vy = Math.abs(ball.vy); }
                    if (ball.vy > 0 && ball.y + ball.r >= paddle.y && ball.y < paddle.y + paddle.h &&
                        ball.x >= paddle.x - ball.r && ball.x <= paddle.x + paddle.w + ball.r) {
                        ball.y = paddle.y - ball.r;
                        const offset = (ball.x - (paddle.x + paddle.w / 2)) / (paddle.w / 2);
                        ball.vx = clamp(offset * 380, -380, 380);
                        ball.vy = -Math.sqrt(Math.max(260, 370 * 370 - ball.vx * ball.vx)) * 0.95;
                        api.sfx('pop');
                    }
                    for (let i = 0; i < bricks.length; i++) {
                        const b = bricks[i];
                        if (b.hp <= 0) continue;
                        const closeX = clamp(ball.x, b.x, b.x + bw);
                        const closeY = clamp(ball.y, b.y, b.y + bh);
                        if (dist(ball.x, ball.y, closeX, closeY) < ball.r) {
                            const overlapX = Math.min(ball.x + ball.r - b.x, b.x + bw - (ball.x - ball.r));
                            const overlapY = Math.min(ball.y + ball.r - b.y, b.y + bh - (ball.y - ball.r));
                            if (overlapX < overlapY) ball.vx *= -1; else ball.vy *= -1;
                            b.hp--;
                            if (b.hp <= 0) {
                                api.addScore((rows - b.r) * 10);
                                api.burst(b.x + bw / 2, b.y + bh / 2, colors[b.r], 10, { gravity: 120 });
                                api.sfx('good');
                            }
                            break;
                        }
                    }
                    if (ball.y - ball.r > api.H) {
                        api.burst(ball.x, api.H - 10, pal.coral, 16);
                        api.loseLife();
                        if (api.status === 'playing') serve();
                    }
                    if (bricks.every((b) => b.hp <= 0)) api.end('STAGE CLEARED');
                },
                draw(ctx) {
                    bricks.forEach((b) => {
                        if (b.hp <= 0) return;
                        const color = colors[b.r];
                        g.roundRect(ctx, b.x, b.y, bw, bh, 7, color, 'rgba(255,255,255,0.28)', 1);
                        if (b.hp === 2) g.roundRect(ctx, b.x + 5, b.y + 5, bw - 10, bh - 10, 4, 'rgba(255,255,255,0.24)');
                    });
                    g.roundRect(ctx, paddle.x, paddle.y, paddle.w, paddle.h, 7, pal.blue, 'rgba(255,255,255,0.4)', 1);
                    ctx.save();
                    ctx.shadowColor = pal.blue;
                    ctx.shadowBlur = 22;
                    g.circle(ctx, ball.x, ball.y, ball.r, pal.paper);
                    ctx.restore();
                    g.line(ctx, 0, api.H - 6, api.W, api.H - 6, 'rgba(110,231,249,0.32)', 2);
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 4. PONG DUEL                                                        */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'pong',
        title: 'PONG DUEL',
        short: 'First to seven. Win and the CPU levels up.',
        category: 'ARCADE',
        icon: '◐',
        accent: pal.violet,
        accentRgb: '183,156,255',
        description: 'A sharp duel against a computer that gets faster and sharper every time you win. Level 10 is the limit and wants to stay there.',
        controls: 'Mouse / finger · W / S or arrows to move',
        lives: 1,
        touch: true,
        tags: ['classic', 'versus'],
        create(api) {
            const pw = 14;
            const ph = 92;
            const player = { y: api.H / 2 - ph / 2 };
            const ai = { y: api.H / 2 - ph / 2, aim: api.H / 2, clock: 0, offset: 0 };
            const ball = { x: api.W / 2, y: api.H / 2, vx: 330, vy: 190, r: 9 };
            const trail = [];
            let mine = 0;
            let theirs = 0;

            // Every win raises the CPU one level, up to level 10. The level is
            // kept between visits so the duel keeps getting tougher.
            const WINS_KEY = 'miniArcade.pongWins';
            let wins = 0;
            try { wins = parseInt(localStorage.getItem(WINS_KEY), 10) || 0; } catch (error) { wins = 0; }
            wins = clamp(wins, 0, 9);
            const level = Math.min(10, wins + 1);
            const skill = (level - 1) / 9;
            const aiSpeed = lerp(280, 720, skill);
            const aiReaction = lerp(0.36, 0.08, skill);
            const aiMiss = lerp(0.5, 0.14, skill);
            const aiAngle = lerp(300, 430, skill);

            function saveWins() {
                try { localStorage.setItem(WINS_KEY, String(wins)); } catch (error) { /* storage can be unavailable */ }
            }

            function aimY() {
                if (ball.vx <= 0) return api.H / 2;
                const targetX = api.W - 24 - pw - ball.r;
                const time = (targetX - ball.x) / ball.vx;
                const minY = 10 + ball.r;
                const maxY = api.H - 10 - ball.r;
                const span = maxY - minY;
                let y = ball.y + ball.vy * time - minY;
                y = ((y % (span * 2)) + span * 2) % (span * 2);
                return y <= span ? minY + y : minY + span * 2 - y;
            }

            function rollOffset() {
                ai.offset = Math.random() < aiMiss
                    ? (Math.random() < 0.5 ? -1 : 1) * rand(60, 110)
                    : rand(-12, 12);
            }

            function moveToward(current, target, maxStep) {
                if (current < target) return Math.min(current + maxStep, target);
                return Math.max(current - maxStep, target);
            }

            function serve(direction) {
                ball.x = api.W / 2;
                ball.y = api.H / 2 + rand(-60, 60);
                ball.vx = direction * (rand(330, 390) + skill * 90);
                ball.vy = rand(-210, 210);
                trail.length = 0;
                ai.clock = aiReaction;
                ai.aim = api.H / 2;
                rollOffset();
            }

            api.setExtra('MATCH', '0 : 0 · LV' + level);

            return {
                pointer(event) {
                    if (event.type === 'down' || event.type === 'move') player.y = clamp(event.y - ph / 2, 8, api.H - ph - 8);
                },
                update(dt) {
                    if (api.keys.has('ArrowUp') || api.keys.has('w') || api.keys.has('W')) player.y -= 480 * dt;
                    if (api.keys.has('ArrowDown') || api.keys.has('s') || api.keys.has('S')) player.y += 480 * dt;
                    player.y = clamp(player.y, 8, api.H - ph - 8);

                    ai.clock += dt;
                    if (ai.clock >= aiReaction) {
                        ai.clock = 0;
                        ai.aim = aimY() + (ball.vx > 0 ? ai.offset : ai.offset * 0.35);
                    }
                    const chase = ball.vx > 0 ? aiSpeed : aiSpeed * 0.55;
                    ai.y = clamp(moveToward(ai.y, ai.aim - ph / 2, chase * dt), 8, api.H - ph - 8);

                    trail.push({ x: ball.x, y: ball.y, life: 0.35 });
                    if (trail.length > 14) trail.shift();
                    trail.forEach((t) => { t.life -= dt; });

                    ball.x += ball.vx * dt;
                    ball.y += ball.vy * dt;
                    if (ball.y - ball.r < 10) { ball.y = 10 + ball.r; ball.vy = Math.abs(ball.vy); }
                    if (ball.y + ball.r > api.H - 10) { ball.y = api.H - 10 - ball.r; ball.vy = -Math.abs(ball.vy); }
                    if (ball.vx < 0 && ball.x - ball.r <= pw + 24 && ball.x > 10 &&
                        ball.y >= player.y && ball.y <= player.y + ph) {
                        ball.x = pw + 24 + ball.r;
                        const offset = (ball.y - (player.y + ph / 2)) / (ph / 2);
                        ball.vx = Math.min(920, Math.abs(ball.vx) * 1.035);
                        ball.vy = offset * 340;
                        rollOffset();
                        api.sfx('pop');
                    }
                    if (ball.vx > 0 && ball.x + ball.r >= api.W - 24 - pw && ball.x < api.W - 10 &&
                        ball.y >= ai.y && ball.y <= ai.y + ph) {
                        ball.x = api.W - 24 - pw - ball.r;
                        const offset = (ball.y - (ai.y + ph / 2)) / (ph / 2);
                        ball.vx = -Math.min(920, Math.abs(ball.vx) * 1.035);
                        ball.vy = offset * aiAngle;
                        api.sfx('pop');
                    }
                    if (ball.x < -20) {
                        theirs++;
                        api.setExtra('MATCH', mine + ' : ' + theirs + ' · LV' + level);
                        api.sfx('bad');
                        serve(1);
                    } else if (ball.x > api.W + 20) {
                        mine++;
                        api.setScore(mine);
                        api.setExtra('MATCH', mine + ' : ' + theirs + ' · LV' + level);
                        api.burst(api.W - 60, ball.y, pal.violet, 20);
                        api.sfx('good');
                        serve(-1);
                    }
                    if (mine >= 7) {
                        wins = Math.min(9, wins + 1);
                        saveWins();
                        api.end(level >= 10 ? 'YOU WIN · MAX CPU' : 'YOU WIN · CPU LV ' + Math.min(10, wins + 1));
                    } else if (theirs >= 7) {
                        api.end('AI WINS · CPU LV ' + level);
                    }
                },
                draw(ctx) {
                    g.line(ctx, api.W / 2, 12, api.W / 2, api.H - 12, 'rgba(255,255,255,0.16)', 2, [10, 14]);
                    g.roundRect(ctx, 24, player.y, pw, ph, 7, pal.mint, 'rgba(255,255,255,0.3)', 1);
                    g.roundRect(ctx, api.W - 24 - pw, ai.y, pw, ph, 7, pal.coral, 'rgba(255,255,255,0.3)', 1);
                    trail.forEach((t) => {
                        ctx.save();
                        ctx.globalAlpha = Math.max(0, t.life) * 0.5;
                        g.circle(ctx, t.x, t.y, ball.r * 0.8, pal.violet);
                        ctx.restore();
                    });
                    ctx.save();
                    ctx.shadowColor = pal.violet;
                    ctx.shadowBlur = 20;
                    g.circle(ctx, ball.x, ball.y, ball.r, pal.paper);
                    ctx.restore();
                    g.text(ctx, 'YOU', 30, 40, { size: 15, color: pal.mint, weight: 800 });
                    g.text(ctx, 'CPU', api.W - 30, 40, { size: 15, color: pal.coral, weight: 800, align: 'right' });
                    g.text(ctx, mine + ' : ' + theirs, api.W / 2, 42, { size: 22, color: pal.paper, weight: 800, align: 'center' });
                    g.text(ctx, 'CPU LV ' + level + ' / 10', api.W / 2, 64, { size: 12, color: pal.muted, weight: 700, align: 'center' });
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 5. SKY HOP                                                          */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'skyhop',
        title: 'SKY HOP',
        short: 'Flap through the gaps. Stay calm.',
        category: 'ARCADE',
        icon: '✦',
        accent: pal.sun,
        accentRgb: '255,224,102',
        description: 'A one-button flight between neon pillars. Timing is everything.',
        controls: 'Tap / click / Space / ↑ to flap',
        lives: 1,
        touch: true,
        tags: ['one button', 'endless'],
        create(api) {
            const bird = { x: 280, y: 300, vy: 0, r: 16 };
            const pipes = [];
            let spawnTimer = 0.25;
            const gap = 176;
            const pw = 84;

            function flap() {
                bird.vy = -340;
                api.sfx('pop');
            }

            return {
                key(event) {
                    if (event.type === 'down' && (event.key === ' ' || event.key === 'ArrowUp' || event.key === 'w' || event.key === 'W')) flap();
                },
                pointer(event) { if (event.type === 'down') flap(); },
                update(dt) {
                    bird.vy += 980 * dt;
                    bird.y += bird.vy * dt;
                    spawnTimer -= dt;
                    if (spawnTimer <= 0) {
                        pipes.push({ x: api.W + 30, gapY: rand(130, api.H - gap - 70), passed: false });
                        spawnTimer = 1.32;
                    }
                    for (let i = pipes.length - 1; i >= 0; i--) {
                        const p = pipes[i];
                        p.x -= 235 * dt;
                        if (!p.passed && p.x + pw < bird.x) {
                            p.passed = true;
                            api.addScore(1);
                            api.sfx('good');
                        }
                        const overlap = bird.x + bird.r > p.x && bird.x - bird.r < p.x + pw;
                        if (overlap && (bird.y - bird.r < p.gapY || bird.y + bird.r > p.gapY + gap)) {
                            api.burst(bird.x, bird.y, pal.coral, 26);
                            api.end('CRASHED');
                            return;
                        }
                        if (p.x + pw < -20) pipes.splice(i, 1);
                    }
                    if (bird.y - bird.r < 0 || bird.y + bird.r > api.H) {
                        api.burst(bird.x, bird.y, pal.coral, 26);
                        api.end('CRASHED');
                    }
                },
                draw(ctx) {
                    const sky = ctx.createLinearGradient(0, 0, 0, api.H);
                    sky.addColorStop(0, '#132A52');
                    sky.addColorStop(1, '#241A44');
                    ctx.fillStyle = sky;
                    ctx.fillRect(0, 0, api.W, api.H);
                    for (let i = 0; i < 5; i++) {
                        const x = ((i * 230 - api.elapsed * 18) % (api.W + 240) + api.W + 240) % (api.W + 240) - 120;
                        g.circle(ctx, x, 90 + (i % 3) * 62, 26 + (i % 2) * 12, 'rgba(255,255,255,0.06)');
                    }
                    pipes.forEach((p) => {
                        g.roundRect(ctx, p.x, 0, pw, p.gapY, 8, '#3BB58C', 'rgba(255,255,255,0.35)', 2);
                        g.roundRect(ctx, p.x - 7, p.gapY - 22, pw + 14, 22, 6, '#57D6A6', 'rgba(255,255,255,0.4)', 2);
                        g.roundRect(ctx, p.x, p.gapY + gap, pw, api.H - p.gapY - gap, 8, '#3BB58C', 'rgba(255,255,255,0.35)', 2);
                        g.roundRect(ctx, p.x - 7, p.gapY + gap, pw + 14, 22, 6, '#57D6A6', 'rgba(255,255,255,0.4)', 2);
                    });
                    ctx.save();
                    ctx.translate(bird.x, bird.y);
                    ctx.rotate(clamp(bird.vy / 620, -0.5, 1.05));
                    ctx.shadowColor = pal.sun;
                    ctx.shadowBlur = 18;
                    g.circle(ctx, 0, 0, bird.r, pal.sun);
                    ctx.restore();
                    g.circle(ctx, bird.x + 7, bird.y - 4, 3, pal.ink);
                    g.poly(ctx, [[bird.x - 15, bird.y + 3], [bird.x - 25, bird.y + 12], [bird.x - 8, bird.y + 12]], '#FF9C73');
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 6. METEOR DODGE                                                     */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'dodge',
        title: 'METEOR DODGE',
        short: 'Survive the falling sky.',
        category: 'REFLEX',
        icon: '☄',
        accent: pal.coral,
        accentRgb: '255,122,144',
        description: 'Weave a tiny ship through an increasingly rude meteor shower.',
        controls: 'Mouse / finger · Arrows / WASD · the pad',
        lives: 3,
        touch: true,
        tags: ['survival', 'reflex'],
        create(api) {
            const ship = { x: api.W / 2, y: api.H - 90, r: 15 };
            const rocks = [];
            let spawnTimer = 0.25;
            let lastPointer = { x: ship.x, y: ship.y };

            return {
                update(dt) {
                    let movedByKey = false;
                    const speed = 360;
                    if (api.keys.has('ArrowLeft') || api.keys.has('a') || api.keys.has('A')) { ship.x -= speed * dt; movedByKey = true; }
                    if (api.keys.has('ArrowRight') || api.keys.has('d') || api.keys.has('D')) { ship.x += speed * dt; movedByKey = true; }
                    if (api.keys.has('ArrowUp') || api.keys.has('w') || api.keys.has('W')) { ship.y -= speed * dt; movedByKey = true; }
                    if (api.keys.has('ArrowDown') || api.keys.has('s') || api.keys.has('S')) { ship.y += speed * dt; movedByKey = true; }
                    if (!movedByKey && api.pointer.inside &&
                        dist(api.pointer.x, api.pointer.y, lastPointer.x, lastPointer.y) > 0.4) {
                        ship.x = lerp(ship.x, api.pointer.x, clamp(dt * 9, 0, 1));
                        ship.y = lerp(ship.y, api.pointer.y, clamp(dt * 9, 0, 1));
                    }
                    lastPointer = { x: api.pointer.x, y: api.pointer.y };
                    ship.x = clamp(ship.x, 22, api.W - 22);
                    ship.y = clamp(ship.y, 40, api.H - 24);

                    spawnTimer -= dt;
                    if (spawnTimer <= 0) {
                        const r = rand(10, 26);
                        rocks.push({
                            x: rand(r, api.W - r), y: -r - 10, r,
                            vy: rand(180, 260) + api.elapsed * 3.2,
                            vx: rand(-35, 35), rot: rand(0, 6), spin: rand(-3, 3),
                            sides: randInt(6, 9)
                        });
                        spawnTimer = Math.max(0.18, 0.62 - api.elapsed * 0.005);
                    }
                    for (let i = rocks.length - 1; i >= 0; i--) {
                        const rock = rocks[i];
                        rock.x += rock.vx * dt;
                        rock.y += rock.vy * dt;
                        rock.rot += rock.spin * dt;
                        if (dist(rock.x, rock.y, ship.x, ship.y) < rock.r + ship.r - 3) {
                            api.burst(rock.x, rock.y, pal.coral, 20);
                            api.sfx('bad');
                            api.loseLife();
                            rocks.splice(i, 1);
                            if (api.status !== 'playing') return;
                            continue;
                        }
                        if (rock.y - rock.r > api.H) rocks.splice(i, 1);
                    }
                    api.addScore(dt * 12);
                },
                draw(ctx) {
                    ctx.save();
                    ctx.globalAlpha = 0.28;
                    for (let i = 0; i < 34; i++) {
                        const x = (i * 137.5) % api.W;
                        const y = (i * 83.3 + api.elapsed * 26) % api.H;
                        g.circle(ctx, x, y, 1.2 + (i % 3) * 0.5, pal.paper);
                    }
                    ctx.restore();
                    rocks.forEach((rock) => {
                        const pts = [];
                        for (let i = 0; i < rock.sides; i++) {
                            const a = rock.rot + i * Math.PI * 2 / rock.sides;
                            const rr = rock.r * (0.78 + 0.22 * Math.sin(i * 5.3));
                            pts.push([rock.x + Math.cos(a) * rr, rock.y + Math.sin(a) * rr]);
                        }
                        g.poly(ctx, pts, '#5B4A74', 'rgba(255,122,144,0.65)', 2);
                        g.circle(ctx, rock.x - rock.r * 0.25, rock.y - rock.r * 0.25, rock.r * 0.16, 'rgba(255,255,255,0.18)');
                    });
                    ctx.save();
                    ctx.translate(ship.x, ship.y);
                    ctx.shadowColor = pal.mint;
                    ctx.shadowBlur = 20;
                    g.poly(ctx, [[0, -20], [14, 16], [0, 9], [-14, 16]], pal.mint);
                    ctx.restore();
                    g.circle(ctx, ship.x, ship.y + 3, 3, pal.ink);
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 7. STAR BLASTER                                                     */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'blaster',
        title: 'STAR BLASTER',
        short: 'Hold the line. Fire everything.',
        category: 'ARCADE',
        icon: '✧',
        accent: pal.blue,
        accentRgb: '110,231,249',
        description: 'Auto-firing space shooter with descending waves and very tiny explosions.',
        controls: 'Mouse / finger · Arrows / WASD · the pad',
        lives: 3,
        touch: true,
        tags: ['space', 'shooter'],
        create(api) {
            const ship = { x: api.W / 2, y: api.H - 70 };
            const bullets = [];
            const enemies = [];
            let fireTimer = 0;
            let spawnTimer = 0.2;
            let lastPointer = { x: ship.x, y: ship.y };

            return {
                update(dt) {
                    let moved = false;
                    if (api.keys.has('ArrowLeft') || api.keys.has('a') || api.keys.has('A')) { ship.x -= 430 * dt; moved = true; }
                    if (api.keys.has('ArrowRight') || api.keys.has('d') || api.keys.has('D')) { ship.x += 430 * dt; moved = true; }
                    if (!moved && api.pointer.inside && dist(api.pointer.x, api.pointer.y, lastPointer.x, lastPointer.y) > 0.4) {
                        ship.x = lerp(ship.x, api.pointer.x, clamp(dt * 10, 0, 1));
                    }
                    lastPointer = { x: api.pointer.x, y: api.pointer.y };
                    ship.x = clamp(ship.x, 24, api.W - 24);

                    fireTimer -= dt;
                    if (fireTimer <= 0) {
                        bullets.push({ x: ship.x - 7, y: ship.y - 12, vy: -620 });
                        bullets.push({ x: ship.x + 7, y: ship.y - 12, vy: -620 });
                        fireTimer = 0.19;
                        api.sfx('flip');
                    }
                    spawnTimer -= dt;
                    if (spawnTimer <= 0) {
                        const count = api.elapsed > 22 ? 3 : api.elapsed > 10 ? 2 : 1;
                        for (let i = 0; i < count; i++) {
                            enemies.push({
                                x: rand(40, api.W - 40), y: -30 - i * 46,
                                r: 17, vy: 105 + api.elapsed * 1.8 + rand(-20, 30),
                                phase: rand(0, 6), hp: api.elapsed > 26 ? 2 : 1
                            });
                        }
                        spawnTimer = Math.max(0.45, 1.05 - api.elapsed * 0.012);
                    }
                    for (let i = bullets.length - 1; i >= 0; i--) {
                        bullets[i].y += bullets[i].vy * dt;
                        if (bullets[i].y < -20) bullets.splice(i, 1);
                    }
                    for (let i = enemies.length - 1; i >= 0; i--) {
                        const e = enemies[i];
                        e.y += e.vy * dt;
                        e.x += Math.sin(api.elapsed * 2 + e.phase) * 28 * dt;
                        let destroyed = false;
                        for (let j = bullets.length - 1; j >= 0; j--) {
                            if (dist(bullets[j].x, bullets[j].y, e.x, e.y) < e.r + 5) {
                                bullets.splice(j, 1);
                                e.hp--;
                                if (e.hp <= 0) {
                                    api.addScore(25);
                                    api.burst(e.x, e.y, pal.coral, 16);
                                    api.sfx('good');
                                    enemies.splice(i, 1);
                                    destroyed = true;
                                } else {
                                    api.burst(e.x, e.y, pal.sun, 6, { speed: 80 });
                                }
                                break;
                            }
                        }
                        if (destroyed) continue;
                        if (dist(e.x, e.y, ship.x, ship.y) < e.r + 13 || e.y > api.H + 24) {
                            api.burst(e.x, Math.min(e.y, api.H - 10), pal.coral, 18);
                            api.loseLife();
                            enemies.splice(i, 1);
                            if (api.status !== 'playing') return;
                        }
                    }
                },
                draw(ctx) {
                    ctx.save();
                    ctx.globalAlpha = 0.3;
                    for (let i = 0; i < 40; i++) {
                        const y = (i * 71.7 + api.elapsed * 60) % api.H;
                        g.circle(ctx, (i * 181.3) % api.W, y, 1 + (i % 2), pal.paper);
                    }
                    ctx.restore();
                    enemies.forEach((e) => {
                        g.poly(ctx, [
                            [e.x, e.y + e.r], [e.x + e.r, e.y], [e.x + e.r * 0.4, e.y - e.r],
                            [e.x - e.r * 0.4, e.y - e.r], [e.x - e.r, e.y]
                        ], '#6C4A8A', pal.coral, 2);
                        g.circle(ctx, e.x, e.y, 4, pal.sun);
                    });
                    bullets.forEach((b) => g.roundRect(ctx, b.x - 2, b.y - 8, 4, 16, 2, pal.sun));
                    ctx.save();
                    ctx.translate(ship.x, ship.y);
                    ctx.shadowColor = pal.blue;
                    ctx.shadowBlur = 18;
                    g.poly(ctx, [[0, -20], [16, 15], [0, 7], [-16, 15]], pal.blue);
                    ctx.restore();
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 8. STAR CATCH                                                       */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'catch',
        title: 'STAR CATCH',
        short: 'Catch stars. Dodge bombs.',
        category: 'REFLEX',
        icon: '✷',
        accent: pal.sun,
        accentRgb: '255,224,102',
        description: 'A forty-five second scramble for falling treasures and combo multipliers.',
        controls: 'Mouse / finger · Arrows / WASD · the pad',
        lives: 3,
        time: 45,
        touch: true,
        tags: ['catch', 'timer'],
        create(api) {
            const basket = { x: api.W / 2, y: api.H - 56, w: 120 };
            const items = [];
            let spawnTimer = 0.2;
            let combo = 1;
            let lastPointer = { x: basket.x, y: basket.y };

            function spawn() {
                const roll = Math.random();
                const type = roll < 0.18 ? 'bomb' : roll < 0.42 ? 'gem' : 'star';
                items.push({
                    x: rand(40, api.W - 40), y: -24, type,
                    vy: rand(150, 210) + api.elapsed * 2.4,
                    r: type === 'bomb' ? 18 : 14,
                    spin: rand(0, 6)
                });
            }

            return {
                update(dt) {
                    let moved = false;
                    if (api.keys.has('ArrowLeft') || api.keys.has('a') || api.keys.has('A')) { basket.x -= 460 * dt; moved = true; }
                    if (api.keys.has('ArrowRight') || api.keys.has('d') || api.keys.has('D')) { basket.x += 460 * dt; moved = true; }
                    if (!moved && api.pointer.inside && dist(api.pointer.x, api.pointer.y, lastPointer.x, lastPointer.y) > 0.4) {
                        basket.x = lerp(basket.x, api.pointer.x, clamp(dt * 11, 0, 1));
                    }
                    lastPointer = { x: api.pointer.x, y: api.pointer.y };
                    basket.x = clamp(basket.x, basket.w / 2, api.W - basket.w / 2);
                    spawnTimer -= dt;
                    if (spawnTimer <= 0) { spawn(); spawnTimer = Math.max(0.28, 0.68 - api.elapsed * 0.006); }
                    for (let i = items.length - 1; i >= 0; i--) {
                        const it = items[i];
                        it.y += it.vy * dt;
                        it.spin += dt * 2;
                        if (it.y > basket.y - 22 && it.y < basket.y + 16 && Math.abs(it.x - basket.x) < basket.w / 2 + it.r * 0.5) {
                            if (it.type === 'bomb') {
                                api.burst(it.x, it.y, pal.coral, 20);
                                api.sfx('bad');
                                api.loseLife();
                                combo = 1;
                                if (api.status !== 'playing') return;
                            } else {
                                const value = it.type === 'gem' ? 25 : 10;
                                api.addScore(value * combo);
                                api.burst(it.x, it.y, it.type === 'gem' ? pal.violet : pal.sun, 14);
                                api.sfx('good');
                                combo = Math.min(6, combo + 1);
                            }
                            api.setExtra('COMBO', 'x' + combo);
                            items.splice(i, 1);
                            continue;
                        }
                        if (it.y > api.H + 30) {
                            if (it.type !== 'bomb') combo = 1;
                            api.setExtra('COMBO', 'x' + combo);
                            items.splice(i, 1);
                        }
                    }
                },
                draw(ctx) {
                    ctx.save();
                    ctx.globalAlpha = 0.32;
                    for (let i = 0; i < 26; i++) {
                        const x = (i * 223.7) % api.W;
                        const y = (i * 97.1 + api.elapsed * 18) % api.H;
                        g.circle(ctx, x, y, 1.5, pal.paper);
                    }
                    ctx.restore();
                    items.forEach((it) => {
                        ctx.save();
                        ctx.translate(it.x, it.y);
                        ctx.rotate(it.spin);
                        if (it.type === 'bomb') {
                            g.circle(ctx, 0, 0, it.r, '#2B2340', pal.coral, 2);
                            g.line(ctx, -5, -5, 5, 5, pal.coral, 2);
                            g.line(ctx, 5, -5, -5, 5, pal.coral, 2);
                        } else if (it.type === 'gem') {
                            g.poly(ctx, [[0, -it.r], [it.r, 0], [0, it.r], [-it.r, 0]], pal.violet, 'rgba(255,255,255,0.5)', 2);
                        } else {
                            ctx.shadowColor = pal.sun;
                            ctx.shadowBlur = 16;
                            g.star(ctx, 0, 0, it.r, it.r * 0.42, 5, pal.sun);
                        }
                        ctx.restore();
                    });
                    g.roundRect(ctx, basket.x - basket.w / 2, basket.y, basket.w, 34, 12, pal.mint, 'rgba(255,255,255,0.4)', 2);
                    g.roundRect(ctx, basket.x - basket.w / 2 + 8, basket.y + 8, basket.w - 16, 8, 4, 'rgba(7,11,20,0.35)');
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 9. MOLE PATROL                                                      */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'whack',
        title: 'MOLE PATROL',
        short: 'Nine holes. Too many moles.',
        category: 'REFLEX',
        icon: '◕',
        accent: pal.coral,
        accentRgb: '255,122,144',
        description: 'Tap the little troublemakers before they duck back underground.',
        controls: 'Tap / click a hole',
        lives: 3,
        time: 30,
        touch: true,
        tags: ['tap', 'timer'],
        create(api) {
            const holes = [];
            const cols = 3;
            const rows = 3;
            const cw = 190;
            const ch = 150;
            const ox = (api.W - cols * cw) / 2;
            const oy = (api.H - rows * ch) / 2 - 10;
            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < cols; c++) holes.push({ x: ox + c * cw + cw / 2, y: oy + r * ch + ch / 2, mole: null });
            }
            let spawnTimer = 0.35;
            let combo = 1;
            api.setExtra('COMBO', 'x1');

            return {
                pointer(event) {
                    if (event.type !== 'down') return;
                    let chosen = -1;
                    for (let i = 0; i < holes.length; i++) {
                        if (dist(event.x, event.y, holes[i].x, holes[i].y) < 62) { chosen = i; break; }
                    }
                    if (chosen < 0) return;
                    const hole = holes[chosen];
                    if (!hole.mole) {
                        api.burst(hole.x, hole.y - 10, pal.coral, 8, { speed: 90 });
                        api.sfx('bad');
                        api.loseLife();
                        combo = 1;
                        api.setExtra('COMBO', 'x1');
                        return;
                    }
                    api.addScore(10 * combo);
                    api.burst(hole.x, hole.y - 16, pal.sun, 16);
                    api.sfx('good');
                    combo = Math.min(5, combo + 1);
                    api.setExtra('COMBO', 'x' + combo);
                    hole.mole = null;
                },
                update(dt) {
                    spawnTimer -= dt;
                    if (spawnTimer <= 0) {
                        const free = holes.filter((h) => !h.mole);
                        if (free.length) {
                            const hole = pick(free);
                            hole.mole = { t: 0, duration: Math.max(0.62, 1.15 - api.elapsed * 0.012) };
                        }
                        spawnTimer = Math.max(0.36, 0.78 - api.elapsed * 0.008);
                    }
                    holes.forEach((hole) => {
                        if (!hole.mole) return;
                        hole.mole.t += dt;
                        if (hole.mole.t >= hole.mole.duration) {
                            hole.mole = null;
                            combo = 1;
                            api.setExtra('COMBO', 'x1');
                        }
                    });
                },
                draw(ctx) {
                    holes.forEach((hole, i) => {
                        ctx.save();
                        ctx.fillStyle = 'rgba(5,8,18,0.75)';
                        ctx.beginPath();
                        ctx.ellipse(hole.x, hole.y + 26, 66, 24, 0, 0, Math.PI * 2);
                        ctx.fill();
                        ctx.strokeStyle = 'rgba(255,122,144,0.22)';
                        ctx.lineWidth = 2;
                        ctx.stroke();
                        ctx.restore();
                        if (!hole.mole) {
                            g.text(ctx, String(i + 1), hole.x, hole.y + 32, { size: 12, color: 'rgba(154,167,199,0.35)', align: 'center', font: "'Space Mono', monospace" });
                            return;
                        }
                        const progress = clamp(hole.mole.t / 0.16, 0, 1) * clamp((hole.mole.duration - hole.mole.t) / 0.16, 0, 1);
                        const rise = 58 * progress;
                        const my = hole.y + 16 - rise;
                        ctx.save();
                        ctx.beginPath();
                        ctx.rect(hole.x - 62, hole.y - 56, 124, 74);
                        ctx.clip();
                        g.circle(ctx, hole.x - 18, my - 25, 9, '#8C5A66');
                        g.circle(ctx, hole.x + 18, my - 25, 9, '#8C5A66');
                        g.circle(ctx, hole.x, my, 30, '#B9727D', 'rgba(255,255,255,0.25)', 2);
                        g.circle(ctx, hole.x - 10, my - 4, 3.4, pal.ink);
                        g.circle(ctx, hole.x + 10, my - 4, 3.4, pal.ink);
                        g.line(ctx, hole.x - 8, my + 12, hole.x + 8, my + 12, pal.ink, 2);
                        ctx.restore();
                    });
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 10. MEMORY FLIP                                                     */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'memory',
        title: 'MEMORY FLIP',
        short: 'Eight pairs. One honest memory.',
        category: 'BRAIN',
        icon: '◇',
        accent: pal.violet,
        accentRgb: '183,156,255',
        description: 'Flip two cards at a time and clear the board in as few moves as you can.',
        controls: 'Tap / click two cards',
        lives: 1,
        touch: true,
        tags: ['memory', 'cards'],
        create(api) {
            const symbols = ['★', '●', '▲', '◆', '♥', '☾', '✿', '⚡'];
            const cards = shuffle(symbols.concat(symbols)).map((symbol) => ({ symbol, open: false, matched: false, flip: 0 }));
            const cell = 106;
            const gap = 12;
            const cols = 4;
            const ow = cols * cell + (cols - 1) * gap;
            const ox = (api.W - ow) / 2;
            const oy = (api.H - ow) / 2 - 6;
            let first = null;
            let second = null;
            let revealTimer = 0;
            let moves = 0;
            api.setExtra('MOVES', 0);

            function cardAt(x, y) {
                for (let i = 0; i < cards.length; i++) {
                    const cx = ox + (i % cols) * (cell + gap);
                    const cy = oy + Math.floor(i / cols) * (cell + gap);
                    if (x >= cx && x <= cx + cell && y >= cy && y <= cy + cell) return i;
                }
                return -1;
            }

            return {
                pointer(event) {
                    if (event.type !== 'down' || revealTimer > 0) return;
                    const index = cardAt(event.x, event.y);
                    if (index < 0) return;
                    const card = cards[index];
                    if (card.open || card.matched) return;
                    card.open = true;
                    api.sfx('flip');
                    if (!first) { first = card; return; }
                    second = card;
                    moves++;
                    api.setExtra('MOVES', moves);
                    if (first.symbol === second.symbol) {
                        first.matched = true;
                        second.matched = true;
                        api.addScore(25);
                        api.burst(event.x, event.y, pal.violet, 14);
                        api.sfx('good');
                        first = null;
                        second = null;
                        if (cards.every((c) => c.matched)) {
                            api.addScore(Math.max(0, 140 - moves * 3));
                            api.end('ALL MATCHED');
                        }
                    } else {
                        revealTimer = 0.72;
                    }
                },
                update(dt) {
                    if (revealTimer > 0) {
                        revealTimer -= dt;
                        if (revealTimer <= 0) {
                            if (first) first.open = false;
                            if (second) second.open = false;
                            first = null;
                            second = null;
                        }
                    }
                    cards.forEach((card) => {
                        card.flip = lerp(card.flip, card.open || card.matched ? 1 : 0, clamp(dt * 12, 0, 1));
                    });
                },
                draw(ctx) {
                    cards.forEach((card, i) => {
                        const x = ox + (i % cols) * (cell + gap);
                        const y = oy + Math.floor(i / cols) * (cell + gap);
                        const scale = Math.max(0.06, Math.abs(card.flip * 2 - 1));
                        ctx.save();
                        ctx.translate(x + cell / 2, y + cell / 2);
                        ctx.scale(scale, 1);
                        if (card.flip > 0.5) {
                            g.roundRect(ctx, -cell / 2, -cell / 2, cell, cell, 18,
                                card.matched ? 'rgba(124,255,203,0.16)' : 'rgba(183,156,255,0.16)',
                                card.matched ? pal.mint : 'rgba(183,156,255,0.6)', 2);
                            g.text(ctx, card.symbol, 0, 16, { size: 46, align: 'center', color: card.matched ? pal.mint : pal.paper });
                        } else {
                            g.roundRect(ctx, -cell / 2, -cell / 2, cell, cell, 18, 'rgba(28,36,70,0.96)', 'rgba(255,255,255,0.12)', 2);
                            g.text(ctx, '?', 0, 18, { size: 40, align: 'center', color: 'rgba(183,156,255,0.45)', weight: 800 });
                        }
                        ctx.restore();
                    });
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 11. LIGHTS OUT                                                      */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'lights',
        title: 'LIGHTS OUT',
        short: 'Turn everything off. Everything.',
        category: 'PUZZLE',
        icon: '▩',
        accent: pal.blue,
        accentRgb: '110,231,249',
        description: 'Click a cell to toggle it and its neighbours. Silence the whole grid.',
        controls: 'Tap / click any cell',
        lives: 1,
        time: 90,
        touch: true,
        tags: ['logic', 'grid'],
        create(api) {
            const size = 5;
            const cell = 84;
            const gap = 8;
            const span = size * cell + (size - 1) * gap;
            const ox = (api.W - span) / 2;
            const oy = (api.H - span) / 2 - 4;
            const grid = Array.from({ length: size }, () => Array(size).fill(false));
            let moves = 0;
            api.setExtra('MOVES', 0);

            function toggle(r, c) {
                [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].forEach((d) => {
                    const nr = r + d[0];
                    const nc = c + d[1];
                    if (nr >= 0 && nr < size && nc >= 0 && nc < size) grid[nr][nc] = !grid[nr][nc];
                });
            }
            for (let i = 0; i < 6; i++) toggle(randInt(0, size - 1), randInt(0, size - 1));
            if (grid.every((row) => row.every((v) => !v))) toggle(2, 2);

            return {
                pointer(event) {
                    if (event.type !== 'down') return;
                    const c = Math.floor((event.x - ox) / (cell + gap));
                    const r = Math.floor((event.y - oy) / (cell + gap));
                    if (r < 0 || r >= size || c < 0 || c >= size) return;
                    const localX = event.x - (ox + c * (cell + gap));
                    const localY = event.y - (oy + r * (cell + gap));
                    if (localX > cell || localY > cell) return;
                    toggle(r, c);
                    moves++;
                    api.setExtra('MOVES', moves);
                    api.sfx('flip');
                    api.burst(ox + c * (cell + gap) + cell / 2, oy + r * (cell + gap) + cell / 2, pal.blue, 7, { speed: 80, gravity: 0 });
                    if (grid.every((row) => row.every((v) => !v))) {
                        api.addScore(Math.max(20, 200 - moves * 4));
                        api.sfx('win');
                        api.end('ALL DARK');
                    }
                },
                draw(ctx) {
                    for (let r = 0; r < size; r++) {
                        for (let c = 0; c < size; c++) {
                            const x = ox + c * (cell + gap);
                            const y = oy + r * (cell + gap);
                            const on = grid[r][c];
                            if (on) {
                                ctx.save();
                                ctx.shadowColor = pal.blue;
                                ctx.shadowBlur = 26;
                                g.roundRect(ctx, x, y, cell, cell, 16, 'rgba(110,231,249,0.72)', pal.blue, 2);
                                ctx.restore();
                                g.circle(ctx, x + cell / 2, y + cell / 2, 14, 'rgba(255,255,255,0.75)');
                            } else {
                                g.roundRect(ctx, x, y, cell, cell, 16, 'rgba(20,28,52,0.9)', 'rgba(110,231,249,0.16)', 2);
                                g.circle(ctx, x + cell / 2, y + cell / 2, 5, 'rgba(110,231,249,0.12)');
                            }
                        }
                    }
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 12. SIMON ECHO                                                      */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'simon',
        title: 'SIMON ECHO',
        short: 'Watch it. Repeat it. Panic later.',
        category: 'BRAIN',
        icon: '◎',
        accent: pal.mint,
        accentRgb: '124,255,203',
        description: 'The classic memory sequence machine, one longer pattern at a time.',
        controls: 'Tap / click the flashing pads',
        lives: 3,
        touch: true,
        tags: ['memory', 'sequence'],
        create(api) {
            const colors = [pal.mint, pal.coral, pal.sun, pal.blue];
            const labels = ['01', '02', '03', '04'];
            const pads = [
                { x: 330, y: 150 }, { x: 500, y: 150 },
                { x: 330, y: 320 }, { x: 500, y: 320 }
            ];
            const padSize = 140;
            let sequence = [];
            let phase = 'show';
            let showIndex = 0;
            let showTimer = 0.5;
            let inputIndex = 0;
            let flash = -1;
            let flashTimer = 0;

            function nextRound() {
                sequence.push(randInt(0, 3));
                phase = 'show';
                showIndex = 0;
                showTimer = 0.55;
                inputIndex = 0;
                api.setExtra('ROUND', sequence.length);
            }
            nextRound();

            return {
                pointer(event) {
                    if (event.type !== 'down' || phase !== 'input') return;
                    let hit = -1;
                    for (let i = 0; i < pads.length; i++) {
                        if (event.x >= pads[i].x && event.x <= pads[i].x + padSize &&
                            event.y >= pads[i].y && event.y <= pads[i].y + padSize) { hit = i; break; }
                    }
                    if (hit < 0) return;
                    if (hit === sequence[inputIndex]) {
                        flash = hit;
                        flashTimer = 0.2;
                        inputIndex++;
                        api.sfx('good');
                        if (inputIndex >= sequence.length) {
                            api.addScore(sequence.length * 10);
                            api.burst(480, 305, colors[hit], 20);
                            api.sfx('win');
                            nextRound();
                        }
                    } else {
                        api.burst(pads[hit].x + padSize / 2, pads[hit].y + padSize / 2, pal.coral, 18);
                        api.sfx('bad');
                        api.loseLife();
                        if (api.status !== 'playing') return;
                        phase = 'show';
                        showIndex = 0;
                        showTimer = 0.6;
                        inputIndex = 0;
                    }
                },
                update(dt) {
                    if (flashTimer > 0) {
                        flashTimer -= dt;
                        if (flashTimer <= 0) flash = -1;
                    }
                    if (phase !== 'show') return;
                    showTimer -= dt;
                    if (showTimer > 0) return;
                    showIndex++;
                    if (showIndex >= sequence.length) {
                        phase = 'input';
                        flash = -1;
                        return;
                    }
                    flash = sequence[showIndex];
                    showTimer = Math.max(0.26, 0.52 - sequence.length * 0.015);
                },
                draw(ctx) {
                    flash = phase === 'show' && showTimer > 0 ? sequence[showIndex] : flash;
                    pads.forEach((pad, i) => {
                        const lit = flash === i;
                        ctx.save();
                        if (lit) {
                            ctx.shadowColor = colors[i];
                            ctx.shadowBlur = 34;
                        }
                        g.roundRect(ctx, pad.x, pad.y, padSize, padSize, 26,
                            lit ? colors[i] : 'rgba(255,255,255,0.055)',
                            lit ? 'rgba(255,255,255,0.85)' : colors[i], 2);
                        ctx.restore();
                        g.text(ctx, labels[i], pad.x + padSize / 2, pad.y + padSize / 2 + 8, {
                            size: 28, align: 'center', weight: 800,
                            color: lit ? 'rgba(7,11,20,0.65)' : 'rgba(242,246,255,0.32)'
                        });
                    });
                    g.circle(ctx, 480, 305, 52, 'rgba(10,15,32,0.92)', 'rgba(255,255,255,0.14)', 2);
                    g.text(ctx, phase === 'show' ? 'WATCH' : 'ECHO', 480, 300, { size: 16, align: 'center', color: pal.paper, weight: 800 });
                    g.text(ctx, String(sequence.length), 480, 324, { size: 20, align: 'center', color: pal.mint, weight: 800 });
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 13. COLOR RUSH                                                      */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'colorrush',
        badge: 'NEW',
        title: 'COLOR RUSH',
        short: 'Read the word. Tap the ink.',
        category: 'BRAIN',
        icon: '◈',
        accent: pal.coral,
        accentRgb: '255,122,144',
        description: 'A tiny Stroop test: ignore the word, choose the colour it is painted.',
        controls: 'Tap / click one of the four colour buttons',
        lives: 3,
        time: 40,
        touch: true,
        tags: ['stroop', 'brain'],
        create(api) {
            const names = ['RED', 'BLUE', 'GREEN', 'YELLOW'];
            const inks = { RED: '#FF7A90', BLUE: '#6EE7F9', GREEN: '#7CFFCB', YELLOW: '#FFE066' };
            const buttons = names.map((name, i) => ({ name, x: 110 + i * 190, y: 400, w: 160, h: 84 }));
            let word = 'RED';
            let ink = 'BLUE';
            let left = 2.4;
            let streak = 0;

            function nextRound() {
                word = pick(names);
                ink = pick(names);
                if (ink === word && Math.random() < 0.85) ink = pick(names);
                left = Math.max(1.15, 2.4 - api.elapsed * 0.018);
                api.setExtra('STREAK', streak);
            }
            nextRound();

            return {
                pointer(event) {
                    if (event.type !== 'down') return;
                    for (const button of buttons) {
                        if (event.x >= button.x && event.x <= button.x + button.w &&
                            event.y >= button.y && event.y <= button.y + button.h) {
                            if (button.name === ink) {
                                streak++;
                                api.addScore(10 + streak * 2);
                                api.burst(button.x + button.w / 2, button.y + button.h / 2, inks[ink], 14);
                                api.sfx('good');
                            } else {
                                streak = 0;
                                api.sfx('bad');
                                api.loseLife();
                                if (api.status !== 'playing') return;
                            }
                            api.setExtra('STREAK', streak);
                            nextRound();
                            return;
                        }
                    }
                },
                update(dt) {
                    left -= dt;
                    if (left <= 0) {
                        streak = 0;
                        api.setExtra('STREAK', 0);
                        api.sfx('bad');
                        api.loseLife();
                        if (api.status === 'playing') nextRound();
                    }
                },
                draw(ctx) {
                    g.text(ctx, 'TAP THE INK COLOUR', api.W / 2, 120, { size: 18, align: 'center', color: pal.muted, weight: 700 });
                    ctx.save();
                    ctx.shadowColor = inks[ink];
                    ctx.shadowBlur = 40;
                    g.text(ctx, word, api.W / 2, 300, { size: 104, align: 'center', color: inks[ink], weight: 800 });
                    ctx.restore();
                    const barW = 360;
                    g.roundRect(ctx, api.W / 2 - barW / 2, 344, barW, 8, 4, 'rgba(255,255,255,0.08)');
                    g.roundRect(ctx, api.W / 2 - barW / 2, 344, barW * clamp(left / 2.4, 0, 1), 8, 4, pal.coral);
                    buttons.forEach((button) => {
                        g.roundRect(ctx, button.x, button.y, button.w, button.h, 18,
                            'rgba(255,255,255,0.055)', inks[button.name], 2);
                        g.circle(ctx, button.x + 26, button.y + button.h / 2, 11, inks[button.name]);
                        g.text(ctx, button.name, button.x + 92, button.y + button.h / 2 + 6, {
                            size: 17, align: 'center', color: pal.paper, weight: 800
                        });
                    });
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 14. QUICK MATH                                                      */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'quickmath',
        title: 'QUICK MATH',
        short: 'Arithmetic at speed.',
        category: 'BRAIN',
        icon: '∑',
        accent: pal.sun,
        accentRgb: '255,224,102',
        description: 'Forty-five seconds of mental arithmetic with a streak bonus for every answer.',
        controls: 'Tap / click an answer',
        lives: 3,
        time: 45,
        touch: true,
        tags: ['numbers', 'quiz'],
        create(api) {
            const buttons = [
                { x: 120, y: 380 }, { x: 380, y: 380 },
                { x: 120, y: 488 }, { x: 380, y: 488 }
            ].map((b) => ({ x: b.x, y: b.y, w: 210, h: 88 }));
            let a = 0;
            let b = 0;
            let op = '+';
            let answer = 0;
            let options = [];
            let streak = 0;
            let left = 4;

            function nextRound() {
                const level = 1 + Math.floor(api.elapsed / 12);
                op = pick(level > 2 ? ['+', '-', '×'] : ['+', '-']);
                if (op === '×') { a = randInt(2, 9); b = randInt(2, 9); }
                else if (op === '-') { a = randInt(4, 9 + level * 3); b = randInt(1, a); }
                else { a = randInt(2, 12 + level * 3); b = randInt(2, 12 + level * 3); }
                answer = op === '+' ? a + b : op === '-' ? a - b : a * b;
                const pool = new Set([answer]);
                while (pool.size < 4) {
                    const delta = randInt(-9, 9);
                    const candidate = answer + delta;
                    if (candidate !== answer && candidate >= 0) pool.add(candidate);
                }
                options = shuffle(Array.from(pool));
                left = Math.max(2.0, 4.2 - level * 0.16);
                api.setExtra('STREAK', streak);
            }
            nextRound();

            return {
                pointer(event) {
                    if (event.type !== 'down') return;
                    buttons.forEach((button, i) => {
                        if (event.x < button.x || event.x > button.x + button.w ||
                            event.y < button.y || event.y > button.y + button.h) return;
                        if (options[i] === answer) {
                            streak++;
                            api.addScore(10 + streak * 2);
                            api.burst(button.x + button.w / 2, button.y + button.h / 2, pal.sun, 14);
                            api.sfx('good');
                        } else {
                            streak = 0;
                            api.sfx('bad');
                            api.loseLife();
                            if (api.status !== 'playing') return;
                        }
                        api.setExtra('STREAK', streak);
                        nextRound();
                    });
                },
                update(dt) {
                    left -= dt;
                    if (left <= 0) {
                        streak = 0;
                        api.setExtra('STREAK', 0);
                        api.sfx('bad');
                        api.loseLife();
                        if (api.status === 'playing') nextRound();
                    }
                },
                draw(ctx) {
                    g.text(ctx, a + ' ' + op + ' ' + b + ' = ?', api.W / 2, 220, {
                        size: 92, align: 'center', color: pal.paper, weight: 800
                    });
                    g.roundRect(ctx, api.W / 2 - 250, 258, 500, 8, 4, 'rgba(255,255,255,0.08)');
                    g.roundRect(ctx, api.W / 2 - 250, 258, 500 * clamp(left / 4.2, 0, 1), 8, 4, pal.sun);
                    buttons.forEach((button, i) => {
                        g.roundRect(ctx, button.x, button.y, button.w, button.h, 18,
                            'rgba(255,255,255,0.055)', 'rgba(255,224,102,0.4)', 2);
                        g.text(ctx, options[i], button.x + button.w / 2, button.y + button.h / 2 + 14, {
                            size: 38, align: 'center', color: pal.sun, weight: 800
                        });
                    });
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 15. TIC TAC TOE                                                     */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'tictactoe',
        title: 'TIC TAC TOE',
        short: 'Three in a row. Always harder than it looks.',
        category: 'BRAIN',
        icon: '✕',
        accent: pal.mint,
        accentRgb: '124,255,203',
        description: 'A quick-witted opponent, a tiny grid and three lives for the whole session.',
        controls: 'Tap / click an empty square',
        lives: 3,
        touch: true,
        tags: ['classic', 'versus'],
        create(api) {
            const cell = 130;
            const gap = 12;
            const span = cell * 3 + gap * 2;
            const ox = (api.W - span) / 2;
            const oy = (api.H - span) / 2 - 10;
            let board = Array(9).fill('');
            let turn = 'player';
            let aiTimer = 0;
            let resultTimer = 0;
            let outcome = '';

            const WINS_KEY = 'miniArcade.tictactoeWins';
            let wins = 0;
            try { wins = parseInt(localStorage.getItem(WINS_KEY), 10) || 0; } catch (error) { wins = 0; }
            wins = clamp(wins, 0, 9);
            const level = Math.min(10, wins + 1);
            const skill = (level - 1) / 9; // 0..1

            function saveWins() {
                try { localStorage.setItem(WINS_KEY, String(wins)); } catch (error) { /* storage can be unavailable */ }
            }

            function winnerOf(grid) {
                const lines = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
                for (const line of lines) {
                    if (grid[line[0]] && grid[line[0]] === grid[line[1]] && grid[line[0]] === grid[line[2]]) return grid[line[0]];
                }
                return grid.every((v) => v) ? 'draw' : '';
            }

            function minimax(grid, mark) {
                const result = winnerOf(grid);
                if (result === 'O') return { score: 10 };
                if (result === 'X') return { score: -10 };
                if (result === 'draw') return { score: 0 };
                let best = null;
                for (let i = 0; i < 9; i++) {
                    if (grid[i]) continue;
                    const next = grid.slice();
                    next[i] = mark;
                    const reply = minimax(next, mark === 'O' ? 'X' : 'O');
                    const score = reply.score + (mark === 'O' ? -0.1 : 0.1); // prefer faster wins / slower losses
                    if (!best || (mark === 'O' ? score > best.score : score < best.score)) {
                        best = { index: i, score };
                    }
                }
                return best || { score: 0 };
            }

            function aiMove() {
                const empty = [];
                for (let i = 0; i < 9; i++) if (!board[i]) empty.push(i);
                if (!empty.length) return;

                let choice = empty[0];
                // Low levels make mistakes on purpose; high levels play perfectly.
                const randomChance = lerp(0.55, 0.0, skill);
                if (Math.random() < randomChance) {
                    choice = pick(empty);
                } else {
                    // Tactical move: win now, block now, else minimax.
                    const tactical = () => {
                        for (const mark of ['O', 'X']) {
                            for (const i of empty) {
                                const trial = board.slice();
                                trial[i] = mark;
                                if (winnerOf(trial) === mark) return i;
                            }
                        }
                        return -1;
                    };
                    const quick = tactical();
                    if (quick >= 0 && Math.random() < lerp(0.45, 1, skill)) {
                        choice = quick;
                    } else {
                        const best = minimax(board.slice(), 'O');
                        choice = typeof best.index === 'number' ? best.index : pick(empty);
                    }
                }

                board[choice] = 'O';
                const result = winnerOf(board);
                if (result) resolve(result); else turn = 'player';
            }

            function resolve(result) {
                outcome = result;
                resultTimer = 0.95;
                api.setExtra('CPU', 'LV ' + level + ' / 10');
                const cx = api.W / 2;
                const cy = api.H / 2;
                if (result === 'X') {
                    api.addScore(100);
                    api.burst(cx, cy, pal.mint, 26);
                    api.sfx('win');
                    wins = Math.min(9, wins + 1);
                    saveWins();
                } else if (result === 'O') {
                    api.burst(cx, cy, pal.coral, 18);
                    api.sfx('bad');
                    api.loseLife();
                } else {
                    api.addScore(20);
                    api.sfx('flip');
                }
            }

            api.setExtra('CPU', 'LV ' + level + ' / 10');

            return {
                pointer(event) {
                    if (event.type !== 'down' || turn !== 'player' || resultTimer > 0) return;
                    const c = Math.floor((event.x - ox) / (cell + gap));
                    const r = Math.floor((event.y - oy) / (cell + gap));
                    if (r < 0 || r > 2 || c < 0 || c > 2) return;
                    const index = r * 3 + c;
                    if (board[index]) return;
                    const localX = event.x - (ox + c * (cell + gap));
                    const localY = event.y - (oy + r * (cell + gap));
                    if (localX > cell || localY > cell) return;
                    board[index] = 'X';
                    api.sfx('flip');
                    const result = winnerOf(board);
                    if (result) resolve(result);
                    else { turn = 'ai'; aiTimer = 0.42; }
                },
                update(dt) {
                    if (resultTimer > 0) {
                        resultTimer -= dt;
                        if (resultTimer <= 0 && api.status === 'playing') {
                            board = Array(9).fill('');
                            turn = 'player';
                            outcome = '';
                        }
                        return;
                    }
                    if (turn === 'ai') {
                        aiTimer -= dt;
                        if (aiTimer <= 0) aiMove();
                    }
                },
                draw(ctx) {
                    for (let i = 0; i < 9; i++) {
                        const x = ox + (i % 3) * (cell + gap);
                        const y = oy + Math.floor(i / 3) * (cell + gap);
                        g.roundRect(ctx, x, y, cell, cell, 18, 'rgba(255,255,255,0.045)', 'rgba(124,255,203,0.18)', 2);
                        if (board[i] === 'X') {
                            g.line(ctx, x + 32, y + 32, x + cell - 32, y + cell - 32, pal.mint, 9);
                            g.line(ctx, x + cell - 32, y + 32, x + 32, y + cell - 32, pal.mint, 9);
                        } else if (board[i] === 'O') {
                            g.circle(ctx, x + cell / 2, y + cell / 2, 38, null, pal.coral, 9);
                        }
                    }
                    if (resultTimer > 0) {
                        g.roundRect(ctx, api.W / 2 - 150, api.H - 62, 300, 40, 12, 'rgba(7,11,20,0.82)');
                        g.text(ctx, outcome === 'X' ? 'NICE ONE' : outcome === 'O' ? 'OUTSMARTED' : 'STALEMATE',
                            api.W / 2, api.H - 35, { size: 17, align: 'center', color: pal.paper, weight: 800 });
                    }
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 16. CONNECT FOUR                                                    */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'connect4',
        title: 'CONNECT FOUR',
        short: 'Drop a disc. Block the trap.',
        category: 'BRAIN',
        icon: '◍',
        accent: pal.blue,
        accentRgb: '110,231,249',
        description: 'Seven columns, six rows and an opponent that occasionally notices your plan.',
        controls: 'Tap / click a column',
        lives: 3,
        touch: true,
        tags: ['strategy', 'versus'],
        create(api) {
            const cols = 7;
            const rows = 6;
            const cell = 68;
            const ox = (api.W - cols * cell) / 2;
            const oy = 96;
            let grid = Array.from({ length: rows }, () => Array(cols).fill(''));
            let turn = 'player';
            let aiTimer = 0;
            let resultTimer = 0;
            let hoverCol = -1;

            const WINS_KEY = 'miniArcade.connect4Wins';
            let wins = 0;
            try { wins = parseInt(localStorage.getItem(WINS_KEY), 10) || 0; } catch (error) { wins = 0; }
            wins = clamp(wins, 0, 9);
            const level = Math.min(10, wins + 1);
            const skill = (level - 1) / 9;

            function saveWins() {
                try { localStorage.setItem(WINS_KEY, String(wins)); } catch (error) { /* storage can be unavailable */ }
            }

            function drop(rowIndex, col, mark) {
                for (let r = rows - 1; r >= 0; r--) {
                    if (!grid[r][col]) { grid[r][col] = mark; return r; }
                }
                return -1;
            }

            function checkAt(r, c, mark) {
                const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
                for (const d of dirs) {
                    let count = 1;
                    for (let s = 1; s < 4; s++) {
                        const nr = r + d[0] * s;
                        const nc = c + d[1] * s;
                        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols || grid[nr][nc] !== mark) break;
                        count++;
                    }
                    for (let s = 1; s < 4; s++) {
                        const nr = r - d[0] * s;
                        const nc = c - d[1] * s;
                        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols || grid[nr][nc] !== mark) break;
                        count++;
                    }
                    if (count >= 4) return true;
                }
                return false;
            }

            function full() { return grid.every((row) => row.every((v) => !!v)); }

            function findMove(mark) {
                for (let c = 0; c < cols; c++) {
                    const clone = grid.map((row) => row.slice());
                    const saved = grid;
                    grid = clone;
                    const r = drop(0, c, mark);
                    const isWin = r >= 0 && checkAt(r, c, mark);
                    grid = saved;
                    if (isWin) return c;
                }
                return -1;
            }

            function scoreMove(col, mark) {
                // Simulate move and score it. Higher is better for `mark`.
                const saved = grid.map((row) => row.slice());
                const r = drop(0, col, mark);
                if (r < 0) return -Infinity;
                let score = 0;
                const center = Math.abs(col - 3);
                score += (3 - center) * 2;
                if (checkAt(r, col, mark)) score += 1000;

                // Penalize moves that give the opponent an immediate win above.
                const opp = mark === 'O' ? 'X' : 'O';
                if (r - 1 >= 0) {
                    grid[r - 1][col] = opp;
                    if (checkAt(r - 1, col, opp)) score -= 900;
                    grid[r - 1][col] = '';
                }

                // Reward creating threats / block opponent threats nearby.
                const countLine = (rr, cc, dr, dc, who) => {
                    let n = 0;
                    for (let s = 1; s < 4; s++) {
                        const nr = rr + dr * s;
                        const nc = cc + dc * s;
                        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) break;
                        if (grid[nr][nc] === who) n++; else if (grid[nr][nc]) { n = -99; break; } else break;
                    }
                    return Math.max(0, n);
                };
                const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
                for (const d of dirs) {
                    const a = countLine(r, col, d[0], d[1], mark);
                    const b = countLine(r, col, -d[0], -d[1], mark);
                    if (a + b >= 2) score += (a + b) * 8;
                }
                // Also value blocking opponent's strong lines at this spot.
                grid[r][col] = opp;
                if (checkAt(r, col, opp)) score += 120;
                grid[r][col] = mark;

                grid = saved;
                return score;
            }

            function pickAiMove() {
                const valid = [];
                for (let c = 0; c < cols; c++) if (!grid[0][c]) valid.push(c);
                if (!valid.length) return -1;

                // Low levels: random mistakes.
                const randomChance = lerp(0.45, 0.02, skill);
                if (Math.random() < randomChance) return pick(valid);

                const win = findMove('O');
                if (win >= 0) return win;
                const block = findMove('X');
                if (block >= 0 && Math.random() < lerp(0.45, 1, skill)) return block;

                // Score-based choice.
                let bestScore = -Infinity;
                let bestCols = [];
                for (const c of valid) {
                    const s = scoreMove(c, 'O') + (Math.random() * lerp(10, 0.5, skill));
                    if (s > bestScore) { bestScore = s; bestCols = [c]; }
                    else if (s === bestScore) bestCols.push(c);
                }

                // At higher levels, do a tiny 2-ply check: avoid moves that let X win immediately next.
                if (skill > 0.45) {
                    const safe = bestCols.filter((c) => {
                        const saved = grid.map((row) => row.slice());
                        const r = drop(0, c, 'O');
                        let ok = true;
                        if (r >= 0) {
                            const replyWin = findMove('X');
                            if (replyWin >= 0) ok = false;
                        }
                        grid = saved;
                        return ok;
                    });
                    if (safe.length) return pick(safe);
                }
                return pick(bestCols);
            }

            function resolve(result) {
                api.setExtra('CPU', 'LV ' + level + ' / 10');
                resultTimer = 1.05;
                if (result === 'X') {
                    api.addScore(150);
                    api.burst(api.W / 2, api.H / 2, pal.mint, 28);
                    api.sfx('win');
                    wins = Math.min(9, wins + 1);
                    saveWins();
                } else if (result === 'O') {
                    api.burst(api.W / 2, api.H / 2, pal.coral, 18);
                    api.sfx('bad');
                    api.loseLife();
                } else {
                    api.addScore(30);
                    api.sfx('flip');
                }
            }

            function playMove(col, mark) {
                if (grid[0][col]) return false;
                const row = drop(0, col, mark);
                if (row < 0) return false;
                api.sfx('flip');
                if (checkAt(row, col, mark)) resolve(mark);
                else if (full()) resolve('draw');
                else turn = mark === 'X' ? 'ai' : 'player';
                if (turn === 'ai') aiTimer = lerp(0.55, 0.28, skill);
                return true;
            }

            api.setExtra('CPU', 'LV ' + level + ' / 10');

            return {
                pointer(event) {
                    if (event.type === 'move') {
                        hoverCol = Math.floor((event.x - ox) / cell);
                        if (hoverCol < 0 || hoverCol >= cols) hoverCol = -1;
                        return;
                    }
                    if (event.type !== 'down' || turn !== 'player' || resultTimer > 0) return;
                    const col = Math.floor((event.x - ox) / cell);
                    if (col >= 0 && col < cols) playMove(col, 'X');
                },
                update(dt) {
                    if (resultTimer > 0) {
                        resultTimer -= dt;
                        if (resultTimer <= 0 && api.status === 'playing') {
                            grid = Array.from({ length: rows }, () => Array(cols).fill(''));
                            turn = 'player';
                        }
                        return;
                    }
                    if (turn === 'ai') {
                        aiTimer -= dt;
                        if (aiTimer <= 0) {
                            const choice = pickAiMove();
                            if (choice >= 0) playMove(choice, 'O');
                            else turn = 'player';
                        }
                    }
                },
                draw(ctx) {
                    g.roundRect(ctx, ox - 18, oy - 18, cols * cell + 36, rows * cell + 36, 24,
                        'rgba(110,231,249,0.10)', 'rgba(110,231,249,0.42)', 3);
                    if (hoverCol >= 0 && turn === 'player') {
                        g.roundRect(ctx, ox + hoverCol * cell + 4, oy - 12, cell - 8, rows * cell + 24, 12, 'rgba(124,255,203,0.06)');
                    }
                    for (let r = 0; r < rows; r++) {
                        for (let c = 0; c < cols; c++) {
                            const x = ox + c * cell + cell / 2;
                            const y = oy + r * cell + cell / 2;
                            const mark = grid[r][c];
                            const color = mark === 'X' ? pal.mint : mark === 'O' ? pal.coral : 'rgba(8,13,28,0.85)';
                            g.circle(ctx, x, y, 26, color, mark ? 'rgba(255,255,255,0.35)' : 'rgba(110,231,249,0.35)', 2);
                            if (!mark) g.circle(ctx, x - 7, y - 7, 5, 'rgba(255,255,255,0.06)');
                        }
                    }
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 17. SLIDE PUZZLE                                                    */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'slide',
        title: 'SLIDE PUZZLE',
        short: 'Fifteen tiles. One stubborn gap.',
        category: 'PUZZLE',
        icon: '▤',
        accent: pal.violet,
        accentRgb: '183,156,255',
        description: 'Put the fifteen tiles back in order. Every move is a small betrayal.',
        controls: 'Tap / click a tile next to the empty space',
        lives: 1,
        time: 150,
        touch: true,
        tags: ['classic', 'grid'],
        create(api) {
            const size = 4;
            const cell = 106;
            const gap = 10;
            const span = size * cell + (size - 1) * gap;
            const ox = (api.W - span) / 2;
            const oy = (api.H - span) / 2 - 6;
            let tiles = Array.from({ length: 15 }, (_, i) => i + 1).concat(0);
            let moves = 0;
            api.setExtra('MOVES', 0);

            function neighbours(index) {
                const r = Math.floor(index / size);
                const c = index % size;
                const out = [];
                if (r > 0) out.push(index - size);
                if (r < size - 1) out.push(index + size);
                if (c > 0) out.push(index - 1);
                if (c < size - 1) out.push(index + 1);
                return out;
            }

            let blank = 15;
            for (let i = 0; i < 180; i++) {
                const options = neighbours(blank);
                const next = pick(options);
                tiles[blank] = tiles[next];
                tiles[next] = 0;
                blank = next;
            }
            if (tiles.every((v, i) => v === (i === 15 ? 0 : i + 1))) {
                const next = neighbours(blank)[0];
                tiles[blank] = tiles[next];
                tiles[next] = 0;
                blank = next;
            }

            return {
                pointer(event) {
                    if (event.type !== 'down') return;
                    const c = Math.floor((event.x - ox) / (cell + gap));
                    const r = Math.floor((event.y - oy) / (cell + gap));
                    if (r < 0 || r >= size || c < 0 || c >= size) return;
                    const index = r * size + c;
                    if (neighbours(blank).indexOf(index) < 0) return;
                    tiles[blank] = tiles[index];
                    tiles[index] = 0;
                    blank = index;
                    moves++;
                    api.setExtra('MOVES', moves);
                    api.sfx('flip');
                    if (tiles.every((v, i) => v === (i === 15 ? 0 : i + 1))) {
                        api.addScore(Math.max(10, 420 - moves * 2));
                        api.burst(api.W / 2, api.H / 2, pal.violet, 30);
                        api.sfx('win');
                        api.end('SOLVED');
                    }
                },
                draw(ctx) {
                    g.roundRect(ctx, ox - 14, oy - 14, span + 28, span + 28, 24,
                        'rgba(12,16,34,0.92)', 'rgba(183,156,255,0.28)', 2);
                    tiles.forEach((value, i) => {
                        const x = ox + (i % size) * (cell + gap);
                        const y = oy + Math.floor(i / size) * (cell + gap);
                        if (!value) {
                            g.roundRect(ctx, x, y, cell, cell, 14, 'rgba(5,8,18,0.6)', 'rgba(255,255,255,0.05)', 1);
                            return;
                        }
                        g.roundRect(ctx, x, y, cell, cell, 14, 'rgba(183,156,255,0.16)', 'rgba(183,156,255,0.5)', 2);
                        g.text(ctx, value, x + cell / 2, y + cell / 2 + 14, {
                            size: 38, align: 'center', color: pal.paper, weight: 800
                        });
                    });
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 18. TOWER STACK                                                     */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'stack',
        badge: 'NEW',
        title: 'TOWER STACK',
        short: 'Build high. Trim mercilessly.',
        category: 'REFLEX',
        icon: '▥',
        accent: pal.mint,
        accentRgb: '124,255,203',
        description: 'Drop each block onto the one below it. The overlap is your new width.',
        controls: 'Tap / click / Space to drop',
        lives: 3,
        touch: true,
        tags: ['timing', 'tower'],
        create(api) {
            const palette = [pal.mint, pal.blue, pal.violet, pal.coral, pal.sun];
            const tower = [{ x: api.W / 2, w: 190, y: 520, color: palette[0] }];
            let moving = { x: 180, w: 190, dir: 1, speed: 190 };
            let camera = 0;
            let combo = 0;
            let dropLock = 0;
            api.setExtra('PERFECT', 'x0');

            return {
                key(event) {
                    if (event.type === 'down' && event.key === ' ') drop();
                },
                pointer(event) { if (event.type === 'down') drop(); },
                update(dt) {
                    if (dropLock > 0) { dropLock -= dt; return; }
                    moving.x += moving.dir * moving.speed * dt;
                    if (moving.x - moving.w / 2 < 70) { moving.x = 70 + moving.w / 2; moving.dir = 1; }
                    if (moving.x + moving.w / 2 > api.W - 70) { moving.x = api.W - 70 - moving.w / 2; moving.dir = -1; }
                },
                draw(ctx) {
                    ctx.save();
                    ctx.globalAlpha = 0.25;
                    for (let i = 0; i < 9; i++) {
                        const bw = 60 + (i % 3) * 34;
                        g.roundRect(ctx, i * 118 - 20, 470 - (i % 2) * 34, bw, 130 + (i % 2) * 34, 4, '#1A2444');
                    }
                    ctx.restore();
                    tower.forEach((block, i) => {
                        const y = block.y - camera;
                        if (y < -80 || y > api.H + 80) return;
                        g.roundRect(ctx, block.x - block.w / 2, y - 26, block.w, 46, 8, block.color, 'rgba(255,255,255,0.3)', 2);
                        g.roundRect(ctx, block.x - block.w / 2 + 5, y - 22, Math.max(0, block.w - 10), 7, 3, 'rgba(255,255,255,0.22)');
                        if (i === tower.length - 1 && combo > 1) {
                            g.text(ctx, 'PERFECT x' + combo, block.x, y - 40, { size: 13, align: 'center', color: pal.sun, weight: 800 });
                        }
                    });
                    g.roundRect(ctx, moving.x - moving.w / 2, 108, moving.w, 46, 8, 'rgba(255,255,255,0.24)', pal.paper, 2);
                    g.line(ctx, moving.x, 164, moving.x, 190, 'rgba(255,255,255,0.3)', 2, [4, 6]);
                    g.text(ctx, api.H - 20 > 0 ? 'TAP TO DROP' : '', api.W / 2, api.H - 18, {
                        size: 12, align: 'center', color: pal.muted, weight: 700
                    });
                }
            };

            function drop() {
                if (dropLock > 0 || api.status !== 'playing') return;
                dropLock = 0.16;
                const top = tower[tower.length - 1];
                const left = Math.max(top.x - top.w / 2, moving.x - moving.w / 2);
                const right = Math.min(top.x + top.w / 2, moving.x + moving.w / 2);
                const overlap = right - left;
                if (overlap <= 8) {
                    api.burst(moving.x, 130, pal.coral, 22);
                    api.sfx('bad');
                    api.loseLife();
                    combo = 0;
                    api.setExtra('PERFECT', 'x0');
                    return;
                }
                const center = (left + right) / 2;
                const perfect = top.w - overlap < 6;
                tower.push({
                    x: center, w: overlap,
                    y: top.y - 46,
                    color: palette[tower.length % palette.length]
                });
                moving.w = overlap;
                moving.x = center;
                moving.speed = Math.min(420, moving.speed + 9);
                if (perfect) { combo++; api.setExtra('PERFECT', 'x' + combo); }
                else { combo = 0; api.setExtra('PERFECT', 'x0'); }
                api.addScore(10 + combo * 3);
                api.burst(center, tower[tower.length - 1].y - camera, perfect ? pal.sun : pal.mint, perfect ? 18 : 8, { gravity: 60 });
                api.sfx(perfect ? 'win' : 'good');
                if (tower.length > 8) camera += 46;
            }
        }
    });

    /* ------------------------------------------------------------------ */
    /* 19. LANE RUNNER                                                     */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'runner',
        title: 'LANE RUNNER',
        short: 'Cross the road without becoming a statistic.',
        category: 'ARCADE',
        icon: '⇅',
        accent: pal.coral,
        accentRgb: '255,122,144',
        description: 'Five busy lanes, one very brave dot and a score that ticks upward.',
        controls: 'Arrows / WASD · tap to teleport · the pad',
        lives: 3,
        time: 60,
        touch: true,
        tags: ['crossing', 'traffic'],
        create(api) {
            const lanes = 5;
            const top = 110;
            const laneH = 86;
            const bottom = top + lanes * laneH;
            const player = { x: api.W / 2, y: bottom - 34, r: 15 };
            const cars = [];
            const timers = [0.2, 0.7, 1.1, 0.4, 0.9];

            function spawnCar(lane) {
                const dir = lane % 2 === 0 ? 1 : -1;
                const w = rand(58, 96);
                cars.push({
                    lane, x: dir > 0 ? -w - 10 : api.W + 10, y: top + lane * laneH + laneH / 2,
                    w, h: 34, vx: dir * (150 + lane * 18 + api.elapsed * 1.2),
                    color: pick([pal.coral, pal.sun, pal.blue, pal.violet])
                });
            }

            return {
                pointer(event) {
                    if (event.type !== 'down') return;
                    player.x = clamp(event.x, 30, api.W - 30);
                    player.y = clamp(event.y, top + 16, bottom - 16);
                },
                update(dt) {
                    const speed = 280;
                    if (api.keys.has('ArrowLeft') || api.keys.has('a') || api.keys.has('A')) player.x -= speed * dt;
                    if (api.keys.has('ArrowRight') || api.keys.has('d') || api.keys.has('D')) player.x += speed * dt;
                    if (api.keys.has('ArrowUp') || api.keys.has('w') || api.keys.has('W')) player.y -= speed * dt;
                    if (api.keys.has('ArrowDown') || api.keys.has('s') || api.keys.has('S')) player.y += speed * dt;
                    player.x = clamp(player.x, 20, api.W - 20);
                    player.y = clamp(player.y, top + 12, bottom - 12);
                    timers.forEach((timer, lane) => {
                        timers[lane] -= dt;
                        if (timers[lane] <= 0) {
                            spawnCar(lane);
                            timers[lane] = Math.max(0.65, rand(1.2, 2.2) - api.elapsed * 0.008);
                        }
                    });
                    for (let i = cars.length - 1; i >= 0; i--) {
                        const car = cars[i];
                        car.x += car.vx * dt;
                        const closeX = clamp(player.x, car.x - car.w / 2, car.x + car.w / 2);
                        const closeY = clamp(player.y, car.y - car.h / 2, car.y + car.h / 2);
                        if (dist(player.x, player.y, closeX, closeY) < player.r - 2) {
                            api.burst(player.x, player.y, pal.coral, 20);
                            api.sfx('bad');
                            api.loseLife();
                            cars.splice(i, 1);
                            if (api.status !== 'playing') return;
                            player.x = api.W / 2;
                            player.y = bottom - 34;
                            continue;
                        }
                        if (car.x < -140 || car.x > api.W + 140) cars.splice(i, 1);
                    }
                    if (player.y < top + 16) {
                        api.addScore(100);
                        api.burst(player.x, player.y, pal.mint, 24);
                        api.sfx('win');
                        player.x = api.W / 2;
                        player.y = bottom - 34;
                    }
                    api.addScore(dt * 4);
                },
                draw(ctx) {
                    for (let lane = 0; lane < lanes; lane++) {
                        const y = top + lane * laneH;
                        g.roundRect(ctx, 0, y, api.W, laneH, 0, lane % 2 ? '#151C34' : '#111A30');
                        for (let x = 20; x < api.W; x += 110) {
                            g.roundRect(ctx, x, y + laneH / 2 - 2, 56, 4, 2, 'rgba(255,255,255,0.12)');
                        }
                        g.line(ctx, 0, y, api.W, y, 'rgba(255,122,144,0.14)', 1);
                    }
                    g.roundRect(ctx, 0, top - 34, api.W, 34, 0, '#163A35');
                    g.text(ctx, 'SAFE', api.W / 2, top - 12, { size: 14, align: 'center', color: pal.mint, weight: 800 });
                    cars.forEach((car) => {
                        g.roundRect(ctx, car.x - car.w / 2, car.y - car.h / 2, car.w, car.h, 9, car.color, 'rgba(255,255,255,0.35)', 2);
                        g.roundRect(ctx, car.x - car.w / 2 + 12, car.y - 7, 20, 14, 4, 'rgba(8,13,28,0.5)');
                    });
                    ctx.save();
                    ctx.shadowColor = pal.mint;
                    ctx.shadowBlur = 18;
                    g.circle(ctx, player.x, player.y, player.r, pal.mint);
                    ctx.restore();
                    g.circle(ctx, player.x - 5, player.y - 4, 2.6, pal.ink);
                    g.circle(ctx, player.x + 5, player.y - 4, 2.6, pal.ink);
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 20. BUBBLE POP                                                      */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'bubbles',
        badge: 'POP!',
        title: 'BUBBLE POP',
        short: 'Pop the shiny ones. Leave the angry ones.',
        category: 'REFLEX',
        icon: '○',
        accent: pal.blue,
        accentRgb: '110,231,249',
        description: 'Thirty seconds of floating targets, combos and the occasional nasty surprise.',
        controls: 'Tap / click bubbles',
        lives: 3,
        time: 30,
        touch: true,
        tags: ['tap', 'combo'],
        create(api) {
            const bubbles = [];
            const colors = [pal.blue, pal.mint, pal.violet, pal.sun, pal.coral];
            let spawnTimer = 0.15;
            let combo = 1;
            api.setExtra('COMBO', 'x1');

            function spawn() {
                const bomb = Math.random() < 0.2;
                bubbles.push({
                    x: rand(50, api.W - 50), y: api.H + 30,
                    r: bomb ? rand(22, 30) : rand(18, 34),
                    vy: rand(60, 120) + api.elapsed * 1.6,
                    phase: rand(0, 6), bomb,
                    color: bomb ? pal.coral : pick(colors)
                });
            }

            return {
                pointer(event) {
                    if (event.type !== 'down') return;
                    for (let i = bubbles.length - 1; i >= 0; i--) {
                        const bubble = bubbles[i];
                        if (dist(event.x, event.y, bubble.x, bubble.y) > bubble.r + 6) continue;
                        if (bubble.bomb) {
                            api.burst(bubble.x, bubble.y, pal.coral, 24);
                            api.sfx('bad');
                            api.loseLife();
                            combo = 1;
                        } else {
                            api.addScore(10 * combo);
                            api.burst(bubble.x, bubble.y, bubble.color, 16);
                            api.sfx('good');
                            combo = Math.min(6, combo + 1);
                        }
                        api.setExtra('COMBO', 'x' + combo);
                        bubbles.splice(i, 1);
                        if (api.status !== 'playing') return;
                    }
                },
                update(dt) {
                    spawnTimer -= dt;
                    if (spawnTimer <= 0) { spawn(); spawnTimer = Math.max(0.24, 0.55 - api.elapsed * 0.006); }
                    for (let i = bubbles.length - 1; i >= 0; i--) {
                        const bubble = bubbles[i];
                        bubble.y -= bubble.vy * dt;
                        bubble.x += Math.sin(api.elapsed * 2 + bubble.phase) * 26 * dt;
                        if (bubble.y < -bubble.r - 20) {
                            if (!bubble.bomb) { combo = 1; api.setExtra('COMBO', 'x1'); }
                            bubbles.splice(i, 1);
                        }
                    }
                },
                draw(ctx) {
                    bubbles.forEach((bubble) => {
                        ctx.save();
                        if (bubble.bomb) {
                            g.circle(ctx, bubble.x, bubble.y, bubble.r, 'rgba(70,30,54,0.9)', pal.coral, 3);
                            g.line(ctx, bubble.x - 9, bubble.y - 9, bubble.x + 9, bubble.y + 9, pal.coral, 3);
                            g.line(ctx, bubble.x + 9, bubble.y - 9, bubble.x - 9, bubble.y + 9, pal.coral, 3);
                        } else {
                            ctx.shadowColor = bubble.color;
                            ctx.shadowBlur = 18;
                            g.circle(ctx, bubble.x, bubble.y, bubble.r, 'rgba(255,255,255,0.10)', bubble.color, 3);
                            g.circle(ctx, bubble.x - bubble.r * 0.32, bubble.y - bubble.r * 0.34, bubble.r * 0.16, 'rgba(255,255,255,0.6)');
                        }
                        ctx.restore();
                    });
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* 21. TYPE SPLASH                                                     */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'typesplash',
        badge: 'NEW',
        noLetterShortcuts: true,
        title: 'TYPE SPLASH',
        short: 'Words fall. Your keyboard disagrees.',
        category: 'BRAIN',
        icon: '⌨',
        accent: pal.violet,
        accentRgb: '183,156,255',
        description: 'Type the lowest word before it hits the floor. One wrong letter costs a life.',
        controls: 'Type the letters shown on screen',
        lives: 3,
        time: 50,
        touch: false,
        tags: ['typing', 'words'],
        create(api) {
            const words = ['code', 'pixel', 'arcade', 'neon', 'quest', 'combo', 'logic', 'spark', 'level', 'play', 'flow', 'jump', 'glow', 'shift'];
            const items = [];
            let spawnTimer = 0.1;
            let typed = '';
            let combo = 0;

            function spawn() {
                items.push({
                    word: pick(words),
                    x: rand(120, api.W - 120),
                    y: -30,
                    vy: 46 + api.elapsed * 0.55
                });
            }

            function activeItem() {
                if (!items.length) return null;
                return items.slice().sort((a, b) => b.y - a.y)[0];
            }

            return {
                key(event) {
                    if (event.type !== 'down' || event.key.length !== 1) return;
                    const letter = event.key.toLowerCase();
                    if (!/^[a-z]$/.test(letter)) return;
                    const target = activeItem();
                    if (!target) return;
                    if (target.word[typed.length] === letter) {
                        typed += letter;
                        if (typed === target.word) {
                            items.splice(items.indexOf(target), 1);
                            api.addScore(20 + target.word.length * 3 + combo * 2);
                            api.burst(target.x, target.y, pal.violet, 18);
                            api.sfx('good');
                            combo++;
                            typed = '';
                            api.setExtra('COMBO', 'x' + combo);
                        } else {
                            api.sfx('flip');
                        }
                    } else {
                        typed = '';
                        combo = 0;
                        api.setExtra('COMBO', 'x0');
                        api.burst(target.x, target.y, pal.coral, 10, { speed: 90 });
                        api.sfx('bad');
                        api.loseLife();
                    }
                },
                update(dt) {
                    spawnTimer -= dt;
                    if (spawnTimer <= 0) { spawn(); spawnTimer = Math.max(0.65, 1.45 - api.elapsed * 0.01); }
                    for (let i = items.length - 1; i >= 0; i--) {
                        items[i].y += items[i].vy * dt;
                        if (items[i].y > api.H - 24) {
                            api.burst(items[i].x, api.H - 24, pal.coral, 14);
                            items.splice(i, 1);
                            typed = '';
                            combo = 0;
                            api.setExtra('COMBO', 'x0');
                            api.sfx('bad');
                            api.loseLife();
                            if (api.status !== 'playing') return;
                        }
                    }
                },
                draw(ctx) {
                    const target = activeItem();
                    g.line(ctx, 0, api.H - 22, api.W, api.H - 22, 'rgba(183,156,255,0.35)', 2);
                    g.text(ctx, 'TYPE THE LOWEST WORD', api.W / 2, 58, { size: 16, align: 'center', color: pal.muted, weight: 700 });
                    items.forEach((item) => {
                        const isTarget = item === target;
                        const x = item.x;
                        const y = item.y;
                        g.roundRect(ctx, x - 78, y - 26, 156, 44, 12, isTarget ? 'rgba(183,156,255,0.14)' : 'rgba(255,255,255,0.04)',
                            isTarget ? 'rgba(183,156,255,0.7)' : 'rgba(255,255,255,0.08)', 2);
                        g.text(ctx, item.word.slice(0, typed.length), x - 68, y + 4, {
                            size: 26, color: pal.mint, weight: 800, font: "'Space Mono', monospace"
                        });
                        ctx.save();
                        ctx.textAlign = 'left';
                        ctx.font = "700 26px 'Space Mono', monospace";
                        const doneWidth = ctx.measureText(item.word.slice(0, typed.length)).width;
                        ctx.restore();
                        g.text(ctx, item.word.slice(typed.length), x - 68 + doneWidth, y + 4, {
                            size: 26, color: isTarget ? pal.paper : pal.muted, weight: 700, font: "'Space Mono', monospace"
                        });
                    });
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* EXISTING GAMES - BLOCK RUSH                                        */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'blockrush',
        badge: 'CLASSIC',
        title: 'BLOCK RUSH',
        short: 'Fill a row before the board fills you.',
        category: 'ARCADE',
        icon: '▧',
        accent: pal.blue,
        accentRgb: '110,231,249',
        description: 'The original falling-block sprint - eight columns, ten rows and three minutes on the clock.',
        controls: '← → move · ↓ soft drop · Space hard drop · tap a column',
        lives: 1,
        time: 180,
        touch: true,
        tags: ['classic', 'blocks', 'existing'],
        create(api) {
            const cols = 8;
            const rows = 10;
            const cell = 48;
            const ox = (api.W - cols * cell) / 2;
            const oy = 62;
            const board = Array.from({ length: rows }, () => Array(cols).fill(0));
            let x = 3;
            let y = 0;
            let fall = 0;
            let interval = 0.5;
            let garbage = 20;
            let flash = 0;
            let lines = 0;
            api.setExtra('LINES', 0);

            function resetPiece() {
                x = 3;
                y = 0;
                fall = 0;
            }

            function hardDrop() {
                while (y + 1 < rows && !board[y + 1][x]) y++;
                land();
            }

            function land() {
                if (board[y][x]) { api.end('BOARD FULL'); return; }
                board[y][x] = 1;
                let cleared = 0;
                for (let r = rows - 1; r >= 0; r--) {
                    if (board[r].every((v) => v > 0)) {
                        board.splice(r, 1);
                        board.unshift(Array(cols).fill(0));
                        cleared++;
                        r++;
                    }
                }
                if (cleared) {
                    lines += cleared;
                    api.addScore(cleared * 10);
                    api.setExtra('LINES', lines);
                    api.burst(ox + cols * cell / 2, oy + (rows - cleared) * cell, pal.blue, 24, { gravity: 60 });
                    api.sfx('win');
                    flash = 0.3;
                } else {
                    api.sfx('pop');
                }
                resetPiece();
            }

            return {
                key(event) {
                    if (event.type !== 'down') return;
                    const k = event.key;
                    if (k === 'ArrowLeft' || k === 'a' || k === 'A') {
                        if (x > 0 && !board[y][x - 1]) x--;
                    } else if (k === 'ArrowRight' || k === 'd' || k === 'D') {
                        if (x < cols - 1 && !board[y][x + 1]) x++;
                    } else if (k === 'ArrowDown' || k === 's' || k === 'S') {
                        if (y + 1 < rows && !board[y + 1][x]) y++;
                    } else if (k === ' ') {
                        hardDrop();
                    }
                },
                pointer(event) {
                    if (event.type !== 'down') return;
                    const c = Math.floor((event.x - ox) / cell);
                    if (c < 0 || c >= cols) return;
                    x = c;
                    hardDrop();
                },
                update(dt) {
                    interval = lerp(0.5, 0.13, clamp(api.elapsed / api.timeLimit, 0, 1));
                    fall += dt;
                    if (api.keys.has('ArrowDown') || api.keys.has('s') || api.keys.has('S')) fall = Math.max(fall, interval * 0.75);
                    if (fall >= interval) {
                        fall = 0;
                        if (y + 1 >= rows || board[y + 1][x]) land();
                        else y++;
                    }
                    garbage -= dt;
                    if (garbage <= 0) {
                        garbage = 20;
                        const free = [];
                        for (let r = 5; r < rows; r++) {
                            for (let c = 0; c < cols; c++) if (!board[r][c]) free.push([r, c]);
                        }
                        if (free.length) {
                            const spot = pick(free);
                            board[spot[0]][spot[1]] = 2;
                            api.burst(ox + spot[1] * cell + cell / 2, oy + spot[0] * cell + cell / 2, '#FF9C73', 8, { speed: 70 });
                        }
                    }
                    flash = Math.max(0, flash - dt);
                },
                draw(ctx) {
                    g.roundRect(ctx, ox - 12, oy - 12, cols * cell + 24, rows * cell + 24, 20,
                        'rgba(8,16,32,0.94)', 'rgba(110,231,249,0.32)', 2);
                    for (let r = 0; r < rows; r++) {
                        for (let c = 0; c < cols; c++) {
                            const bx = ox + c * cell;
                            const by = oy + r * cell;
                            ctx.fillStyle = (r + c) % 2 ? 'rgba(255,255,255,0.018)' : 'rgba(255,255,255,0.035)';
                            ctx.fillRect(bx + 1, by + 1, cell - 2, cell - 2);
                            if (board[r][c]) {
                                const color = board[r][c] === 1 ? pal.blue : '#FF9C73';
                                g.roundRect(ctx, bx + 3, by + 3, cell - 6, cell - 6, 8, color, 'rgba(255,255,255,0.35)', 1);
                            }
                        }
                    }
                    ctx.save();
                    ctx.shadowColor = pal.blue;
                    ctx.shadowBlur = 20;
                    g.roundRect(ctx, ox + x * cell + 3, oy + y * cell + 3, cell - 6, cell - 6, 8, pal.blue, pal.paper, 2);
                    ctx.restore();
                    if (flash > 0) {
                        ctx.save();
                        ctx.globalAlpha = flash * 1.4;
                        g.roundRect(ctx, ox, oy, cols * cell, rows * cell, 8, null, pal.paper, 5);
                        ctx.restore();
                    }
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* EXISTING GAMES - TETRIS                                             */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'tetrismini',
        badge: 'CLASSIC',
        title: 'TETRIS MINI',
        short: 'Rotate, drop, clear. Repeat forever.',
        category: 'PUZZLE',
        icon: '▨',
        accent: pal.violet,
        accentRgb: '183,156,255',
        description: 'The classic falling tetrominoes with hold, ghost piece and ever-increasing speed.',
        controls: '← → move · ↑ rotate · ↓ soft drop · Space hard drop · C hold',
        lives: 1,
        touch: true,
        tags: ['classic', 'blocks', 'existing'],
        create(api) {
            const cols = 10;
            const rows = 20;
            const cell = 26;
            const ox = (api.W - cols * cell) / 2;
            const oy = 38;
            const shapes = [
                { size: 4, cells: [[0, 1], [1, 1], [2, 1], [3, 1]], color: pal.blue },
                { size: 2, cells: [[0, 0], [1, 0], [0, 1], [1, 1]], color: pal.sun },
                { size: 3, cells: [[1, 0], [0, 1], [1, 1], [2, 1]], color: pal.violet },
                { size: 3, cells: [[1, 0], [2, 0], [0, 1], [1, 1]], color: pal.mint },
                { size: 3, cells: [[0, 0], [1, 0], [1, 1], [2, 1]], color: pal.coral },
                { size: 3, cells: [[0, 0], [0, 1], [1, 1], [2, 1]], color: '#6C8CFF' },
                { size: 3, cells: [[2, 0], [0, 1], [1, 1], [2, 1]], color: '#FF9C73' }
            ];
            const board = Array.from({ length: rows }, () => Array(cols).fill(-1));
            let next = randInt(0, shapes.length - 1);
            let holdType = -1;
            let canHold = true;
            let piece = null;
            let fall = 0;
            let lines = 0;
            let level = 1;
            api.setExtra('LEVEL', 1);

            function spawn(type) {
                const shape = shapes[type];
                piece = {
                    type,
                    size: shape.size,
                    cells: shape.cells.map((c) => c.slice()),
                    x: Math.floor((cols - shape.size) / 2),
                    y: 0
                };
                fall = 0;
                canHold = true;
                if (collides(piece.cells, piece.x, piece.y)) api.end('STACK FULL');
            }

            function collides(cells, px, py) {
                for (const c of cells) {
                    const bx = px + c[0];
                    const by = py + c[1];
                    if (bx < 0 || bx >= cols || by >= rows || (by >= 0 && board[by][bx] >= 0)) return true;
                }
                return false;
            }

            function rotate() {
                if (!piece) return;
                const rotated = piece.cells.map((c) => [piece.size - 1 - c[1], c[0]]);
                const kicks = [0, -1, 1, -2, 2];
                for (const k of kicks) {
                    if (!collides(rotated, piece.x + k, piece.y)) {
                        piece.cells = rotated;
                        piece.x += k;
                        api.sfx('flip');
                        return;
                    }
                }
            }

            function lock() {
                piece.cells.forEach((c) => {
                    const by = piece.y + c[1];
                    const bx = piece.x + c[0];
                    if (by >= 0) board[by][bx] = piece.type;
                });
                let cleared = 0;
                for (let r = rows - 1; r >= 0; r--) {
                    if (board[r].every((v) => v >= 0)) {
                        board.splice(r, 1);
                        board.unshift(Array(cols).fill(-1));
                        cleared++;
                        r++;
                    }
                }
                if (cleared) {
                    const table = [0, 100, 300, 500, 800];
                    api.addScore(table[cleared] * level);
                    lines += cleared;
                    level = 1 + Math.floor(lines / 10);
                    api.setExtra('LEVEL', level);
                    api.burst(ox + cols * cell / 2, oy + (rows - cleared) * cell, pal.violet, 28, { gravity: 50 });
                    api.sfx('win');
                }
                const current = next;
                next = randInt(0, shapes.length - 1);
                spawn(current);
            }

            function hardDrop() {
                if (!piece) return;
                while (!collides(piece.cells, piece.x, piece.y + 1)) piece.y++;
                api.burst(ox + (piece.x + piece.size / 2) * cell, oy + (piece.y + 1) * cell, shapes[piece.type].color, 8, { speed: 90 });
                lock();
            }

            function doHold() {
                if (!canHold) return;
                const current = piece.type;
                if (holdType < 0) {
                    holdType = current;
                    const upcoming = next;
                    next = randInt(0, shapes.length - 1);
                    spawn(upcoming);
                } else {
                    const swap = holdType;
                    holdType = current;
                    spawn(swap);
                }
                canHold = false;
                api.sfx('flip');
            }

            spawn(next);
            next = randInt(0, shapes.length - 1);

            function drawPiece(ctx, type, cells, px, py, alpha) {
                ctx.save();
                ctx.globalAlpha = alpha === undefined ? 1 : alpha;
                cells.forEach((c) => {
                    const x = ox + (px + c[0]) * cell;
                    const y = oy + (py + c[1]) * cell;
                    if (y < oy - cell) return;
                    g.roundRect(ctx, x + 1, y + 1, cell - 2, cell - 2, 5, shapes[type].color, 'rgba(255,255,255,0.32)', 1);
                });
                ctx.restore();
            }

            return {
                key(event) {
                    if (event.type !== 'down' || !piece) return;
                    const k = event.key;
                    if (k === 'ArrowLeft' || k === 'a' || k === 'A') {
                        if (!collides(piece.cells, piece.x - 1, piece.y)) piece.x--;
                    } else if (k === 'ArrowRight' || k === 'd' || k === 'D') {
                        if (!collides(piece.cells, piece.x + 1, piece.y)) piece.x++;
                    } else if (k === 'ArrowUp' || k === 'x' || k === 'X' || k === 'w' || k === 'W') {
                        rotate();
                    } else if (k === 'ArrowDown' || k === 's' || k === 'S') {
                        if (!collides(piece.cells, piece.x, piece.y + 1)) piece.y++;
                    } else if (k === ' ') {
                        hardDrop();
                    } else if (k === 'c' || k === 'C') {
                        doHold();
                    }
                },
                pointer(event) {
                    if (event.type !== 'down' || !piece) return;
                    if (event.y > oy + rows * cell - 90) { hardDrop(); return; }
                    const dir = event.x < ox + cols * cell / 2 ? -1 : 1;
                    if (!collides(piece.cells, piece.x + dir, piece.y)) piece.x += dir;
                },
                update(dt) {
                    if (!piece) return;
                    fall += dt;
                    const interval = Math.max(0.075, 0.62 - (level - 1) * 0.055);
                    if (api.keys.has('ArrowDown') || api.keys.has('s') || api.keys.has('S')) fall = Math.max(fall, interval * 0.8);
                    if (fall >= interval) {
                        fall = 0;
                        if (!collides(piece.cells, piece.x, piece.y + 1)) piece.y++;
                        else lock();
                    }
                },
                draw(ctx) {
                    g.roundRect(ctx, ox - 12, oy - 12, cols * cell + 24, rows * cell + 24, 20,
                        'rgba(10,12,30,0.94)', 'rgba(183,156,255,0.32)', 2);
                    for (let r = 0; r < rows; r++) {
                        for (let c = 0; c < cols; c++) {
                            ctx.fillStyle = (r + c) % 2 ? 'rgba(255,255,255,0.015)' : 'rgba(255,255,255,0.03)';
                            ctx.fillRect(ox + c * cell + 1, oy + r * cell + 1, cell - 2, cell - 2);
                            if (board[r][c] >= 0) {
                                g.roundRect(ctx, ox + c * cell + 1, oy + r * cell + 1, cell - 2, cell - 2, 5, shapes[board[r][c]].color);
                            }
                        }
                    }
                    if (piece) {
                        let ghostY = piece.y;
                        while (!collides(piece.cells, piece.x, ghostY + 1)) ghostY++;
                        drawPiece(ctx, piece.type, piece.cells, piece.x, ghostY, 0.16);
                        drawPiece(ctx, piece.type, piece.cells, piece.x, piece.y, 1);
                    }
                    g.text(ctx, 'NEXT', ox + cols * cell + 34, oy + 24, { size: 12, color: pal.muted, weight: 700 });
                    g.roundRect(ctx, ox + cols * cell + 24, oy + 36, 118, 104, 14, 'rgba(255,255,255,0.04)', 'rgba(183,156,255,0.25)', 1);
                    shapes[next].cells.forEach((c) => {
                        g.roundRect(ctx, ox + cols * cell + 46 + c[0] * 24, oy + 56 + c[1] * 24, 21, 21, 4, shapes[next].color);
                    });
                    g.text(ctx, 'HOLD', ox - 118, oy + 24, { size: 12, color: pal.muted, weight: 700 });
                    g.roundRect(ctx, ox - 128, oy + 36, 118, 104, 14, 'rgba(255,255,255,0.04)', 'rgba(183,156,255,0.25)', 1);
                    if (holdType >= 0) {
                        shapes[holdType].cells.forEach((c) => {
                            g.roundRect(ctx, ox - 106 + c[0] * 24, oy + 56 + c[1] * 24, 21, 21, 4, shapes[holdType].color);
                        });
                    }
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* EXISTING GAMES - CHECKMAN                                           */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'checkman',
        badge: 'CLASSIC',
        title: 'CHECKMAN',
        short: 'Tick every box before it escapes.',
        category: 'REFLEX',
        icon: '✓',
        accent: pal.mint,
        accentRgb: '124,255,203',
        description: 'The checkbox time attack: a conveyor belt of tiny squares and thirty seconds of panic.',
        controls: 'Tap / click the unchecked boxes',
        lives: 3,
        time: 30,
        touch: true,
        tags: ['classic', 'clicker', 'existing'],
        create(api) {
            const items = [];
            const spacing = 58;
            let nextX = api.W + 40;
            let speed = 190;
            let combo = 1;
            api.setExtra('COMBO', 'x1');

            function spawn() {
                items.push({ x: nextX, checked: false, pop: 0 });
                nextX += spacing;
            }
            for (let i = 0; i < 9; i++) spawn();

            return {
                pointer(event) {
                    if (event.type !== 'down') return;
                    const y = api.H / 2;
                    if (Math.abs(event.y - y) > 70) return;
                    for (const item of items) {
                        if (item.checked || Math.abs(event.x - item.x) > 22) continue;
                        item.checked = true;
                        item.pop = 1;
                        api.addScore(10 * combo);
                        api.burst(item.x, y, pal.mint, 12);
                        api.sfx('good');
                        combo = Math.min(5, combo + 1);
                        api.setExtra('COMBO', 'x' + combo);
                        return;
                    }
                },
                update(dt) {
                    speed = 190 + api.elapsed * 6;
                    items.forEach((item) => { item.x -= speed * dt; item.pop = Math.max(0, item.pop - dt * 3); });
                    while (items.length && items[items.length - 1].x < api.W + spacing) spawn();
                    for (let i = items.length - 1; i >= 0; i--) {
                        const item = items[i];
                        if (item.x < -30) {
                            if (!item.checked) {
                                combo = 1;
                                api.setExtra('COMBO', 'x1');
                                api.sfx('bad');
                                api.loseLife();
                                if (api.status !== 'playing') return;
                            }
                            items.splice(i, 1);
                        }
                    }
                },
                draw(ctx) {
                    const y = api.H / 2;
                    g.roundRect(ctx, 0, y - 66, api.W, 132, 22, 'rgba(255,255,255,0.035)', 'rgba(124,255,203,0.18)', 2);
                    g.line(ctx, 0, y, api.W, y, 'rgba(124,255,203,0.14)', 1, [8, 12]);
                    items.forEach((item) => {
                        if (item.x < -40 || item.x > api.W + 40) return;
                        const scale = 1 + Math.sin(item.pop * Math.PI) * 0.22;
                        ctx.save();
                        ctx.translate(item.x, y);
                        ctx.scale(scale, scale);
                        g.roundRect(ctx, -16, -16, 32, 32, 7,
                            item.checked ? 'rgba(124,255,203,0.2)' : 'rgba(9,14,30,0.9)',
                            item.checked ? pal.mint : 'rgba(255,255,255,0.45)', 2);
                        if (item.checked) {
                            g.line(ctx, -9, 1, -2, 9, pal.mint, 4);
                            g.line(ctx, -2, 9, 11, -8, pal.mint, 4);
                        }
                        ctx.restore();
                    });
                    g.text(ctx, 'TICK THEM ALL', api.W / 2, y - 100, { size: 15, align: 'center', color: pal.muted, weight: 700 });
                }
            };
        }
    });

    /* ------------------------------------------------------------------ */
    /* EXISTING GAMES - REFLEX SPEED                                       */
    /* ------------------------------------------------------------------ */
    addGame({
        id: 'reflex',
        badge: 'CLASSIC',
        title: 'REFLEX SPEED',
        short: 'Wait for green. Try not to flinch.',
        category: 'REFLEX',
        icon: '⚡',
        accent: pal.coral,
        accentRgb: '255,122,144',
        description: 'Five reaction-time trials with false-start penalties and a final average.',
        controls: 'Tap / click the moment the light turns green',
        lives: 3,
        touch: true,
        tags: ['classic', 'reaction', 'existing'],
        create(api) {
            let phase = 'wait';
            let waitLeft = rand(1.2, 4);
            let goAt = 0;
            let resultLeft = 0;
            let trial = 0;
            let lastMs = 0;
            const results = [];
            api.setExtra('TRIAL', '0/5');

            function schedule() {
                phase = 'wait';
                waitLeft = rand(1.2, 4);
            }

            return {
                pointer(event) {
                    if (event.type !== 'down' || api.elapsed < 0.15) return;
                    if (phase === 'wait') {
                        api.burst(api.W / 2, api.H / 2 - 20, pal.coral, 14);
                        api.sfx('bad');
                        api.loseLife();
                        if (api.status !== 'playing') return;
                        api.setExtra('LAST', 'FALSE START');
                        schedule();
                    } else if (phase === 'go') {
                        lastMs = Math.max(40, Math.round((api.elapsed - goAt) * 1000));
                        results.push(lastMs);
                        trial++;
                        api.addScore(Math.max(1, 500 - lastMs));
                        api.setExtra('TRIAL', trial + '/5');
                        api.setExtra('LAST', lastMs + 'ms');
                        api.burst(api.W / 2, api.H / 2 - 20, pal.mint, 18);
                        api.sfx('good');
                        phase = 'result';
                        resultLeft = 1.0;
                    }
                },
                update(dt) {
                    if (phase === 'wait') {
                        waitLeft -= dt;
                        if (waitLeft <= 0) {
                            phase = 'go';
                            goAt = api.elapsed;
                            api.sfx('start');
                        }
                    } else if (phase === 'result') {
                        resultLeft -= dt;
                        if (resultLeft <= 0) {
                            if (trial >= 5) {
                                const average = Math.round(results.reduce((a, b) => a + b, 0) / results.length);
                                api.setExtra('AVG', average + 'ms');
                                api.end('FINISHED');
                            } else {
                                schedule();
                            }
                        }
                    }
                },
                draw(ctx) {
                    const color = phase === 'go' ? pal.mint : phase === 'result' ? pal.blue : pal.coral;
                    const cx = api.W / 2;
                    const cy = api.H / 2 - 20;
                    ctx.save();
                    ctx.shadowColor = color;
                    ctx.shadowBlur = 46;
                    g.circle(ctx, cx, cy, 118, 'rgba(255,255,255,0.04)', color, 6);
                    ctx.restore();
                    g.circle(ctx, cx, cy, 88, phase === 'go' ? 'rgba(124,255,203,0.16)' : 'rgba(255,122,144,0.10)');
                    const label = phase === 'wait' ? 'WAIT...' : phase === 'go' ? 'TAP!' : lastMs + 'ms';
                    g.text(ctx, label, cx, cy + 14, { size: 42, align: 'center', color, weight: 800 });
                    g.text(ctx, 'TRIAL ' + trial + ' / 5', cx, cy + 176, { size: 16, align: 'center', color: pal.muted, weight: 700 });
                    if (phase === 'wait') g.text(ctx, 'Do not click yet', cx, cy + 204, { size: 12, align: 'center', color: 'rgba(255,122,144,0.7)' });
                }
            };
        }
    });

    window.MiniArcade = {
        games,
        create(canvas, hooks) { return new A.Engine(canvas, hooks); }
    };
}());
