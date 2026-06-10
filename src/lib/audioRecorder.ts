import { isNativeVoiceRecorderAvailable, startNativeVoiceRecording } from './nativeVoiceRecorder';

export interface AudioRecording {
  startedAt: number;
  mimeType: string;
  stop(): Promise<Blob>;
}

export async function startAudioRecording(): Promise<AudioRecording> {
  if (isNativeVoiceRecorderAvailable()) {
    try {
      const nativeRecording = await startNativeVoiceRecording();
      console.info('[DiveHubs] Native voice recorder active.');
      return nativeRecording;
    } catch (error) {
      console.warn('[DiveHubs] Native voice recorder unavailable, falling back to browser recorder.', error);
      // Fall back to MediaRecorder so recording still works on unsupported native builds.
    }
  }
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder is unavailable on this device.');
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mimeType = preferredAudioType();
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks: Blob[] = [];
  let stopped = false;

  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };

  const stoppedPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onerror = (event) => reject(event instanceof ErrorEvent ? event.error : new Error('Recording failed.'));
    recorder.onstop = () => {
      stopped = true;
      stream.getTracks().forEach((track) => track.stop());
      resolve(new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' }));
    };
  });

  recorder.start(250);

  return {
    startedAt: Date.now(),
    mimeType: recorder.mimeType || mimeType || 'audio/webm',
    stop() {
      if (!stopped && recorder.state !== 'inactive') recorder.stop();
      return stoppedPromise;
    },
  };
}

function preferredAudioType(): string {
  const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return options.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';
}
