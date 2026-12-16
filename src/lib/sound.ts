type SoundKind = 'move' | 'ready' | 'sync' | 'click';

let ctx: AudioContext | null = null;

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!ctx) ctx = new Ctor();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(context: AudioContext, freq: number, start: number, duration: number, gainValue: number, type: OscillatorType = 'sine') {
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(gainValue, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain).connect(context.destination);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

/** Sonidos sintetizados localmente (sin archivos externos). */
export function playSound(kind: SoundKind): void {
  const context = getContext();
  if (!context) return;
  const now = context.currentTime;
  switch (kind) {
    case 'move':
      tone(context, 320, now, 0.07, 0.035, 'triangle');
      break;
    case 'click':
      tone(context, 520, now, 0.04, 0.02, 'sine');
      break;
    case 'sync':
      tone(context, 440, now, 0.09, 0.03, 'sine');
      tone(context, 660, now + 0.07, 0.12, 0.028, 'sine');
      break;
    case 'ready':
      tone(context, 587.33, now, 0.12, 0.032, 'sine');
      tone(context, 880, now + 0.09, 0.18, 0.03, 'sine');
      break;
  }
}
