import { getLanguage, type Language } from './i18n';
import type { DzPlace } from './types';

type RawDzFeature = {
  type: 'Feature';
  id?: string | number;
  geometry: { type: 'Point'; coordinates: [number, number] };
  properties: {
    id: string | number;
    name: string;
    country: string | null;
    cityRegion: string | null;
    address: string[];
    website: string | null;
    phone: string | null;
    email: string | null;
    services: string[];
    labels: string[];
    training: string[];
    aircraft: string[];
    temporarilyClosed: boolean;
    mapsUri: string | null;
    search?: { terms?: string[]; text?: string };
    original?: {
      name?: string | null;
      country?: string | null;
      cityRegion?: string | null;
      address?: string[];
      services?: string[];
      labels?: string[];
      training?: string[];
    };
  };
};

type RawDzCollection = {
  type: 'FeatureCollection';
  features: RawDzFeature[];
};

const cache = new Map<Language, Promise<DzPlace[]>>();

export function loadDzPlaces(language: Language = getLanguage()): Promise<DzPlace[]> {
  const cached = cache.get(language);
  if (cached) return cached;
  const promise = fetch(language === 'zh' ? '/data/dropzones.zh-CN.geojson' : '/data/dropzones.geojson')
    .then((response) => {
      if (!response.ok) throw new Error(`Unable to load dropzones: ${response.status}`);
      return response.json() as Promise<RawDzCollection>;
    })
    .then((collection) => collection.features.map(toPlace).sort((a, b) => a.name.localeCompare(b.name)));
  cache.set(language, promise);
  return promise;
}

export function searchDzPlaces(places: DzPlace[], query: string, limit = 40): DzPlace[] {
  const normalized = normalize(query);
  if (!normalized) return places.slice(0, limit);
  const tokens = normalized.split(/\s+/).filter(Boolean);
  return places
    .map((place) => ({ place, score: scorePlace(place, normalized, tokens) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.place.name.localeCompare(b.place.name))
    .slice(0, limit)
    .map((item) => item.place);
}

export function aircraftForDz(places: DzPlace[], dzName: string): string[] {
  const normalized = normalize(dzName);
  if (!normalized) return [];
  const exact = places.find((place) => normalize(place.name) === normalized);
  const candidates = exact ? [exact] : searchDzPlaces(places, dzName, 3);
  return unique(candidates.flatMap((place) => place.aircraft)).slice(0, 12);
}

function toPlace(feature: RawDzFeature): DzPlace {
  const properties = feature.properties;
  const [longitude, latitude] = feature.geometry.coordinates;
  const searchText = normalize(
    [
      properties.search?.text,
      ...(properties.search?.terms ?? []),
      properties.name,
      properties.country,
      properties.cityRegion,
      properties.address.join(' '),
      properties.website,
      properties.phone,
      properties.email,
      properties.services.join(' '),
      properties.labels.join(' '),
      properties.training.join(' '),
      properties.aircraft.join(' '),
      properties.original?.name,
      properties.original?.country,
      properties.original?.cityRegion,
      properties.original?.address?.join(' '),
      properties.original?.services?.join(' '),
      properties.original?.labels?.join(' '),
      properties.original?.training?.join(' '),
    ]
      .filter(Boolean)
      .join(' '),
  );
  return {
    id: String(properties.id ?? feature.id ?? `${longitude},${latitude}`),
    name: properties.name,
    country: properties.country,
    cityRegion: properties.cityRegion,
    address: properties.address ?? [],
    website: properties.website,
    phone: properties.phone,
    email: properties.email,
    services: properties.services ?? [],
    labels: properties.labels ?? [],
    training: properties.training ?? [],
    aircraft: properties.aircraft ?? [],
    temporarilyClosed: Boolean(properties.temporarilyClosed),
    mapsUri: properties.mapsUri,
    longitude,
    latitude,
    searchText,
  };
}

function scorePlace(place: DzPlace, normalized: string, tokens: string[]): number {
  const name = normalize(place.name);
  if (name === normalized) return 100;
  if (name.startsWith(normalized)) return 80;
  if (name.includes(normalized)) return 60;
  if (place.searchText.includes(normalized)) return 35;
  if (tokens.length > 1 && tokens.every((token) => place.searchText.includes(token))) return 25;
  return 0;
}

function normalize(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
}
