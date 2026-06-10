export async function playRecordCue(kind: 'start' | 'stop'): Promise<void> {
  const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextCtor) return;
  const context = new AudioContextCtor();
  const frequencies = kind === 'start' ? [880, 1175] : [1175, 880];
  let offset = 0;
  for (const frequency of frequencies) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = frequency;
    oscillator.type = 'sine';
    gain.gain.setValueAtTime(0.0001, context.currentTime + offset);
    gain.gain.exponentialRampToValueAtTime(0.08, context.currentTime + offset + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + offset + 0.09);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(context.currentTime + offset);
    oscillator.stop(context.currentTime + offset + 0.1);
    offset += 0.11;
  }
  await new Promise((resolve) => window.setTimeout(resolve, 260));
  await context.close().catch(() => undefined);
}

declare global {
  interface Window {
    webkitAudioContext?: typeof AudioContext;
  }
}
