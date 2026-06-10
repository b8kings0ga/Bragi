import { PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  AirplaneIcon,
  GraduationCapIcon,
  InfoIcon,
  InternetIcon,
  MailIcon,
  MapIcon,
  NavArrowLeftIcon,
  NavArrowRightIcon,
  PhoneIcon,
  PinIcon,
  SearchIcon,
} from '../components/Icons';
import type { FeatureCollection, Point } from 'geojson';
import type { GeoJSONSource, MapLayerMouseEvent, StyleSpecification } from 'maplibre-gl';
import { loadDzPlaces, searchDzPlaces } from '../lib/dzPlaces';
import { CLUSTER_ICON_IMAGE, installPinImages, preloadPinImages } from '../lib/dzMapMarkers';
import { getLanguage, useI18n } from '../lib/i18n';
import type { DzPlace } from '../lib/types';

type MapModule = typeof import('react-map-gl/maplibre');
type MapRef = import('react-map-gl/maplibre').MapRef;
let mapModulePromise: Promise<MapModule> | null = null;

const HOME_VIEW = { longitude: 8, latitude: 20, zoom: 1.18, pitch: 0, bearing: 0 };
const MAX_AUTO_SPIN_ZOOM = 3;
const SEARCH_SHELL_HEIGHT = 63;

function loadMapModule(): Promise<MapModule> {
  if (!mapModulePromise) {
    mapModulePromise = Promise.all([import('react-map-gl/maplibre'), import('maplibre-gl/dist/maplibre-gl.css')]).then(([module]) => module);
  }
  return mapModulePromise;
}

export function preloadWorldScreenAssets(language = getLanguage()): void {
  preloadPinImages();
  void loadDzPlaces(language);
  void loadMapModule();
}

const mapStyle = {
  version: 8,
  projection: { type: 'globe' },
  sky: {
    'sky-color': '#a9d5e2',
    'sky-horizon-blend': 0.25,
    'horizon-color': '#dce6e2',
    'horizon-fog-blend': 0.45,
    'fog-color': '#eef2ef',
    'fog-ground-blend': 0.55,
  },
  sources: {
    earth: {
      type: 'raster',
      tiles: ['https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 18,
      attribution: 'Tiles © Esri',
    },
    labels: {
      type: 'raster',
      tiles: [
        'https://a.basemaps.cartocdn.com/rastertiles/voyager_only_labels/{z}/{x}/{y}.png',
        'https://b.basemaps.cartocdn.com/rastertiles/voyager_only_labels/{z}/{x}/{y}.png',
        'https://c.basemaps.cartocdn.com/rastertiles/voyager_only_labels/{z}/{x}/{y}.png',
        'https://d.basemaps.cartocdn.com/rastertiles/voyager_only_labels/{z}/{x}/{y}.png',
      ],
      tileSize: 256,
      maxzoom: 18,
      attribution: '© OpenStreetMap contributors © CARTO',
    },
  },
  layers: [
    {
      id: 'earth',
      type: 'raster',
      source: 'earth',
      paint: {
        'raster-saturation': -0.12,
        'raster-contrast': 0.12,
        'raster-brightness-min': 0.04,
        'raster-brightness-max': 0.92,
      },
    },
    {
      id: 'labels',
      type: 'raster',
      source: 'labels',
      paint: { 'raster-opacity': 0.82 },
    },
  ],
} as StyleSpecification;

export function WorldScreen() {
  const { t, language } = useI18n();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const searchOverlayRef = useRef<HTMLElement | null>(null);
  const mapRef = useRef<MapRef | null>(null);
  const [mapModule, setMapModule] = useState<MapModule | null>(null);
  const [places, setPlaces] = useState<DzPlace[]>([]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<DzPlace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheetShift, setSheetShift] = useState(9999);
  const [drawerPage, setDrawerPage] = useState<'list' | 'detail'>('list');
  const [searchShellWidth, setSearchShellWidth] = useState(390);
  const spinPausedUntilRef = useRef(0);
  const lastSpinTimeRef = useRef<number | null>(null);
  const spinTimerRef = useRef<number | null>(null);
  const mapCleanupRef = useRef<(() => void) | null>(null);
  const visiblePlacesRef = useRef<DzPlace[]>([]);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const dragStartYRef = useRef(0);
  const dragStartShiftRef = useRef(0);
  const draggingRef = useRef(false);
  const sheetInitializedRef = useRef(false);
  const sheetMaxShiftRef = useRef(0);
  const sheetDefaultShiftRef = useRef(0);
  const refreshShiftBoundsRef = useRef(() => {});

  function getSheetHeightPx(): number {
    return sheetRef.current?.offsetHeight ?? 0;
  }

  useEffect(() => {
    const node = searchOverlayRef.current;
    if (!node) return;
    const updateWidth = () => {
      const width = Math.round(node.getBoundingClientRect().width);
      if (width > 0) setSearchShellWidth(width);
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    preloadWorldScreenAssets(language);
    let cancelled = false;
    void loadMapModule()
      .then((module) => {
        if (!cancelled) setMapModule(module);
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Unable to load world map.'));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    function refreshShiftBounds() {
      const sheetHeight = getSheetHeightPx();
      const viewportHeight = window.innerHeight;
      const closedPeek = Math.max(58, Math.min(64, viewportHeight * 0.075));
      const sheetLimit = Math.max(0, sheetHeight - closedPeek);
      const max = Math.max(0, Math.min(sheetLimit, viewportHeight - 120));
      const defaultShift = Math.round(max * 0.72);
      sheetMaxShiftRef.current = Math.round(max);
      sheetDefaultShiftRef.current = defaultShift;
      setSheetShift((current) => {
        if (!sheetInitializedRef.current && max > 0) {
          sheetInitializedRef.current = true;
          return defaultShift;
        }
        return Math.max(0, Math.min(current, max));
      });
    }

    refreshShiftBoundsRef.current = refreshShiftBounds;
    refreshShiftBounds();
    window.addEventListener('resize', refreshShiftBounds);
    return () => window.removeEventListener('resize', refreshShiftBounds);
  }, []);

  useEffect(() => {
    refreshShiftBoundsRef.current();
  }, [query, places.length, selected?.id]);

  useEffect(() => {
    setError(null);
    setSelected(null);
    void loadDzPlaces(language)
      .then((items) => {
        setPlaces(items);
        setSelected(items[0] ?? null);
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Unable to load world map.'));
  }, [language]);

  const results = useMemo(() => searchDzPlaces(places, query, 80), [places, query]);
  const visiblePlaces = query ? results : places;
  const listedPlaces = query ? results.slice(0, 40) : places.slice(0, 24);
  const collection = useMemo<FeatureCollection<Point, { id: string; name: string; temporarilyClosed: boolean }>>(
    () => ({
      type: 'FeatureCollection',
      features: visiblePlaces.map((place) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [place.longitude, place.latitude] },
        properties: { id: place.id, name: place.name, temporarilyClosed: place.temporarilyClosed },
      })),
    }),
    [visiblePlaces],
  );
  const selectedLocalized = useMemo(
    () => places.find((item) => item.id === selected?.id) ?? selected,
    [places, selected],
  );
  const active = selectedLocalized ?? results[0] ?? places[0] ?? null;
  const activeMapHref = active ? mapHrefForPlace(active) : null;
  const activeMapLabel = active ? mapLabelForPlace(active, t('notPresent')) : '';
  const Map = mapModule?.default;
  const Source = mapModule?.Source;
  const Layer = mapModule?.Layer;

  useEffect(() => {
    visiblePlacesRef.current = visiblePlaces;
  }, [visiblePlaces]);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    let frame = 0;
    let targetX = 0;
    let targetY = 0;
    let currentX = 0;
    let currentY = 0;
    let lastOrientationAt = 0;

    const render = () => {
      currentX += (targetX - currentX) * 0.025;
      currentY += (targetY - currentY) * 0.025;
      shell.style.setProperty('--stars-x', `${currentX.toFixed(2)}px`);
      shell.style.setProperty('--stars-y', `${currentY.toFixed(2)}px`);
      shell.style.setProperty('--stars-near-x', `${(currentX * 1.7).toFixed(2)}px`);
      shell.style.setProperty('--stars-near-y', `${(currentY * 1.45).toFixed(2)}px`);
      if (Math.abs(targetX - currentX) > 0.02 || Math.abs(targetY - currentY) > 0.02) {
        frame = window.requestAnimationFrame(render);
      } else {
        frame = 0;
      }
    };

    const setTarget = (x: number, y: number) => {
      targetX = Math.max(-5, Math.min(5, x));
      targetY = Math.max(-4, Math.min(4, y));
      if (!frame) frame = window.requestAnimationFrame(render);
    };

    const onPointerMove = (event: PointerEvent) => {
      const x = (event.clientX / window.innerWidth - 0.5) * 5;
      const y = (event.clientY / window.innerHeight - 0.5) * 4;
      setTarget(x, y);
    };

    const onDeviceOrientation = (event: DeviceOrientationEvent) => {
      if (event.gamma == null && event.beta == null) return;
      const now = Date.now();
      if (now - lastOrientationAt < 140) return;
      lastOrientationAt = now;
      setTarget((event.gamma ?? 0) * 0.12, ((event.beta ?? 0) - 45) * 0.055);
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('deviceorientation', onDeviceOrientation, { passive: true });

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('deviceorientation', onDeviceOrientation);
    };
  }, []);

  function pauseSpin(ms = 6500): void {
    spinPausedUntilRef.current = Date.now() + ms;
    lastSpinTimeRef.current = null;
  }

  function selectPlace(place: DzPlace, options: { expandSheet?: boolean } = {}): void {
    setSelected(place);
    setDrawerPage('detail');
    pauseSpin(1200);
    const mapInstance = mapRef.current?.getMap();
    if (mapInstance) {
      mapInstance.flyTo({
        center: [place.longitude, place.latitude],
        zoom: Math.max(mapInstance.getZoom(), 8),
        duration: 650,
      });
    }
    if (options.expandSheet) {
      setSheetShift(0);
    }
  }

  function stopMapSpin(): void {
    if (spinTimerRef.current !== null) {
      window.clearInterval(spinTimerRef.current);
      spinTimerRef.current = null;
    }
  }

  function startMapSpin(): void {
    const mapInstance = mapRef.current?.getMap();
    if (!mapInstance || spinTimerRef.current !== null) return;
    spinTimerRef.current = window.setInterval(() => {
      const now = Date.now();
      if (document.hidden || now < spinPausedUntilRef.current) {
        lastSpinTimeRef.current = null;
        return;
      }
      if (mapInstance.getZoom() > MAX_AUTO_SPIN_ZOOM) {
        lastSpinTimeRef.current = null;
        return;
      }
      const timestamp = performance.now();
      const last = lastSpinTimeRef.current ?? timestamp;
      const delta = Math.min(timestamp - last, 140);
      lastSpinTimeRef.current = timestamp;
      const center = mapInstance.getCenter();
      mapInstance.setCenter([center.lng + delta * 0.0009, center.lat]);
    }, 90);
  }

  function clampShift(value: number): number {
    return Math.max(0, Math.min(value, sheetMaxShiftRef.current));
  }

  function toggleDrawer(): void {
    setDrawerPage('list');
    const maxShift = sheetMaxShiftRef.current;
    setSheetShift((current) => (current > maxShift * 0.5 ? 0 : maxShift));
  }

  function beginDrawerDrag(event: ReactPointerEvent<HTMLElement>): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('button:not(.world-drawer-grip), a, select')) return;
    if (target?.closest('.world-sheet-page')) return;
    draggingRef.current = false;
    (event.currentTarget as HTMLDivElement).setPointerCapture(event.pointerId);
    dragStartYRef.current = event.clientY;
    dragStartShiftRef.current = sheetShift;
    const move = (ev: PointerEvent): void => {
      const delta = ev.clientY - dragStartYRef.current;
      if (!draggingRef.current && Math.abs(delta) < 6) return;
      draggingRef.current = true;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      setSheetShift(clampShift(dragStartShiftRef.current + delta));
      if (ev.cancelable) ev.preventDefault();
    };
    const end = (ev?: PointerEvent) => {
      const didDrag = draggingRef.current;
      if (ev && didDrag) {
        ev.preventDefault();
      }
      draggingRef.current = false;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (!didDrag) return;
      setSheetShift((current) => {
        const maxShift = sheetMaxShiftRef.current;
        if (current < maxShift * 0.28) return 0;
        if (current > maxShift * 0.78) return maxShift;
        return sheetDefaultShiftRef.current;
      });
    };

    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end, { once: true });
    window.addEventListener('pointercancel', end, { once: true });
  }

  function onMapLoad(): void {
    const mapInstance = mapRef.current?.getMap();
    if (!mapInstance) return;
    if (mapCleanupRef.current) mapCleanupRef.current();
    const map = mapInstance;
    installPinImages(map);

    function onClusterClick(event: MapLayerMouseEvent): void {
      const feature = event.features?.[0];
      if (!feature) return;
      pauseSpin();
      const clusterId = feature.properties?.cluster_id;
      const coordinates = feature.geometry.type === 'Point' ? (feature.geometry.coordinates as [number, number]) : null;
      const source = map.getSource('dropzones') as GeoJSONSource | undefined;
      if (!coordinates || clusterId === undefined || !source) return;
      void source.getClusterExpansionZoom(Number(clusterId)).then((zoom) => {
        map.easeTo({ center: coordinates, zoom, duration: 650 });
      });
    }

    function onPointClick(event: MapLayerMouseEvent): void {
      const feature = event.features?.[0];
      if (!feature) return;
      pauseSpin();
      const id = feature.properties?.id;
      if (!id) return;
      const place = visiblePlacesRef.current.find((item) => item.id === String(id));
      if (!place) return;
      selectPlace(place, { expandSheet: true });
    }

    function onMapDragInteraction(): void {
      pauseSpin();
    }

    const setPointerCursor = () => {
      map.getCanvas().style.cursor = 'pointer';
    };
    const clearCursor = () => {
      map.getCanvas().style.cursor = '';
    };

    map.on('click', 'clusters', onClusterClick);
    map.on('click', 'unclustered-point', onPointClick);
    map.on('dragstart', onMapDragInteraction);
    map.on('zoomstart', onMapDragInteraction);
    map.on('rotatestart', onMapDragInteraction);
    map.on('pitchstart', onMapDragInteraction);
    map.on('touchstart', onMapDragInteraction);
    map.on('mousedown', onMapDragInteraction);
    map.on('mouseenter', 'clusters', setPointerCursor);
    map.on('mouseenter', 'unclustered-point', setPointerCursor);
    map.on('mouseleave', 'clusters', clearCursor);
    map.on('mouseleave', 'unclustered-point', clearCursor);

    startMapSpin();

    mapCleanupRef.current = () => {
      if (spinTimerRef.current !== null) {
        window.clearInterval(spinTimerRef.current);
        spinTimerRef.current = null;
      }
      map.off('click', 'clusters', onClusterClick);
      map.off('click', 'unclustered-point', onPointClick);
      map.off('dragstart', onMapDragInteraction);
      map.off('zoomstart', onMapDragInteraction);
      map.off('rotatestart', onMapDragInteraction);
      map.off('pitchstart', onMapDragInteraction);
      map.off('touchstart', onMapDragInteraction);
      map.off('mousedown', onMapDragInteraction);
      map.off('mouseenter', 'clusters', setPointerCursor);
      map.off('mouseenter', 'unclustered-point', setPointerCursor);
      map.off('mouseleave', 'clusters', clearCursor);
      map.off('mouseleave', 'unclustered-point', clearCursor);
    };
  }

  function onMapClick(event: MapLayerMouseEvent): void {
    const feature = event.features?.[0];
    const map = mapRef.current?.getMap();
    if (!map) return;
    pauseSpin();
    if (feature) {
      const id = feature.properties?.id;
      if (id) {
        const place = visiblePlacesRef.current.find((item) => item.id === String(id));
        if (place) selectPlace(place, { expandSheet: true });
        return;
      }
      const clusterId = feature.properties?.cluster_id;
      const coordinates = feature.geometry.type === 'Point' ? (feature.geometry.coordinates as [number, number]) : null;
      const source = map.getSource('dropzones') as GeoJSONSource | undefined;
      if (coordinates && clusterId !== undefined && source) {
        void source.getClusterExpansionZoom(Number(clusterId)).then((zoom) => {
          map.easeTo({ center: coordinates, zoom, duration: 650 });
        });
        return;
      }
    }
    map.easeTo({
      center: [event.lngLat.lng, event.lngLat.lat],
      zoom: Math.min(map.getZoom() + 2.2, 12),
      duration: 650,
    });
  }
  useEffect(() => () => {
    if (mapCleanupRef.current) {
      mapCleanupRef.current();
      mapCleanupRef.current = null;
    }
    stopMapSpin();
  }, []);

  return (
    <main className="world-screen" ref={shellRef}>
      <div className="world-map-shell">
        {Map && Source && Layer ? (
          <Map
            ref={mapRef}
            initialViewState={HOME_VIEW}
            mapStyle={mapStyle}
            interactiveLayerIds={['clusters', 'cluster-hit-area', 'unclustered-point', 'unclustered-hit-area']}
            onLoad={onMapLoad}
            onClick={onMapClick}
            reuseMaps
            maxZoom={18}
            dragRotate
            pitchWithRotate
            onDragStart={() => pauseSpin()}
            onZoomStart={() => pauseSpin()}
            onRotateStart={() => pauseSpin()}
            onPitchStart={() => pauseSpin()}
          >
            <Source id="dropzones" type="geojson" data={collection} cluster clusterRadius={48} clusterMaxZoom={11}>
              <Layer
                id="cluster-hit-area"
                type="circle"
                filter={['has', 'point_count']}
                paint={{
                  'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 18, 8, 28, 12, 36],
                  'circle-color': '#0c5b4d',
                  'circle-opacity': 0.01,
                }}
              />
              <Layer
                id="unclustered-hit-area"
                type="circle"
                filter={['!', ['has', 'point_count']]}
                paint={{
                  'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 14, 8, 20, 13, 26],
                  'circle-color': '#0c5b4d',
                  'circle-opacity': 0.01,
                }}
              />
              <Layer
                id="clusters"
                type="symbol"
                filter={['has', 'point_count']}
                layout={{
                  'icon-image': CLUSTER_ICON_IMAGE,
                  'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.68, 5, 0.84, 10, 1.04],
                  'icon-anchor': 'bottom',
                  'icon-allow-overlap': true,
                  'icon-ignore-placement': true,
                }}
              />
              <Layer
                id="unclustered-point"
                type="symbol"
                filter={['!', ['has', 'point_count']]}
                layout={{
                  'icon-image': ['case', ['get', 'temporarilyClosed'], 'dz-pin-closed', 'dz-pin'],
                  'icon-size': ['interpolate', ['linear'], ['zoom'], 2, 0.78, 8, 0.95, 13, 1.15],
                  'icon-anchor': 'bottom',
                  'icon-allow-overlap': true,
                  'icon-ignore-placement': true,
                }}
              />
            </Source>
          </Map>
        ) : (
          <div className="world-loading">{t('loadingWorld')}</div>
        )}
      </div>
      <section
        className="world-controls"
        style={{ '--world-drawer-shift': `${sheetShift}px` } as React.CSSProperties}
      >
        <section
          className="world-bottom-sheet"
          ref={sheetRef}
          role="group"
          aria-label="World search sheet"
        >
          <section className="world-search-overlay" ref={searchOverlayRef}>
            <svg
              className="world-search-bg"
              viewBox={`0 0 ${searchShellWidth} ${SEARCH_SHELL_HEIGHT}`}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path d={searchShellPath(searchShellWidth)} />
            </svg>
            <button className="world-drawer-grip" type="button" onPointerDown={beginDrawerDrag} aria-label={t('searchDz')} />
            <div className="world-search-field">
              <button className="world-search-icon" type="button" onClick={toggleDrawer} aria-label={t('searchDz')}>
                <SearchIcon strokeWidth={1.7} />
              </button>
              <input
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setDrawerPage('list');
                }}
                onFocus={() => {
                  setSheetShift(0);
                  setDrawerPage('list');
                }}
                placeholder={`${places.length || '...'} ${t('worldDzCount')}`}
                aria-label={t('searchDz')}
              />
            </div>
            {error ? <p className="error">{error}</p> : null}
          </section>
          <div className="world-sheet-content">
            <div className={`world-sheet-track ${drawerPage === 'detail' ? 'show-detail' : 'show-list'}`}>
              <div className="world-sheet-page">
                <div className="world-result-list">
                  {listedPlaces.map((place, index) => (
                    <button key={place.id} type="button" className="world-result-item" onClick={() => selectPlace(place)}>
                      <span className="world-result-index">{index + 1}</span>
                      <span>
                        <strong>{place.name}</strong>
                        <small>{[place.cityRegion, place.country].filter(Boolean).join(' · ') || place.address[0] || t('notPresent')}</small>
                      </span>
                      <span className="world-result-arrow" aria-hidden="true">
                        <NavArrowRightIcon strokeWidth={1.7} />
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="world-sheet-page">
                {active ? (
                  <section className="world-detail-page">
                    <button className="world-detail-back" type="button" onClick={() => setDrawerPage('list')}>
                      <NavArrowLeftIcon aria-hidden="true" strokeWidth={1.7} />
                      {t('dropzones')}
                    </button>
                    <div className="world-active-place" onPointerDown={beginDrawerDrag}>
                      <p className="eyebrow">{active.temporarilyClosed ? t('temporarilyClosed') : t('dropzone')}</p>
                      <h1>{active.name}</h1>
                      <p className="muted">{[active.cityRegion, active.country].filter(Boolean).join(' · ') || active.address[0] || t('notPresent')}</p>
                    </div>
                    <div className="world-detail-list">
                      {activeMapHref ? <DetailRow icon={<MapIcon />} label={t('openMap')} value={activeMapLabel} href={activeMapHref} /> : null}
                      {active.phone ? <DetailRow icon={<PhoneIcon />} label={t('phone')} value={active.phone} href={`tel:${active.phone}`} /> : null}
                      {active.email ? <DetailRow icon={<MailIcon />} label={t('email')} value={active.email} href={`mailto:${active.email}`} /> : null}
                      {active.website ? <DetailRow icon={<InternetIcon />} label={t('website')} value={formatWebsite(active.website)} href={active.website} /> : null}
                    </div>
                    <DetailChips icon={<AirplaneIcon />} label={t('aircraft')} values={active.aircraft} />
                    <DetailChips icon={<GraduationCapIcon />} label={t('training')} values={active.training} />
                    <DetailChips icon={<InfoIcon />} label={t('services')} values={active.services} />
                    <DetailChips icon={<PinIcon />} label={t('labels')} values={active.labels} />
                  </section>
                ) : null}
              </div>
            </div>
          </div>
      </section>
      </section>
    </main>
  );
}

function DetailRow({ icon, label, value, href }: { icon: ReactNode; label: string; value: string; href?: string }) {
  const content = (
    <>
      <span className="world-detail-icon" aria-hidden="true" title={label}>{icon}</span>
      <span className="world-detail-copy">
        <strong>{value}</strong>
      </span>
    </>
  );
  if (href) {
    return (
      <a
        aria-label={label}
        className="world-detail-row"
        href={href}
        onClick={(event) => openExternal(event, href)}
        rel="noreferrer"
        target={href.startsWith('http') ? '_blank' : undefined}
      >
        {content}
      </a>
    );
  }
  return <div aria-label={label} className="world-detail-row">{content}</div>;
}

function DetailChips({ icon, label, values }: { icon: ReactNode; label: string; values: string[] }) {
  if (!values.length) return null;
  return (
    <section className="world-detail-section" aria-label={label}>
      <div className="world-detail-section-head">
        <span className="world-detail-icon" aria-hidden="true" title={label}>{icon}</span>
      </div>
      <div className="world-chip-row">
        {values.map((item) => <span className="badge" key={item}>{item}</span>)}
      </div>
    </section>
  );
}

function searchShellPath(rawWidth: number): string {
  const width = Math.max(240, Math.round(rawWidth));
  const top = 8;
  const bottom = SEARCH_SHELL_HEIGHT;
  const radius = 8;
  const bumpWidth = Math.max(148, Math.min(220, width * 0.18));
  const bumpLeft = (width - bumpWidth) / 2;
  const bumpRight = bumpLeft + bumpWidth;
  const leftJoin = bumpLeft - 26;
  const rightJoin = bumpRight + 26;
  const bumpTop = 1;

  return [
    `M${radius} ${top}`,
    `H${leftJoin.toFixed(1)}`,
    `C${(bumpLeft - 8).toFixed(1)} ${top} ${bumpLeft.toFixed(1)} ${bumpTop} ${(bumpLeft + 28).toFixed(1)} ${bumpTop}`,
    `H${(bumpRight - 28).toFixed(1)}`,
    `C${bumpRight.toFixed(1)} ${bumpTop} ${(bumpRight + 8).toFixed(1)} ${top} ${rightJoin.toFixed(1)} ${top}`,
    `H${(width - radius).toFixed(1)}`,
    `C${(width - 3.6).toFixed(1)} ${top} ${width.toFixed(1)} ${(top + 3.6).toFixed(1)} ${width.toFixed(1)} ${(top + radius).toFixed(1)}`,
    `V${(bottom - radius).toFixed(1)}`,
    `C${width.toFixed(1)} ${(bottom - 3.6).toFixed(1)} ${(width - 3.6).toFixed(1)} ${bottom.toFixed(1)} ${(width - radius).toFixed(1)} ${bottom.toFixed(1)}`,
    `H${radius}`,
    `C3.6 ${bottom.toFixed(1)} 0 ${(bottom - 3.6).toFixed(1)} 0 ${(bottom - radius).toFixed(1)}`,
    `V${(top + radius).toFixed(1)}`,
    `C0 ${(top + 3.6).toFixed(1)} 3.6 ${top} ${radius} ${top}`,
    'Z',
  ].join(' ');
}

function openExternal(event: ReactMouseEvent<HTMLAnchorElement>, href: string): void {
  if (!href) return;
  const isNative = Boolean((window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());
  if (!isNative) return;
  event.preventDefault();
  window.open(href, '_system', 'noopener,noreferrer');
}

function formatWebsite(value: string): string {
  try {
    return new URL(value).hostname.replace(/^www\./, '');
  } catch {
    return value;
  }
}

function mapHrefForPlace(place: DzPlace): string | null {
  if (place.mapsUri) return place.mapsUri;
  if (!Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.latitude},${place.longitude}`)}`;
}

function mapLabelForPlace(place: DzPlace, fallback: string): string {
  if (place.address.length) return place.address.join('\n');
  if (Number.isFinite(place.latitude) && Number.isFinite(place.longitude)) return `${place.latitude.toFixed(5)}, ${place.longitude.toFixed(5)}`;
  return fallback;
}
