import { Capacitor } from '@capacitor/core';
import { getLanguage } from './i18n';
import type { SkydiveForm } from './types';

const DEFAULT_VOICE_URLS = [
  'https://voice.divehubs.com',
  'http://127.0.0.1:18201',
];

export interface VoiceMemoResult {
  transcript: string;
  detected_language: string;
  jump_log: VoiceJumpLog;
  backends?: Record<string, string>;
}

export interface VoiceJumpLog {
  date?: string;
  location?: string;
  dropzone?: string;
  jump_number?: number | null;
  aircraft?: string;
  exit_altitude_ft?: number | null;
  deployment_altitude_ft?: number | null;
  freefall_time_seconds?: number | null;
  canopy?: {
    model?: string;
    size_sqft?: number | null;
    opening?: string;
  };
  jump_type?: string;
  discipline_labels?: string[];
  participants?: string[];
  weather?: Record<string, string>;
  plan?: string;
  execution?: string;
  landing?: {
    area?: string;
    pattern?: string;
    quality?: string;
  };
  notes?: string;
  issues?: string[];
  lessons?: string[];
  raw_transcript?: string;
}

export class VoiceMemoApiError extends Error {}

export class VoiceMemoApi {
  private readonly baseUrls: string[];

  constructor(baseUrls: string[] = configuredVoiceUrls()) {
    this.baseUrls = baseUrls;
  }

  async transcribeSkydive(audio: Blob): Promise<VoiceMemoResult> {
    let lastError: Error | null = null;
    for (const baseUrl of this.baseUrls) {
      const body = new FormData();
      body.append('audio', audio, `skydive-memo-${Date.now()}.${audioExtension(audio.type)}`);
      body.append('ui_language', getLanguage());
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 35000);
      try {
        const response = await fetch(`${baseUrl}/transcribe/skydive`, {
          method: 'POST',
          body,
          signal: controller.signal,
        });
        if (!response.ok) {
          const text = await response.text().catch(() => '');
          lastError = new VoiceMemoApiError(text || `Voice memo service returned ${response.status}`);
          if (!Capacitor.isNativePlatform() && (response.status >= 500 || response.status === 404)) continue;
          throw lastError;
        }
        localStorage.setItem('divehubs.voice.url', baseUrl);
        return (await response.json()) as VoiceMemoResult;
      } catch (error) {
        lastError =
          error instanceof DOMException && error.name === 'AbortError'
            ? new VoiceMemoApiError('Voice memo service timed out.')
            : error instanceof Error
              ? error
              : new VoiceMemoApiError('Voice memo service is unreachable');
      } finally {
        window.clearTimeout(timeout);
      }
    }
    throw lastError ?? new VoiceMemoApiError('Voice memo service is unreachable');
  }
}

export const voiceMemoApi = new VoiceMemoApi();

export function voiceResultToSkydiveForm(result: VoiceMemoResult, current: SkydiveForm): SkydiveForm {
  const log = result.jump_log;
  const nextNotes = buildNotes(log);
  return {
    ...current,
    started_at: normalizeDateTime(log.date) ?? current.started_at,
    dz_name: clean(log.dropzone) ?? clean(log.location) ?? current.dz_name,
    jump_number: numberOrUndefined(log.jump_number) ?? current.jump_number,
    aircraft: clean(log.aircraft) ?? current.aircraft,
    exit_altitude_ft: numberOrUndefined(log.exit_altitude_ft) ?? current.exit_altitude_ft,
    deployment_altitude_ft: numberOrUndefined(log.deployment_altitude_ft) ?? current.deployment_altitude_ft,
    freefall_seconds: numberOrUndefined(log.freefall_time_seconds) ?? current.freefall_seconds,
    canopy: canopyText(log.canopy) ?? current.canopy,
    discipline: undefined,
    discipline_labels: mergeLabels(current.discipline_labels ?? (current.discipline ? [current.discipline] : []), disciplineLabels(log)),
    notes: mergeNotes(current.notes, nextNotes),
  };
}

export function voiceResultJson(result: VoiceMemoResult): string {
  return JSON.stringify(
    {
      transcript: result.transcript,
      detected_language: result.detected_language,
      jump_log: result.jump_log,
    },
    null,
    2,
  );
}

function configuredVoiceUrls(): string[] {
  const configured = String(import.meta.env.VITE_VOICE_MEMO_URL || localStorage.getItem('divehubs.voice.url') || '');
  const urls = configured
    .split(',')
    .map((url) => url.trim())
    .filter(Boolean);
  const defaults = Capacitor.isNativePlatform() ? ['https://voice.divehubs.com'] : DEFAULT_VOICE_URLS;
  return Array.from(new Set([...urls.filter((url) => !Capacitor.isNativePlatform() || !url.includes('127.0.0.1')), ...defaults]));
}

function audioExtension(type: string): string {
  if (type.includes('mp4')) return 'm4a';
  if (type.includes('ogg')) return 'ogg';
  if (type.includes('wav')) return 'wav';
  return 'webm';
}

function clean(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function normalizeDateTime(value: unknown): string | undefined {
  const text = clean(value);
  if (!text) return undefined;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return undefined;
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function canopyText(canopy: VoiceJumpLog['canopy']): string | undefined {
  if (!canopy) return undefined;
  const model = clean(canopy.model);
  const size = numberOrUndefined(canopy.size_sqft);
  const opening = clean(canopy.opening);
  return [model, size ? `${size} sqft` : '', opening ? `opening: ${opening}` : ''].filter(Boolean).join(' · ') || undefined;
}

function buildNotes(log: VoiceJumpLog): string {
  const lines = [
    clean(log.notes) ? clean(log.notes) : '',
    clean(log.plan) ? `Plan: ${clean(log.plan)}` : '',
    clean(log.execution) ? `Execution: ${clean(log.execution)}` : '',
    log.landing && Object.values(log.landing).some(Boolean) ? `Landing: ${Object.values(log.landing).filter(Boolean).join(', ')}` : '',
    log.weather && Object.values(log.weather).some(Boolean) ? `Weather: ${Object.values(log.weather).filter(Boolean).join(', ')}` : '',
    Array.isArray(log.issues) && log.issues.length ? `Issues: ${log.issues.join('; ')}` : '',
    Array.isArray(log.lessons) && log.lessons.length ? `Lessons: ${log.lessons.join('; ')}` : '',
  ].filter(Boolean);
  return lines.join('\n');
}

function mergeNotes(current: string | undefined, incoming: string): string | undefined {
  const existing = clean(current);
  const next = clean(incoming);
  if (!next) return existing;
  if (!existing) return next;
  if (existing.includes(next)) return existing;
  return `${existing}\n${next}`;
}

function disciplineLabels(log: VoiceJumpLog): string[] {
  if (Array.isArray(log.discipline_labels)) {
    return log.discipline_labels.map((label) => clean(label)).filter(Boolean) as string[];
  }
  const text = clean(log.jump_type);
  return text ? text.split(/[\s,，]+/).map((label) => label.trim()).filter(Boolean) : [];
}

function mergeLabels(existing: string[], incoming: string[]): string[] | undefined {
  const next = [...existing];
  for (const label of incoming) {
    if (!next.some((item) => item.toLowerCase() === label.toLowerCase())) {
      next.push(label);
    }
  }
  return next.length ? next : undefined;
}
