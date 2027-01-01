// Plays the game's sound without gaps.
registerProcessor('speaker', class extends AudioWorkletProcessor {
  constructor() { super(); this.q = []; this.at = 0; this.have = 0; this.n = 0; this.going = false; this.l = this.r = 0;
    this.port.onmessage = e => { if (e.data === 'stop') { this.q = []; this.at = this.have = 0; this.going = false; return; } this.q.push(e.data); this.have += e.data.length / 2; while (this.have > sampleRate * .25) { this.have -= this.q.shift().length / 2 - this.at; this.at = 0; } }; }
  process(_, [[l, r = l]]) {
    if (!this.going && this.have > sampleRate * .05) this.going = true;
    for (let i = 0; i < l.length; i++) {
      if (this.going && this.q.length) { const b = this.q[0]; this.l = b[this.at * 2]; this.r = b[this.at * 2 + 1]; this.have--; if (++this.at * 2 >= b.length) { this.q.shift(); this.at = 0; } }
      else { this.going = false; this.l *= .995; this.r *= .995; }          // fade out instead of clicking
      l[i] = this.l; r[i] = this.r;
    }
    if (++this.n % 16 === 0) this.port.postMessage(this.have / sampleRate);
    return true;
  }
});
