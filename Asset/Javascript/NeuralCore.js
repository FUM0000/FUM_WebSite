// NeuralCore
// Shared, dependency-free neural network utilities for the FUM Website AI games.
//
//   - MLP: fully connected network with tanh / sigmoid / relu / linear layers,
//          backpropagation, Adam optimisation, flat genome import/export,
//          mutation and crossover for neuro-evolution.
//   - SimpleRNN: tiny Elman recurrent network with truncated BPTT + Adam,
//          used by the "Mind Reader" game.
//
// Everything runs on the main thread. Networks are intentionally small
// (a few thousand parameters) so they can be trained inside a game loop.

(function (root) {
    'use strict';

    const api = {};

    // ---------------------------------------------------------------- Random

    function mulberry32(seed) {
        let a = seed >>> 0;
        return function () {
            a |= 0;
            a = a + 0x6D2B79F5 | 0;
            let t = Math.imul(a ^ a >>> 15, 1 | a);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }

    function gaussian(rng) {
        let u = 0;
        let v = 0;
        while (u === 0) u = rng();
        while (v === 0) v = rng();
        return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    }

    function clamp(value, min, max) {
        return value < min ? min : value > max ? max : value;
    }

    function lerp(a, b, t) {
        return a + (b - a) * t;
    }

    function argmax(values) {
        let best = 0;
        for (let i = 1; i < values.length; i++) {
            if (values[i] > values[best]) best = i;
        }
        return best;
    }

    function softmax(values) {
        const out = new Float32Array(values.length);
        let max = -Infinity;
        for (let i = 0; i < values.length; i++) if (values[i] > max) max = values[i];
        let total = 0;
        for (let i = 0; i < values.length; i++) {
            const value = Math.exp(values[i] - max);
            out[i] = value;
            total += value;
        }
        if (total <= 0) {
            out.fill(1 / values.length);
            return out;
        }
        for (let i = 0; i < out.length; i++) out[i] /= total;
        return out;
    }

    // ---------------------------------------------------------------- MLP

    const ACTIVATIONS = {
        tanh: {
            f: Math.tanh,
            d: (a) => 1 - a * a
        },
        sigmoid: {
            f: (z) => 1 / (1 + Math.exp(-z)),
            d: (a) => a * (1 - a)
        },
        relu: {
            f: (z) => z > 0 ? z : 0,
            d: (a, z) => z > 0 ? 1 : 0
        },
        linear: {
            f: (z) => z,
            d: () => 1
        }
    };

    class MLP {
        constructor(sizes, options) {
            const opts = options || {};
            this.sizes = sizes.slice();
            this.hiddenAct = opts.hiddenAct || 'tanh';
            this.outputAct = opts.outputAct || 'tanh';
            this.seed = opts.seed == null ? 1 : opts.seed;
            this.rng = mulberry32(this.seed);

            this.layers = [];
            for (let l = 1; l < sizes.length; l++) {
                const nIn = sizes[l - 1];
                const nOut = sizes[l];
                const act = l === sizes.length - 1 ? this.outputAct : this.hiddenAct;
                const w = new Float32Array(nOut * nIn);
                const limit = Math.sqrt(6 / (nIn + nOut));
                for (let i = 0; i < w.length; i++) {
                    w[i] = (this.rng() * 2 - 1) * limit;
                }
                this.layers.push({
                    nIn: nIn,
                    nOut: nOut,
                    act: act,
                    w: w,
                    b: new Float32Array(nOut),
                    gw: new Float32Array(nOut * nIn),
                    gb: new Float32Array(nOut),
                    mW: new Float32Array(nOut * nIn),
                    vW: new Float32Array(nOut * nIn),
                    mB: new Float32Array(nOut),
                    vB: new Float32Array(nOut)
                });
            }
            this.t = 0;
            this.out = null;
            this.cache = null;
            this.lastInputGrad = null;
        }

        activation(name) {
            return ACTIVATIONS[name] || ACTIVATIONS.tanh;
        }

        forward(input) {
            let a = input;
            const cache = [];
            for (let l = 0; l < this.layers.length; l++) {
                const layer = this.layers[l];
                const act = this.activation(layer.act);
                const z = new Float32Array(layer.nOut);
                for (let i = 0; i < layer.nOut; i++) {
                    let sum = layer.b[i];
                    const offset = i * layer.nIn;
                    for (let j = 0; j < layer.nIn; j++) {
                        sum += layer.w[offset + j] * a[j];
                    }
                    z[i] = sum;
                }
                const out = new Float32Array(layer.nOut);
                for (let i = 0; i < layer.nOut; i++) out[i] = act.f(z[i]);
                cache.push({ a: a, z: z, out: out });
                a = out;
            }
            this.cache = cache;
            this.out = a;
            return a;
        }

        zeroGrad() {
            for (const layer of this.layers) {
                layer.gw.fill(0);
                layer.gb.fill(0);
            }
        }

        // gradOut = dLoss / d(output). Returns dLoss / d(input).
        backwardWithGrad(gradOut) {
            if (!this.cache) return null;
            const cache = this.cache;
            let delta = null;
            let gradInput = null;

            for (let l = this.layers.length - 1; l >= 0; l--) {
                const layer = this.layers[l];
                const act = this.activation(layer.act);
                const c = cache[l];
                const nOut = layer.nOut;

                if (!delta) {
                    delta = new Float32Array(nOut);
                    for (let i = 0; i < nOut; i++) {
                        delta[i] = gradOut[i] * act.d(c.out[i], c.z[i]);
                    }
                }

                for (let i = 0; i < nOut; i++) {
                    const d = delta[i];
                    if (d === 0) continue;
                    const offset = i * layer.nIn;
                    for (let j = 0; j < layer.nIn; j++) {
                        layer.gw[offset + j] += d * c.a[j];
                    }
                    layer.gb[i] += d;
                }

                const prev = new Float32Array(layer.nIn);
                for (let j = 0; j < layer.nIn; j++) {
                    let sum = 0;
                    for (let i = 0; i < nOut; i++) {
                        sum += layer.w[i * layer.nIn + j] * delta[i];
                    }
                    prev[j] = sum;
                }

                if (l > 0) {
                    const prevCache = cache[l - 1];
                    const prevLayer = this.layers[l - 1];
                    const prevAct = this.activation(prevLayer.act);
                    const nextDelta = new Float32Array(prevLayer.nOut);
                    for (let j = 0; j < prevLayer.nOut; j++) {
                        nextDelta[j] = prev[j] * prevAct.d(prevCache.out[j], prevCache.z[j]);
                    }
                    delta = nextDelta;
                } else {
                    gradInput = prev;
                }
            }
            this.lastInputGrad = gradInput;
            return gradInput;
        }

        backward(target) {
            if (!this.out) return 0;
            const grad = new Float32Array(this.out.length);
            let loss = 0;
            for (let i = 0; i < this.out.length; i++) {
                const diff = this.out[i] - target[i];
                grad[i] = diff;
                loss += diff * diff;
            }
            this.backwardWithGrad(grad);
            return loss / this.out.length;
        }

        step(lr) {
            const beta1 = 0.9;
            const beta2 = 0.999;
            const eps = 1e-8;
            this.t += 1;
            const fix1 = 1 - Math.pow(beta1, this.t);
            const fix2 = 1 - Math.pow(beta2, this.t);
            for (const layer of this.layers) {
                for (let i = 0; i < layer.w.length; i++) {
                    const g = layer.gw[i];
                    layer.mW[i] = beta1 * layer.mW[i] + (1 - beta1) * g;
                    layer.vW[i] = beta2 * layer.vW[i] + (1 - beta2) * g * g;
                    layer.w[i] -= lr * (layer.mW[i] / fix1) / (Math.sqrt(layer.vW[i] / fix2) + eps);
                }
                for (let i = 0; i < layer.b.length; i++) {
                    const g = layer.gb[i];
                    layer.mB[i] = beta1 * layer.mB[i] + (1 - beta1) * g;
                    layer.vB[i] = beta2 * layer.vB[i] + (1 - beta2) * g * g;
                    layer.b[i] -= lr * (layer.mB[i] / fix1) / (Math.sqrt(layer.vB[i] / fix2) + eps);
                }
            }
            this.zeroGrad();
        }

        train(input, target, lr) {
            this.forward(input);
            const loss = this.backward(target);
            this.step(lr);
            return loss;
        }

        trainBatch(batch, lr) {
            this.zeroGrad();
            let loss = 0;
            for (const sample of batch) {
                this.forward(sample.x);
                loss += this.backward(sample.y);
            }
            this.step(lr);
            return batch.length ? loss / batch.length : 0;
        }

        // ---------------------------------------------------------- Genome
        // Flat vector containing every weight and bias (for neuro-evolution).

        flatSize() {
            let total = 0;
            for (const layer of this.layers) total += layer.w.length + layer.b.length;
            return total;
        }

        getFlat() {
            const out = new Float32Array(this.flatSize());
            let at = 0;
            for (const layer of this.layers) {
                out.set(layer.w, at);
                at += layer.w.length;
                out.set(layer.b, at);
                at += layer.b.length;
            }
            return out;
        }

        setFlat(flat) {
            let at = 0;
            for (const layer of this.layers) {
                const wCount = layer.w.length;
                const bCount = layer.b.length;
                for (let i = 0; i < wCount; i++) layer.w[i] = flat[at + i] || 0;
                at += wCount;
                for (let i = 0; i < bCount; i++) layer.b[i] = flat[at + i] || 0;
                at += bCount;
            }
            return this;
        }

        clone() {
            const copy = new MLP(this.sizes, {
                hiddenAct: this.hiddenAct,
                outputAct: this.outputAct,
                seed: this.seed
            });
            copy.setFlat(this.getFlat());
            return copy;
        }

        mutate(rate, scale, rng) {
            const random = rng || Math.random;
            const flat = this.getFlat();
            for (let i = 0; i < flat.length; i++) {
                if (random() < rate) flat[i] += gaussian(random) * scale;
            }
            this.setFlat(flat);
            return this;
        }

        static crossover(a, b, rng) {
            const random = rng || Math.random;
            const child = a.clone();
            const fa = a.getFlat();
            const fb = b.getFlat();
            const out = new Float32Array(fa.length);
            for (let i = 0; i < out.length; i++) {
                out[i] = random() < 0.5 ? fa[i] : fb[i];
            }
            child.setFlat(out);
            return child;
        }

        toJSON() {
            return {
                sizes: this.sizes.slice(),
                hiddenAct: this.hiddenAct,
                outputAct: this.outputAct,
                flat: Array.from(this.getFlat())
            };
        }

        static fromJSON(data) {
            const net = new MLP(data.sizes, {
                hiddenAct: data.hiddenAct,
                outputAct: data.outputAct
            });
            net.setFlat(data.flat);
            return net;
        }
    }

    // ---------------------------------------------------------------- RNN

    class SimpleRNN {
        constructor(inSize, hiddenSize, outSize, options) {
            const opts = options || {};
            this.inSize = inSize;
            this.hiddenSize = hiddenSize;
            this.outSize = outSize;
            this.rng = mulberry32(opts.seed == null ? 7 : opts.seed);

            const init = (count, fanIn) => {
                const arr = new Float32Array(count);
                const limit = Math.sqrt(6 / (fanIn + 1));
                for (let i = 0; i < count; i++) arr[i] = (this.rng() * 2 - 1) * limit;
                return arr;
            };

            this.Wx = init(hiddenSize * inSize, inSize);
            this.Wh = init(hiddenSize * hiddenSize, hiddenSize);
            this.Wy = init(outSize * hiddenSize, hiddenSize);
            this.bh = new Float32Array(hiddenSize);
            this.by = new Float32Array(outSize);
            this.h = new Float32Array(hiddenSize);
            this.gWx = new Float32Array(this.Wx.length);
            this.gWh = new Float32Array(this.Wh.length);
            this.gWy = new Float32Array(this.Wy.length);
            this.gbh = new Float32Array(hiddenSize);
            this.gby = new Float32Array(outSize);

            this.adam = {};
            for (const key of ['Wx', 'Wh', 'Wy', 'bh', 'by']) {
                this.adam['m' + key] = new Float32Array(this[key].length);
                this.adam['v' + key] = new Float32Array(this[key].length);
            }
            this.t = 0;
        }

        reset() {
            this.h.fill(0);
        }

        forwardStep(x, hPrev) {
            const hidden = this.hiddenSize;
            const h = new Float32Array(hidden);
            for (let i = 0; i < hidden; i++) {
                let sum = this.bh[i];
                const row = i * this.inSize;
                for (let j = 0; j < this.inSize; j++) sum += this.Wx[row + j] * x[j];
                const hrow = i * hidden;
                for (let j = 0; j < hidden; j++) sum += this.Wh[hrow + j] * hPrev[j];
                h[i] = Math.tanh(sum);
            }
            const logits = new Float32Array(this.outSize);
            for (let i = 0; i < this.outSize; i++) {
                let sum = this.by[i];
                const row = i * hidden;
                for (let j = 0; j < hidden; j++) sum += this.Wy[row + j] * h[j];
                logits[i] = sum;
            }
            return { h: h, probs: softmax(logits) };
        }

        predict(x) {
            const step = this.forwardStep(x, this.h);
            this.h = step.h;
            return step.probs;
        }

        forwardSequence(inputs) {
            const steps = [];
            let hPrev = new Float32Array(this.hiddenSize);
            for (let t = 0; t < inputs.length; t++) {
                const step = this.forwardStep(inputs[t], hPrev);
                steps.push(step);
                hPrev = step.h;
            }
            return steps;
        }

        trainSequence(inputs, targets, lr, clip) {
            const length = Math.min(inputs.length, targets.length);
            if (length === 0) return 0;
            const steps = this.forwardSequence(inputs.slice(0, length));
            const hidden = this.hiddenSize;

            this.gWx.fill(0);
            this.gWh.fill(0);
            this.gWy.fill(0);
            this.gbh.fill(0);
            this.gby.fill(0);

            let loss = 0;
            let dhNext = new Float32Array(hidden);
            const scale = 1 / length;

            for (let t = length - 1; t >= 0; t--) {
                const probs = steps[t].probs;
                const target = targets[t];
                loss += -Math.log(Math.max(1e-9, probs[target]));

                const dy = new Float32Array(this.outSize);
                for (let i = 0; i < this.outSize; i++) dy[i] = probs[i];
                dy[target] -= 1;
                for (let i = 0; i < dy.length; i++) dy[i] *= scale;

                const h = steps[t].h;
                for (let i = 0; i < this.outSize; i++) {
                    const row = i * hidden;
                    for (let j = 0; j < hidden; j++) this.gWy[row + j] += dy[i] * h[j];
                    this.gby[i] += dy[i];
                }

                const dh = new Float32Array(hidden);
                for (let j = 0; j < hidden; j++) {
                    let sum = dhNext[j];
                    for (let i = 0; i < this.outSize; i++) {
                        sum += this.Wy[i * hidden + j] * dy[i];
                    }
                    dh[j] = sum;
                }

                const dhraw = new Float32Array(hidden);
                for (let j = 0; j < hidden; j++) dhraw[j] = (1 - h[j] * h[j]) * dh[j];
                for (let j = 0; j < hidden; j++) this.gbh[j] += dhraw[j];

                const hPrev = t > 0 ? steps[t - 1].h : new Float32Array(hidden);
                for (let i = 0; i < hidden; i++) {
                    const row = i * hidden;
                    const x = inputs[t];
                    const wrow = i * this.inSize;
                    for (let j = 0; j < hidden; j++) this.gWh[row + j] += dhraw[i] * hPrev[j];
                    for (let j = 0; j < this.inSize; j++) this.gWx[wrow + j] += dhraw[i] * x[j];
                }

                const next = new Float32Array(hidden);
                for (let j = 0; j < hidden; j++) {
                    let sum = 0;
                    for (let i = 0; i < hidden; i++) sum += this.Wh[i * hidden + j] * dhraw[i];
                    next[j] = sum;
                }
                dhNext = next;
            }

            this.clipAndStep(lr, clip || 5);
            return loss / length;
        }

        clipAndStep(lr, clip) {
            const beta1 = 0.9;
            const beta2 = 0.999;
            const eps = 1e-8;
            this.t += 1;
            const fix1 = 1 - Math.pow(beta1, this.t);
            const fix2 = 1 - Math.pow(beta2, this.t);
            const keys = ['Wx', 'Wh', 'Wy', 'bh', 'by'];
            for (const key of keys) {
                const param = this[key];
                const grad = this['g' + key];
                const m = this.adam['m' + key];
                const v = this.adam['v' + key];
                for (let i = 0; i < param.length; i++) {
                    const g = clamp(grad[i], -clip, clip);
                    m[i] = beta1 * m[i] + (1 - beta1) * g;
                    v[i] = beta2 * v[i] + (1 - beta2) * g * g;
                    param[i] -= lr * (m[i] / fix1) / (Math.sqrt(v[i] / fix2) + eps);
                }
            }
        }

        toJSON() {
            return {
                inSize: this.inSize,
                hiddenSize: this.hiddenSize,
                outSize: this.outSize,
                Wx: Array.from(this.Wx),
                Wh: Array.from(this.Wh),
                Wy: Array.from(this.Wy),
                bh: Array.from(this.bh),
                by: Array.from(this.by)
            };
        }

        static fromJSON(data) {
            const rnn = new SimpleRNN(data.inSize, data.hiddenSize, data.outSize);
            rnn.Wx.set(data.Wx);
            rnn.Wh.set(data.Wh);
            rnn.Wy.set(data.Wy);
            rnn.bh.set(data.bh);
            rnn.by.set(data.by);
            return rnn;
        }
    }

    api.MLP = MLP;
    api.SimpleRNN = SimpleRNN;
    api.mulberry32 = mulberry32;
    api.gaussian = gaussian;
    api.clamp = clamp;
    api.lerp = lerp;
    api.argmax = argmax;
    api.softmax = softmax;

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (root) root.NeuralCore = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
