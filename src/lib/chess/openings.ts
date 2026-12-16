/**
 * Libro de aperturas local (dataset Lichess CC0, generado por scripts/build-openings.mjs).
 * Lógica pura, sin DOM: búsqueda por posición (EPD), nombre legible y catálogo para UI.
 */
import openingsData from '../../data/openings.json';

export interface OpeningEntry {
  eco: string;
  name: string;
  pgn: string;
}

/** Entrada de apertura con metadatos opcionales de búsqueda. */
export type OpeningLookup = OpeningEntry & { length?: number };

export interface OpeningSearchResult extends OpeningEntry {
  /** EPD (4 primeros campos FEN) de la posición final de la línea. */
  epd: string;
}

interface OpeningsDataset {
  source: string;
  generatedAt: string;
  count: number;
  byEpd: Record<string, OpeningEntry>;
}

const dataset = openingsData as unknown as OpeningsDataset;

const EPD_KEYS = ['eco', 'name', 'pgn'] as const;

function isValidEntry(value: unknown): value is OpeningEntry {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return EPD_KEYS.every((k) => typeof v[k] === 'string' && (v[k] as string).length > 0);
}

/** Índice exacto EPD → entrada (objetos congelados y sólo con eco/name/pgn). */
const byEpd = new Map<string, OpeningEntry>();
/** Catálogo deduplicado (por EPD) ordenado por nombre, para búsquedas deterministas. */
const catalog: OpeningSearchResult[] = [];

for (const [epd, raw] of Object.entries(dataset.byEpd)) {
  if (!isValidEntry(raw)) continue;
  const entry = Object.freeze<OpeningEntry>({ eco: raw.eco, name: raw.name, pgn: raw.pgn });
  byEpd.set(epd, entry);
  catalog.push({ eco: entry.eco, name: entry.name, pgn: entry.pgn, epd });
}

/** Número de aperturas únicas (posiciones) cargadas en el libro. */
export const OPENINGS_COUNT: number = byEpd.size;

// ---------------------------------------------------------------------------
// Validación / normalización de FEN
// ---------------------------------------------------------------------------

const PLACEMENT_RANK_RE = /^[pnbrqkPNBRQK1-8]+$/;
const CASTLING_RE = /^(?:-|[KQkqA-Ha-h]{1,4})$/;
const EN_PASSANT_RE = /^(?:-|[a-h][36])$/;

function isValidPlacement(placement: string): boolean {
  const ranks = placement.split('/');
  if (ranks.length !== 8) return false;
  for (const rank of ranks) {
    if (!PLACEMENT_RANK_RE.test(rank)) return false;
    let squares = 0;
    for (const ch of rank) {
      if (ch >= '1' && ch <= '8') squares += ch.charCodeAt(0) - 48;
      else squares += 1;
    }
    if (squares !== 8) return false;
  }
  return true;
}

interface NormalizedFen {
  placement: string;
  turn: 'w' | 'b';
  /** FEN canónico con 4 campos (placement, turno, enroque, al paso). */
  epd: string;
  /** Clave secundaria: placement + turno (ignora enroque y al paso). */
  placementTurn: string;
}

/**
 * Acepta FEN de 2 a 6 campos (placement y turno obligatorios; enroque/al paso por defecto '-').
 * Devuelve null si la forma básica no es válida.
 */
function normalizeFen(fen: string): NormalizedFen | null {
  if (typeof fen !== 'string') return null;
  const trimmed = fen.trim();
  if (!trimmed) return null;
  const fields = trimmed.split(/\s+/);
  if (fields.length < 2) return null;

  const placement = fields[0];
  const turn = fields[1];
  const castling = fields.length >= 3 && fields[2] !== '' ? fields[2] : '-';
  const enPassant = fields.length >= 4 && fields[3] !== '' ? fields[3] : '-';

  if (turn !== 'w' && turn !== 'b') return null;
  if (!isValidPlacement(placement)) return null;
  if (!CASTLING_RE.test(castling)) return null;
  if (!EN_PASSANT_RE.test(enPassant)) return null;

  return {
    placement,
    turn,
    epd: `${placement} ${turn} ${castling} ${enPassant}`,
    placementTurn: `${placement} ${turn}`,
  };
}

// ---------------------------------------------------------------------------
// Índice secundario perezoso (placement + turno)
// ---------------------------------------------------------------------------

function countPlies(pgn: string): number {
  const tokens = pgn
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\d+\.(?:\.\.)?/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0 && t !== '1-0' && t !== '0-1' && t !== '1/2-1/2' && t !== '*');
  return tokens.length;
}

/** true si `a` es más específica que `b` (más jugadas, PGN más largo, nombre A-Z, eco A-Z). */
function isMoreSpecific(a: OpeningEntry, b: OpeningEntry): boolean {
  const pa = countPlies(a.pgn);
  const pb = countPlies(b.pgn);
  if (pa !== pb) return pa > pb;
  if (a.pgn.length !== b.pgn.length) return a.pgn.length > b.pgn.length;
  if (a.name !== b.name) return a.name < b.name;
  return a.eco < b.eco;
}

let placementTurnIndex: Map<string, OpeningEntry> | null = null;

function getPlacementTurnIndex(): Map<string, OpeningEntry> {
  if (placementTurnIndex) return placementTurnIndex;
  const map = new Map<string, OpeningEntry>();
  for (const [epd, entry] of byEpd) {
    const fields = epd.split(' ');
    if (fields.length < 2) continue;
    const key = `${fields[0]} ${fields[1]}`;
    const current = map.get(key);
    if (!current || isMoreSpecific(entry, current)) map.set(key, entry);
  }
  placementTurnIndex = map;
  return map;
}

// ---------------------------------------------------------------------------
// API pública
// ---------------------------------------------------------------------------

/**
 * Busca la apertura correspondiente a un FEN.
 * 1) Coincidencia exacta de EPD (placement, turno, enroque, al paso).
 * 2) Respaldo ignorando enroque y al paso (placement + turno), útil con FEN reconocidos por imagen.
 * Devuelve null si el FEN no es válido o la posición no está en el libro.
 */
export function lookupOpening(fen: string): OpeningEntry | null {
  const normalized = normalizeFen(fen);
  if (!normalized) return null;

  const exact = byEpd.get(normalized.epd);
  if (exact) return exact;

  // Variante exacta con "al paso" neutro por si el FEN trae una casilla distinta a la del libro.
  if (!normalized.epd.endsWith(' -')) {
    const noEp = byEpd.get(`${normalized.epd.slice(0, -2)}-`);
    if (noEp) return noEp;
  }

  return getPlacementTurnIndex().get(normalized.placementTurn) ?? null;
}

/** Devuelve "{eco} · {name}" para el FEN dado, o null si no hay apertura conocida. */
export function getOpeningName(fen: string): string | null {
  const entry = lookupOpening(fen);
  return entry ? `${entry.eco} · ${entry.name}` : null;
}

/** Alias corto de getOpeningName. */
export const openingName = getOpeningName;

// ---------------------------------------------------------------------------
// Búsqueda en el catálogo
// ---------------------------------------------------------------------------

const EXTRA_FOLD: Record<string, string> = {
  ø: 'o',
  Ø: 'o',
  æ: 'ae',
  Æ: 'ae',
  œ: 'oe',
  Œ: 'oe',
  ß: 'ss',
  ł: 'l',
  Ł: 'l',
  đ: 'd',
  Đ: 'd',
};

/** Minúsculas, sin acentos ni ligaduras (para búsqueda insensible a acentos). */
function foldText(value: string): string {
  return value
    .replace(/[øØæÆœŒßłŁđĐ]/g, (ch) => EXTRA_FOLD[ch] ?? ch)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

interface SearchRecord {
  entry: OpeningSearchResult;
  nameKey: string;
  haystack: string;
}

/** Catálogo ordenado por nombre ascendente (comparación por puntos de código: determinista). */
const searchRecords: SearchRecord[] = catalog
  .slice()
  .sort((a, b) => {
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    if (a.eco !== b.eco) return a.eco < b.eco ? -1 : 1;
    if (a.epd !== b.epd) return a.epd < b.epd ? -1 : 1;
    return 0;
  })
  .map((entry) => {
    const nameKey = foldText(entry.name);
    const haystack = `${nameKey}\n${foldText(entry.eco)}\n${foldText(entry.pgn)}`;
    return { entry, nameKey, haystack };
  });

/**
 * Busca aperturas por subcadena (sin distinguir mayúsculas ni acentos) en nombre, ECO y PGN.
 * Varios términos separados por espacios deben aparecer todos. Consulta vacía → [].
 * Orden determinista por nombre ascendente; `limit` se limita a 1..50 (por defecto 20).
 */
export function searchOpenings(query: string, limit = 20): OpeningSearchResult[] {
  if (typeof query !== 'string') return [];
  const folded = foldText(query).trim();
  if (!folded) return [];

  const max = Number.isFinite(limit) ? Math.min(50, Math.max(1, Math.trunc(limit))) : 20;
  const tokens = folded.split(/\s+/).filter(Boolean);
  const results: OpeningSearchResult[] = [];

  for (const record of searchRecords) {
    if (tokens.every((token) => record.haystack.includes(token))) {
      const { eco, name, pgn, epd } = record.entry;
      results.push({ eco, name, pgn, epd });
      if (results.length >= max) break;
    }
  }

  return results;
}
