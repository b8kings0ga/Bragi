package com.divehubs.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.util.Base64;
import android.util.Log;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "NativeVoiceRecorder")
public class NativeVoiceRecorderPlugin extends Plugin {
    private static final String TAG = "DiveHubsVoiceRecorder";

    private final Object lock = new Object();
    private AudioRecord recorder;
    private Thread recordThread;
    private AtomicBoolean recording = new AtomicBoolean(false);
    private ByteArrayOutputStream pcmBuffer;
    private long startedAtMs;
    private int activeSampleRate;

    @PluginMethod
    public void start(PluginCall call) {
        synchronized (lock) {
            if (recording.get()) {
                call.reject("Recording already started");
                return;
            }
            if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                call.reject("Microphone permission is not granted");
                return;
            }

            RecorderConfig config = createRecorder();
            if (config == null) {
                call.reject("Unable to initialize native recorder");
                return;
            }

            recorder = config.recorder;
            activeSampleRate = config.sampleRate;
            pcmBuffer = new ByteArrayOutputStream(config.bufferSize * 8);
            recording.set(true);
            startedAtMs = System.currentTimeMillis();

            recorder.startRecording();
            recordThread = new Thread(() -> recordLoop(config.bufferSize), "DiveHubsVoiceRecorder");
            recordThread.start();
            Log.i(TAG, "native recording started sampleRate=" + activeSampleRate + " bufferSize=" + config.bufferSize);

            JSObject result = new JSObject();
            result.put("sampleRate", activeSampleRate);
            result.put("mimeType", "audio/wav");
            result.put("startedAt", startedAtMs);
            call.resolve(result);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        AudioRecord localRecorder;
        Thread localThread;
        ByteArrayOutputStream localPcm;
        int sampleRate;
        long durationMs;

        synchronized (lock) {
            if (!recording.get()) {
                call.reject("Recording has not started");
                return;
            }
            recording.set(false);
            localRecorder = recorder;
            localThread = recordThread;
        }

        if (localThread != null) {
            try {
                localThread.join(1500);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }

        synchronized (lock) {
            if (localRecorder != null) {
                try {
                    localRecorder.stop();
                } catch (IllegalStateException ignored) {
                }
                localRecorder.release();
            }
            localPcm = pcmBuffer;
            sampleRate = activeSampleRate;
            durationMs = System.currentTimeMillis() - startedAtMs;
            recorder = null;
            recordThread = null;
            pcmBuffer = null;
            startedAtMs = 0;
            activeSampleRate = 0;
        }

        if (localPcm == null || localPcm.size() == 0) {
            call.reject("No audio captured");
            return;
        }

        byte[] wav;
        try {
            wav = wavBytes(localPcm.toByteArray(), sampleRate);
        } catch (IOException e) {
            call.reject("Unable to encode WAV", e);
            return;
        }

        JSObject result = new JSObject();
        result.put("mimeType", "audio/wav");
        result.put("sampleRate", sampleRate);
        result.put("durationMs", durationMs);
        result.put("size", wav.length);
        result.put("base64", Base64.encodeToString(wav, Base64.NO_WRAP));
        Log.i(TAG, "native recording stopped durationMs=" + durationMs + " pcmBytes=" + localPcm.size() + " wavBytes=" + wav.length);
        call.resolve(result);
    }

    private void recordLoop(int bufferSize) {
        byte[] buffer = new byte[bufferSize];
        while (recording.get()) {
            AudioRecord localRecorder;
            ByteArrayOutputStream localBuffer;
            synchronized (lock) {
                localRecorder = recorder;
                localBuffer = pcmBuffer;
            }
            if (localRecorder == null || localBuffer == null) {
                return;
            }
            int read = localRecorder.read(buffer, 0, buffer.length);
            if (read > 0) {
                synchronized (lock) {
                    if (pcmBuffer != null) {
                        pcmBuffer.write(buffer, 0, read);
                    }
                }
            }
        }
    }

    private RecorderConfig createRecorder() {
        int[] sampleRates = new int[]{16000, 48000, 44100};
        for (int sampleRate : sampleRates) {
            int minBuffer = AudioRecord.getMinBufferSize(
                    sampleRate,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
            );
            if (minBuffer <= 0) {
                continue;
            }
            int bufferSize = Math.max(minBuffer * 2, sampleRate / 2);
            AudioRecord candidate = new AudioRecord(
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    sampleRate,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufferSize
            );
            if (candidate.getState() == AudioRecord.STATE_INITIALIZED) {
                return new RecorderConfig(candidate, sampleRate, bufferSize);
            }
            candidate.release();
        }
        return null;
    }

    private byte[] wavBytes(byte[] pcm, int sampleRate) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(44 + pcm.length);
        int byteRate = sampleRate * 2;
        writeAscii(out, "RIFF");
        writeIntLE(out, 36 + pcm.length);
        writeAscii(out, "WAVE");
        writeAscii(out, "fmt ");
        writeIntLE(out, 16);
        writeShortLE(out, 1);
        writeShortLE(out, 1);
        writeIntLE(out, sampleRate);
        writeIntLE(out, byteRate);
        writeShortLE(out, 2);
        writeShortLE(out, 16);
        writeAscii(out, "data");
        writeIntLE(out, pcm.length);
        out.write(pcm);
        return out.toByteArray();
    }

    private void writeAscii(ByteArrayOutputStream out, String value) {
        for (int i = 0; i < value.length(); i++) {
            out.write(value.charAt(i));
        }
    }

    private void writeIntLE(ByteArrayOutputStream out, int value) {
        out.write(value & 0xff);
        out.write((value >> 8) & 0xff);
        out.write((value >> 16) & 0xff);
        out.write((value >> 24) & 0xff);
    }

    private void writeShortLE(ByteArrayOutputStream out, int value) {
        out.write(value & 0xff);
        out.write((value >> 8) & 0xff);
    }

    private static class RecorderConfig {
        final AudioRecord recorder;
        final int sampleRate;
        final int bufferSize;

        RecorderConfig(AudioRecord recorder, int sampleRate, int bufferSize) {
            this.recorder = recorder;
            this.sampleRate = sampleRate;
            this.bufferSize = bufferSize;
        }
    }
}
