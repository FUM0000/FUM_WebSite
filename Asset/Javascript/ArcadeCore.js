/*
 * ArcadeCore.js
 * Shared engine for the Mini Arcade games: fixed logical canvas, input bridge,
 * HUD state, particles and tiny Web Audio effects.
 */
(function () {
    'use strict';

    const PAL = {
        ink: '#070B14',
        panel: '#0E1530',
        paper: '#F2F6FF',
        muted: '#9AA7C7',
        mint: '#7CFFCB',
        violet: '#B79CFF',
        coral: '#FF7A90',
        sun: '#FFE066',
        blue: '#6EE7F9'
    };

    function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
    function lerp(a, b, t) { return a + (b - a) * t; }
    function rand(min, max) { return Math.random() * (max - min) + min; }
    function randInt(min, max) { return Math.floor(rand(min, max + 1)); }
    function pick(list) { return list[Math.floor(Math.random() * list.length)]; }
    function shuffle(list) {
        const out = list.slice();
        for (let i = out.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            const tmp = out[i];
            out[i] = out[j];
            out[j] = tmp;
        }
        return out;
    }
    function dist(x1, y1, x2, y2) { return Math.hypot(x2 - x1, y2 - y1); }

    function roundRect(ctx, x, y, w, h, r, fill, stroke, lw) {
        const radius = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
        ctx.beginPath();
        ctx.moveTo(x + radius, y);
        ctx.lineTo(x + w - radius, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
        ctx.lineTo(x + w, y + h - radius);
        ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
        ctx.lineTo(x + radius, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
        ctx.lineTo(x, y + radius);
        ctx.quadraticCurveTo(x, y, x + radius, y);
        ctx.closePath();
        if (fill) { ctx.fillStyle = fill; ctx.fill(); }
        if (stroke) { ctx.lineWidth = lw || 1; ctx.strokeStyle = stroke; ctx.stroke(); }
    }

    function circle(ctx, x, y, r, fill, stroke, lw) {
        ctx.beginPath();
        ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2);
        if (fill) { ctx.fillStyle = fill; ctx.fill(); }
        if (stroke) { ctx.lineWidth = lw || 1; ctx.strokeStyle = stroke; ctx.stroke(); }
    }

    function line(ctx, x1, y1, x2, y2, color, width, dash) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle = color;
        ctx.lineWidth = width || 1;
        if (dash) ctx.setLineDash(dash);
        ctx.stroke();
        ctx.restore();
    }

    function text(ctx, value, x, y, opts) {
        const o = opts || {};
        ctx.save();
        ctx.font = (o.weight || 600) + ' ' + (o.size || 16) + 'px ' + (o.font || "'Outfit', sans-serif");
        ctx.fillStyle = o.color || PAL.paper;
        ctx.textAlign = o.align || 'left';
        ctx.textBaseline = o.baseline || 'alphabetic';
        if (o.shadow) {
            ctx.shadowColor = o.shadow;
            ctx.shadowBlur = o.shadowBlur || 14;
        }
        if (o.stroke) {
            ctx.lineWidth = o.strokeWidth || 3;
            ctx.strokeStyle = o.stroke;
            ctx.strokeText(value, x, y);
        }
        ctx.fillText(value, x, y);
        ctx.restore();
    }

    function poly(ctx, points, fill, stroke, lw) {
        if (!points.length) return;
        ctx.beginPath();
        ctx.moveTo(points[0][0], points[0][1]);
        for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
        ctx.closePath();
        if (fill) { ctx.fillStyle = fill; ctx.fill(); }
        if (stroke) { ctx.lineWidth = lw || 1; ctx.strokeStyle = stroke; ctx.stroke(); }
    }

    function star(ctx, cx, cy, outer, inner, points, fill, stroke) {
        const p = [];
        for (let i = 0; i < points * 2; i++) {
            const r = i % 2 === 0 ? outer : inner;
            const a = -Math.PI / 2 + i * Math.PI / points;
            p.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
        }
        poly(ctx, p, fill, stroke, 2);
    }

    const G = { roundRect, circle, line, text, poly, star };

    const SFX = {
        start: [[440, 0.05, 'sine', 0.08], [660, 0.08, 'sine', 0.08]],
        pop: [[720, 0.06, 'sine', 0.10]],
        hit: [[180, 0.10, 'square', 0.07]],
        good: [[620, 0.06, 'triangle', 0.08], [880, 0.09, 'triangle', 0.08]],
        bad: [[240, 0.16, 'sawtooth', 0.07]],
        flip: [[420, 0.04, 'sine', 0.05]],
        over: [[520, 0.10, 'triangle', 0.08], [390, 0.12, 'triangle', 0.08], [260, 0.20, 'triangle', 0.08]],
        win: [[523, 0.08, 'sine', 0.09], [659, 0.08, 'sine', 0.09], [784, 0.16, 'sine', 0.09]]
    };

    class Engine {
        constructor(canvas, hooks) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.hooks = hooks || {};
            this.W = 960;
            this.H = 600;
            this.dpr = Math.min(window.devicePixelRatio || 1, 2);
            this.canvas.width = this.W * this.dpr;
            this.canvas.height = this.H * this.dpr;
            this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

            this.status = 'menu';
            this.active = null;
            this.def = null;
            this.game = null;
            this.score = 0;
            this.best = 0;
            this.lives = 3;
            this.elapsed = 0;
            this.timeLimit = 0;
            this.extra = null;
            this.reason = '';
            this.keys = new Set();
            this.pointer = { x: this.W / 2, y: this.H / 2, down: false, inside: false };
            this.particles = [];
            this.soundOn = localStorage.getItem('miniArcadeSound') !== 'off';
            this.audioCtx = null;
            this.cache = '';
            this.last = performance.now();
            this.destroyed = false;
            this.api = this.makeApi();
            this.boundLoop = (ts) => this.loop(ts);
            this.bindEvents();
            this.raf = requestAnimationFrame(this.boundLoop);
        }

        makeApi() {
            const self = this;
            return {
                get W() { return self.W; },
                get H() { return self.H; },
                get score() { return self.score; },
                get best() { return self.best; },
                get lives() { return self.lives; },
                get elapsed() { return self.elapsed; },
                get status() { return self.status; },
                get keys() { return self.keys; },
                get pointer() { return self.pointer; },
                g: G,
                pal: PAL,
                clamp, lerp, rand, randInt, pick, shuffle, dist,
                setScore(value) {
                    self.score = Math.max(0, value);
                    if (self.score > self.best) self.best = self.score;
                    self.emit();
                },
                addScore(value) { this.setScore(self.score + value); },
                setLives(value) {
                    self.lives = Math.max(0, Math.floor(value));
                    self.emit();
                    if (self.lives === 0) self.end('NO LIVES LEFT');
                },
                loseLife() { this.setLives(self.lives - 1); },
                setExtra(label, value) {
                    self.extra = value === undefined ? label : { label, value };
                    self.emit();
                },
                end(reason) { self.end(reason); },
                burst(x, y, color, count, opts) { self.burst(x, y, color, count, opts); },
                sfx(name) { self.sfx(name); }
            };
        }

        snapshot() {
            const def = this.def;
            return {
                status: this.status,
                id: this.active,
                title: def ? def.title : '',
                category: def ? def.category : '',
                icon: def ? def.icon : '',
                accent: def ? def.accent : PAL.mint,
                accentRgb: def ? def.accentRgb : '124,255,203',
                controls: def ? def.controls : '',
                score: Math.floor(this.score),
                best: Math.floor(Math.max(this.best, this.readBest(this.active))),
                lives: this.lives,
                timeLeft: this.timeLimit ? Math.max(0, this.timeLimit - this.elapsed) : 0,
                hasTime: !!this.timeLimit,
                extra: this.extra,
                reason: this.reason,
                touch: def ? !!def.touch : false
            };
        }

        emit(force) {
            if (!this.hooks.onState) return;
            const snap = this.snapshot();
            const key = JSON.stringify(snap);
            if (force || key !== this.cache) {
                this.cache = key;
                this.hooks.onState(snap);
            }
        }

        readBest(id) {
            if (!id) return 0;
            try { return parseInt(localStorage.getItem('miniArcade.best.' + id), 10) || 0; }
            catch (error) { return 0; }
        }

        writeBest(id, value) {
            try { localStorage.setItem('miniArcade.best.' + id, String(value)); }
            catch (error) { /* storage can be unavailable */ }
        }

        persistBest() {
            if (!this.active) return;
            const value = Math.floor(this.score);
            if (value > this.readBest(this.active)) {
                this.best = Math.max(this.best, value);
                this.writeBest(this.active, value);
            }
        }

        start(id, autoPlay) {
            this.persistBest();
            const def = (window.MiniArcade.games || []).find((item) => item.id === id);
            if (!def) return;
            this.def = def;
            this.active = id;
            this.game = null;
            this.score = 0;
            this.best = this.readBest(id);
            this.lives = def.lives || 3;
            this.elapsed = 0;
            this.timeLimit = def.time || 0;
            this.extra = null;
            this.reason = '';
            this.keys.clear();
            this.particles.length = 0;
            this.status = 'ready';
            try {
                this.game = def.create(this.api);
            } catch (error) {
                console.error('Mini Arcade: failed to start ' + id, error);
                this.reason = 'LOAD FAILED';
                this.status = 'over';
            }
            this.emit(true);
            if (autoPlay && this.status === 'ready') this.play();
        }

        play() {
            if (this.status !== 'ready' && this.status !== 'paused') return;
            this.status = 'playing';
            this.last = performance.now();
            this.sfx('start');
            this.emit(true);
        }

        togglePause() {
            if (this.status === 'playing') this.status = 'paused';
            else if (this.status === 'paused') { this.status = 'playing'; this.last = performance.now(); }
            else return;
            this.emit(true);
        }

        restart() {
            if (!this.active) return;
            this.start(this.active, true);
        }

        exit() {
            this.persistBest();
            this.active = null;
            this.def = null;
            this.game = null;
            this.status = 'menu';
            this.keys.clear();
            this.particles.length = 0;
            this.emit(true);
        }

        end(reason) {
            if (this.status !== 'playing') return;
            this.status = 'over';
            this.reason = reason || 'GAME OVER';
            this.persistBest();
            this.best = Math.max(this.best, this.readBest(this.active));
            this.burst(this.W / 2, this.H / 2, this.def ? this.def.accent : PAL.mint, 34, { speed: 240 });
            this.sfx('over');
            this.emit(true);
            if (this.hooks.onGameOver) this.hooks.onGameOver(this.snapshot());
        }

        burst(x, y, color, count, opts) {
            const o = opts || {};
            const speed = o.speed || 150;
            for (let i = 0; i < count; i++) {
                const a = rand(0, Math.PI * 2);
                const v = rand(speed * 0.25, speed);
                this.particles.push({
                    x, y,
                    vx: Math.cos(a) * v,
                    vy: Math.sin(a) * v - (o.lift || 0),
                    life: rand(0.35, o.life || 0.85),
                    max: o.life || 0.85,
                    size: rand(2, o.size || 6),
                    color: color || PAL.mint,
                    gravity: o.gravity === undefined ? 220 : o.gravity
                });
            }
            if (this.particles.length > 420) this.particles.splice(0, this.particles.length - 420);
        }

        ensureAudio() {
            if (!this.soundOn) return;
            try {
                const Ctx = window.AudioContext || window.webkitAudioContext;
                if (!Ctx) return;
                if (!this.audioCtx) this.audioCtx = new Ctx();
                if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
            } catch (error) { /* audio is optional */ }
        }

        sfx(name) {
            if (!this.soundOn || !this.audioCtx) return;
            const spec = SFX[name] || SFX.pop;
            try {
                let at = this.audioCtx.currentTime;
                spec.forEach((tone) => {
                    const osc = this.audioCtx.createOscillator();
                    const gain = this.audioCtx.createGain();
                    osc.type = tone[2] || 'sine';
                    osc.frequency.setValueAtTime(tone[0], at);
                    gain.gain.setValueAtTime(0.0001, at);
                    gain.gain.exponentialRampToValueAtTime(tone[3] || 0.08, at + 0.012);
                    gain.gain.exponentialRampToValueAtTime(0.0001, at + tone[1]);
                    osc.connect(gain);
                    gain.connect(this.audioCtx.destination);
                    osc.start(at);
                    osc.stop(at + tone[1] + 0.02);
                    at += tone[1] * 0.72;
                });
            } catch (error) { /* audio is optional */ }
        }

        setSound(on) {
            this.soundOn = !!on;
            try { localStorage.setItem('miniArcadeSound', on ? 'on' : 'off'); }
            catch (error) { /* storage can be unavailable */ }
            if (on) this.ensureAudio();
        }

        toLocal(event) {
            const rect = this.canvas.getBoundingClientRect();
            return {
                x: (event.clientX - rect.left) / rect.width * this.W,
                y: (event.clientY - rect.top) / rect.height * this.H
            };
        }

        bindEvents() {
            const self = this;
            this.onDown = (event) => {
                if (event.button !== undefined && event.button > 0) return;
                self.ensureAudio();
                const p = self.toLocal(event);
                self.pointer.x = p.x;
                self.pointer.y = p.y;
                self.pointer.down = true;
                self.pointer.inside = true;
                if (!self.active) return;
                if (self.status === 'ready') self.play();
                if (self.status === 'playing' && self.game && self.game.pointer) {
                    self.game.pointer({ type: 'down', x: p.x, y: p.y, button: 0 });
                }
                event.preventDefault();
            };
            this.onMove = (event) => {
                if (!self.active) return;
                const p = self.toLocal(event);
                self.pointer.x = p.x;
                self.pointer.y = p.y;
                if (self.status === 'playing' && self.game && self.game.pointer) {
                    self.game.pointer({ type: 'move', x: p.x, y: p.y, button: 0 });
                }
            };
            this.onUp = (event) => {
                self.pointer.down = false;
                if (!self.active || self.status !== 'playing' || !self.game || !self.game.pointer) return;
                let p = { x: self.pointer.x, y: self.pointer.y };
                if (event && event.clientX !== undefined) p = self.toLocal(event);
                self.game.pointer({ type: 'up', x: p.x, y: p.y, button: 0 });
            };
            this.onKey = (event) => {
                if (!self.active) return;
                const key = event.key;
                if (key === 'Escape') { self.exit(); event.preventDefault(); return; }
                const letterShortcuts = !self.def || self.def.noLetterShortcuts !== true;
                if (letterShortcuts && (key === 'p' || key === 'P')) { self.togglePause(); event.preventDefault(); return; }
                if (letterShortcuts && (key === 'r' || key === 'R')) { self.restart(); event.preventDefault(); return; }
                if (self.status === 'ready' && (key === ' ' || key === 'Enter')) {
                    self.play();
                    event.preventDefault();
                }
                if (self.status !== 'playing') return;
                if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].indexOf(key) >= 0) event.preventDefault();
                const type = event.type === 'keyup' ? 'up' : 'down';
                if (type === 'down') self.keys.add(key); else self.keys.delete(key);
                if (self.game && self.game.key) self.game.key({ type, key, code: event.code || '' });
            };
            this.canvas.addEventListener('pointerdown', this.onDown);
            this.canvas.addEventListener('pointermove', this.onMove);
            window.addEventListener('pointerup', this.onUp);
            window.addEventListener('keydown', this.onKey);
            window.addEventListener('keyup', this.onKey);
        }

        pad(direction, down) {
            const map = { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', a: ' ', b: 'Enter' };
            const key = map[direction];
            if (!key || !this.active || this.status !== 'playing') return;
            const type = down ? 'down' : 'up';
            if (down) this.keys.add(key); else this.keys.delete(key);
            if (this.game && this.game.key) this.game.key({ type, key, code: '' });
        }

        loop(ts) {
            if (this.destroyed) return;
            const dt = clamp((ts - this.last) / 1000, 0, 0.05);
            this.last = ts;
            if (this.status === 'playing') {
                this.elapsed += dt;
                if (this.timeLimit && this.elapsed >= this.timeLimit) this.end('TIME UP');
                else if (this.game && this.game.update) this.game.update(dt, this.api);
                if (this.status === 'playing') this.emit();
            }
            for (let i = this.particles.length - 1; i >= 0; i--) {
                const p = this.particles[i];
                p.life -= dt;
                if (p.life <= 0) { this.particles.splice(i, 1); continue; }
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                p.vy += p.gravity * dt;
                p.vx *= 0.99;
            }
            this.draw();
            this.raf = requestAnimationFrame(this.boundLoop);
        }

        draw() {
            const ctx = this.ctx;
            ctx.clearRect(0, 0, this.W, this.H);
            const bg = ctx.createLinearGradient(0, 0, this.W, this.H);
            bg.addColorStop(0, '#0A1022');
            bg.addColorStop(1, '#0D0A1C');
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, this.W, this.H);
            if (this.game && this.game.draw) this.game.draw(ctx, this.api);
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            this.particles.forEach((p) => {
                ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
                circle(ctx, p.x, p.y, p.size, p.color);
            });
            ctx.restore();
        }

        destroy() {
            this.persistBest();
            this.destroyed = true;
            cancelAnimationFrame(this.raf);
            this.canvas.removeEventListener('pointerdown', this.onDown);
            this.canvas.removeEventListener('pointermove', this.onMove);
            window.removeEventListener('pointerup', this.onUp);
            window.removeEventListener('keydown', this.onKey);
            window.removeEventListener('keyup', this.onKey);
        }
    }

    function startBackdrop(canvas) {
        const ctx = canvas.getContext('2d');
        let width = 0;
        let height = 0;
        let dpr = 1;
        let raf = 0;
        let tick = 0;
        const dots = [];
        const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const count = reduced ? 24 : 56;

        function resize() {
            dpr = Math.min(window.devicePixelRatio || 1, 2);
            width = canvas.clientWidth || window.innerWidth;
            height = canvas.clientHeight || window.innerHeight;
            canvas.width = Math.floor(width * dpr);
            canvas.height = Math.floor(height * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }

        function frame() {
            tick += reduced ? 0 : 1;
            ctx.clearRect(0, 0, width, height);
            ctx.save();
            ctx.strokeStyle = 'rgba(150,170,220,0.045)';
            ctx.lineWidth = 1;
            for (let x = 0; x < width; x += 72) {
                ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
            }
            for (let y = 0; y < height; y += 72) {
                ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
            }
            ctx.restore();

            const positions = [];
            dots.forEach((dot, i) => {
                if (!reduced) {
                    dot.x += dot.vx;
                    dot.y += dot.vy;
                    if (dot.x < 0 || dot.x > width) dot.vx *= -1;
                    if (dot.y < 0 || dot.y > height) dot.vy *= -1;
                    dot.x = clamp(dot.x, 0, width);
                    dot.y = clamp(dot.y, 0, height);
                }
                positions.push([dot.x, dot.y]);
                ctx.save();
                ctx.globalAlpha = 0.12 + 0.10 * Math.sin(tick * 0.02 + i);
                circle(ctx, dot.x, dot.y, dot.r, dot.color);
                ctx.restore();
            });
            ctx.save();
            ctx.lineWidth = 1;
            for (let i = 0; i < positions.length; i++) {
                for (let j = i + 1; j < positions.length; j++) {
                    const d = dist(positions[i][0], positions[i][1], positions[j][0], positions[j][1]);
                    if (d < 130) {
                        ctx.strokeStyle = 'rgba(124,255,203,' + (0.09 * (1 - d / 130)).toFixed(3) + ')';
                        ctx.beginPath();
                        ctx.moveTo(positions[i][0], positions[i][1]);
                        ctx.lineTo(positions[j][0], positions[j][1]);
                        ctx.stroke();
                    }
                }
            }
            ctx.restore();
            raf = requestAnimationFrame(frame);
        }

        resize();
        for (let i = 0; i < count; i++) {
            dots.push({
                x: rand(0, width), y: rand(0, height),
                vx: rand(-0.22, 0.22), vy: rand(-0.22, 0.22),
                r: rand(1.1, 2.4),
                color: pick([PAL.mint, PAL.violet, PAL.blue, PAL.coral])
            });
        }
        window.addEventListener('resize', resize);
        raf = requestAnimationFrame(frame);
        return function stop() {
            cancelAnimationFrame(raf);
            window.removeEventListener('resize', resize);
        };
    }

    window.ArcadeCore = {
        pal: PAL,
        clamp, lerp, rand, randInt, pick, shuffle, dist,
        g: G,
        Engine,
        startBackdrop
    };
}());
