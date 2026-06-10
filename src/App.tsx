import { PointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import { loadOrCreateIdentity, dismissRecoveryWarning, isRecoveryWarningDismissed } from './lib/crypto';
import { saveIdentity, storageStatus } from './lib/db';
import type { Identity } from './lib/types';
import { useI18n } from './lib/i18n';
import { HomeIcon, LogIcon, MicIcon, ProfileIcon, ScanQrIcon, WorldIcon } from './components/Icons';
import { CreateSkydiveScreen, type VoiceDraftState } from './screens/CreateSkydiveScreen';
import { HomeScreen } from './screens/HomeScreen';
import { LogDetailScreen } from './screens/LogDetailScreen';
import { LogbookScreen } from './screens/LogbookScreen';
import { QrRequestScreen } from './screens/QrRequestScreen';
import { SignRequestScreen } from './screens/SignRequestScreen';
import { VerifyScreen } from './screens/VerifyScreen';
import { BatchImportScreen } from './screens/BatchImportScreen';
import { BatchQrRequestScreen } from './screens/BatchQrRequestScreen';
import { BatchSignRequestScreen } from './screens/BatchSignRequestScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { ExperienceVerifyScreen } from './screens/ExperienceVerifyScreen';
import { WorldScreen, preloadWorldScreenAssets } from './screens/WorldScreen';
import { voiceMemoApi } from './lib/voiceMemo';
import { startAudioRecording, type AudioRecording } from './lib/audioRecorder';
import { playRecordCue } from './lib/audioCue';
import { scanQrCode } from './lib/qrScanner';

type Route =
  | { name: 'home' }
  | { name: 'logbook' }
  | { name: 'world' }
  | { name: 'create' }
  | { name: 'profile' }
  | { name: 'detail'; objectId: string }
  | { name: 'qr'; objectId: string }
  | { name: 'qrBatch'; objectIds: string[] }
  | { name: 'sign'; requestId: string }
  | { name: 'signBatch'; packet: string }
  | { name: 'importBatch'; packet: string }
  | { name: 'verify'; objectId: string }
  | { name: 'experienceVerify' };

function parseRoute(): Route {
  const path = window.location.pathname;
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'logbook') return { name: 'logbook' };
  if (parts[0] === 'world') return { name: 'world' };
  if (parts[0] === 'create') return { name: 'create' };
  if (parts[0] === 'profile') return { name: 'profile' };
  if (parts[0] === 'logs' && parts[1]) return { name: 'detail', objectId: parts[1] };
  if (parts[0] === 'qr' && parts[1]) return { name: 'qr', objectId: parts[1] };
  if (parts[0] === 'qr-batch') {
    const ids = new URLSearchParams(window.location.search).get('ids') ?? '';
    return { name: 'qrBatch', objectIds: ids.split(',').filter(Boolean).slice(0, 10) };
  }
  if (parts[0] === 'sign' && parts[1]) return { name: 'sign', requestId: parts[1] };
  if (parts[0] === 'sign-batch' && parts[1]) return { name: 'signBatch', packet: parts[1] };
  if (parts[0] === 'import-batch' && parts[1]) return { name: 'importBatch', packet: parts[1] };
  if (parts[0] === 'verify' && parts[1]) return { name: 'verify', objectId: parts[1] };
  if (parts[0] === 'experience' && parts[1] === 'verify') return { name: 'experienceVerify' };
  return { name: 'home' };
}

export function navigate(path: string): void {
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function App() {
  const { t } = useI18n();
  const [route, setRoute] = useState<Route>(() => parseRoute());
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [loading, setLoading] = useState(true);
  const [showRecoveryWarning, setShowRecoveryWarning] = useState(false);
  const [storage, setStorage] = useState<{ persistent: boolean; filename: string } | null>(null);
  const [recording, setRecording] = useState(false);
  const [voiceDraft, setVoiceDraft] = useState<VoiceDraftState>({ id: 0, status: 'idle' });
  const [lastVoiceAudio, setLastVoiceAudio] = useState<Blob | null>(null);
  const recorderRef = useRef<AudioRecording | null>(null);
  const draftIdRef = useRef(0);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartedRef = useRef(false);
  const recordingStartedAtRef = useRef(0);
  const recordingWantedRef = useRef(false);
  const bottomNavRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onPop = () => setRoute(parseRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    preloadWorldScreenAssets();
  }, []);

  useEffect(() => {
    const nav = bottomNavRef.current;
    if (!nav) {
      return;
    }

    const publishNavOffset = () => {
      const root = document.documentElement;
      if (root.classList.contains('keyboard-open')) {
        root.style.setProperty('--dh-nav-gap', '0px');
        return;
      }
      const rect = nav.getBoundingClientRect();
      const navGap = Math.max(0, Math.round(window.innerHeight - rect.top));
      root.style.setProperty('--dh-nav-gap', `${Math.max(52, navGap)}px`);
    };

    publishNavOffset();
    window.addEventListener('resize', publishNavOffset, { passive: true });
    window.visualViewport?.addEventListener('resize', publishNavOffset, { passive: true });

    const observer = new ResizeObserver(() => {
      publishNavOffset();
    });
    observer.observe(nav);

    return () => {
      window.removeEventListener('resize', publishNavOffset);
      window.visualViewport?.removeEventListener('resize', publishNavOffset);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const updateKeyboardState = () => {
      const focused = document.activeElement;
      const editing = focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement || focused instanceof HTMLSelectElement;
      const viewport = window.visualViewport;
      const shrunk = viewport ? viewport.height < window.innerHeight - 120 : false;
      const open = editing || shrunk;
      root.classList.toggle('keyboard-open', open);
      if (open) {
        root.style.setProperty('--dh-nav-gap', '0px');
      } else {
        const nav = bottomNavRef.current;
        if (nav) {
          const rect = nav.getBoundingClientRect();
          const navGap = Math.max(0, Math.round(window.innerHeight - rect.top));
          root.style.setProperty('--dh-nav-gap', `${Math.max(52, navGap)}px`);
        }
      }
    };
    updateKeyboardState();
    window.addEventListener('focusin', updateKeyboardState);
    window.addEventListener('focusout', updateKeyboardState);
    window.addEventListener('resize', updateKeyboardState, { passive: true });
    window.visualViewport?.addEventListener('resize', updateKeyboardState, { passive: true });
    window.visualViewport?.addEventListener('scroll', updateKeyboardState, { passive: true });
    return () => {
      root.classList.remove('keyboard-open');
      window.removeEventListener('focusin', updateKeyboardState);
      window.removeEventListener('focusout', updateKeyboardState);
      window.removeEventListener('resize', updateKeyboardState);
      window.visualViewport?.removeEventListener('resize', updateKeyboardState);
      window.visualViewport?.removeEventListener('scroll', updateKeyboardState);
    };
  }, []);

  useEffect(() => {
    async function boot() {
      const [{ identity: localIdentity, created }, status] = await Promise.all([
        loadOrCreateIdentity(),
        storageStatus(),
      ]);
      await saveIdentity(localIdentity.publicKey, localIdentity.createdAt);
      setIdentity(localIdentity);
      setStorage(status);
      setShowRecoveryWarning(created || !isRecoveryWarningDismissed());
      setLoading(false);
    }
    void boot();
  }, []);

  const screen = useMemo(() => {
    if (!identity) return null;
    switch (route.name) {
      case 'logbook':
        return <LogbookScreen />;
      case 'world':
        return <WorldScreen />;
      case 'create':
        return <CreateSkydiveScreen identity={identity} voiceDraft={voiceDraft} lastVoiceAudio={lastVoiceAudio} />;
      case 'profile':
        return <ProfileScreen identity={identity} storage={storage} />;
      case 'detail':
        return <LogDetailScreen objectId={route.objectId} />;
      case 'qr':
        return <QrRequestScreen identity={identity} objectId={route.objectId} />;
      case 'qrBatch':
        return <BatchQrRequestScreen identity={identity} objectIds={route.objectIds} />;
      case 'sign':
        return <SignRequestScreen requestId={route.requestId} identity={identity} />;
      case 'signBatch':
        return <BatchSignRequestScreen identity={identity} packet={route.packet} />;
      case 'importBatch':
        return <BatchImportScreen packet={route.packet} />;
      case 'verify':
        return <VerifyScreen objectId={route.objectId} />;
      case 'experienceVerify':
        return <ExperienceVerifyScreen identity={identity} />;
      case 'home':
      default:
        return <HomeScreen identity={identity} />;
    }
  }, [identity, route, storage, voiceDraft, lastVoiceAudio]);

  function handleRecordPointerDown(event: PointerEvent<HTMLButtonElement>) {
    event.preventDefault();
    if (recording) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    longPressStartedRef.current = false;
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
    }
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      longPressStartedRef.current = true;
      recordingWantedRef.current = true;
      navigate('/create');
      void startVoiceMemo();
    }, 180);
  }

  function handleRecordPointerUp() {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
      longPressStartedRef.current = false;
      navigate('/create');
      return;
    }
    if (longPressStartedRef.current) {
      recordingWantedRef.current = false;
      stopVoiceMemo();
      longPressStartedRef.current = false;
    }
  }

  function handleRecordPointerCancel() {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    if (longPressStartedRef.current) {
      recordingWantedRef.current = false;
      stopVoiceMemo();
      longPressStartedRef.current = false;
    }
  }

  async function startVoiceMemo() {
    if (recording) return;
    try {
      if (!recordingWantedRef.current) {
        return;
      }
      const recorder = await startAudioRecording();
      if (!recordingWantedRef.current) {
        await recorder.stop();
        return;
      }
      recorderRef.current = recorder;
      recordingStartedAtRef.current = recorder.startedAt;
      setRecording(true);
      void playRecordCue('start');
    } catch (cause) {
      setRecording(false);
      recordingWantedRef.current = false;
      const message = cause instanceof Error ? cause.message : t('voiceMemoUnavailable');
      setVoiceDraft({ id: ++draftIdRef.current, status: 'error', message });
      navigate('/create');
    }
  }

  function stopVoiceMemo() {
    const recorder = recorderRef.current;
    if (!recorder) return;
    setRecording(false);
    recordingWantedRef.current = false;
    recorderRef.current = null;
    void recorder.stop().then(async (audio) => {
      await playRecordCue('stop');
      await transcribeVoiceMemo(audio);
    }).catch((cause: unknown) => {
      setVoiceDraft({
        id: ++draftIdRef.current,
        status: 'error',
        message: cause instanceof Error ? cause.message : t('voiceMemoFailed'),
      });
    });
  }

  async function transcribeVoiceMemo(audio: Blob) {
    const id = ++draftIdRef.current;
    navigate('/create');
    setLastVoiceAudio(audio);
    const durationMs = Date.now() - recordingStartedAtRef.current;
    if (durationMs < 650 || audio.size < 256) {
      setVoiceDraft({ id, status: 'error', message: t('voiceMemoTooShort') });
      return;
    }
    setVoiceDraft({ id, status: 'transcribing' });
    try {
      const result = await voiceMemoApi.transcribeSkydive(audio);
      setVoiceDraft({ id, status: 'ready', result });
    } catch (cause) {
      setVoiceDraft({ id, status: 'error', message: cause instanceof Error ? cause.message : t('voiceMemoFailed') });
    }
  }

  async function handleScanQr() {
    const scanned = await scanQrCode();
    if (!scanned) {
      return;
    }
    const target = routeForQrValue(scanned);
    if (!target) {
      window.alert(t('qrCodeNotRecognized'));
      return;
    }
    navigate(target);
  }

  if (loading) {
    return <main className="app-shell">{t('loadingLocalLogbook')}</main>;
  }

  return (
    <div className={`app-shell mobile-shell${route.name === 'world' ? ' world-shell' : ''}`}>
      <header className="topbar">
        <button className="brand" type="button" onClick={() => navigate('/')} aria-label={t('brand')}>
          <svg xmlns="http://www.w3.org/2000/svg" width="690" height="144" viewBox="0 0 690 144" role="img" aria-labelledby="sky-divehubs-title sky-divehubs-desc">
            <title id="sky-divehubs-title">Sky DiveHubs primary logo</title>
            <desc id="sky-divehubs-desc">A split-color Sky DiveHubs vertical logo with Sky as the product name and DiveHubs in a brand block.</desc>
            <text className="logo-product logo-sky" x="24" y="95">Sky</text>
            <text className="logo-parent" x="184" y="95">
              <tspan className="logo-sky">Dive</tspan>
              <tspan className="logo-brand logo-hub">Hubs</tspan>
            </text>
          </svg>
        </button>
        <button className="icon-button qr-scan-button" type="button" onClick={() => void handleScanQr()} aria-label={t('scanQr')} title={t('scanQr')}>
          <ScanQrIcon aria-hidden="true" strokeWidth={1.7} />
        </button>
      </header>

      {showRecoveryWarning ? (
        <section className="notice compact-notice">
          <div>
            <strong>{t('recoveryWarning')}</strong>
            <p>{t('recoveryText')}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              dismissRecoveryWarning();
              setShowRecoveryWarning(false);
            }}
          >
            {t('dismiss')}
          </button>
        </section>
      ) : null}

      {screen}

      <nav className="bottom-nav" aria-label="Primary" ref={bottomNavRef}>
        <div className="bottom-nav-inner">
          <button className={route.name === 'home' ? 'active' : ''} type="button" onClick={() => navigate('/')} aria-label={t('home')} title={t('home')}>
            <HomeIcon className="bottom-nav-icon" aria-hidden="true" />
          </button>
          <button className={route.name === 'logbook' || route.name === 'detail' ? 'active' : ''} type="button" onClick={() => navigate('/logbook')} aria-label={t('logs')} title={t('logs')}>
            <LogIcon className="bottom-nav-icon" aria-hidden="true" />
          </button>
          <button
            aria-label={recording ? t('recordingVoiceMemo') : t('holdToRecord')}
            className={`${route.name === 'create' ? 'active nav-record' : 'nav-record'}${recording ? ' recording' : ''}`}
            type="button"
            onClick={() => navigate('/create')}
            onPointerDown={handleRecordPointerDown}
            onPointerUp={handleRecordPointerUp}
            onPointerCancel={handleRecordPointerCancel}
            onPointerLeave={() => {
              if (recording) handleRecordPointerCancel();
            }}
          >
            <MicIcon className="nav-record-icon" aria-hidden="true" strokeWidth={1.8} />
          </button>
          <button className={route.name === 'world' ? 'active' : ''} type="button" onClick={() => navigate('/world')} aria-label={t('world')} title={t('world')}>
            <WorldIcon className="bottom-nav-icon" aria-hidden="true" />
          </button>
          <button className={route.name === 'profile' ? 'active' : ''} type="button" onClick={() => navigate('/profile')} aria-label={t('profile')} title={t('profile')}>
            <ProfileIcon className="bottom-nav-icon" aria-hidden="true" strokeWidth={1.7} />
          </button>
        </div>
      </nav>
    </div>
  );
}

const packetPattern = /^(?:j|z)\.[A-Za-z0-9_-]+$/;

function routeForQrValue(rawValue: string): string | null {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  try {
    const url = new URL(trimmed, window.location.origin);
    if (url.origin === window.location.origin || url.pathname.startsWith('/')) {
      const path = `${url.pathname}${url.search}`;
      if (isSupportedQrPath(path)) return path;
    }
  } catch {
    // Fall through to path and packet parsing.
  }

  if (trimmed.startsWith('/') && isSupportedQrPath(trimmed)) {
    return trimmed;
  }
  if (packetPattern.test(trimmed)) {
    return `/sign-batch/${trimmed}`;
  }
  return null;
}

function isSupportedQrPath(path: string): boolean {
  return (
    /^\/sign\/[^/]+$/.test(path) ||
    /^\/sign-batch\/[^/]+$/.test(path) ||
    /^\/import-batch\/[^/]+$/.test(path) ||
    /^\/verify\/[^/]+$/.test(path) ||
    /^\/logs\/[^/]+$/.test(path)
  );
}
