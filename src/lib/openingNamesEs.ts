/** Traducción aproximada de los nombres de apertura más frecuentes al español.
 * Las variantes concretas se mantienen tal cual las nombra el catálogo Lichess. */

const PREFIXES: Array<[string, string]> = [
  ["Queen's Gambit Declined", 'Gambito de Dama Rechazado'],
  ["Queen's Gambit Accepted", 'Gambito de Dama Aceptado'],
  ["King's Indian Defense", 'Defensa India de Rey'],
  ["King's Indian Attack", 'Ataque India de Rey'],
  ["Queen's Indian Defense", 'Defensa India de Dama'],
  ["Nimzo-Indian Defense", 'Defensa Nimzoindia'],
  ["Grünfeld Defense", 'Defensa Grünfeld'],
  ['Semi-Slav Defense', 'Defensa Semieslava'],
  ['Slav Defense', 'Defensa Eslava'],
  ["Queen's Gambit", 'Gambito de Dama'],
  ["King's Gambit", 'Gambito de Rey'],
  ["King's Pawn Game", 'Apertura de Peón de Rey'],
  ["Queen's Pawn Game", 'Apertura de Peón de Dama'],
  ['Four Knights Game', 'Apertura de los Cuatro Caballos'],
  ['Three Knights Opening', 'Apertura de los Tres Caballos'],
  ['Two Knights Defense', 'Defensa de los Dos Caballos'],
  ["Petrov's Defense", 'Defensa Petrov'],
  ['Russian Game', 'Defensa Petrov'],
  ['Philidor Defense', 'Defensa Philidor'],
  ['Sicilian Defense', 'Defensa Siciliana'],
  ['French Defense', 'Defensa Francesa'],
  ['Caro-Kann Defense', 'Defensa Caro-Kann'],
  ['Scandinavian Defense', 'Defensa Escandinava'],
  ['Pirc Defense', 'Defensa Pirc'],
  ['Modern Defense', 'Defensa Moderna'],
  ['Alekhine Defense', 'Defensa Alekhine'],
  ['Dutch Defense', 'Defensa Holandesa'],
  ['Budapest Defense', 'Defensa Budapest'],
  ['Benoni Defense', 'Defensa Benoni'],
  ['Benko Gambit', 'Gambito Benko'],
  ['Englund Gambit', 'Gambito Englund'],
  ['Latvian Gambit', 'Gambito Letón'],
  ['Elephant Gambit', 'Gambito del Elefante'],
  ['Danish Gambit', 'Gambito Danés'],
  ['Evans Gambit', 'Gambito Evans'],
  ['Italian Game', 'Apertura Italiana'],
  ['Ruy Lopez', 'Apertura Española'],
  ['Spanish Game', 'Apertura Española'],
  ['Scotch Game', 'Apertura Escocesa'],
  ['Vienna Game', 'Apertura Vienesa'],
  ['English Opening', 'Apertura Inglesa'],
  ['Réti Opening', 'Apertura Réti'],
  ['Reti Opening', 'Apertura Réti'],
  ['Catalan Opening', 'Apertura Catalana'],
  ['London System', 'Sistema Londres'],
  ['Colle System', 'Sistema Colle'],
  ["Bishop's Opening", 'Apertura del Alfil'],
  ['Center Game', 'Apertura del Centro'],
  ['Ponziani Opening', 'Apertura Ponziani'],
  ['Trompowsky Attack', 'Ataque Trompowsky'],
  ['Torre Attack', 'Ataque Torre'],
  ['Nimzowitsch-Larsen Attack', 'Ataque Nimzo-Larsen'],
  ['Nimzo-Larsen Attack', 'Ataque Nimzo-Larsen'],
  ['Polish Opening', 'Apertura Polaca'],
  ['Sokolsky Opening', 'Apertura Polaca'],
  ['Van Geet Opening', 'Apertura Van Geet'],
  ['Grob Opening', 'Apertura Grob'],
  ['Bird Opening', 'Apertura Bird'],
  ['Mieses Opening', 'Apertura Mieses'],
  ['Dunst Opening', 'Apertura Dunst'],
  ['Zukertort Opening', 'Apertura Zukertort'],
  ['Larsen Opening', 'Apertura Larsen'],
  ['Blackmar-Diemer Gambit', 'Gambito Blackmar-Diemer'],
  ['Smith-Morra Gambit', 'Gambito Smith-Morra'],
  ['Albin Countergambit', 'Contragambito Albin'],
  ['Old Indian Defense', 'Defensa India Antigua'],
  ['Czech Defense', 'Defensa Checa'],
  ['Owen Defense', 'Defensa Owen'],
  ['Nimzowitsch Defense', 'Defensa Nimzowitsch'],
  ['Kangaroo Defense', 'Defensa Canguro'],
  ['Döry Defense', 'Defensa Döry'],
  ['Caro-Kann', 'Caro-Kann'],
];

const VARIATION_TERMS: Array<[RegExp, string]> = [
  [/\bMain line\b/g, 'Línea principal'],
  [/\bClosed\b/g, 'variante cerrada'],
  [/\bOpen\b/g, 'variante abierta'],
  [/\bClassical\b/g, 'variante clásica'],
  [/\bModern\b/g, 'variante moderna'],
  [/\bAdvance Variation\b/g, 'variante del Avance'],
  [/\bExchange Variation\b/g, 'variante del Cambio'],
  [/\bVariation\b/g, 'variante'],
  [/\bDefense\b/g, 'defensa'],
  [/\bAttack\b/g, 'ataque'],
  [/\bGambit\b/g, 'gambito'],
  [/\bAccepted\b/g, 'aceptado'],
  [/\bDeclined\b/g, 'rechazado'],
];

function translateVariation(variation: string): string {
  let out = variation.trim();
  for (const [pattern, replacement] of VARIATION_TERMS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function translateOpeningName(name: string): string {
  const trimmed = name.trim();
  for (const [en, es] of PREFIXES) {
    if (trimmed === en) return es;
    if (trimmed.startsWith(`${en}:`)) {
      const rest = trimmed.slice(en.length + 1).trim();
      return `${es}: ${translateVariation(rest)}`;
    }
  }
  const colon = trimmed.indexOf(':');
  if (colon > 0) {
    return `${trimmed.slice(0, colon)}: ${translateVariation(trimmed.slice(colon + 1))}`;
  }
  return translateVariation(trimmed);
}

export function formatOpeningLabel(eco: string, name: string): string {
  return `${eco} · ${translateOpeningName(name)}`;
}
