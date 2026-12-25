const $ = id => document.getElementById(id);
const AHEAD = 0.12;          // 一般情況預排秒數
let ctx, master, playing = false, bpm = 100, beats = 4, sound = 'click';
let beat = 0, nextTime = 0, queue = [], nodes = [], timeouts = [], buffers = [], wake;
let swingFrom = 0, swingTo = 0, side = 1, taps = [];

// Web Worker 當鬧鐘：背景分頁較不會被降頻
const worker = new Worker(URL.createObjectURL(new Blob(
  ['let t;onmessage=e=>{clearInterval(t);if(e.data)t=setInterval(()=>postMessage(0),25)}'],
  {type: 'text/javascript'})));
worker.onmessage = schedule;

const accent = i => i === 0 ? 2 : ((beats === 6 && i === 3) || (beats === 8 && i === 4) ? 1 : 0);

function click(time, level) {
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  const f = [900, 1200, 1800][level];
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(f, time);
  osc.frequency.exponentialRampToValueAtTime(f * 0.6, time + 0.04); // 木魚感
  gain.gain.setValueAtTime([0.5, 0.7, 1][level], time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.06);
  osc.connect(gain).connect(master);
  osc.start(time); osc.stop(time + 0.07);
  track(osc);
}
function track(node) {
  nodes.push(node);
  node.onended = () => nodes = nodes.filter(n => n !== node);
}

function voice(time, i) {
  if (buffers[i]) {           // 有音檔：取樣級精準
    const src = ctx.createBufferSource();
    src.buffer = buffers[i]; src.connect(master); src.start(time); track(src);
    return;
  }
  if (!window.speechSynthesis) return click(time, accent(i));
  click(time, accent(i));     // 輕墊一聲滴答，維持準確拍點
  const delay = Math.max(0, (time - ctx.currentTime - 0.08) * 1000); // 提早 80ms 補償
  timeouts.push(setTimeout(() => {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(String(i + 1));
    u.lang = 'zh-TW'; u.rate = Math.min(2.5, Math.max(1.2, bpm / 80));
    u.pitch = accent(i) ? 1.3 : 1;
    speechSynthesis.speak(u);
  }, delay));
  if (timeouts.length > 20) timeouts.shift();
}

function schedule() {
  if (!playing) return;
  // 分頁在背景時拉長預排，避免掉拍
  const ahead = document.hidden ? 1.5 : AHEAD;
  if (nextTime < ctx.currentTime) nextTime = ctx.currentTime + 0.05;
  while (nextTime < ctx.currentTime + ahead) {
    sound === 'voice' ? voice(nextTime, beat) : click(nextTime, accent(beat));
    queue.push({time: nextTime, beat, length: 60 / bpm});
    nextTime += 60 / bpm;     // 6/8、8/8 時 BPM 以八分音符計
    beat = (beat + 1) % beats;
  }
}

function silence() {
  nodes.forEach(n => { try { n.stop(); } catch {} });
  nodes = []; timeouts.forEach(clearTimeout); timeouts = []; queue = [];
  window.speechSynthesis?.cancel();
}

async function lockScreen() {
  try { wake = await navigator.wakeLock?.request('screen'); } catch {}
}

async function toggle() {
  if (playing) {
    playing = false; worker.postMessage(false); silence();
    wake?.release().catch(() => {}); $('arm').style.transform = '';
  } else {
    if (!ctx) {
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
      ctx = new AudioContext(); master = ctx.createGain(); master.connect(ctx.destination);
      loadVoices();
    }
    ctx.resume();
    if (window.speechSynthesis) { // 在使用者點擊當下預熱語音
      const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u);
    }
    playing = true; beat = 0; nextTime = ctx.currentTime + 0.1; swingTo = 0;
    schedule(); worker.postMessage(true); lockScreen(); requestAnimationFrame(draw);
  }
  $('play').textContent = playing ? '停止' : '開始';
}

// 選用：放入 voice/1.mp3 ~ 8.mp3 即自動改用音檔
function loadVoices() {
  for (let i = 0; i < 8; i++)
    fetch(`voice/${i + 1}.mp3`)
      .then(r => r.ok ? r.arrayBuffer() : Promise.reject())
      .then(a => ctx.decodeAudioData(a))
      .then(b => buffers[i] = b).catch(() => {});
}

// 畫面以音訊時鐘為準
function draw() {
  if (!playing) return;
  const now = ctx.currentTime - (ctx.outputLatency || 0);
  while (queue.length && queue[0].time <= now) {
    const n = queue.shift();
    swingFrom = n.time; swingTo = n.time + n.length; side = -side;
    showBeat(n.beat);
  }
  if (swingTo) {
    const p = Math.min(1, Math.max(0, (now - swingFrom) / (swingTo - swingFrom)));
    $('arm').style.transform = `rotate(${side * 30 * Math.cos(Math.PI * p)}deg)`;
  }
  requestAnimationFrame(draw);
}
function showBeat(i) {
  $('count').textContent = i + 1;
  $('count').className = accent(i) ? 'strong' : '';
  [...$('dots').children].forEach((d, k) => d.classList.toggle('on', k === i));
}

function setBpm(v) {
  bpm = Math.min(240, Math.max(40, Math.round(v)));
  $('bpm').value = bpm; $('bpmText').textContent = bpm; save();
}
function setMeter(v) {
  beats = v; beat = 0;
  $('dots').innerHTML = Array.from({length: v}, (_, i) => `<i class="${accent(i) ? 'accent' : ''}"></i>`).join('');
  press('meters', v); restart(); save();
}
function setSound(v) { sound = v; press('sounds', v); restart(); save(); }
function restart() {
  if (!playing) return;
  silence(); beat = 0; nextTime = ctx.currentTime + 0.1;
}
function press(id, v) {
  for (const b of $(id).children) b.setAttribute('aria-pressed', b.dataset.v == v);
}
function save() {
  try { localStorage.setItem('metro', JSON.stringify({bpm, beats, sound})); } catch {}
}

$('play').onclick = toggle;
$('minus').onclick = () => setBpm(bpm - 1);
$('plus').onclick = () => setBpm(bpm + 1);
$('bpm').oninput = e => setBpm(+e.target.value);
$('meters').onclick = e => e.target.dataset.v && setMeter(+e.target.dataset.v);
$('sounds').onclick = e => e.target.dataset.v && setSound(e.target.dataset.v);
$('tap').onclick = () => {
  const t = performance.now();
  if (t - taps.at(-1) > 2000) taps = [];
  taps = [...taps, t].slice(-5);
  if (taps.length > 1) setBpm(60000 * (taps.length - 1) / (t - taps[0]));
};
document.onkeydown = e => {
  if (e.code === 'Space' && !e.repeat) { e.preventDefault(); toggle(); }
};
document.addEventListener('visibilitychange', () => {
  if (!playing) return;
  if (document.hidden) schedule(); else { ctx.resume(); lockScreen(); }
});

let saved = {};
try { saved = JSON.parse(localStorage.getItem('metro')) || {}; } catch {}
const initialSound = saved.sound || 'click';
setBpm(saved.bpm || 100); setMeter(saved.beats || 4); setSound(initialSound);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
