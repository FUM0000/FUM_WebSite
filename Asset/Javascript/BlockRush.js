/*
 * Block Rush（ブロックラッシュ）
 * ------------------------------------------------------------------
 * Pygame のサンプル「Line Breaker」を JavaScript に移植したもの。
 *
 * 盤面は 横 8 マス x 縦 10 マス。上からブロックが 1 つ落ちてくる。
 * ← → で動かして、↓ で落とし、一列そろえると 10 点。
 * 3 分以内に何点取れるかに挑戦！
 *
 * 【このファイルの読み方】上から順に…
 *   1. じゅんび   … サイズ・色・時間などの設定
 *   2. 便利な関数 … ハイスコアの保存など、どこでも使う小道具
 *   3. ゲーム本体 … BlockRushGame クラス（ゲームの中身はぜんぶここ）
 *
 * ページ (Game_BlockRush.html) からは
 *   new BlockRushGame(canvas, { onChange: ... })
 *   reset() / move() / drop() / pressDrop() / releaseDrop() / destroy()
 * が使われているので、これらの名前と使い方は変えないこと。
 * ------------------------------------------------------------------
 */
'use strict';

/* ================================================================
 * 1. じゅんび：サイズや色、時間の設定
 * ================================================================ */

const CANVAS_WIDTH = 400;   // キャンバスの横幅（ピクセル）
const CANVAS_HEIGHT = 430;  // キャンバスの高さ（ピクセル）

const CELL = 40;            // マス 1 こぶんの大きさ
const COLS = 8;             // 盤面は横に 8 マス
const ROWS = 10;            // 盤面は縦に 10 マス

const BOARD_WIDTH = COLS * CELL;                  // 盤面全体の横幅
const BOARD_HEIGHT = ROWS * CELL;                 // 盤面全体の高さ
const BOARD_X = (CANVAS_WIDTH - BOARD_WIDTH) / 2; // 盤面の左上の x 座標
const BOARD_Y = 15;                               // 盤面の左上の y 座標

const SPAWN_COL = 3;                 // 新しいブロックが出てくる列
const DROP_INTERVAL_START = 500;     // はじめは 0.5 秒ごとに 1 マス落ちる
const DROP_INTERVAL_END = 130;       // 終わりごろは 0.13 秒ごとに落ちる
const DROP_HOLD_INTERVAL = 65;       // ↓ を押しっぱなしのときの落ちる間隔
const GAME_DURATION = 3 * 60 * 1000; // ゲーム時間は 3 分（ミリ秒）
const GARBAGE_INTERVAL = 20 * 1000;  // 20 秒ごとにじゃまブロックが出る
const SCORE_PER_LINE = 10;           // 1 列そろえると 10 点
const BEST_KEY = 'blockRushBest';    // ハイスコアを保存するときの名前

// 色の一覧。マスの数字と対応はこちら：
//   0 = 空きマス, 1 = 置いたブロック（水色）, 2 = じゃまブロック（オレンジ）
const COLOR = {
    bgTop: '#060a12',                        // 背景の上の色
    bgBottom: '#0b1322',                     // 背景の下の色
    board: 'rgba(8, 15, 29, 0.94)',          // 盤面の色
    boardBorder: 'rgba(56, 189, 248, 0.24)', // 盤面のふちの色
    cellA: 'rgba(255, 255, 255, 0.016)',     // 市松もよう（うすい色 1）
    cellB: 'rgba(255, 255, 255, 0.034)',     // 市松もよう（うすい色 2）
    grid: 'rgba(148, 163, 184, 0.075)'       // マス目の線の色
};

/* ================================================================
 * 2. 便利な関数
 * ================================================================ */

// 保存してあるハイスコアを読み込む
function LoadBestScore() {
    try {
        const value = Number(globalThis.localStorage.getItem(BEST_KEY));
        // 正しい数字が入っていればそれを使い、なければ 0 点
        return Number.isFinite(value) && value > 0 ? value : 0;
    } catch (error) {
        return 0;
    }
}

// ハイスコアを保存する
function SaveBestScore(score) {
    try {
        globalThis.localStorage.setItem(BEST_KEY, String(score));
    } catch (error) {
        // ブラウザの設定によっては保存できないことがある。その場合は無視する
    }
}

// のこり秒数を「2:35」のような見た目の文字にする
function FormatTime(totalSeconds) {
    const seconds = Math.max(0, Math.ceil(totalSeconds));
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return minutes + ':' + String(rest).padStart(2, '0');
}

// 角が丸い四角形の「形」を用意する。
// 用意したあとに ctx.fill() で塗るか、ctx.stroke() で線を引いて使う。
function RoundRect(ctx, x, y, width, height, radius) {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
}

/* ================================================================
 * 3. ゲーム本体
 * ================================================================ */

class BlockRushGame {
    constructor(canvas, options) {
        options = options || {};

        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');

        // スコアや時間が変わるたびに呼んでほしい関数を受け取る
        this.onChange = typeof options.onChange === 'function' ? options.onChange : null;
        this.best = LoadBestScore();

        // 画面の大きさに合わせてキャンバスを準備する
        this.resizeCanvas();

        // キーボードやマウスの入力を受け取る
        globalThis.addEventListener('resize', this.resizeCanvas);
        globalThis.addEventListener('keydown', this.handleKeyDown);
        globalThis.addEventListener('keyup', this.handleKeyUp);
        // マウスが外れた・画面が切れたときは「押しっぱなし」をやめる
        globalThis.addEventListener('blur', this.stopHoldingDrop);
        globalThis.addEventListener('pointerup', this.stopHoldingDrop);
        globalThis.addEventListener('pointercancel', this.stopHoldingDrop);

        // ゲームをはじめの状態にして、アニメーションを開始する
        this.reset();
        this.lastTime = performance.now();
        this.animationFrame = globalThis.requestAnimationFrame(this.loop);
    }

    /* ----------------------------------------------------------------
     * ページから使う操作（Game_BlockRush.html が呼んでいる）
     * ---------------------------------------------------------------- */

    // ゲームをはじめの状態にもどす
    reset() {
        // 盤面を作る（ぜんぶ 0 = 空きマス）
        this.blocks = [];
        for (let y = 0; y < ROWS; y++) {
            const row = [];
            for (let x = 0; x < COLS; x++) {
                row.push(0);
            }
            this.blocks.push(row);
        }

        this.blockX = SPAWN_COL;  // 落ちているブロックの位置（横）
        this.blockY = 0;          // 落ちているブロックの位置（縦）
        this.score = 0;
        this.lines = 0;
        this.fallTimer = 0;       // 自動で落ちるまでのタイマー
        this.flash = 0;           // 列を消したときの光る演出
        this.elapsed = 0;         // 経過した時間
        this.timeLeft = GAME_DURATION;
        this.dropHeld = false;    // ↓ を押しっぱなしにしているか
        this.dropHoldTimer = 0;
        this.garbageTimer = 0;    // じゃまブロックが出るまでのタイマー
        this.garbageWave = 0;     // じゃまブロックが出た回数（= 出る個数）
        this.garbageFlash = 0;    // じゃまブロックが出たときの光る演出
        this.recentGarbage = [];  // 新しく出たじゃまブロックの場所
        this.reason = '';         // ゲームオーバーの理由
        this.state = 'playing';   // 'playing' または 'gameover'
        this.lastEmitSecond = null;

        this.emit();
    }

    // ブロックを左右に動かす。direction は左なら -1、右なら 1
    move(direction) {
        if (this.state !== 'playing') return;

        const nextX = this.blockX + direction;

        // 盤面の外へは出られない
        if (nextX < 0 || nextX >= COLS) return;
        // その場所にすでにブロックがあれば動けない
        if (this.blocks[this.blockY][nextX] !== 0) return;

        this.blockX = nextX;
    }

    // ブロックを 1 マス落とす
    drop() {
        if (this.state !== 'playing') return;

        this.fallTimer = 0;
        this.stepDown();
    }

    // ↓ キーを押した。押しっぱなしの間はすばやく落ち続ける
    pressDrop() {
        if (this.state !== 'playing') return;

        this.dropHeld = true;
        this.dropHoldTimer = 0;
        this.drop();
    }

    // ↓ キーをはなした
    releaseDrop() {
        this.dropHeld = false;
        this.dropHoldTimer = 0;
    }

    // ゲームを完全に止める（ページを閉じるときなど）
    destroy() {
        this.releaseDrop();
        globalThis.cancelAnimationFrame(this.animationFrame);

        globalThis.removeEventListener('resize', this.resizeCanvas);
        globalThis.removeEventListener('keydown', this.handleKeyDown);
        globalThis.removeEventListener('keyup', this.handleKeyUp);
        globalThis.removeEventListener('blur', this.stopHoldingDrop);
        globalThis.removeEventListener('pointerup', this.stopHoldingDrop);
        globalThis.removeEventListener('pointercancel', this.stopHoldingDrop);
    }

    /* ----------------------------------------------------------------
     * ゲームのルール
     * ---------------------------------------------------------------- */

    // ブロックを 1 マス下へ動かす。地面やブロックの上に着いたら固定する
    stepDown() {
        // 1 つ下のマスが空いていれば落ちられる
        const canFall =
            this.blockY < ROWS - 1 &&
            this.blocks[this.blockY + 1][this.blockX] === 0;

        if (canFall) {
            this.blockY++;
        } else {
            this.placeBlock();
        }
    }

    // 落ちてきたブロックを盤面に固定し、そろった列を消し、次のブロックを用意する
    placeBlock() {
        this.blocks[this.blockY][this.blockX] = 1;

        // 一列そろっていたら消して、点数を加算する
        const cleared = this.clearFullLines();
        if (cleared > 0) {
            this.score += cleared * SCORE_PER_LINE;
            this.lines += cleared;
            this.flash = 1;

            // ハイスコアを更新したら保存しておく
            if (this.score > this.best) {
                this.best = this.score;
                SaveBestScore(this.best);
            }
        }

        // 次のブロックを、上の出現場所に用意する
        this.blockX = SPAWN_COL;
        this.blockY = 0;
        this.fallTimer = 0;

        // 出現場所がすでにふさがっていたらゲームオーバー
        if (this.blocks[0][SPAWN_COL] !== 0) {
            this.gameOver('stack');
            return;
        }

        this.emit();
    }

    // そろった列を消して、上のブロックを下に落とす。消した列の数を返す
    clearFullLines() {
        let cleared = 0;

        // 下の行から上へ向かって調べていく
        for (let y = ROWS - 1; y >= 0; y--) {
            // この行がすべて埋まっているか調べる
            let isFull = true;
            for (let x = 0; x < COLS; x++) {
                if (this.blocks[y][x] === 0) isFull = false;
            }
            if (!isFull) continue;

            // そろった行を消して、一番上に新しい空きの行を足す
            this.blocks.splice(y, 1);
            this.blocks.unshift([]);
            for (let x = 0; x < COLS; x++) {
                this.blocks[0].push(0);
            }
            cleared++;

            // 同じ行をもう一度調べる（新しい行が落ちてきたから）
            y++;
        }

        return cleared;
    }

    // (x, y) にブロックを置くと、その行がすべて埋まるかどうかを調べる
    wouldFillRow(x, y) {
        for (let cx = 0; cx < COLS; cx++) {
            if (cx === x) continue; // 置こうとしているマスは調べない
            if (this.blocks[y][cx] === 0) return false; // 空きがあれば埋まらない
        }
        return true;
    }

    // じゃまブロック（オレンジ色）をランダムな場所に count 個おく
    spawnGarbage(count) {
        // じゃまブロックを置ける場所（空きマス）をぜんぶ集める
        const emptyCells = [];
        for (let y = 0; y < ROWS; y++) {
            for (let x = 0; x < COLS; x++) {
                if (this.blocks[y][x] !== 0) continue;  // すでにブロックがある
                if (x === SPAWN_COL && y <= 1) continue; // 出現口は空けておく
                if (x === this.blockX && y === this.blockY) continue; // 今落ちているブロックの場所
                if (this.wouldFillRow(x, y)) continue;  // ここに置くと列がそろってしまう
                emptyCells.push({ x, y });
            }
        }

        // 場所をでたらめな順番に入れ替える
        for (let i = emptyCells.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            const swap = emptyCells[i];
            emptyCells[i] = emptyCells[j];
            emptyCells[j] = swap;
        }

        // 先頭から count 個ぶん置いていく
        this.recentGarbage = [];
        for (const cell of emptyCells) {
            if (this.recentGarbage.length >= count) break;
            // 先に置いたブロックで列がそろってしまった場所はスキップする
            if (this.wouldFillRow(cell.x, cell.y)) continue;

            this.blocks[cell.y][cell.x] = 2;
            this.recentGarbage.push(cell);
        }

        // 1 つでも置けたら、赤いふちで光らせる
        if (this.recentGarbage.length > 0) this.garbageFlash = 1;
    }

    // ゲームオーバーにして、画面上の表示を更新する
    gameOver(reason) {
        this.state = 'gameover';
        this.reason = reason;
        this.releaseDrop();
        this.fallTimer = 0;
        this.emit();
    }

    // スコアや時間が変わったことを、ページ側の表示に伝える
    emit() {
        const second = Math.ceil(this.timeLeft / 1000);
        this.lastEmitSecond = second;

        if (!this.onChange) return;
        this.onChange({
            score: this.score,
            best: this.best,
            lines: this.lines,
            timeLeft: second,
            timeText: FormatTime(second),
            reason: this.reason,
            state: this.state
        });
    }

    /* ----------------------------------------------------------------
     * メインループ（アニメーションの心臓部）
     * ---------------------------------------------------------------- */

    // これが毎フレーム（1 こまごとに）くり返し呼ばれる
    loop = (now) => {
        // 前回のフレームから何ミリ秒たったかをはかる
        let deltaTime = now - this.lastTime;
        this.lastTime = now;

        // 時間が変な値になっていたら 0 として扱う。
        // 長くても 100 ミリ秒までにしておく（タブを開き直したときなどの暴走ふせぎ）
        if (!Number.isFinite(deltaTime) || deltaTime < 0) deltaTime = 0;
        deltaTime = Math.min(deltaTime, 100);

        if (this.state === 'playing') this.updatePlaying(deltaTime);

        // 光る演出は、時間がたつにつれて少しずつ弱くなる
        if (this.flash > 0) {
            this.flash = Math.max(0, this.flash - deltaTime / 240);
        }
        if (this.garbageFlash > 0) {
            this.garbageFlash = Math.max(0, this.garbageFlash - deltaTime / 700);
        }

        // 画面を描いて、次のフレームの予約をする
        this.draw();
        this.animationFrame = globalThis.requestAnimationFrame(this.loop);
    };

    // プレイ中の 1 フレームぶんの動き
    updatePlaying(deltaTime) {
        // ① のこり時間をへらす。0 秒になったらゲームオーバー
        this.elapsed = Math.min(this.elapsed + deltaTime, GAME_DURATION);
        this.timeLeft = GAME_DURATION - this.elapsed;

        if (this.timeLeft <= 0) {
            this.gameOver('time');
            return;
        }

        // ② ↓ を押しっぱなしのときは、短い間隔でブロックを落とし続ける
        if (this.dropHeld) {
            this.dropHoldTimer += deltaTime;
            while (
                this.dropHoldTimer >= DROP_HOLD_INTERVAL &&
                this.state === 'playing'
            ) {
                this.dropHoldTimer -= DROP_HOLD_INTERVAL;
                this.drop();
            }
        }

        // ③ 何も押していなくても、ブロックは時間がたつと 1 マス落ちる。
        //    ゲームが進むほど落ちる間隔が短くなっていく
        if (this.state === 'playing') {
            const progress = Math.min(this.elapsed / GAME_DURATION, 1); // 0 → 1
            const interval = DROP_INTERVAL_START -
                (DROP_INTERVAL_START - DROP_INTERVAL_END) * progress;

            this.fallTimer += deltaTime;
            while (this.fallTimer >= interval) {
                this.fallTimer -= interval;
                this.stepDown();

                if (this.state !== 'playing') {
                    this.fallTimer = 0;
                    break;
                }
            }
        }

        // ④ 20 秒ごとにじゃまブロックが出る。出る個数は回数ぶん増えていく
        if (this.state === 'playing') {
            this.garbageTimer += deltaTime;
            if (this.garbageTimer >= GARBAGE_INTERVAL) {
                this.garbageTimer -= GARBAGE_INTERVAL;
                this.garbageWave += 1;
                this.spawnGarbage(this.garbageWave);
            }
        }

        // ⑤ のこり時間の表示が変わったタイミングで、ページ側の数字を更新する
        if (this.state === 'playing') {
            const second = Math.ceil(this.timeLeft / 1000);
            if (second !== this.lastEmitSecond) this.emit();
        }
    }

    /* ----------------------------------------------------------------
     * キーボードなどの入力
     * ---------------------------------------------------------------- */

    // キーを押したとき
    handleKeyDown = (event) => {
        const key = event.key;

        // ゲームで使うキーは、ブラウザのスクロールなどの動きを止める
        const isMoveKey = key === 'ArrowLeft' || key === 'ArrowRight' ||
            key === 'a' || key === 'A' || key === 'd' || key === 'D';
        const isDropKey = key === 'ArrowDown' || key === 's' || key === 'S' ||
            key === ' ' || key === 'Spacebar';
        if (isMoveKey || isDropKey) event.preventDefault();

        // ← / A キー … 左へ動かす
        if (key === 'ArrowLeft' || key === 'a' || key === 'A') {
            this.move(-1);
            return;
        }
        // → / D キー … 右へ動かす
        if (key === 'ArrowRight' || key === 'd' || key === 'D') {
            this.move(1);
            return;
        }
        // ↓ / S / スペース … ブロックを落とす
        if (isDropKey) {
            if (!event.repeat && !this.dropHeld) this.pressDrop();
            return;
        }
        // R キー … はじめからやり直す
        if (key === 'r' || key === 'R') {
            if (!event.repeat) this.reset();
            return;
        }
        // Enter … ゲームオーバー画面でやり直す
        if (key === 'Enter' && this.state === 'gameover') {
            this.reset();
        }
    };

    // キーをはなしたとき
    handleKeyUp = (event) => {
        const key = event.key;
        if (key === 'ArrowDown' || key === 's' || key === 'S' ||
            key === ' ' || key === 'Spacebar') {
            this.releaseDrop();
        }
    };

    // フォーカスが外れた・マウスのボタンをはなしたとき
    stopHoldingDrop = () => {
        this.releaseDrop();
    };

    // ディスプレイのきめ細かさ（高解像度）に合わせてキャンバスを準備する
    resizeCanvas = () => {
        const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
        this.canvas.width = CANVAS_WIDTH * dpr;
        this.canvas.height = CANVAS_HEIGHT * dpr;
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.ctx.imageSmoothingEnabled = true;
    };

    /* ----------------------------------------------------------------
     * 画面に描く
     * ---------------------------------------------------------------- */

    // 画面全体を描く。毎フレーム、下の順番で上塗りしていく
    draw() {
        const ctx = this.ctx;

        this.drawBackground(); // 1. 背景
        this.drawBoard();      // 2. 盤面

        // 3. 盤面に置かれたブロック
        for (let y = 0; y < ROWS; y++) {
            for (let x = 0; x < COLS; x++) {
                if (this.blocks[y][x] === 1) {
                    this.drawBlock(x, y, false);
                } else if (this.blocks[y][x] === 2) {
                    this.drawGarbage(x, y);
                }
            }
        }

        // 4. 今落ちているブロック（プレイ中だけ）
        if (this.state === 'playing') {
            this.drawFallingBlock();
        }

        // 5. 新しく出たじゃまブロックを赤く光らせる
        if (this.garbageFlash > 0) {
            this.drawGarbageFlash();
        }

        // 6. 列を消したとき、盤面全体が白く光る
        if (this.flash > 0) {
            ctx.save();
            ctx.globalAlpha = this.flash * 0.16;
            ctx.fillStyle = '#e0f2fe';
            RoundRect(ctx, BOARD_X, BOARD_Y, BOARD_WIDTH, BOARD_HEIGHT, 12);
            ctx.fill();
            ctx.restore();
        }
    }

    // 背景を描く
    drawBackground() {
        const ctx = this.ctx;

        // 上は暗く、下は少しあるる背景
        const background = ctx.createLinearGradient(0, 0, 0, CANVAS_HEIGHT);
        background.addColorStop(0, COLOR.bgTop);
        background.addColorStop(1, COLOR.bgBottom);
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

        // 盤面のまわりを、うっすら光らせる
        const glow = ctx.createRadialGradient(
            CANVAS_WIDTH / 2, BOARD_Y + BOARD_HEIGHT / 2, 30,
            CANVAS_WIDTH / 2, BOARD_Y + BOARD_HEIGHT / 2, 300
        );
        glow.addColorStop(0, 'rgba(56, 189, 248, 0.11)');
        glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    }

    // 盤面（マス目）を描く
    drawBoard() {
        const ctx = this.ctx;

        // 盤面のふち（背景より少し浮き上がって見えるようにする）
        ctx.save();
        RoundRect(ctx, BOARD_X - 5, BOARD_Y - 5, BOARD_WIDTH + 10, BOARD_HEIGHT + 10, 16);
        ctx.fillStyle = COLOR.board;
        ctx.fill();
        ctx.strokeStyle = COLOR.boardBorder;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();

        // マスを市松もように塗り分ける
        for (let y = 0; y < ROWS; y++) {
            for (let x = 0; x < COLS; x++) {
                ctx.fillStyle = (x + y) % 2 === 0 ? COLOR.cellA : COLOR.cellB;
                ctx.fillRect(
                    BOARD_X + x * CELL,
                    BOARD_Y + y * CELL,
                    CELL,
                    CELL
                );
            }
        }

        // マス目の線を引く
        ctx.save();
        ctx.strokeStyle = COLOR.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = 0; x <= COLS; x++) {
            const px = BOARD_X + x * CELL + 0.5;
            ctx.moveTo(px, BOARD_Y);
            ctx.lineTo(px, BOARD_Y + BOARD_HEIGHT);
        }
        for (let y = 0; y <= ROWS; y++) {
            const py = BOARD_Y + y * CELL + 0.5;
            ctx.moveTo(BOARD_X, py);
            ctx.lineTo(BOARD_X + BOARD_WIDTH, py);
        }
        ctx.stroke();
        ctx.restore();
    }

    // ブロック 1 こを描く。isFalling が true のときは、落ちているブロック用のかっこいい見た目
    drawBlock(x, y, isFalling) {
        const ctx = this.ctx;
        const px = BOARD_X + x * CELL + 2.5; // マスより少し小さめに描く
        const py = BOARD_Y + y * CELL + 2.5;
        const size = CELL - 5;

        ctx.save();

        // 落ちているブロックは、まわりをふわっと光らせる
        if (isFalling) {
            ctx.shadowColor = 'rgba(125, 211, 252, 0.8)';
            ctx.shadowBlur = 16;
        }

        // 上が明るく、下が暗い色グラデーションにする
        const gradient = ctx.createLinearGradient(px, py, px, py + size);
        if (isFalling) {
            gradient.addColorStop(0, '#ffffff');
            gradient.addColorStop(0.45, '#e0f2fe');
            gradient.addColorStop(1, '#7dd3fc');
        } else {
            gradient.addColorStop(0, '#67d9ff');
            gradient.addColorStop(0.45, '#38bdf8');
            gradient.addColorStop(1, '#0e7cc4');
        }

        RoundRect(ctx, px, py, size, size, 7);
        ctx.fillStyle = gradient;
        ctx.fill();

        ctx.shadowBlur = 0;
        ctx.strokeStyle = isFalling
            ? 'rgba(255, 255, 255, 0.95)'
            : 'rgba(8, 47, 73, 0.55)';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // 落ちているブロックには、上のふちにハイライト（きらっとした線）を入れる
        if (isFalling) {
            ctx.beginPath();
            ctx.moveTo(px + 7, py + 7);
            ctx.lineTo(px + size - 7, py + 7);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
            ctx.lineWidth = 1.5;
            ctx.stroke();
        }

        ctx.restore();
    }

    // じゃまブロック 1 こを描く（オレンジ色で、× の目印つき）
    drawGarbage(x, y) {
        const ctx = this.ctx;
        const px = BOARD_X + x * CELL + 2.5;
        const py = BOARD_Y + y * CELL + 2.5;
        const size = CELL - 5;

        ctx.save();

        const gradient = ctx.createLinearGradient(px, py, px, py + size);
        gradient.addColorStop(0, '#fdba74');
        gradient.addColorStop(0.45, '#f97316');
        gradient.addColorStop(1, '#c2410c');

        RoundRect(ctx, px, py, size, size, 7);
        ctx.fillStyle = gradient;
        ctx.fill();

        ctx.strokeStyle = 'rgba(67, 20, 7, 0.65)';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // × の目印を描いて、じゃまブロックだとひと目でわかるようにする
        ctx.beginPath();
        ctx.moveTo(px + 11, py + 11);
        ctx.lineTo(px + size - 11, py + size - 11);
        ctx.moveTo(px + size - 11, py + 11);
        ctx.lineTo(px + 11, py + size - 11);
        ctx.strokeStyle = 'rgba(67, 20, 7, 0.5)';
        ctx.lineWidth = 1.8;
        ctx.stroke();

        ctx.restore();
    }

    // 今落ちているブロックと、そのまわりの演出を描く
    drawFallingBlock() {
        const ctx = this.ctx;

        // 落ちる先の場所を、点線の四角形で見せる（ゴースト）
        let ghostY = this.blockY;
        while (ghostY < ROWS - 1 && this.blocks[ghostY + 1][this.blockX] === 0) {
            ghostY++;
        }
        if (ghostY !== this.blockY) {
            const px = BOARD_X + this.blockX * CELL + 4;
            const py = BOARD_Y + ghostY * CELL + 4;
            const size = CELL - 8;

            ctx.save();
            ctx.setLineDash([5, 4]); // 線を点線にする
            ctx.strokeStyle = 'rgba(125, 211, 252, 0.52)';
            ctx.lineWidth = 1.5;
            RoundRect(ctx, px, py, size, size, 6);
            ctx.stroke();
            ctx.restore();
        }

        // 上から落ちてきたあとを、うすい光の線で見せる
        if (this.blockY > 0) {
            const centerX = BOARD_X + this.blockX * CELL + CELL / 2;
            const topY = BOARD_Y + this.blockY * CELL;
            const trail = ctx.createLinearGradient(0, BOARD_Y, 0, topY);
            trail.addColorStop(0, 'rgba(125, 211, 252, 0)');
            trail.addColorStop(1, 'rgba(125, 211, 252, 0.16)');

            ctx.save();
            ctx.fillStyle = trail;
            ctx.fillRect(centerX - 4, BOARD_Y, 8, topY - BOARD_Y);
            ctx.restore();
        }

        // 落ちているブロック本体
        this.drawBlock(this.blockX, this.blockY, true);
    }

    // 新しく出たじゃまブロックのまわりを、赤いふちで光らせる
    drawGarbageFlash() {
        const ctx = this.ctx;
        const alpha = Math.min(1, this.garbageFlash);

        ctx.save();
        ctx.shadowColor = 'rgba(248, 113, 113, 0.9)';
        ctx.shadowBlur = 12;
        ctx.strokeStyle = 'rgba(254, 202, 202, ' + alpha + ')';
        ctx.lineWidth = 2;

        for (let i = 0; i < this.recentGarbage.length; i++) {
            const cell = this.recentGarbage[i];
            RoundRect(
                ctx,
                BOARD_X + cell.x * CELL + 1.5,
                BOARD_Y + cell.y * CELL + 1.5,
                CELL - 3,
                CELL - 3,
                8
            );
            ctx.stroke();
        }

        ctx.restore();
    }
}

// ページ (Game_BlockRush.html) から使えるようにする
globalThis.BlockRushGame = BlockRushGame;
