import type { ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl';

export type MarkerTheme = {
  id: string;
  fill: string;
  deep: string;
  label: string;
};

export const MARKER_THEMES: MarkerTheme[] = [
  { id: 'dz-pin', fill: '#0f7465', deep: '#083f36', label: '' },
  { id: 'dz-pin-closed', fill: '#9f5b47', deep: '#6f3d31', label: '' },
  { id: 'dz-cluster-small', fill: '#8bc6b9', deep: '#0f7465', label: '12' },
  { id: 'dz-cluster-medium', fill: '#2f927f', deep: '#0b5b4f', label: '84' },
  { id: 'dz-cluster-large', fill: '#0c5b4d', deep: '#083f36', label: '1k' },
];

const MARKER_SIZE = { width: 72, height: 88 };
const SMALL_CLUSTER = MARKER_THEMES[2];
const MEDIUM_CLUSTER = MARKER_THEMES[3];
const LARGE_CLUSTER = MARKER_THEMES[4];
const markerImageCache = new Map<string, Promise<HTMLImageElement>>();

export const CLUSTER_ICON_IMAGE: ExpressionSpecification = [
  'case',
  ['>=', ['get', 'point_count'], 1000],
  'dz-cluster-large-1k-plus',
  ['>', ['get', 'point_count'], 99],
  'dz-cluster-large-99-plus',
  ['>=', ['get', 'point_count'], 25],
  clusterIconMatch('dz-cluster-medium', 25, 99),
  clusterIconMatch('dz-cluster-small', 1, 24),
];

export function installPinImages(map: MapLibreMap): void {
  preloadPinImages();
  forEachMarkerSpec((theme, label, plus, imageId) => addPinImage(map, theme, label, plus, imageId));
}

export function preloadPinImages(): void {
  forEachMarkerSpec((theme, label, plus, imageId) => {
    void loadPinImage(theme, label, plus, imageId);
  });
}

function addPinImage(map: MapLibreMap, theme: MarkerTheme, label = theme.label, plus = false, imageId = theme.id): void {
  if (map.hasImage(imageId)) return;
  void loadPinImage(theme, label, plus, imageId).then((image) => {
    if (!map.hasImage(imageId)) map.addImage(imageId, image, { pixelRatio: 2 });
  });
}

function loadPinImage(theme: MarkerTheme, label = theme.label, plus = false, imageId = theme.id): Promise<HTMLImageElement> {
  const cached = markerImageCache.get(imageId);
  if (cached) return cached;
  const image = new Image(MARKER_SIZE.width, MARKER_SIZE.height);
  image.src = svgDataUrl(renderMarkerSvg(theme, label, plus));
  const promise = image.decode
    ? image.decode().then(() => image).catch(() => waitForImage(image))
    : waitForImage(image);
  markerImageCache.set(imageId, promise);
  return promise;
}

function waitForImage(image: HTMLImageElement): Promise<HTMLImageElement> {
  if (image.complete) return Promise.resolve(image);
  return new Promise((resolve, reject) => {
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Unable to load map marker image.'));
  });
}

function forEachMarkerSpec(callback: (theme: MarkerTheme, label?: string, plus?: boolean, imageId?: string) => void): void {
  for (const theme of MARKER_THEMES) {
    callback(theme, theme.label, false, theme.id);
  }
  for (let value = 1; value <= 24; value += 1) {
    callback(SMALL_CLUSTER, String(value), false, clusterIconId('dz-cluster-small', String(value)));
  }
  for (let value = 25; value <= 99; value += 1) {
    callback(MEDIUM_CLUSTER, String(value), false, clusterIconId('dz-cluster-medium', String(value)));
  }
  callback(LARGE_CLUSTER, '99', true, 'dz-cluster-large-99-plus');
  callback(LARGE_CLUSTER, '1k', true, 'dz-cluster-large-1k-plus');
}

function renderMarkerSvg(theme: MarkerTheme, label?: string, plus = false): string {
  const text = label ? escapeXml(label) : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${MARKER_SIZE.width}" height="${MARKER_SIZE.height}" viewBox="0 0 72 88">
    <defs>
      <linearGradient id="pinBody-${theme.id}" x1="18" y1="8" x2="54" y2="78" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="${theme.fill}"/>
        <stop offset=".62" stop-color="${theme.fill}"/>
        <stop offset="1" stop-color="${theme.deep}"/>
      </linearGradient>
      <filter id="pinShadow-${theme.id}" x="-20%" y="-14%" width="140%" height="142%" color-interpolation-filters="sRGB">
        <feDropShadow dx="0" dy="4" stdDeviation="3.2" flood-color="#071521" flood-opacity=".24"/>
      </filter>
    </defs>
    <path filter="url(#pinShadow-${theme.id})" fill="url(#pinBody-${theme.id})" d="M36 82C31.3 72 12.5 52.8 12.5 33.2 12.5 19.4 23 8 36 8s23.5 11.4 23.5 25.2C59.5 52.8 40.7 72 36 82Z"/>
    <path fill="#ffffff" opacity=".23" d="M25.4 19.4c3.9-3.8 10.9-5.5 15.8-3.8 1.7.6 1.4 3.1-.4 3.2-5.7.2-10 1.7-14.1 4.9-1.9 1.5-3.8-1.5-2.1-3.3.3-.3.6-.6.8-1Z"/>
    ${
      text
        ? `<text x="36" y="44" text-anchor="middle" fill="#ffffff" stroke="#07344c" stroke-width="1.1" stroke-opacity=".26" paint-order="stroke fill" font-family="Inter, Arial, sans-serif" font-size="30" font-weight="900" letter-spacing="0">${text}</text>`
        : ''
    }
    ${plus ? '<text x="36" y="71" text-anchor="middle" fill="#ffffff" stroke="#07344c" stroke-width="1.1" stroke-opacity=".24" paint-order="stroke fill" font-family="Inter, Arial, sans-serif" font-size="30" font-weight="900" letter-spacing="0">+</text>' : ''}
  </svg>`;
}

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function clusterIconMatch(prefix: string, start: number, end: number): ExpressionSpecification {
  const expression: Array<string | number | unknown[]> = ['match', ['get', 'point_count']];
  for (let value = start; value <= end; value += 1) {
    expression.push(value, clusterIconId(prefix, String(value)));
  }
  expression.push(clusterIconId(prefix, String(end)));
  return expression as ExpressionSpecification;
}

function clusterIconId(prefix: string, label: string): string {
  return `${prefix}-${label}`;
}

function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, (char) => {
    switch (char) {
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '&':
        return '&amp;';
      case "'":
        return '&apos;';
      default:
        return '&quot;';
    }
  });
}
