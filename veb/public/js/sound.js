let audioCtx = null;
let analyser = null;
let micSource = null;
let meterRafId = null;

function getAudioContext() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function unlockSound() {
  getAudioContext();
}

let waitingTimer = null;
let waitingTones = [];

export function setWaitingSound(waiting) {
  if (!waiting) {
    clearInterval(waitingTimer);
    waitingTimer = null;
    waitingTones.forEach((tone) => tone?.stop());
    waitingTones = [];
    return;
  }
  if (waitingTimer !== null) return;
  const ring = () => {
    waitingTones = [playTone(440, 0.22, 0, 'sine', 0.09), playTone(440, 0.22, 0.3, 'sine', 0.09)];
  };
  ring();
  waitingTimer = setInterval(ring, 3200);
}

export function playIncomingSound() {
  playTone(660, 0.18, 0, 'triangle', 0.11);
  playTone(660, 0.22, 0.24, 'triangle', 0.11);
}

function playTone(freq, duration = 0.16, delay = 0, type = 'sine', gainValue = 0.14) {
  const ctx = getAudioContext();
  if (!ctx) return;

  const start = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(gainValue, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(start);
  osc.stop(start + duration + 0.02);
  return osc;
}

export function playConnectSound() {
  playTone(523.25, 0.14, 0, 'triangle', 0.12);
  playTone(659.25, 0.18, 0.11, 'triangle', 0.14);
}

export function playCallStartSound() {
  playTone(587.33, 0.15, 0, 'sine', 0.15);
  playTone(783.99, 0.15, 0.13, 'sine', 0.15);
  playTone(1046.5, 0.25, 0.26, 'sine', 0.16);
}

export function playHangupSound() {
  playTone(440, 0.16, 0, 'sine', 0.13);
  playTone(329.63, 0.24, 0.14, 'sine', 0.13);
}

export function playMessageSound() {
  playTone(880, 0.12, 0, 'sine', 0.1);
}

export function startMicMeter(stream, onLevel) {
  stopMicMeter();
  if (!stream || !stream.getAudioTracks().length) {
    onLevel(0);
    return;
  }

  const ctx = getAudioContext();
  if (!ctx) return;

  micSource = ctx.createMediaStreamSource(stream);
  analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  micSource.connect(analyser);

  const dataArray = new Uint8Array(analyser.frequencyBinCount);

  function tick() {
    if (!analyser) return;
    const audioTrack = stream.getAudioTracks()[0];
    if (!audioTrack || !audioTrack.enabled || audioTrack.readyState !== 'live') {
      onLevel(0);
    } else {
      analyser.getByteFrequencyData(dataArray);
      let sum = 0;
      for (let i = 0; i < dataArray.length; i++) {
        sum += dataArray[i];
      }
      const avg = sum / dataArray.length;
      const percent = Math.min(100, Math.round((avg / 90) * 100));
      onLevel(percent);
    }
    meterRafId = requestAnimationFrame(tick);
  }

  tick();
}

export function stopMicMeter() {
  if (meterRafId) {
    cancelAnimationFrame(meterRafId);
    meterRafId = null;
  }
  if (micSource) {
    try {
      micSource.disconnect();
    } catch {}
    micSource = null;
  }
  analyser = null;
}