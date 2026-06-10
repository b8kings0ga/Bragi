import { Capacitor, registerPlugin } from '@capacitor/core';

interface NativeStartResult {
  sampleRate: number;
  mimeType: string;
  startedAt: number;
}

interface NativeStopResult {
  base64: string;
  mimeType: string;
  sampleRate: number;
  durationMs: number;
  size: number;
}

interface NativeVoiceRecorderPlugin {
  start(): Promise<NativeStartResult>;
  stop(): Promise<NativeStopResult>;
}

const NativeVoiceRecorder = registerPlugin<NativeVoiceRecorderPlugin>('NativeVoiceRecorder');

export interface NativeAudioRecording {
  startedAt: number;
  mimeType: string;
  stop(): Promise<Blob>;
}

export function isNativeVoiceRecorderAvailable(): boolean {
  return Capacitor.isNativePlatform();
}

export async function startNativeVoiceRecording(): Promise<NativeAudioRecording> {
  const started = await NativeVoiceRecorder.start();
  return {
    startedAt: started.startedAt,
    mimeType: started.mimeType || 'audio/wav',
    async stop() {
      const result = await NativeVoiceRecorder.stop();
      return base64ToBlob(result.base64, result.mimeType || 'audio/wav');
    },
  };
}

function base64ToBlob(base64: string, type: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type });
}
