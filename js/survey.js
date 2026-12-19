// ════════════════════════════════════════════════════════════
//  survey.js  -  Spørgeskema: kort, formular, chips, indsendelse
// ════════════════════════════════════════════════════════════

import { db, AIRPORT, EMPLOYEE_BAND, haversineKm, bearingDeg, toDir8, toBand,
         destPoint, sectorLatLngs, BAND_RADII, loadAirportGeoJSON, addDirOverlay, DIRS8,
         pointInPolygon, clipSector, isBlockedZone, drawBlockedZoneOverlay } from './common.js';
import { collection, addDoc, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

console.log('[Survey] Modul indlæst.');

// ── Survey map ────────────────────────────────────────────────
const MAX_BOUNDS_KM = 50;
const _dLat = MAX_BOUNDS_KM / 111;
const _dLng = MAX_BOUNDS_KM / (111 * Math.cos(AIRPORT.lat * Math.PI / 180));
const MAP_MAX_BOUNDS = [
  [AIRPORT.lat - _dLat, AIRPORT.lng - _dLng],
  [AIRPORT.lat + _dLat, AIRPORT.lng + _dLng]
];

const sMap = L.map('map-picker', { maxBounds: MAP_MAX_BOUNDS, maxBoundsViscosity: 1.0, minZoom: 9 })
  .setView([AIRPORT.lat, AIRPORT.lng], 11);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  { attribution: '© OpenStreetMap', maxZoom: 17, bounds: MAP_MAX_BOUNDS }).addTo(sMap);
L.circleMarker([AIRPORT.lat, AIRPORT.lng],
  { radius: 9, color: '#ffffff', fillColor: '#0c6b7f', fillOpacity: 1, weight: 3 })
  .bindTooltip('CPH Lufthavn', { permanent: false }).addTo(sMap);
[3,5,7.5,15,25].forEach(km =>
  L.circle([AIRPORT.lat, AIRPORT.lng],
    { radius: km * 1000, color: '#2b8399', weight: 1, fillOpacity: .02, dashArray: '4 5' })
    .addTo(sMap)
);
addDirOverlay(sMap, 13, 26);
let _sBlockedOverlay = drawBlockedZoneOverlay(sMap, null);
let _airportGJData = null;
loadAirportGeoJSON().then(gj => {
  if (!gj) return;
  _airportGJData = gj;
  const airportPane = sMap.createPane('sAirportPane');
  airportPane.style.zIndex = 450;
  L.geoJSON(gj, { style:{ color:'#155a2e', weight:2, fillColor:'#155a2e', fillOpacity:.15 },
    pane:'sAirportPane' }).addTo(sMap);
  if (_sBlockedOverlay) _sBlockedOverlay.remove();
  _sBlockedOverlay = drawBlockedZoneOverlay(sMap, gj);
});

let uMarker, _zoneHL;
sMap.on('click', e => {
  const { lat, lng } = e.latlng;
  const km  = haversineKm(AIRPORT, { lat, lng });
  const fb  = document.getElementById('map-feedback');

  // ── Guard: too far away (> 25 km) ────────────────────────
  if (km > 25) {
    fb.textContent = 'Dette område er for langt fra lufthavnen (> 25 km). Klik tættere på CPH.';
    fb.className = 'error';
    return;
  }

  const dir = toDir8(bearingDeg(AIRPORT, { lat, lng }));
  const isInsideAirport = _airportGJData ? pointInPolygon(lat, lng, _airportGJData) : km < 1.25;
  const band = isInsideAirport ? EMPLOYEE_BAND : (km < 1.25 ? '1.25-3 km' : toBand(km));

  // ── Guard: blocked zone (ocean / Sweden / uninhabited) ───
  if (!isInsideAirport && isBlockedZone(band, dir)) {
    fb.textContent = `Det valgte område (${band} · ${dir}) er ikke gyldigt. Kun beboede områder i Danmark inden for 25 km er gyldige.`;
    fb.className = 'error';
    return;
  }

  const isEmp = band === EMPLOYEE_BAND;
  // Privatliv: vi logger og gemmer KUN område (zone + retning) - aldrig præcise koordinater.
  console.log(`[Survey] Klik registreret som område: ${band}, retning ${dir}`);

  // Kun afstandszone og retning sættes. De præcise koordinater (lat/lng) og den
  // eksakte afstand i km forlader aldrig browseren og gemmes ikke nogen steder.
  document.getElementById('f-dist-band').value = band;
  document.getElementById('f-dir').value       = dir;

  // Employees: only background (age + smoking) + kronisk; residents: everything
  document.getElementById('background-card').style.display  = '';          // always show
  document.getElementById('f-years-row').style.display      = isEmp ? 'none' : '';
  document.getElementById('f-traffic-row').style.display    = isEmp ? 'none' : '';
  document.getElementById('resident-sections').style.display = isEmp ? 'none' : 'block';
  document.getElementById('employee-notice').style.display  = isEmp ? 'block' : 'none';
  document.getElementById('timing-card').style.display      = isEmp ? 'none' : '';
  // Kronisk: always for employees; gated by years for residents
  document.getElementById('kronisk-wrap').style.display     = isEmp ? 'block' : 'none';
  if (!isEmp) {
    const YEARS_FOR_KRONISK = new Set(['2-5 år','5-10 år','Over 10 år']);
    document.getElementById('kronisk-wrap').style.display =
      YEARS_FOR_KRONISK.has(document.getElementById('f-years').value) ? 'block' : 'none';
  }

  if (isEmp) {
    fb.innerHTML = `<strong>Lufthavnsområdet valgt.</strong> Kun kroniske sygdomme og kræft er relevante for denne zone.`;
    fb.className = 'employee-notice';
  } else {
    fb.textContent = `Det valgte område: ${band} · Retning ${dir} (${km.toFixed(1)} km fra lufthavnen)`;
    fb.className = 'ok';
  }

  if (_zoneHL) { _zoneHL.remove(); _zoneHL = null; }
  if (isEmp && _airportGJData) {
    _zoneHL = L.geoJSON(_airportGJData, {
      style:{ color:'#155a2e', weight:3, fillColor:'#155a2e', fillOpacity:.35, dashArray:'5 3' }
    }).addTo(sMap);
  } else {
    const [inner, outer] = BAND_RADII[band];
    const dirIdx = DIRS8.indexOf(dir);
    const latLngs = sectorLatLngs(AIRPORT, inner, outer, dirIdx);
    const clipped = _airportGJData ? clipSector(latLngs, _airportGJData) : null;
    if (clipped) {
      _zoneHL = L.geoJSON(clipped, {
        style:{ color:'#c0392b', weight:2, fillColor:'#c0392b', fillOpacity:.18, dashArray:'5 3' }
      }).addTo(sMap);
    } else {
      _zoneHL = L.polygon(latLngs, {
        color:'#c0392b', weight:2, fillColor:'#c0392b', fillOpacity:.18, dashArray:'5 3'
      }).addTo(sMap);
    }
  }

  if (uMarker) uMarker.remove();
  uMarker = L.circleMarker([lat, lng],
    { radius: 9, color: isEmp?'#155a2e':'#c0392b',
      fillColor: isEmp?'#155a2e':'#c0392b', fillOpacity: .9, weight: 2 })
    .bindTooltip(isEmp ? `Ansatzone · ${dir}` : `${band} · ${dir}`,
      { permanent: true, direction: 'top', offset: [0,-12] })
    .addTo(sMap);
});

// ── "Anden kræft" toggle ──────────────────────────────────────
document.querySelectorAll('input[name=kronisk]').forEach(cb => {
  if (cb.value === 'Anden kræfttype') {
    cb.addEventListener('change', e => {
      document.getElementById('andre-kraeft-wrap').style.display = e.target.checked ? 'block' : 'none';
    });
  }
});


// ── Kronisk-sektion: vis kun ved ≥2 år (beboere); altid for ansatte ──
const YEARS_FOR_KRONISK = new Set(['2-5 år','5-10 år','Over 10 år']);
document.getElementById('f-years')?.addEventListener('change', e => {
  // Only gate if resident (employee flow always shows kronisk-wrap on map click)
  const isEmpNow = document.getElementById('f-dist-band').value === EMPLOYEE_BAND;
  if (isEmpNow) return;
  const wrap = document.getElementById('kronisk-wrap');
  if (wrap) wrap.style.display = YEARS_FOR_KRONISK.has(e.target.value) ? 'block' : 'none';
});

// ── Smoking follow-up: show/hide years field ──────────────────
window.handleSmokingChange = () => {
  const val  = document.getElementById('f-smoking').value;
  const show = val === 'Ja, nuværende ryger' || val === 'Nej, men har røget';
  document.getElementById('smoking-years-wrap').style.display = show ? '' : 'none';
  if (!show) document.getElementById('f-smoking-years').value = '';
};

// ── Duplicate check ───────────────────────────────────────────
if (localStorage.getItem('lh_v3_done')) {
  console.log('[Survey] Allerede besvaret (localStorage).');
  document.getElementById('notice-done').style.display = 'block';
  document.getElementById('form-wrap').style.display   = 'none';
}

// ── Submit ────────────────────────────────────────────────────
window.submitSurvey = async () => {
  if (!document.getElementById('f-dist-band').value) {
    alert('Klik venligst på kortet for at angive din placering'); return;
  }
  const _isEmpSubmit = document.getElementById('f-dist-band').value === EMPLOYEE_BAND;
  if (!_isEmpSubmit && !document.getElementById('f-years').value) {
    alert('Angiv venligst hvor længe du har boet på adressen'); return;
  }
  if (!document.getElementById('f-age').value) {
    document.getElementById('f-age').scrollIntoView({ behavior:'smooth', block:'center' });
    alert('Angiv venligst din aldersgruppe'); return;
  }
  if (!document.getElementById('f-smoking').value) {
    document.getElementById('f-smoking').scrollIntoView({ behavior:'smooth', block:'center' });
    alert('Angiv venligst din rygestatus'); return;
  }
  const _smokingVal = document.getElementById('f-smoking').value;
  if ((_smokingVal === 'Ja, nuværende ryger' || _smokingVal === 'Nej, men har røget') &&
      !document.getElementById('f-smoking-years').value) {
    document.getElementById('f-smoking-years').scrollIntoView({ behavior:'smooth', block:'center' });
    alert('Angiv venligst hvor mange år du har røget samlet'); return;
  }
  if (!_isEmpSubmit && !document.getElementById('f-traffic').value) {
    document.getElementById('f-traffic').scrollIntoView({ behavior:'smooth', block:'center' });
    alert('Angiv venligst om du er udsat for vejtrafikstøj'); return;
  }
  if (!_isEmpSubmit && !document.getElementById('f-onset').value) {
    alert('Angiv venligst hvornår du begyndte at mærke flystøjsgener'); return;
  }
  if (!_isEmpSubmit && !document.getElementById('f-got-worse').value) {
    document.getElementById('f-got-worse').scrollIntoView({ behavior:'smooth', block:'center' });
    alert('Angiv venligst om støjgenerne er forværret over tid'); return;
  }
  if (!_isEmpSubmit && !document.getElementById('f-onset-luft').value) {
    document.getElementById('f-onset-luft').scrollIntoView({ behavior:'smooth', block:'center' });
    alert('Angiv venligst hvornår du begyndte at mærke luft- eller lugtgener'); return;
  }
  if (!_isEmpSubmit && !document.getElementById('f-got-worse-luft').value) {
    document.getElementById('f-got-worse-luft').scrollIntoView({ behavior:'smooth', block:'center' });
    alert('Angiv venligst om luft-/lugtgenerne er forværret over tid'); return;
  }
  if (!_isEmpSubmit && !window._sliderTouched.stoj) {
    document.getElementById('stoj-sev-block')?.scrollIntoView({ behavior:'smooth', block:'center' });
    alert('Angiv venligst din samlede støjgene-vurdering (flyt slideren)'); return;
  }
  if (!_isEmpSubmit && !window._sliderTouched.luft) {
    document.getElementById('luft-sev-block')?.scrollIntoView({ behavior:'smooth', block:'center' });
    alert('Angiv venligst din samlede luftkvalitetsvurdering (flyt slideren)'); return;
  }
  if (!db) { alert('Firebase ikke konfigureret endnu.'); return; }

  const btn = document.getElementById('btn-sub');
  btn.disabled = true; btn.textContent = 'Sender …';

  const dist_band   = document.getElementById('f-dist-band').value;
  const is_employee = dist_band === EMPLOYEE_BAND;

  const stoj    = Array.from(document.querySelectorAll('input[name=stoj]:checked')).map(c=>c.value)
                  .concat(window._chips.stoj);
  const luft    = Array.from(document.querySelectorAll('input[name=luft]:checked')).map(c=>c.value)
                  .concat(window._chips.luft);
  const psyko   = Array.from(document.querySelectorAll('input[name=psyko]:checked')).map(c=>c.value)
                  .concat(window._chips.psyko);
  const kronisk = Array.from(document.querySelectorAll('input[name=kronisk]:checked')).map(c=>c.value)
                  .concat(window._chips.kronisk);

  // Fjern evt. dubletter, så samme symptom aldrig gemmes to gange for én person
  for (const arr of [stoj, luft, psyko, kronisk]) { const u = [...new Set(arr)]; arr.length = 0; arr.push(...u); }

  const cType = document.getElementById('f-cancer-type')?.value.trim();
  if (cType) { const i=kronisk.indexOf('Anden kræfttype - diagnosticeret efter flytning hertil'); if(i>-1) kronisk[i]+= ` (${cType})`; }

  console.log('[Survey] Indsender:', { is_employee, stoj, luft, psyko, kronisk });

  try {
    const ref = await addDoc(collection(db, 'responses'), {
      // Placering gemmes KUN som område: afstandszone + én af 8 retninger.
      // Ingen præcise koordinater eller eksakt km-afstand indsamles (privatliv).
      dist_band,
      dir:            document.getElementById('f-dir').value,
      years:          is_employee ? null : (document.getElementById('f-years').value || null),
      age:            document.getElementById('f-age').value      || null,
      smoking:        document.getElementById('f-smoking').value  || null,
      smoking_years:  document.getElementById('f-smoking-years')?.value || null,
      traffic:        is_employee ? null : (document.getElementById('f-traffic').value || null),
      is_employee,
      stoj, luft, psyko, kronisk,
      stoj_sev:       is_employee ? null : parseInt(document.getElementById('stoj-sev').value),
      luft_sev:       is_employee ? null : parseInt(document.getElementById('luft-sev').value),
      onset:          is_employee ? null : (document.getElementById('f-onset').value || null),
      onset_luft:     is_employee ? null : (document.getElementById('f-onset-luft').value || null),
      got_worse:      is_employee ? null : (document.getElementById('f-got-worse').value   || null),
      got_worse_luft: is_employee ? null : (document.getElementById('f-got-worse-luft').value || null),
      ts:             serverTimestamp()
    });
    console.log('[Survey] ✅ Gemt med ID:', ref.id);
    localStorage.setItem('lh_v3_done', '1');
    document.getElementById('form-wrap').style.display    = 'none';
    document.getElementById('success-wrap').style.display = 'block';
  } catch (e) {
    console.error('[Survey] ❌ Fejl:', e);
    document.getElementById('err-msg').style.display = 'block';
    btn.disabled = false; btn.textContent = 'Send mit svar ›';
  }
};

// ── Custom symptom chips ──────────────────────────────────────
window._chips = { stoj:[], luft:[], psyko:[], kronisk:[], ansatte:[] };

// ── Slider touch tracking ─────────────────────────────────────
window._sliderTouched = { stoj: false, luft: false };
window.markSliderTouched = cat => {
  if (window._sliderTouched[cat]) return;
  window._sliderTouched[cat] = true;
  document.getElementById(`${cat}-sev-block`)?.classList.remove('untouched');
};

window.addCustomSym = cat => {
  const inp = document.getElementById(`custom-${cat}-input`);
  const val = inp.value.trim();
  if (!val || window._chips[cat].includes(val)) { inp.value=''; return; }
  // Findes symptomet allerede som afkrydsningsfelt? Så afkryds det i stedet for at tilføje en dublet.
  const box = [...document.querySelectorAll(`input[name=${cat}]`)].find(c => c.value === val);
  if (box) { box.checked = true; inp.value=''; return; }
  window._chips[cat].push(val);
  inp.value = '';
  renderChips(cat);
};
function renderChips(cat) {
  const el = document.getElementById(`chips-${cat}`);
  if (!el) return;
  el.innerHTML = window._chips[cat].map((v,i) =>
    `<span class="chip">${v}<button title="Fjern" onclick="removeChip('${cat}',${i})">×</button></span>`
  ).join('');
}
window.removeChip = (cat, i) => { window._chips[cat].splice(i,1); renderChips(cat); };
['stoj','luft','psyko','kronisk','ansatte'].forEach(cat => {
  document.getElementById(`custom-${cat}-input`)?.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); window.addCustomSym(cat); }
  });
});