'use strict';

// ─── Screen helpers ───────────────────────────────────────────────────────────
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}

// ─── Audio beeps ──────────────────────────────────────────────────────────────
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();

function beep(freq, duration, type = 'sine', vol = 0.3) {
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(vol, audioCtx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
  osc.start();
  osc.stop(audioCtx.currentTime + duration);
}

function beepStart() {
  beep(880, 0.1);
  setTimeout(() => beep(1100, 0.08), 100);
}

function beepEnd() {
  beep(700, 0.1);
  setTimeout(() => beep(500, 0.12), 90);
}

function beepReceiveStart() {
  beep(660, 0.1, 'square', 0.2);
}

// ─── Waveform visualiser ──────────────────────────────────────────────────────
const waveCanvas = document.getElementById('waveform');
const waveCtx = waveCanvas.getContext('2d');
let analyserNode = null;
let waveAnimId = null;

function startWaveform(stream) {
  const src = audioCtx.createMediaStreamSource(stream);
  analyserNode = audioCtx.createAnalyser();
  analyserNode.fftSize = 256;
  src.connect(analyserNode);
  drawWave();
  document.querySelector('.waveform-container').classList.add('active');
}

function stopWaveform() {
  cancelAnimationFrame(waveAnimId);
  analyserNode = null;
  document.querySelector('.waveform-container').classList.remove('active');
  waveCtx.clearRect(0, 0, waveCanvas.width, waveCanvas.height);
}

function drawWave() {
  waveAnimId = requestAnimationFrame(drawWave);
  if (!analyserNode) return;
  const buf = new Uint8Array(analyserNode.frequencyBinCount);
  analyserNode.getByteTimeDomainData(buf);

  waveCtx.clearRect(0, 0, waveCanvas.width, waveCanvas.height);
  waveCtx.strokeStyle = '#e94560';
  waveCtx.lineWidth = 2;
  waveCtx.beginPath();
  const sliceW = waveCanvas.width / buf.length;
  let x = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i] / 128.0;
    const y = (v * waveCanvas.height) / 2;
    i === 0 ? waveCtx.moveTo(x, y) : waveCtx.lineTo(x, y);
    x += sliceW;
  }
  waveCtx.lineTo(waveCanvas.width, waveCanvas.height / 2);
  waveCtx.stroke();
}

// ─── Socket setup ─────────────────────────────────────────────────────────────
const socket = io();
let currentRoom = '';

socket.on('joined', ({ room, count }) => {
  currentRoom = room;
  document.getElementById('room-display-code').textContent = room;
  document.getElementById('room-pill-code').textContent = room;
});

socket.on('waiting', () => {
  showScreen('screen-waiting');
});

socket.on('room-ready', () => {
  showScreen('screen-talk');
  setStatus('READY');
  document.getElementById('signal-dot').className = 'signal-dot connected';
  beep(440, 0.15);
  setTimeout(() => beep(660, 0.2), 160);
});

socket.on('room-full', () => {
  document.getElementById('join-error').textContent = 'Room is full (max 2 people).';
});

socket.on('peer-left', () => {
  document.getElementById('signal-dot').className = 'signal-dot';
  setStatus('PARTNER LEFT');
  showScreen('screen-waiting');
  document.getElementById('room-display-code').textContent = currentRoom;
});

socket.on('transmit-start', () => {
  setStatus('RECEIVING', 'receiving');
  document.getElementById('peer-speaking').classList.remove('hidden');
  beepReceiveStart();
});

socket.on('transmit-end', () => {
  setStatus('READY');
  document.getElementById('peer-speaking').classList.add('hidden');
});

// ─── Audio receive + playback ─────────────────────────────────────────────────
const audioQueue = [];
let isPlaying = false;

socket.on('audio-chunk', async (arrayBuffer) => {
  audioQueue.push(arrayBuffer);
  if (!isPlaying) playNext();
});

async function playNext() {
  if (audioQueue.length === 0) { isPlaying = false; return; }
  isPlaying = true;
  const buf = audioQueue.shift();
  try {
    const decoded = await audioCtx.decodeAudioData(buf.slice(0));
    const source = audioCtx.createBufferSource();
    source.buffer = decoded;
    source.connect(audioCtx.destination);
    source.onended = playNext;
    source.start();
  } catch (e) {
    isPlaying = false;
    playNext();
  }
}

// ─── Recording (PTT) ──────────────────────────────────────────────────────────
let mediaRecorder = null;
let micStream = null;
let recording = false;

async function getMic() {
  if (micStream) return micStream;
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    return micStream;
  } catch (e) {
    alert('Microphone access denied. Please allow microphone and reload.');
    return null;
  }
}

async function startRecording() {
  if (recording) return;
  if (audioCtx.state === 'suspended') await audioCtx.resume();

  const stream = await getMic();
  if (!stream) return;

  recording = true;
  socket.emit('transmit-start');
  beepStart();

  const mimeType = getSupportedMimeType();
  mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});

  mediaRecorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) {
      e.data.arrayBuffer().then(buf => socket.emit('audio-chunk', buf));
    }
  };

  mediaRecorder.start(200); // send chunks every 200ms
  startWaveform(stream);
  setStatus('TRANSMITTING', 'transmitting');
  document.getElementById('ptt-btn').classList.add('pressed');
}

function stopRecording() {
  if (!recording) return;
  recording = false;
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
  mediaRecorder = null;
  stopWaveform();
  socket.emit('transmit-end');
  beepEnd();
  setStatus('READY');
  document.getElementById('ptt-btn').classList.remove('pressed');
}

function getSupportedMimeType() {
  const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  return types.find(t => MediaRecorder.isTypeSupported(t)) || '';
}

// ─── PTT button events ────────────────────────────────────────────────────────
const pttBtn = document.getElementById('ptt-btn');

pttBtn.addEventListener('mousedown', e => { e.preventDefault(); startRecording(); });
pttBtn.addEventListener('mouseup', stopRecording);
pttBtn.addEventListener('mouseleave', stopRecording);
pttBtn.addEventListener('touchstart', e => { e.preventDefault(); startRecording(); }, { passive: false });
pttBtn.addEventListener('touchend', e => { e.preventDefault(); stopRecording(); }, { passive: false });
pttBtn.addEventListener('touchcancel', stopRecording);

// Space bar PTT
document.addEventListener('keydown', e => {
  if (e.code === 'Space' && !e.repeat && document.getElementById('screen-talk').classList.contains('active')) {
    e.preventDefault();
    startRecording();
  }
});
document.addEventListener('keyup', e => {
  if (e.code === 'Space') stopRecording();
});

// ─── Status helper ────────────────────────────────────────────────────────────
function setStatus(text, cls = '') {
  const el = document.getElementById('status-banner');
  el.textContent = text;
  el.className = 'status-banner' + (cls ? ' ' + cls : '');
}

// ─── Join screen ──────────────────────────────────────────────────────────────
document.getElementById('join-btn').addEventListener('click', joinRoom);
document.getElementById('room-input').addEventListener('keydown', e => { if (e.key === 'Enter') joinRoom(); });

document.getElementById('random-btn').addEventListener('click', () => {
  const code = Math.random().toString(36).substring(2, 7).toUpperCase();
  document.getElementById('room-input').value = code;
});

function joinRoom() {
  const code = document.getElementById('room-input').value.trim().toUpperCase();
  if (!code) { document.getElementById('join-error').textContent = 'Enter a room code.'; return; }
  document.getElementById('join-error').textContent = '';
  if (audioCtx.state === 'suspended') audioCtx.resume();
  socket.emit('join', code);
}

// ─── Leave buttons ────────────────────────────────────────────────────────────
function leaveRoom() {
  stopRecording();
  micStream = null;
  socket.emit('join', '__invalid__leave__' + Math.random()); // kick self
  currentRoom = '';
  document.getElementById('room-input').value = '';
  showScreen('screen-join');
}

document.getElementById('leave-btn-wait').addEventListener('click', leaveRoom);
document.getElementById('leave-btn-talk').addEventListener('click', leaveRoom);

// ─── Copy code ────────────────────────────────────────────────────────────────
document.getElementById('copy-btn').addEventListener('click', () => {
  navigator.clipboard.writeText(currentRoom).then(() => {
    document.getElementById('copy-btn').textContent = 'Copied!';
    setTimeout(() => { document.getElementById('copy-btn').textContent = 'Copy Room Code'; }, 1500);
  });
});

// ─── Service Worker ───────────────────────────────────────────────────────────
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
