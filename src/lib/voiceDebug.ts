import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export async function exportVoiceRecording(audio: Blob): Promise<string> {
  const filename = `divehubs-voice-${new Date().toISOString().replace(/[:.]/g, '-')}.${audioExtension(audio.type)}`;
  if (Capacitor.isNativePlatform()) {
    const base64 = await blobToBase64(audio);
    await Filesystem.writeFile({
      path: filename,
      data: base64,
      directory: Directory.Documents,
    });
    const uri = await Filesystem.getUri({ path: filename, directory: Directory.Documents });
    await Share.share({
      title: 'DiveHubs voice recording',
      text: 'Last DiveHubs voice recording WAV',
      url: uri.uri,
    }).catch(() => undefined);
    return filename;
  }

  const url = URL.createObjectURL(audio);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
  return filename;
}

function audioExtension(type: string): string {
  if (type.includes('mp4')) return 'm4a';
  if (type.includes('ogg')) return 'ogg';
  if (type.includes('wav')) return 'wav';
  return 'webm';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('Unable to read recording'));
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.readAsDataURL(blob);
  });
}
