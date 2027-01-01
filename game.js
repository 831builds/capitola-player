// Starts the game program and gives it what it needs: the time, a bit of chance, and a way to start over.
const BREAK = Symbol('break'), RESET = Symbol('reset');
export const KEYS = { A: 1, B: 2, Select: 4, Start: 8, Right: 16, Left: 32, Up: 64, Down: 128, R: 256, L: 512 };
const SAVE_SIZE = 0x20000, FIXED = [[0x4000000, 0x4000400], [0x5000000, 0x5000400], [0x6000000, 0x6018000], [0x7000000, 0x7000400]];

export class Game {
  // module: the compiled game. ram: where its changing memory is.
  constructor(module, ram) { this.module = module; this.parts = [...FIXED, ram]; this.keys = 0; this.messages = []; this.rate = 48000; }
  // Has to be called once, before anything else.
  async load() {
    const g = this, mem = (p, n) => new Uint8Array(g.x.memory.buffer, p, n);
    this.x = (await WebAssembly.instantiate(this.module, { web: {
      reset() { throw RESET; },
      clock(p) { const d = new Date(); mem(p, 7).set([d.getFullYear() % 100, d.getMonth() + 1, d.getDate(), d.getDay(), d.getHours(), d.getMinutes(), d.getSeconds()]); },
      log(p, n) { g.messages.push(new TextDecoder('latin1').decode(mem(p, n).slice())); if (g.messages.length > 20) g.messages.shift(); },
      seed: () => crypto.getRandomValues(new Uint32Array(1))[0],
      script_try(c) { const sp = g.x.__stack_pointer.value; try { return g.x.script_loop(c); } catch (e) { if (e !== BREAK) throw e; g.x.__stack_pointer.value = sp; return 1; } },
      script_break() { throw BREAK; },
    } })).exports;
    this.stack = this.x.__stack_pointer.value; this.fresh = this.snapshot();      // how everything looks before the game starts
    return this;
  }
  #put(snapshot) { let at = 0; for (const [a, b] of this.parts) { new Uint8Array(this.x.memory.buffer, a, b - a).set(snapshot.subarray(at, at + b - a)); at += b - a; } this.x.__stack_pointer.value = this.stack; this.x.set_rate(this.rate); }
  start(save) { this.#put(this.fresh); const m = new Uint8Array(this.x.memory.buffer, this.x.save_ptr(), SAVE_SIZE); save ? m.set(save.subarray(0, SAVE_SIZE)) : m.fill(0xFF); this.x.boot(); }
  resume(snapshot) { this.#put(snapshot); }
  snapshot() { const out = new Uint8Array(this.parts.reduce((n, [a, b]) => n + b - a, 0)); let at = 0; for (const [a, b] of this.parts) { out.set(new Uint8Array(this.x.memory.buffer, a, b - a), at); at += b - a; } return out; }
  setRate(r) { this.rate = r; this.x?.set_rate(r); }
  frame(draw) { try { this.x.frame(this.keys, draw ? 1 : 0); } catch (e) { if (e !== RESET) throw e; this.start(this.save()); } }
  save() { return new Uint8Array(this.x.memory.buffer, this.x.save_ptr(), SAVE_SIZE).slice(); }
  saveVersion() { return this.x.save_version(); }
  picture() { return new Uint8ClampedArray(this.x.memory.buffer, this.x.picture_ptr(), 240 * 160 * 4); }
  sound() { return new Float32Array(this.x.memory.buffer, this.x.sound_ptr(), this.x.sound_count() * 2).slice(); }
}
