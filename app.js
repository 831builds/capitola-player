import { Game, KEYS } from './game.js';
import { get, put } from './store.js';

const $ = id => document.getElementById(id);
const wait = ms => new Promise(r => setTimeout(r, ms));

/* ---------- settings ---------- */
const settings = { size: 100, fade: 25, buzz: true, tap: true, lefty: false, volume: 100, fast: '2',
  ...JSON.parse(localStorage.getItem('capitola.settings') || '{}') };
function applySettings() {
  document.documentElement.style.setProperty('--s', settings.size / 100);
  document.documentElement.style.setProperty('--fade', 1 - settings.fade / 100);
  document.body.classList.toggle('lefty', settings.lefty);
  if (loud) loud.gain.value = settings.volume / 100;
  localStorage.setItem('capitola.settings', JSON.stringify(settings));
}

/* ---------- small helpers ---------- */
let toastTimer;
function toast(text) { $('toast').textContent = text; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 2600); }
function ask(text, yes) {
  $('askText').textContent = text; $('askYes').textContent = yes; $('ask').hidden = false;
  return new Promise(done => { $('askYes').onclick = () => { $('ask').hidden = true; done(true); }; $('askNo').onclick = () => { $('ask').hidden = true; done(false); }; });
}
const buzz = () => { if (settings.buzz) navigator.vibrate?.(9); };

/* ---------- the game ---------- */
let game, info, playing = false, running = false, fastOn = false, loud;
// What is kept on the phone: game = { id, ram, wasm }, save = the 128 KB of saved games, place = { id, data } exactly where you stopped.

let storing = Promise.resolve(), savedVersion = -1;
// The saved games and the place you stopped are always written together, so they can't disagree.
function keepPlace() {
  if (!playing) return storing;
  const v = game.saveVersion(), fresh = v !== savedVersion, entries = { place: { id: info.id, data: game.snapshot() } };
  if (fresh) entries.save = game.save();
  return storing = storing.catch(() => {}).then(() => put(entries)).then(() => { if (fresh) { savedVersion = v; localStorage.setItem('capitola.savedAt', Date.now()); } })
    .catch(e => { console.error(e); toast('The phone could not store your save. Check its free space.'); });
}

// A game file is: "CAPITOLA", the length of a short note, the note itself ({ id, ram }), then the packed game.
async function readGame(file) {
  const all = new Uint8Array(await file.arrayBuffer()), text = new TextDecoder();
  if (all.length < 1000 || text.decode(all.subarray(0, 8)) !== 'CAPITOLA') throw new Error('not a game file');
  const n = new DataView(all.buffer).getUint32(8, true), note = JSON.parse(text.decode(all.subarray(12, 12 + n)));
  const wasm = await new Response(new Blob([all.subarray(12 + n)]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const id = [...new Uint8Array(await crypto.subtle.digest('SHA-256', wasm))].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 12);
  if (id !== note.id) throw new Error('damaged');
  await WebAssembly.compile(wasm);                 // make sure it runs here before keeping it
  return { id, ram: note.ram, wasm };
}
// Opens the phone's file list and gives back what was picked.
let picked; const pick = () => new Promise(done => { picked = done; $('file').value = ''; $('file').click(); });
$('file').onchange = () => { const f = $('file').files[0]; if (f) picked?.(f); };

async function chooseGame() {
  const f = await pick(), before = $('bootText').textContent;
  $('bootText').textContent = 'Checking the game file…';
  try { await put({ game: await readGame(f), place: null }); location.reload(); }
  catch (e) {
    console.error(e); $('bootText').textContent = before;
    toast(e.name === 'QuotaExceededError' ? 'This phone is out of space.' : 'That file did not work. Pick the one that ends in .capitola');
  }
}
const isSave = d => d.length >= 131072 && d.length <= 131072 + 64;
async function chooseSave() {
  const d = new Uint8Array(await (await pick()).arrayBuffer());
  if (!isSave(d)) return toast('That is not a saved game file');
  await put({ save: d.slice(0, 131072), place: null }); location.reload();
}

async function boot() {
  applySettings();
  navigator.serviceWorker?.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  navigator.storage?.persist?.();
  info = await get('game');
  if (!info) {
    const iphone = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone;
    $('bootText').textContent = iphone
      ? 'First tap Share, then Add to Home Screen, and open it from there. Then choose the game file.'
      : 'Choose the game file you were given. It ends in .capitola. You only do this once.';
    button('Choose game file', true, chooseGame, false); return;
  }
  game = await new Game(await WebAssembly.compile(info.wasm), info.ram).load(); info.wasm = null;

  const save = await get('save'), place = await get('place');
  if (place?.id === info.id) { $('bootText').textContent = 'Ready when you are.'; button('Play', true, () => begin(() => game.resume(place.data))); }
  else if (save) { $('bootText').textContent = 'Ready when you are.'; button('Play', true, () => begin(() => game.start(save))); }
  else {
    $('bootText').textContent = 'The game is on this phone. Start fresh, or bring in a saved game.';
    button('New game', true, () => begin(() => game.start(null)));
    button('Load a saved game', false, chooseSave, false);
  }
}
function button(text, main, go, play = true) { const b = document.createElement('button'); b.textContent = text; if (main) b.className = 'main'; b.onclick = () => { if (play) { goFull(); startSound(); } go()?.catch(fail); }; $('bootButtons').append(b); }

async function begin(load) { load(); savedVersion = game.saveVersion(); $('boot').hidden = true; playing = running = true; applySettings(); stayAwake(); last = 0; requestAnimationFrame(loop); setInterval(() => { if (running) keepPlace(); }, 20000); }

function fail(e) { console.error(e); running = false; $('boot').hidden = false; $('bootButtons').replaceChildren(); $('bootText').textContent = e.message || String(e); button('Try again', true, async () => location.reload()); }
// If the game itself trips over something, you can go on from a moment ago or from your last save.
function stopped(e) {
  console.error(e, game.messages); playing = running = false; sound?.port.postMessage('stop'); letGoAll();
  $('boot').hidden = false; $('bootButtons').replaceChildren(); $('bootText').textContent = 'The game ran into a problem and stopped. Your saved games are fine.';
  button('Go on from a moment ago', true, async () => location.reload());
  button('Go back to my last save', false, async () => { await storing; await put({ place: null }); location.reload(); });
}

/* ---------- time, picture and sound ---------- */
const FRAME = 1000 / 59.7275, small = new OffscreenCanvas(240, 160), sctx = small.getContext('2d'), ctx = $('canvas').getContext('2d', { alpha: false });
let last = 0, owed = 0, image = new ImageData(240, 160);
function paint() {
  image.data.set(game.picture()); sctx.putImageData(image, 0, 0);
  // Blow the picture up by a whole number first, so every dot is the same size, then fit it to the screen.
  const c = $('canvas'), k = Math.max(1, Math.ceil(c.clientWidth * devicePixelRatio / 240)); if (c.width !== 240 * k) { c.width = 240 * k; c.height = 160 * k; }
  ctx.imageSmoothingEnabled = false; ctx.drawImage(small, 0, 0, c.width, c.height);
}
function loop(now) {
  if (!running) return;
  requestAnimationFrame(loop);
  const gone = last ? Math.min(now - last, 100) : FRAME; last = now; owed += gone;
  // On a 60 times a second screen, one step per refresh is smoother than being exact.
  let n = Math.abs(gone - FRAME) < 1.5 ? 1 : Math.floor(owed / FRAME); owed = Math.abs(gone - FRAME) < 1.5 ? 0 : owed - n * FRAME;
  if (!n) return;
  const times = n * (fastOn ? Number(settings.fast) : 1), v = game.saveVersion();
  try { for (let i = 0; i < times; i++) { game.frame(i === times - 1); if (i >= times - n) sound?.port.postMessage(game.sound()); } } catch (e) { return stopped(e); }
  paint();
  if (game.saveVersion() !== v) { clearTimeout(snapTimer); snapTimer = setTimeout(keepPlace, 600); }      // you saved: store it right away
}
let snapTimer, audio, sound;
async function startSound() {
  if (audio) { audio.resume(); return; }
  try {
    audio = new AudioContext({ latencyHint: 'interactive' }); audio.resume(); await audio.audioWorklet.addModule('worklet.js');
    sound = new AudioWorkletNode(audio, 'speaker', { numberOfInputs: 0, outputChannelCount: [2] }); loud = audio.createGain(); loud.gain.value = settings.volume / 100; sound.connect(loud).connect(audio.destination);
    game.setRate(audio.sampleRate);
    // Make very slightly more or less sound per step, so it never runs dry or falls behind.
    sound.port.onmessage = e => game.setRate(Math.round(audio.sampleRate * (1 + Math.max(-.006, Math.min(.006, (.07 - e.data) * .2)))));
  } catch (e) { console.warn('no sound', e); sound = null; }
}

/* ---------- full screen, screen stays on, pausing ---------- */
function goFull() { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {}); }
async function stayAwake() { try { await navigator.wakeLock?.request('screen'); } catch { /* fine without it */ } }
function pause() { if (!playing || !running) return; letGoAll(); running = false; keepPlace(); sound?.port.postMessage('stop'); audio?.suspend(); }
function unpause() { if (!playing || running) return; running = true; last = owed = 0; audio?.resume(); stayAwake(); requestAnimationFrame(loop); }
function openSheet() {
  if (!playing || !$('sheet').hidden) return;
  pause(); $('sheet').hidden = false;
  const t = Number(localStorage.getItem('capitola.savedAt'));
  $('about').textContent = (t ? 'Last saved in the game: ' + new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) + '. ' : '') + 'The game also remembers where you stopped.';
}
function closeSheet() { goFull(); $('sheet').hidden = true; unpause(); }
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); else if ($('sheet').hidden) unpause(); });
// Leaving full screen (the phone's back gesture) opens Options, so a wrong swipe never drops you out of the game.
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && !document.hidden) openSheet(); });

/* ---------- pressing buttons ---------- */
const holds = new Map();                            // key -> how many fingers hold it
const downAt = new Map();
let runOn = false;
const raw = (key, on) => { if (game) on ? game.keys |= KEYS[key] : game.keys &= ~KEYS[key]; };
function press(key) {
  const n = holds.get(key) || 0; holds.set(key, n + 1);
  if (n) return;
  downAt.set(key, performance.now());
  if (key === 'B' && runOn) { raw('B', false); setTimeout(() => raw('B', true), 50); return; }   // B is already down: let go, then a fresh press
  if (key === 'R' && runOn) raw('L', false);       // L+R would flip the language
  raw(key, true);
}
function release(key) {
  const n = holds.get(key) || 0; if (!n) return;
  holds.set(key, n - 1); if (n > 1) return;
  // A very quick tap still has to last a few game frames to count.
  const left = 55 - (performance.now() - downAt.get(key));
  const up = () => { if (holds.get(key)) return; if (runOn && (key === 'B' || key === 'L')) return; raw(key, false); if (key === 'R' && runOn) raw('L', true); };
  left > 0 ? setTimeout(up, left) : up();
}
async function tapKey(key) { press(key); await wait(70); release(key); }

// Run holds B for you. L goes with it because B on its own cancels some scenes.
function setRun(on) {
  runOn = on; $('run').setAttribute('aria-pressed', on);
  if (on) { raw('B', true); raw('L', true); } else { if (!holds.get('B')) raw('B', false); if (!holds.get('L')) raw('L', false); }
}
function setSpeed(on) { fastOn = on; $('speed').setAttribute('aria-pressed', on); }

/* ---------- touch: thumb stick ---------- */
const stick = $('stick'), nub = $('nub'), stickZone = $('stickZone');
let stickId = null, base = null, dir = null;
function setDir(d) { if (d === dir) return; const old = dir; dir = d; if (old) release(old); if (d) { press(d); buzz(); } stick.dataset.dir = d || ''; }
function moveStick(x, y) {
  const r = stick.offsetWidth / 2, dead = r * .24; let dx = x - base.x, dy = y - base.y; const far = Math.hypot(dx, dy);
  if (far > r) { const k = (far - r) / far; base.x += dx * k; base.y += dy * k; placeStick(); dx = x - base.x; dy = y - base.y; }   // the stick follows your thumb
  nub.style.transform = `translate(${dx}px,${dy}px)`;
  if (far < dead) return setDir(null);
  const ax = Math.abs(dx), ay = Math.abs(dy), sideways = dir === 'Left' || dir === 'Right', upDown = dir === 'Up' || dir === 'Down';
  const useX = sideways ? ax * 1.3 > ay : upDown ? ax > ay * 1.3 : ax > ay;      // sticks to the current line, so you don't wobble
  setDir(useX ? (dx < 0 ? 'Left' : 'Right') : (dy < 0 ? 'Up' : 'Down'));
}
function placeStick() { const z = stickZone.getBoundingClientRect(); stick.style.cssText = `left:${base.x - z.left}px;top:${base.y - z.top}px;right:auto;margin-right:0`; }
function dropStick() { stickId = null; setDir(null); stick.style.cssText = ''; nub.style.transform = ''; }
stickZone.addEventListener('pointerdown', e => { if (stickId !== null) return; stickId = e.pointerId; stickZone.setPointerCapture(stickId); base = { x: e.clientX, y: e.clientY }; placeStick(); moveStick(e.clientX, e.clientY); });
stickZone.addEventListener('pointermove', e => { if (e.pointerId === stickId) moveStick(e.clientX, e.clientY); });
for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) stickZone.addEventListener(t, e => { if (e.pointerId === stickId) dropStick(); });

/* ---------- touch: buttons (a thumb can slide from one to the other) ---------- */
const fingers = new Map();                          // pointer -> element it is on
const near = (x, y, els, slack) => { let best = null, bd = Infinity;
  for (const el of els) { const r = el.getBoundingClientRect(), d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2)) - r.width / 2; if (d < bd) { bd = d; best = el; } }
  return bd <= slack ? best : null; };
function onto(id, el) { const old = fingers.get(id) || null; if (old === el) return; if (old) { release(old.dataset.key); old.classList.remove('on'); } fingers.set(id, el); if (el) { press(el.dataset.key); el.classList.add('on'); buzz(); } }
function lift(id) { if (fingers.has(id)) { onto(id, null); fingers.delete(id); } }
const face = $('faceZone'), ab = [...face.querySelectorAll('.btn')];
face.addEventListener('pointerdown', e => { face.setPointerCapture(e.pointerId); onto(e.pointerId, near(e.clientX, e.clientY, ab, 40)); });
face.addEventListener('pointermove', e => { if (fingers.has(e.pointerId)) onto(e.pointerId, near(e.clientX, e.clientY, ab, 40)); });
const pills = [...document.querySelectorAll('.pill')];
for (const p of pills) p.addEventListener('pointerdown', e => { p.setPointerCapture(e.pointerId); onto(e.pointerId, p); });
for (const el of [face, ...pills]) for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, e => lift(e.pointerId));

function letGoAll() { dropStick(); for (const id of [...fingers.keys()]) lift(id); if (runOn) setRun(false); if (fastOn) setSpeed(false); }

/* ---------- touch: the picture itself ---------- */
let from = null;
$('screen').addEventListener('pointerdown', e => { if (settings.tap && !from) from = { id: e.pointerId, x: e.clientX, y: e.clientY }; });
addEventListener('pointerup', e => {
  if (!from || e.pointerId !== from.id) return;
  const dx = e.clientX - from.x, dy = e.clientY - from.y; from = null;
  if (Math.hypot(dx, dy) < 24) tapKey('A');
  else tapKey(Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'Left' : 'Right') : (dy < 0 ? 'Up' : 'Down'));
  buzz();
});
addEventListener('pointercancel', e => { if (from?.id === e.pointerId) from = null; });
addEventListener('contextmenu', e => e.preventDefault());

/* ---------- tool row and options ---------- */
$('run').onclick = () => { buzz(); setRun(!runOn); };
$('speed').onclick = () => { buzz(); setSpeed(!fastOn); };
$('lang').onclick = async () => { buzz(); const r = runOn; if (r) setRun(false); await wait(60); raw('L', true); raw('R', true); await wait(90); raw('L', false); raw('R', false); await wait(90); if (r) setRun(true); };
$('gear').onclick = openSheet;
$('resume').onclick = closeSheet;
for (const id of ['size', 'fade', 'volume', 'fast']) { $(id).value = settings[id]; $(id).oninput = () => { settings[id] = id === 'fast' ? $(id).value : Number($(id).value); applySettings(); }; }
for (const id of ['buzz', 'tap', 'lefty']) { $(id).checked = settings[id]; $(id).onchange = () => { settings[id] = $(id).checked; applySettings(); }; }

// A keyboard works too, for playing on the PC.
const BOARD = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', x: 'A', z: 'B', Enter: 'Start', Backspace: 'Select', a: 'L', s: 'R' };
addEventListener('keydown', e => { const k = BOARD[e.key]; if (k && running) { e.preventDefault(); if (!e.repeat) press(k); } });
addEventListener('keyup', e => { const k = BOARD[e.key]; if (k) release(k); });

async function exportSave() {
  await keepPlace(); const d = await get('save'); if (!d) { toast('Nothing saved yet'); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([d])); a.download = `Capitola ${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.srm`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast('Saved in Downloads');
}
$('export').onclick = exportSave;
$('import').onclick = async () => {
  const d = new Uint8Array(await (await pick()).arrayBuffer());
  if (!isSave(d)) return toast('That is not a saved game file');
  if (!await ask('This replaces the saved games here. A copy of the current ones goes to Downloads first.', 'Replace')) return;
  await exportSave(); await wait(800); playing = false; await storing;
  await put({ save: d.slice(0, 131072), place: null }); location.reload();
};
$('newGame').onclick = async () => {
  if (!await ask('Did you save from the game\'s own menu? Your saved games stay, but anything after the last save will be lost.', 'Yes, I saved')) return;
  const f = await pick(); let fresh;
  try { fresh = await readGame(f); } catch (e) { console.error(e); return toast('That file did not work. Pick the one that ends in .capitola'); }
  if (fresh.id === info.id) return toast('You already have this version');
  playing = false; await storing; await put({ game: fresh, place: null }); location.reload();
};

boot().catch(fail);
