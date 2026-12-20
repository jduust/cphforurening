// ════════════════════════════════════════════════════════════
//  common.js  -  Firebase, konstanter, hjælpere, fanebladnavigation
// ════════════════════════════════════════════════════════════

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import { getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager }
  from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { initializeAppCheck, ReCaptchaV3Provider }
  from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app-check.js";


// ── Firebase config ───────────────────────────────────────────
const firebaseConfig = {
  apiKey:            "AIzaSyBOg3mFkYBZbhgW22GxK97z9rh3RCvPiV8",
  authDomain:        "cphforurening.firebaseapp.com",
  projectId:         "cphforurening",
  storageBucket:     "cphforurening.firebasestorage.app",
  messagingSenderId: "661594236126",
  appId:             "1:661594236126:web:28ad7c23471b55f3224e4f"
};

export let db = null;
try {
  const app = initializeApp(firebaseConfig);
  // Lokal cache (IndexedDB): ved gentagne besøg vises de seneste svar med det samme,
  // mens nye hentes i baggrunden. Falder tilbage til almindelig Firestore, hvis browseren
  // ikke understøtter det (fx visse private tilstande).
  try {
    db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  } catch (e) {
    console.warn('[Firebase] Lokal cache ikke tilgængelig – bruger almindelig forbindelse:', e.message);
    db = getFirestore(app);
  }

  // After initializeApp(firebaseConfig):
  initializeAppCheck(app, {
    provider: new ReCaptchaV3Provider('6Lf0OiMtAAAAAAy_ycpWCW7PKDgJPPLXimzCguo6'),
    isTokenAutoRefreshEnabled: true
  });

  console.log('[Firebase] ✅ Firestore initialiseret.');
} catch (e) {
  console.error('[Firebase] ❌ Initialisering fejlede:', e.message);
}


// ── Constants ─────────────────────────────────────────────────
export const AIRPORT = { lat: 55.6180, lng: 12.6560 };

// 0-1.25 km = ansatzone (ingen beboere her - antages at være lufthavnsansatte)
export const EMPLOYEE_BAND = '0-1.25 km';
export const DIST_BANDS    = ['0-1.25 km','1.25-3 km','3-5 km','5-7.5 km','7.5-15 km','15-25 km'];

// Midpunktsafstande (km) bruges i regressionsanalyse
export const BAND_MIDPOINTS = {
  '0-1.25 km':  0.625,
  '1.25-3 km':  2.125,
  '3-5 km':     4.0,
  '5-7.5 km':   6.25,
  '7.5-15 km': 11.25,
  '15-25 km':  20.0,
};

export const DIRS8 = ['N','NØ','Ø','SØ','S','SV','V','NV'];
export const COL   = { stoj:'#2f67ad', luft:'#c0661f', psyko:'#6a4c9c', ansatte:'#287548' };

// t:'sym' = actual health symptom (used in Bradford Hill / dose-response calculations)
// t:'gen' = nuisance / behavioural impact (visualised separately, NOT used in RR/χ²/regression)
export const ALL_SYMS = [
  // ── Støj - symptomer ──────────────────────────────────────────
  {v:'Tinnitus eller vedvarende ringen/brummen i ørerne',                    k:'stoj', t:'sym'},
  {v:'Forhøjet stressniveau eller irritabilitet fra støjbelastning',         k:'stoj', t:'sym'},
  {v:'Hovedpine eller trykfornemmelse i hovedet ved kraftig flystøj',        k:'stoj', t:'sym'},
  {v:'Uro eller angstreaktioner ved kraftige flystøjshændelser',             k:'stoj', t:'sym'},
  // ── Støj - gener (adfærdspåvirkning) ─────────────────────────
  {v:'Besvær med at falde i søvn pga. flystøj',                              k:'stoj', t:'gen'},
  {v:'Tidlig opvågning eller afbrudt søvn pga. flystøj',                     k:'stoj', t:'gen'},
  {v:'Vedvarende træthed som følge af dårlig søvn',                          k:'stoj', t:'gen'},
  {v:'Koncentrationsbesvær i hjemmet (arbejde, lektier, samtale)',           k:'stoj', t:'gen'},
  {v:'Forhindret i at føre samtale indendørs eller udendørs',                k:'stoj', t:'gen'},
  // ── Luft - symptomer ──────────────────────────────────────────
  {v:'Vejrtrækningsbesvær eller åndenød i hjemmet eller haven',              k:'luft', t:'sym'},
  {v:'Vedvarende eller tilbagevendende hoste',                               k:'luft', t:'sym'},
  {v:'Irritation i øjne, næse eller svælg',                                  k:'luft', t:'sym'},
  {v:'Hyppige luftvejsinfektioner (3 eller flere pr. år)',                   k:'luft', t:'sym'},
  {v:'Kvalme eller utilpashed',                                               k:'luft', t:'sym'},
  {v:'Hovedpine',                                                             k:'luft', t:'sym'},
  {v:'Forværring af eksisterende luftvejssygdom',                             k:'luft', t:'sym'},
  // ── Luft - gener (adfærdspåvirkning) ─────────────────────────
  {v:'Lugt af jetbrændstof indendørs',                                       k:'luft', t:'gen'},
  {v:'Forhindret i at ventilere hjemmet pga. lugt eller luftkvalitet',       k:'luft', t:'gen'},
  {v:'Begrænser udendørs ophold pga. luftkvalitet',                          k:'luft', t:'gen'},
  // ── Psyko - symptomer ────────────────────────────────────────
  {v:'Tager sovemedicin, beroligende eller blodtryksmedicin - relateret til generne', k:'psyko', t:'gen'},
  // ── Psyko - gener (adfærdspåvirkning) ────────────────────────
  {v:'Nedsat livskvalitet',                                                   k:'psyko', t:'gen'},
  {v:'Vedvarende bekymring for eget eller families helbred',                  k:'psyko', t:'gen'},
  {v:'Søvnunderskud påvirker evnen til at arbejde eller studere',            k:'psyko', t:'gen'},
  {v:'Følelse af magtesløshed over for myndighedernes passivitet',           k:'psyko', t:'gen'},
  {v:'Seriøst overvejet at flytte pga. generne fra lufthavnen',              k:'psyko', t:'gen'},
];

// ── Helpers ───────────────────────────────────────────────────
export function haversineKm(a, b) {
  const R = 6371, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const x = Math.sin(dLat/2)**2 + Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin(dLng/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1-x));
}
export function bearingDeg(from, to) {
  const r = Math.PI / 180;
  const y = Math.sin((to.lng - from.lng)*r) * Math.cos(to.lat*r);
  const x = Math.cos(from.lat*r)*Math.sin(to.lat*r) - Math.sin(from.lat*r)*Math.cos(to.lat*r)*Math.cos((to.lng-from.lng)*r);
  return ((Math.atan2(y, x) * 180 / Math.PI) + 360) % 360;
}
export function toDir8(deg)  { return DIRS8[Math.round(deg / 45) % 8]; }
export function toBand(km)   {
  if (km < 1.25) return '0-1.25 km';
  if (km < 3)    return '1.25-3 km';
  if (km < 5)    return '3-5 km';
  if (km < 7.5)  return '5-7.5 km';
  if (km < 15)   return '7.5-15 km';
  return '15-25 km';
}
// Pre-computed set of nuisance values - anything NOT in this set is treated as a symptom
const _GEN_VALS = new Set(ALL_SYMS.filter(s => s.t === 'gen').map(s => s.v));

// Unikke angivelser pr. respondent. Nogle svar indeholder samme symptom to gange
// (fx afkrydset OG tilføjet som eget symptom via forslag) – det må kun tælle én gang.
export function uniqueItems(d, cats = ['stoj','luft','psyko']) {
  return [...new Set(cats.flatMap(c => d[c] || []))];
}
// Counts only health symptoms (Bradford Hill / dose-response calculations use this)
// Custom chips (user-typed, not in ALL_SYMS) are treated as symptoms by default
export function symCount(d) {
  return uniqueItems(d).filter(v => !_GEN_VALS.has(v)).length;
}
// Counts only nuisances / behavioural impacts (separate visualisation only)
export function genCount(d) {
  return uniqueItems(d).filter(v => _GEN_VALS.has(v)).length;
}
// Kronisk-spørgsmålet vises kun for ansatte og beboere med ≥2 års bopæl.
// Andele skal derfor beregnes blandt dem, der faktisk fik spørgsmålet.
const _KRON_YEARS = new Set(['2-5 år','2–5 år','5-10 år','5–10 år','Over 10 år']);
export function kronEligible(d) {
  return isEmployee(d) || _KRON_YEARS.has(d.years) || (d.kronisk?.length > 0); // sidste led: ældre svar uden 'years'
}
export function hasKronisk(d) { return d.kronisk?.length > 0 && !d.kronisk.every(v => v === 'Ingen relevante diagnoser at angive'); }
export function isEmployee(d) { return !!(d.is_employee || d.dist_band === EMPLOYEE_BAND); }

// ── Zone geometry helpers ─────────────────────────────────────
export const BAND_RADII = {
  '0-1.25 km':  [0,     1.25],
  '1.25-3 km':  [1.25,  3   ],
  '3-5 km':     [3,     5   ],
  '5-7.5 km':   [5,     7.5 ],
  '7.5-15 km':  [7.5,   15  ],
  '15-25 km':   [15,    25  ],
};

export function destPoint(center, km, bearingDeg) {
  const R = 6371, d = km / R, b = bearingDeg * Math.PI / 180;
  const φ1 = center.lat * Math.PI / 180, λ1 = center.lng * Math.PI / 180;
  const φ2 = Math.asin(Math.sin(φ1)*Math.cos(d) + Math.cos(φ1)*Math.sin(d)*Math.cos(b));
  const λ2 = λ1 + Math.atan2(Math.sin(b)*Math.sin(d)*Math.cos(φ1), Math.cos(d)-Math.sin(φ1)*Math.sin(φ2));
  return [φ2*180/Math.PI, λ2*180/Math.PI];
}

export function sectorLatLngs(center, innerKm, outerKm, dirIndex, steps=24) {
  const s = dirIndex * 45 - 22.5, e = dirIndex * 45 + 22.5;
  const arc = (r, from, to) => {
    const pts = [];
    for (let i = 0; i <= steps; i++) pts.push(destPoint(center, r, from + (to-from)*i/steps));
    return pts;
  };
  return innerKm > 0.1
    ? [...arc(outerKm, s, e), ...arc(innerKm, e, s)]
    : [...arc(outerKm, s, e), [center.lat, center.lng]];
}

export function pointInPolygon(lat, lng, geojson) {
  const ring = geojson?.features?.[0]?.geometry?.coordinates?.[0];
  if (!ring) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1]; // GeoJSON: [lng, lat]
    const xj = ring[j][0], yj = ring[j][1];
    if (((yi > lat) !== (yj > lat)) && (lng < (xj - xi) * (lat - yi) / (yj - yi) + xi))
      inside = !inside;
  }
  return inside;
}

export function addDirOverlay(map, labelKm, lineKm) {
  for (let i = 0; i < 8; i++) {
    /* jshint ignore:start */
    L.polyline([[AIRPORT.lat, AIRPORT.lng], destPoint(AIRPORT, lineKm, i * 45 + 22.5)],
      { color:'#5a6880', weight:.8, dashArray:'3 5', opacity:.45, interactive:false }).addTo(map);
    /* jshint ignore:end */
  }
  DIRS8.forEach((dir, i) => {
    const pos = destPoint(AIRPORT, labelKm, i * 45);
    L.marker(pos, {
      icon: L.divIcon({ html:`<div class="dir-label">${dir}</div>`, className:'', iconSize:[32,20], iconAnchor:[16,10] }),
      interactive: false
    }).addTo(map);
  });
}

// ── Airport polygon clipping (requires Turf.js loaded globally) ───────────
// Returns a GeoJSON Feature (Polygon/MultiPolygon) with the airport area
// subtracted, or null if turf is unavailable / sector fully inside airport.
// Use with L.geoJSON(result, { style:{...} }) instead of L.polygon().

let _airportGJ = null;
export async function loadAirportGeoJSON() {
  if (_airportGJ !== null) return _airportGJ;
  try {
    const r = await fetch('./airport.geojson');
    _airportGJ = await r.json();
  } catch(e) {
    console.warn('[Airport GeoJSON] Load failed:', e.message);
    _airportGJ = false;
  }
  return _airportGJ;
}

// ── Blocked zones (ocean / Sweden / uninhabited) ─────────────
// Format: 'band|dir' – mirrors the key used in results.js zone maps.
// Rule: "X km Y and anything further Y" = all bands from X outward in dir Y are blocked.
export const BLOCKED_ZONES = new Set([
  // SV: ocean south of Køge Bugt from ~7.5 km out
   '15-25 km|SV',
  // S: Køge Bugt / open sea from ~7.5 km out
  '7.5-15 km|S',  '15-25 km|S',
  // SØ: Øresund from 5 km out
  '5-7.5 km|SØ', '7.5-15 km|SØ', '15-25 km|SØ',
  // Ø: Øresund (Sweden) from 1.25 km out
  '1.25-3 km|Ø', '3-5 km|Ø',   '5-7.5 km|Ø',  '7.5-15 km|Ø', '15-25 km|Ø',
  // NØ: Øresund / Sweden from 1.25 km out
  '1.25-3 km|NØ','3-5 km|NØ',  '5-7.5 km|NØ', '7.5-15 km|NØ','15-25 km|NØ',
]);

export function isBlockedZone(band, dir) {
  return BLOCKED_ZONES.has(`${band}|${dir}`);
}

// One-time SVG <defs> injection for diagonal hatch pattern used by blocked zones.
function _ensureHatchPattern() {
  if (document.getElementById('blockedHatch')) return;
  const svgNS = 'http://www.w3.org/2000/svg';
  let host = document.getElementById('_mapPatternsHost');
  if (!host) {
    host = document.createElementNS(svgNS, 'svg');
    host.setAttribute('id', '_mapPatternsHost');
    host.setAttribute('width', '0');
    host.setAttribute('height', '0');
    host.style.position = 'absolute';
    host.style.pointerEvents = 'none';
    document.body.appendChild(host);
  }
  const defs = document.createElementNS(svgNS, 'defs');
  const pat = document.createElementNS(svgNS, 'pattern');
  pat.setAttribute('id', 'blockedHatch');
  pat.setAttribute('width', '7');
  pat.setAttribute('height', '7');
  pat.setAttribute('patternUnits', 'userSpaceOnUse');
  pat.setAttribute('patternTransform', 'rotate(45)');
  const bg = document.createElementNS(svgNS, 'rect');
  bg.setAttribute('width', '7'); bg.setAttribute('height', '7');
  bg.setAttribute('fill', '#8892a0'); bg.setAttribute('fill-opacity', '0.18');
  pat.appendChild(bg);
  const line = document.createElementNS(svgNS, 'line');
  line.setAttribute('x1', '0'); line.setAttribute('y1', '0');
  line.setAttribute('x2', '0'); line.setAttribute('y2', '7');
  line.setAttribute('stroke', '#4a5868');
  line.setAttribute('stroke-width', '2.2');
  line.setAttribute('stroke-opacity', '0.6');
  pat.appendChild(line);
  defs.appendChild(pat);
  host.appendChild(defs);
}

function _applyHatchFill(layer) {
  const apply = l => {
    const p = l && l._path;
    if (!p) return;
    p.setAttribute('fill', 'url(#blockedHatch)');
    p.setAttribute('fill-opacity', '1');
  };
  if (layer.eachLayer) layer.eachLayer(apply); else apply(layer);
}

// Draws diagonal-hatched overlay polygons for all blocked zones.
// Returns a Leaflet LayerGroup so the caller can remove/redraw after clipping data loads.
export function drawBlockedZoneOverlay(map, airportGJ = null) {
  _ensureHatchPattern();
  const group = L.layerGroup().addTo(map);
  BLOCKED_ZONES.forEach(key => {
    const [band, dir] = key.split('|');
    const dirIdx = DIRS8.indexOf(dir);
    if (dirIdx < 0) return;
    const [inner, outer] = BAND_RADII[band] || [0, 3];
    const latLngs = sectorLatLngs(AIRPORT, inner, outer, dirIdx);
    const style = {
      color: '#5a6878', weight: 1, dashArray: '4 4',
      fillColor: '#8892a0', fillOpacity: 0, interactive: false
    };
    const clipped = airportGJ ? clipSector(latLngs, airportGJ) : null;
    const layer = clipped
      ? L.geoJSON(clipped, { style })
      : L.polygon(latLngs, style);
    layer.addTo(group);
    _applyHatchFill(layer);
  });
  return group;
}

// ── Tab navigation ────────────────────────────────────────────
let _refreshResults = null;
export function registerResultsRefresh(fn) { _refreshResults = fn; }

window.showTab = tab => {
  console.log(`[Nav] Skifter til tab: "${tab}"`);
  document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('nav.tabs button').forEach((b, i) =>
    b.classList.toggle('active', ['survey','results','about'][i] === tab)
  );
  document.getElementById('tab-' + tab).classList.add('active');
  if (tab === 'results' && _refreshResults) {
    console.log('[Nav] Kalder refreshResults()');
    _refreshResults();
  }
};

// ── Airport polygon clipping (requires Turf.js loaded globally) ───────────
// Returns a GeoJSON Feature (Polygon/MultiPolygon) with the airport area
// subtracted, or null if turf is unavailable / sector is fully inside airport.
// Consume with L.geoJSON(result, { style:{...} }) instead of L.polygon().
export function clipSector(latLngs, airportGJ) {
  if (!airportGJ || typeof turf === 'undefined') return null;
  try {
    // Leaflet [lat,lng] → GeoJSON/Turf [lng,lat]
    const ring = latLngs.map(([la, lo]) => [lo, la]);
    ring.push(ring[0]); // close ring
    const sector  = turf.polygon([ring]);
    const airport = airportGJ.features?.[0];
    if (!airport) return null;
    return turf.difference(sector, airport); // null when sector ⊆ airport
  } catch(e) {
    console.warn('[clipSector]', e.message);
    return null;
  }
}