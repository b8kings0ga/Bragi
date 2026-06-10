import { FormEvent, KeyboardEvent, useEffect, useState } from 'react';
import { navigate } from '../App';
import { insertSkydiveActivity } from '../lib/db';
import { createSignedSkydiveObject } from '../lib/objects';
import { syncActivityBestEffort } from '../lib/sync';
import type { DzPlace, Identity, SkydiveForm } from '../lib/types';
import { useI18n } from '../lib/i18n';
import { voiceResultJson, voiceResultToSkydiveForm, type VoiceMemoResult } from '../lib/voiceMemo';
import { exportVoiceRecording } from '../lib/voiceDebug';
import { aircraftForDz, loadDzPlaces, searchDzPlaces } from '../lib/dzPlaces';

function localDateTime(): string {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

export type VoiceDraftState =
  | { id: number; status: 'idle' }
  | { id: number; status: 'transcribing' }
  | { id: number; status: 'ready'; result: VoiceMemoResult }
  | { id: number; status: 'error'; message: string };

export function CreateSkydiveScreen({
  identity,
  voiceDraft,
  lastVoiceAudio,
}: {
  identity: Identity;
  voiceDraft: VoiceDraftState;
  lastVoiceAudio: Blob | null;
}) {
  const { t, language } = useI18n();
  const [form, setForm] = useState<SkydiveForm>({ started_at: localDateTime(), dz_name: '' });
  const [places, setPlaces] = useState<DzPlace[]>([]);
  const [saving, setSaving] = useState(false);
  const [voiceMessage, setVoiceMessage] = useState<string | null>(null);
  const [voiceJson, setVoiceJson] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [voiceExportMessage, setVoiceExportMessage] = useState<string | null>(null);
  const [disciplineInput, setDisciplineInput] = useState('');
  const dzSuggestions = searchDzPlaces(places, form.dz_name, 12);
  const aircraftSuggestions = aircraftForDz(places, form.dz_name);

  useEffect(() => {
    void loadDzPlaces(language).then(setPlaces).catch(() => setPlaces([]));
  }, [language]);

  useEffect(() => {
    if (voiceDraft.status === 'transcribing') {
      setVoiceMessage(t('voiceMemoTranscribing'));
      setVoiceJson(null);
      setError(null);
      return;
    }
    if (voiceDraft.status === 'ready') {
      setForm((current) => voiceResultToSkydiveForm(voiceDraft.result, current));
      setVoiceJson(voiceResultJson(voiceDraft.result));
      setVoiceMessage(t('voiceMemoFilled'));
      setError(null);
      return;
    }
    if (voiceDraft.status === 'error') {
      setVoiceMessage(null);
      setVoiceJson(null);
      setError(voiceDraft.message || t('voiceMemoFailed'));
    }
  }, [voiceDraft.id, voiceDraft.status, t]);

  function setField<K extends keyof SkydiveForm>(field: K, value: SkydiveForm[K]) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function addDisciplineLabel(value: string): void {
    const labels = value
      .split(/[\s,，]+/)
      .map((label) => label.trim())
      .filter(Boolean);
    if (labels.length === 0) return;
    setForm((current) => {
      const existing = current.discipline_labels ?? (current.discipline ? [current.discipline] : []);
      const next = [...existing];
      for (const label of labels) {
        if (!next.some((item) => item.toLowerCase() === label.toLowerCase())) {
          next.push(label);
        }
      }
      return { ...current, discipline: undefined, discipline_labels: next };
    });
  }

  function removeDisciplineLabel(label: string): void {
    setForm((current) => ({
      ...current,
      discipline_labels: (current.discipline_labels ?? []).filter((item) => item !== label),
    }));
  }

  function onDisciplineKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key !== ' ' && event.key !== 'Enter' && event.key !== ',') return;
    event.preventDefault();
    addDisciplineLabel(disciplineInput);
    setDisciplineInput('');
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!form.dz_name.trim()) {
      setError(t('dzNameRequired'));
      return;
    }
    setSaving(true);
    try {
      const { object, objectId, canonical } = await createSignedSkydiveObject(form, identity);
      await insertSkydiveActivity(objectId, object, canonical, 'local');
      void syncActivityBestEffort(objectId, object);
      navigate(`/logs/${objectId}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('unableToSaveSkydive'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="screen stack">
      <div className="screen-title">
        <div>
          <p className="eyebrow">{t('newJump')}</p>
          <h1>{t('createSkydiveLog')}</h1>
        </div>
      </div>
      {voiceDraft.status !== 'idle' ? (
        <section className="voice-memo-panel compact">
          <span className={voiceDraft.status === 'transcribing' ? 'record-status-dot pulsing' : 'record-status-dot'} />
          <div>
            <h2>{voiceDraft.status === 'transcribing' ? t('voiceMemoTranscribing') : t('voiceMemo')}</h2>
            <p className="muted">{voiceDraft.status === 'ready' ? t('voiceMemoFilled') : t('holdToRecordHint')}</p>
            {lastVoiceAudio ? (
              <button
                className="text-button"
                type="button"
                onClick={() => {
                  setVoiceExportMessage(null);
                  void exportVoiceRecording(lastVoiceAudio)
                    .then((filename) => setVoiceExportMessage(t('voiceRecordingExported').replace('{{filename}}', filename)))
                    .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : t('voiceRecordingExportFailed')));
                }}
              >
                {t('exportVoiceRecording')}
              </button>
            ) : null}
            {voiceExportMessage ? <p className="success">{voiceExportMessage}</p> : null}
          </div>
        </section>
      ) : null}
      {voiceJson ? (
        <section className="section-card voice-json-card">
          <h2>{t('parsedVoiceJson')}</h2>
          <pre>{voiceJson}</pre>
        </section>
      ) : null}
      <form className="form" onSubmit={onSubmit}>
        <section className="form-section">
          <label>
            {t('dateTime')}
            <input type="datetime-local" value={form.started_at} onChange={(event) => setField('started_at', event.target.value)} />
          </label>
          <label>
            {t('dzName')}
            <input list="dz-place-suggestions" value={form.dz_name} onChange={(event) => setField('dz_name', event.target.value)} />
            <datalist id="dz-place-suggestions">
              {dzSuggestions.map((place) => (
                <option key={place.id} value={place.name}>
                  {[place.cityRegion, place.country].filter(Boolean).join(' · ')}
                </option>
              ))}
            </datalist>
          </label>
          <label>
            {t('jumpNumber')}
            <input type="number" min="1" value={form.jump_number ?? ''} onChange={(event) => setField('jump_number', numberValue(event.target.value))} />
          </label>
          <label>
            {t('aircraft')}
            <input list="dz-aircraft-suggestions" value={form.aircraft ?? ''} onChange={(event) => setField('aircraft', event.target.value)} />
            <datalist id="dz-aircraft-suggestions">
              {aircraftSuggestions.map((aircraft) => (
                <option key={aircraft} value={aircraft} />
              ))}
            </datalist>
          </label>
        </section>
        <section className="form-section">
          <div className="form-grid">
            <label>
              {t('exitAltitude')}
              <input type="number" min="0" value={form.exit_altitude_ft ?? ''} onChange={(event) => setField('exit_altitude_ft', numberValue(event.target.value))} />
            </label>
            <label>
              {t('deploymentAltitude')}
              <input type="number" min="0" value={form.deployment_altitude_ft ?? ''} onChange={(event) => setField('deployment_altitude_ft', numberValue(event.target.value))} />
            </label>
          </div>
          <div className="form-grid">
            <label>
              {t('freefallSeconds')}
              <input type="number" min="0" value={form.freefall_seconds ?? ''} onChange={(event) => setField('freefall_seconds', numberValue(event.target.value))} />
            </label>
            <label>
              {t('canopy')}
              <input value={form.canopy ?? ''} onChange={(event) => setField('canopy', event.target.value)} />
            </label>
          </div>
          <label>
            {t('discipline')}
            <div className="label-editor">
              <div className="label-row">
                {(form.discipline_labels ?? (form.discipline ? [form.discipline] : [])).map((label) => (
                  <button className="label-chip" key={label} type="button" onClick={() => removeDisciplineLabel(label)}>
                    {label}
                  </button>
                ))}
              </div>
              <input
                value={disciplineInput}
                placeholder={t('disciplinePlaceholder')}
                onBlur={() => {
                  addDisciplineLabel(disciplineInput);
                  setDisciplineInput('');
                }}
                onChange={(event) => setDisciplineInput(event.target.value)}
                onKeyDown={onDisciplineKeyDown}
              />
            </div>
          </label>
          <label>
            {t('notes')}
            <textarea value={form.notes ?? ''} onChange={(event) => setField('notes', event.target.value)} />
          </label>
        </section>
        {voiceMessage ? <p className="success">{voiceMessage}</p> : null}
        {error ? <p className="error">{error}</p> : null}
        <button className="primary" type="submit" disabled={saving}>
          {saving ? t('saving') : t('saveRecord')}
        </button>
      </form>
    </main>
  );
}

function numberValue(value: string): number | undefined {
  return value ? Number(value) : undefined;
}
