// ════════════════════════════════════════════════════════════
//  results.js  -  Live-listener, kort, grafer, statistisk analyse
// ════════════════════════════════════════════════════════════

import { db, AIRPORT, DIST_BANDS, BAND_MIDPOINTS, DIRS8, COL,
         ALL_SYMS, symCount, genCount, hasKronisk, isEmployee, uniqueItems, kronEligible,
         EMPLOYEE_BAND, registerResultsRefresh,
         destPoint, sectorLatLngs, BAND_RADII, loadAirportGeoJSON, addDirOverlay, clipSector,
         isBlockedZone, drawBlockedZoneOverlay }
  from './common.js';
import { collection, onSnapshot, query }
  from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

console.log('[Results] Modul indlæst.');

// Ordered from most to least alarming - controls chart sort and colors
const KRONISK_ITEMS = [
  // ── Kræft ───────────────────────────────────────────────────
  {s:'Lungekræft',                     full:'Lungekræft - diagnosticeret efter flytning hertil',                                  grp:'Kræft',      col:'#5c0a0a'},
  {s:'Blærekræft',                     full:'Blærekræft - diagnosticeret efter flytning hertil',                                  grp:'Kræft',      col:'#5c0a0a'},
  {s:'Brystkræft',                     full:'Brystkræft - diagnosticeret efter flytning hertil',                                  grp:'Kræft',      col:'#5c0a0a'},
  {s:'Anden kræfttype',                full:'Anden kræfttype - diagnosticeret efter flytning hertil', prefix:true,                grp:'Kræft',      col:'#5c0a0a'},
  // ── Hjerte-kar ──────────────────────────────────────────────
  {s:'Slagtilfælde',                   full:'Slagtilfælde - diagnosticeret efter flytning hertil',                                grp:'Hjerte-kar', col:'#922020'},
  {s:'Iskæmisk hjertesygdom / infarkt',full:'Iskæmisk hjertesygdom eller hjerteinfarkt - diagnosticeret efter flytning hertil',  grp:'Hjerte-kar', col:'#922020'},
  {s:'Hjertearytmi',                   full:'Hjertearytmi - nyopstået efter flytning hertil',                                    grp:'Hjerte-kar', col:'#922020'},
  {s:'Hypertension (nyopstået)',       full:'Hypertension (forhøjet blodtryk) - nyopstået efter flytning hertil',               grp:'Hjerte-kar', col:'#922020'},
  // ── Luftveje ────────────────────────────────────────────────
  {s:'KOL / kronisk bronkitis',        full:'KOL eller kronisk bronkitis - nyopstået efter flytning hertil',                     grp:'Luftveje',   col:'#2a4f8c'},
  {s:'Astma - barn (nyopstået)',       full:'Astma hos hjemmeboende barn - nyopstået efter flytning hertil',                    grp:'Luftveje',   col:'#2a4f8c'},
  {s:'Astma (nyopstået)',              full:'Astma - nyopstået efter flytning til adressen',                                     grp:'Luftveje',   col:'#2a4f8c'},
  {s:'Astma (tydeligt forværret)',     full:'Astma - eksisterede, men tydeligt forværret efter flytning hertil',                 grp:'Luftveje',   col:'#2a4f8c'},
  // ── Øvrige ──────────────────────────────────────────────────
  {s:'Diabetes type 2 (nyopstået)',    full:'Diabetes type 2 - nyopstået efter flytning hertil',                                 grp:'Øvrige',     col:'#5a6880'},
];

let _latestDocs = null;
let _rAirportGJ = null; // cached airport GeoJSON for polygon clipping

// ── Bopælsvarighed grupperet til 4 kategorier (bruges i varighed×afstand-grafen) ──
// Længere bopæl = større kumuleret eksponering. Både hyphen- og en-dash-varianter
// håndteres, så ældre testdata også matcher.
const YEAR_GROUPS = [
  { key:'< 2 år',  match:new Set(['Under 1 år','1-2 år','1–2 år']) },
  { key:'2–5 år',  match:new Set(['2-5 år','2–5 år']) },
  { key:'5–10 år', match:new Set(['5-10 år','5–10 år']) },
  { key:'> 10 år', match:new Set(['Over 10 år']) },
];
function yearGroup(d) {
  const y = d.years || '';
  for (const g of YEAR_GROUPS) if (g.match.has(y)) return g.key;
  return null;
}

// ── Chart theme (light / dark mode aware) ────────────────────
const dark = window.matchMedia('(prefers-color-scheme:dark)').matches;
const CT = {
  grid:    dark ? 'rgba(255,255,255,.07)' : 'rgba(19,37,44,.07)',
  tick:    dark ? '#9aacb3'               : '#56686f',
  text:    dark ? '#e4edf0'               : '#13252c',
  legend:  dark ? '#9aacb3'               : '#56686f',
  // Kronisk group colors: vivid in dark, deep in light
  kCol: dark ? { 'Kræft':'#f19a92','Hjerte-kar':'#e0796f','Luftveje':'#7fa9e3','Øvrige':'#9fb0b8' }
             : { 'Kræft':'#7a1f1b','Hjerte-kar':'#b0332e','Luftveje':'#2f67ad','Øvrige':'#5f7078' },
  // primærfarve (petrol) og kategorifarver til graferne – lysere i dark mode
  pri:  dark ? '#5fbfd4' : '#0c6b7f',
  priA: a => dark ? `rgba(95,191,212,${a})` : `rgba(12,107,127,${a})`,
  risk: a => dark ? `rgba(236,128,118,${a})` : `rgba(176,51,46,${a})`,
  cat:  dark ? { stoj:'#7fa9e3', luft:'#e99a5f', psyko:'#b39ae3' } : COL,
  pointBorder: dark ? '#121d21' : '#ffffff',
};
if (window.Chart) { Chart.defaults.font.family = "'Inter', system-ui, sans-serif"; Chart.defaults.color = CT.tick; }

// ── Results map ───────────────────────────────────────────────
let rMap = null;
let _rBlockedOverlay = null;
function initResultsMap() {
  console.log('[Results] Initialiserer resultatkort…');
  const MAX_BOUNDS_KM = 50;
  const _dLat = MAX_BOUNDS_KM / 111;
  const _dLng = MAX_BOUNDS_KM / (111 * Math.cos(AIRPORT.lat * Math.PI / 180));
  const bounds = [
    [AIRPORT.lat - _dLat, AIRPORT.lng - _dLng],
    [AIRPORT.lat + _dLat, AIRPORT.lng + _dLng]
  ];
  rMap = L.map('map-results', { maxBounds: bounds, maxBoundsViscosity: 1.0, minZoom: 9 })
    .setView([AIRPORT.lat, AIRPORT.lng], 10);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    { attribution:'© OpenStreetMap', maxZoom:17, bounds }).addTo(rMap);
  L.circleMarker([AIRPORT.lat, AIRPORT.lng],
    { radius:10, color:'#ffffff', fillColor:'#0c6b7f', fillOpacity:1, weight:3 })
    .bindTooltip('CPH Lufthavn', { permanent:true, direction:'top', offset:[0,-14] })
    .addTo(rMap);
  [3,5,7.5,15,25].forEach(km =>
    L.circle([AIRPORT.lat, AIRPORT.lng],
      { radius:km*1000, color:'#2b8399', weight:1.3, fillOpacity:.02, dashArray:'4 6' })
      .addTo(rMap)
  );
  addDirOverlay(rMap, 26, 26.5);
  // Draw blocked zones immediately (no clipping yet)
  _rBlockedOverlay = drawBlockedZoneOverlay(rMap, null);
  const airportPane = rMap.createPane('rAirportPane');
  airportPane.style.zIndex = 450;
  loadAirportGeoJSON().then(gj => {
    if (!gj) return;
    _rAirportGJ = gj;
    L.geoJSON(gj, { style:{ color:'#155a2e', weight:2, fillColor:'#155a2e', fillOpacity:.2 },
      pane:'rAirportPane' }).addTo(rMap);
    // Redraw blocked overlay with proper clipping
    if (_rBlockedOverlay) _rBlockedOverlay.remove();
    _rBlockedOverlay = drawBlockedZoneOverlay(rMap, gj);
    // Re-draw zones now that clipping data is available
    if (_latestDocs !== null) updateResultsMap(_latestDocs);
  });
}

function updateResultsMap(docs) {
  if (!rMap) { console.warn('[Results] Kort ikke initialiseret endnu.'); return; }
  if (window._rMarkers) window._rMarkers.forEach(m => m.remove());
  window._rMarkers = [];

  const RES_BANDS = DIST_BANDS.filter(b => b !== EMPLOYEE_BAND);
  const zones = {};
  docs.forEach(d => {
    if (!d.dist_band || !d.dir || !RES_BANDS.includes(d.dist_band)) return;
    const k = `${d.dist_band}|${d.dir}`;
    if (!zones[k]) zones[k] = { band:d.dist_band, dir:d.dir, syms:[], n:0 };
    zones[k].syms.push(symCount(d));
    zones[k].n++;
  });

  Object.values(zones).forEach(z => {
    const avg    = z.syms.reduce((a,b)=>a+b,0) / z.n;
    const t      = Math.min(avg / 10, 1);
    const col    = `rgb(${Math.round(46+t*144)},${Math.round(139-t*87)},${Math.round(154-t*108)})`; // petrol → rød
    const dirIdx = DIRS8.indexOf(z.dir);
    if (dirIdx < 0) return;
    const [inner, outer] = BAND_RADII[z.band] || [0, 3];
    const pct  = Math.round(z.syms.filter(s=>s>0).length / z.n * 100);
    const latLngs = sectorLatLngs(AIRPORT, inner, outer, dirIdx);
    const clipped = _rAirportGJ ? clipSector(latLngs, _rAirportGJ) : null;
    const popup =
      `<b>${z.band}</b> &nbsp;·&nbsp; retning <b>${z.dir}</b><br>` +
      `${z.n} svar &nbsp;·&nbsp; gns. <b>${avg.toFixed(1)}</b> symptomer<br>` +
      `${pct}% med mindst ét symptom`;
    const m = clipped
      ? L.geoJSON(clipped, { style:{ color:'white', weight:1, fillColor:col, fillOpacity:.68 } })
          .bindPopup(popup).addTo(rMap)
      : L.polygon(latLngs, { color:'white', weight:1, fillColor:col, fillOpacity:.68 })
          .bindPopup(popup).addTo(rMap);
    window._rMarkers.push(m);
  });

  console.log(`[Results] Kort opdateret: ${Object.keys(zones).length} zoner.`);
}

// ── Charts ────────────────────────────────────────────────────
const ch  = {};
const del = id => { if (ch[id]) { ch[id].destroy(); delete ch[id]; } };

function updateAll(docs) {
  // Split residents vs employees
  const resDocs = docs.filter(d => !isEmployee(d));
  const empDocs = docs.filter(d =>  isEmployee(d));
  const n = resDocs.length, nEmp = empDocs.length;
  console.log(`[Results] updateAll(): ${n} beboere, ${nEmp} ansatte.`);

  // ── Summary stats (residents only) ───────────────────────
  const sc = resDocs.map(symCount);
  document.getElementById('st-total').textContent   = n;
  document.getElementById('st-sym').textContent     = n ? (sc.reduce((a,b)=>a+b,0)/n).toFixed(1) : '-';
  document.getElementById('st-pct').textContent     = n ? Math.round(resDocs.filter(d=>symCount(d)>0).length/n*100)+'%' : '-';
  const kronRes = resDocs.filter(kronEligible); // kun dem der fik kronisk-spørgsmålet (≥2 års bopæl)
  document.getElementById('st-kronisk').textContent = kronRes.length ? Math.round(kronRes.filter(hasKronisk).length/kronRes.length*100)+'%' : '-';
  document.getElementById('st-emp').textContent     = nEmp;

  updateResultsMap(docs);

  // ── Per-band (residents only) ─────────────────────────────
  const B = {};
  const RES_BANDS = DIST_BANDS.filter(b => b !== EMPLOYEE_BAND);
  RES_BANDS.forEach(b => B[b] = { n:0, sum:0, ss:[], ls:[], kn:0, kN:0 });
  resDocs.forEach(d => {
    const b = d.dist_band; if (!b || !B[b]) return;
    B[b].n++; B[b].sum += symCount(d);
    if (d.stoj_sev != null) B[b].ss.push(d.stoj_sev);
    if (d.luft_sev != null) B[b].ls.push(d.luft_sev);
    if (kronEligible(d)) { B[b].kN++; if (hasKronisk(d)) B[b].kn++; } // nævner = dem der fik spørgsmålet
  });
  const AB      = RES_BANDS.filter(b => B[b].n > 0);
  const avg     = b => B[b].n ? +(B[b].sum/B[b].n).toFixed(2) : 0;
  const avgArr  = arr => arr.length ? +(arr.reduce((x,y)=>x+y,0)/arr.length).toFixed(2) : null;
  const distCols = AB.map((_,i) => {
    const t = i / Math.max(AB.length-1,1);
    return dark
      ? CT.priA((0.95 - t*0.55).toFixed(2))
      : CT.priA((1 - t*0.62).toFixed(2));
  });
  console.log('[Results] Beboerbånd:', AB.map(b=>`${b}(n=${B[b].n})`).join(', '));

  // ── Datadæknings-note: gør skævheden i afstandsfordelingen tydelig ──
  const covEl = document.getElementById('coverage-note');
  if (covEl) {
    const near5 = (B['1.25-3 km']?.n||0) + (B['3-5 km']?.n||0);
    const far75 = (B['7.5-15 km']?.n||0) + (B['15-25 km']?.n||0);
    if (n > 0) {
      const pctNear = Math.round(near5 / n * 100);
      const thin = far75 < 15;
      covEl.innerHTML = `<div class="notice ${thin?'notice-warn':'notice-success'}" style="margin:0 0 1rem;line-height:1.65">
        <strong>Om datagrundlaget:</strong> ${n} beboersvar er indsamlet indtil nu. ${near5} (${pctNear} %) bor i nærområdet (1,25–5 km), mens kun <strong>${far75}</strong> bor længere væk end 7,5 km.
        ${thin
          ? `De direkte sammenligninger mellem nær- og fjernzonen (afsnit 3, 4 og 6) hviler derfor på få svar langt fra lufthavnen og har brede konfidensintervaller. Den logistiske regression (afsnit 2) bruger alle svar og afstanden som et tal, og er derfor mindre følsom over for den skæve fordeling.`
          : `Fordelingen giver nu et rimeligt grundlag for nær–fjern-sammenligningerne.`}
        <em>Del gerne linket bredt - især med beboere længere fra lufthavnen - så de yderste zoner bliver bedre dækket.</em>
      </div>`;
    } else covEl.innerHTML = '';
  }

  // Distance gradient chart
  del('dist');
  ch['dist'] = new Chart(document.getElementById('c-dist'), {
    type:'bar',
    data:{ labels: AB.map(b=>b+(B[b].n?` (n=${B[b].n})`:'')),
           datasets:[{ data:AB.map(avg), backgroundColor:distCols, borderRadius:4 }] },
    options:{ responsive:true, maintainAspectRatio:false,
      plugins:{ legend:{display:false}, tooltip:{callbacks:{label:c=>` ${c.raw} symptomer i gns.`}} },
      scales:{ y:{ beginAtZero:true, title:{display:true,text:'Gns. antal symptomer',font:{size:11},color:CT.tick},
                   ticks:{color:CT.tick}, grid:{color:CT.grid} },
               x:{ grid:{display:false}, ticks:{color:CT.tick} } } }
  });

  // Radar chart - retning, KUN nærzonen (1,25-5 km).
  // Begrænset bevidst til nærzonen: i de fjerne bånd mod Ø/NØ/SØ er der hav/Sverige
  // og meget få respondenter, hvilket ellers ville give vildledende retningsudsving.
  const RADAR_BANDS = new Set(['1.25-3 km','3-5 km']);
  const DR = {}; DIRS8.forEach(d=>DR[d]={s:0,n:0});
  resDocs.forEach(d=>{ if(d.dir&&DR[d.dir]&&RADAR_BANDS.has(d.dist_band)){DR[d.dir].s+=symCount(d);DR[d.dir].n++;} });
  del('radar');
  ch['radar'] = new Chart(document.getElementById('c-radar'), {
    type:'radar',
    data:{ labels:DIRS8,
      datasets:[{ label:'Gns. symptomer', data:DIRS8.map(d=>DR[d].n?+(DR[d].s/DR[d].n).toFixed(2):0),
        backgroundColor: CT.priA(dark ? .22 : .14),
        borderColor: CT.pri,
        pointBackgroundColor: CT.pri,
        pointRadius:4 }] },
    options:{ responsive:true, maintainAspectRatio:false,
      plugins:{ legend:{display:false},
        tooltip:{ callbacks:{ label:c=>{ const d=DIRS8[c.dataIndex];
          return DR[d].n ? ` Gns. ${c.raw} symptomer  ·  n=${DR[d].n}` : ' Ingen svar i nærzonen'; } } } },
      scales:{ r:{ beginAtZero:true,
        grid:{ color: CT.grid },
        angleLines:{ color: CT.grid },
        ticks:{ font:{size:9}, stepSize:1, precision:0, color:CT.tick, backdropColor:'transparent' },
        pointLabels:{ font:{size:11}, color:CT.tick } } } }
  });

  // Severity chart
  del('sev');
  ch['sev'] = new Chart(document.getElementById('c-sev'), {
    type:'line',
    data:{ labels:AB, datasets:[
      { label:'Støj', data:AB.map(b=>avgArr(B[b].ss)), borderColor:CT.cat.stoj,
        backgroundColor:'rgba(47,103,173,.08)', tension:.35, fill:true,
        pointRadius:5, pointBackgroundColor:CT.cat.stoj, pointBorderColor: CT.pointBorder, pointBorderWidth:2, spanGaps:true },
      { label:'Luft', data:AB.map(b=>avgArr(B[b].ls)), borderColor:CT.cat.luft,
        backgroundColor:'rgba(192,102,31,.07)', tension:.35, fill:true,
        pointRadius:5, pointBackgroundColor:CT.cat.luft, pointBorderColor: CT.pointBorder, pointBorderWidth:2, spanGaps:true }
    ] },
    options:{ responsive:true, maintainAspectRatio:false,
      plugins:{ legend:{position:'bottom',labels:{font:{size:10},boxWidth:10,padding:8,color:CT.legend}} },
      scales:{ y:{ min:0, max:10, ticks:{stepSize:2,color:CT.tick},
                   title:{display:true,text:'Gns. alvorlighed (0–10)',font:{size:10},color:CT.tick}, grid:{color:CT.grid} },
               x:{ grid:{display:false}, ticks:{font:{size:9},color:CT.tick} } } }
  });

  // ── Symptomer vs. bopælsvarighed × afstand ────────────────
  // Krydstabel: for hver (zone, varighedsgruppe) beregnes gns. antal kliniske symptomer.
  const YD = {}; // `${band}||${grp}` -> {sum, n}
  resDocs.forEach(d => {
    const b = d.dist_band, g = yearGroup(d);
    if (!b || !g || !B[b]) return;
    const k = `${b}||${g}`;
    (YD[k] ??= { sum:0, n:0 });
    YD[k].sum += symCount(d);
    YD[k].n++;
  });
  const ydCell = (b, g) => { const o = YD[`${b}||${g}`]; return o && o.n ? { avg:o.sum/o.n, n:o.n } : { avg:null, n:0 }; };
  const ydCols = dark
    ? ['#2c5f6b','#3f8a9b','#5fbfd4','#a6e1ed']   // mørk: flere år = lysere/mere markant
    : ['#b9dde5','#6fb3c3','#1f8aa1','#0a4e5e'];   // lys: flere år = mørkere
  del('years-dist');
  const ydEl = document.getElementById('c-years-dist');
  if (ydEl) {
    ch['years-dist'] = new Chart(ydEl, {
      type:'bar',
      data:{ labels: AB,
        datasets: YEAR_GROUPS.map((g, gi) => ({
          label: g.key,
          data: AB.map(b => { const c = ydCell(b, g.key); return c.avg !== null ? +c.avg.toFixed(2) : null; }),
          backgroundColor: ydCols[gi], borderRadius:3,
        })) },
      options:{ responsive:true, maintainAspectRatio:false,
        plugins:{
          legend:{ position:'bottom', labels:{ font:{size:10}, boxWidth:11, padding:8, color:CT.legend } },
          tooltip:{ callbacks:{ label:c => {
            const b = AB[c.dataIndex], g = YEAR_GROUPS[c.datasetIndex].key, o = ydCell(b, g);
            return o.n ? ` Boet ${g}: ${o.avg.toFixed(1)} symptomer i gns. (n=${o.n})` : ` Boet ${g}: ingen svar`;
          } } }
        },
        scales:{
          y:{ beginAtZero:true, title:{ display:true, text:'Gns. antal symptomer', font:{size:11}, color:CT.tick },
              ticks:{ color:CT.tick }, grid:{ color:CT.grid } },
          x:{ grid:{ display:false }, ticks:{ color:CT.tick } }
        } }
    });
  }
  // Transparenstabel: gns. (n) pr. celle
  const ydTbl = document.getElementById('years-dist-tbl');
  if (ydTbl) {
    ydTbl.innerHTML = AB.length
      ? `<table class="dose-table"><thead><tr><th>Bopælsvarighed \\ zone</th>${AB.map(b=>`<th>${b}</th>`).join('')}</tr></thead><tbody>
          ${YEAR_GROUPS.map(g=>`<tr><td class="dzone">${g.key}</td>${AB.map(b=>{
            const o=ydCell(b,g.key);
            return `<td class="drate">${o.n?`${o.avg.toFixed(1)} <small style="color:var(--muted)">(n=${o.n})</small>`:'-'}</td>`;
          }).join('')}</tr>`).join('')}
        </tbody></table>
        <div class="formula-num">Hver celle = (sum af kliniske symptomer i cellen) / (antal respondenter i cellen). "-" = ingen svar i cellen endnu.</div>`
      : '<div class="notice notice-warn">Endnu ingen beboersvar med angivet bopælsvarighed.</div>';
  }

  // Kronisk chart
  del('kronisk');
  ch['kronisk'] = new Chart(document.getElementById('c-kronisk'), {
    type:'bar',
    data:{ labels:AB.map(b=>b+` (n=${B[b].kN})`),
           datasets:[{ label:'% med kronisk sygdom/kræft',
             data:AB.map(b=>B[b].kN?+(B[b].kn/B[b].kN*100).toFixed(1):0),
             backgroundColor: CT.risk(dark ? .8 : .78), borderRadius:5 }] },
    options:{ responsive:true, maintainAspectRatio:false,
      plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>` ${c.raw}%`}}},
      scales:{ y:{max:100,title:{display:true,text:'% af respondenter',font:{size:11},color:CT.tick},
                  ticks:{callback:v=>v+'%',color:CT.tick},grid:{color:CT.grid}},
               x:{grid:{display:false},ticks:{color:CT.tick}} } }
  });

  // Symptom frequency (residents only - symptom-type items only)
  const SC = {}; ALL_SYMS.filter(s=>s.t==='sym').forEach(s=>SC[s.v]=0);
  resDocs.forEach(d=>uniqueItems(d).forEach(v=>{if(v in SC)SC[v]++;})); // én gang pr. respondent
  const sorted = ALL_SYMS.filter(s=>s.t==='sym').map(s=>({...s, pct:n?Math.round(SC[s.v]/n*100):0})).sort((a,b)=>b.pct-a.pct);
  del('sym');
  ch['sym'] = new Chart(document.getElementById('c-sym'), {
    type:'bar',
    data:{ labels:sorted.map(s=>s.v),
           datasets:[{ data:sorted.map(s=>s.pct), backgroundColor:sorted.map(s=>CT.cat[s.k]), borderRadius:4 }] },
    options:{ indexAxis:'y', responsive:true, maintainAspectRatio:false,
      plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>` ${c.raw}%  (${Math.round(c.raw*n/100)} ud af ${n})`}}},
      scales:{ x:{max:100,ticks:{callback:v=>v+'%',color:CT.tick},grid:{color:CT.grid},
                  title:{display:true,text:'% af respondenter',font:{size:11},color:CT.tick}},
               y:{grid:{display:false},ticks:{font:{size:10},color:CT.tick,
                  callback(v){const l=this.getLabelForValue(v);return l.length>44?l.slice(0,41)+'…':l;}}} } }
  });

  // Nuisance / behavioural-impact frequency (residents only)
  const GC = {}; ALL_SYMS.filter(s=>s.t==='gen').forEach(s=>GC[s.v]=0);
  resDocs.forEach(d=>uniqueItems(d).forEach(v=>{if(v in GC)GC[v]++;})); // én gang pr. respondent
  const sortedGen = ALL_SYMS.filter(s=>s.t==='gen').map(s=>({...s,pct:n?Math.round(GC[s.v]/n*100):0})).sort((a,b)=>b.pct-a.pct);
  del('gen');
  const genEl = document.getElementById('c-gen');
  if (genEl) {
    ch['gen'] = new Chart(genEl, {
      type:'bar',
      data:{ labels:sortedGen.map(s=>s.v),
             datasets:[{ data:sortedGen.map(s=>s.pct), backgroundColor:sortedGen.map(s=>CT.cat[s.k]), borderRadius:4 }] },
      options:{ indexAxis:'y', responsive:true, maintainAspectRatio:false,
        plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>` ${c.raw}%  (${Math.round(c.raw*n/100)} ud af ${n})`}}},
        scales:{ x:{max:100,ticks:{callback:v=>v+'%',color:CT.tick},grid:{color:CT.grid},
                    title:{display:true,text:'% af respondenter',font:{size:11},color:CT.tick}},
                 y:{grid:{display:false},ticks:{font:{size:10},color:CT.tick,
                    callback(v){const l=this.getLabelForValue(v);return l.length>44?l.slice(0,41)+'…':l;}}} } }
    });
  }

  // Onset chart - average onset year per distance band, split by støj vs luft
  const ONSET_YEAR = {
    'Før 2015':   2013,
    '2015-2019':  2017,
    '2020-2022':  2021,
    '2023':       2023,
    '2024':       2024,
    '2025':       2025,
    '2026':       2026,
    // 'Oplever ingen mærkbare gener' and 'Husker ikke præcist' are excluded
  };
  const bandStojLists = {}, bandLuftLists = {};
  RES_BANDS.forEach(b => { bandStojLists[b] = []; bandLuftLists[b] = []; });
  resDocs.forEach(d => {
    if (d.dist_band) {
      const yrS = ONSET_YEAR[d.onset];
      if (yrS && bandStojLists[d.dist_band]) bandStojLists[d.dist_band].push(yrS);
      const yrL = ONSET_YEAR[d.onset_luft];
      if (yrL && bandLuftLists[d.dist_band]) bandLuftLists[d.dist_band].push(yrL);
    }
  });
  const onsetBands = AB.filter(b => bandStojLists[b].length > 0 || bandLuftLists[b].length > 0);
  const avgYear = arr => arr.length ? Math.round(arr.reduce((s,v)=>s+v,0)/arr.length*10)/10 : null;
  const allYears = [
    ...onsetBands.map(b=>avgYear(bandStojLists[b])),
    ...onsetBands.map(b=>avgYear(bandLuftLists[b]))
  ].filter(Boolean);
  const xMin = allYears.length ? Math.floor(Math.min(...allYears)) - 1 : 2012;
  const xMax = 2026;
  del('onset');
  ch['onset'] = new Chart(document.getElementById('c-onset'), {
    type: 'bar',
    data:{
      labels: onsetBands.map(b => b),
      datasets:[
        {
          label: 'Flystøj (gns. debut-år)',
          data: onsetBands.map(b => avgYear(bandStojLists[b])),
          backgroundColor: CT.cat.stoj,
          borderRadius: 3,
          barThickness: 16,
        },
        {
          label: 'Luft/lugt (gns. debut-år)',
          data: onsetBands.map(b => avgYear(bandLuftLists[b])),
          backgroundColor: CT.cat.luft,
          borderRadius: 3,
          barThickness: 16,
        }
      ]
    },
    options:{
      indexAxis: 'y',
      responsive: true, maintainAspectRatio: false,
      plugins:{
        legend:{ display: true, position:'bottom', labels:{ font:{size:11}, boxWidth:12, color:CT.legend } },
        tooltip:{ callbacks:{
          label: c => {
            const b = onsetBands[c.dataIndex];
            const arr = c.datasetIndex === 0 ? bandStojLists[b] : bandLuftLists[b];
            if (!arr.length) return ' Ingen data';
            const mn = Math.min(...arr), mx = Math.max(...arr);
            return ` Gns. ${c.raw?.toFixed(1)}  ·  spredning ${mn}–${mx}  ·  ${arr.length} svar`;
          }
        }}
      },
      scales:{
        x:{
          min: xMin, max: xMax,
          ticks:{ stepSize: 1, callback: v => v, color: CT.tick },
          grid:{ color: CT.grid },
          title:{ display: true, text: 'Gennemsnitligt årstal for debut af gener', font:{ size: 11 } }
        },
        y:{ grid:{ display: false }, ticks:{ font:{ size: 10 }, color: CT.tick } }
      }
    }
  });

  // ── Kronisk disease detail chart (ansatte + beboere ≥2 år = dem der fik spørgsmålet) ──
  const kronDocs = docs.filter(kronEligible);
  const nAll = kronDocs.length;
  const kDetail = KRONISK_ITEMS.map(item => {
    const cnt = docs.reduce((acc, d) =>
      acc + ((d.kronisk||[]).some(v => item.prefix ? v.startsWith(item.full) : v === item.full) ? 1 : 0), 0);
    return { ...item, cnt, pct: nAll ? +(cnt / nAll * 100).toFixed(1) : 0 };
  });

  // Group-level counts (one person may have multiple conditions, count unique respondents per group)
  const GRP_META = [
    { g:'Kræft',      col:'#5c0a0a', bg:'#fde8e8', label:'Kræft' },
    { g:'Hjerte-kar', col:'#922020', bg:'#fdf0ec', label:'Hjerte-kar' },
    { g:'Luftveje',   col:'#2a4f8c', bg:'#eaf1fc', label:'Luftveje' },
    { g:'Øvrige',     col:'#5a6880', bg:'#f2f4f7', label:'Øvrige' },
  ];
  const grpCounts = {};
  GRP_META.forEach(({ g }) => {
    const grpItems = kDetail.filter(k => k.grp === g);
    grpCounts[g] = docs.filter(d =>
      grpItems.some(item => (d.kronisk||[]).some(v => item.prefix ? v.startsWith(item.full) : v === item.full))
    ).length;
  });
  const totalWithAny = docs.filter(d =>
    kDetail.some(item => (d.kronisk||[]).some(v => item.prefix ? v.startsWith(item.full) : v === item.full))
  ).length;

  // Inject summary alarm box
  const summaryEl = document.getElementById('kd-summary');
  if (summaryEl) {
    if (nAll > 0 && totalWithAny > 0) {
      summaryEl.innerHTML = `
        <div style="background:var(--white);border:1px solid var(--border);border-radius:4px;padding:.95rem 1.1rem;margin-bottom:1rem">
          <div style="font-size:.69rem;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--red);margin-bottom:.7rem;display:flex;align-items:flex-start;gap:.4rem">
            <svg class="icon icon-lg" style="flex-shrink:0;margin-top:.1em"><use href="#i-alert"/></svg>
            <span>${totalWithAny} ud af ${nAll} respondenter (${(totalWithAny/nAll*100).toFixed(1)} %) rapporterer én eller flere af nedenstående diagnoser - opstået <em style="font-style:normal;text-decoration:underline">efter</em> flytning til området</span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:.5rem">
            ${GRP_META.map(m => { const mc = CT.kCol[m.g]; return `
              <div style="text-align:center;padding:.65rem .4rem;background:var(--bg);border-radius:3px;border-top:3px solid ${mc}">
                <div style="font-size:1.45rem;font-weight:700;color:${mc};line-height:1.1">${grpCounts[m.g]}</div>
                <div style="font-size:.68rem;color:${mc};font-weight:600;margin-top:.15rem">${(nAll?grpCounts[m.g]/nAll*100:0).toFixed(1)}%</div>
                <div style="font-size:.62rem;color:var(--muted);margin-top:.1rem">${m.label}</div>
              </div>`; }).join('')}
          </div>
        </div>`;
    } else if (nAll > 0) {
      summaryEl.innerHTML = '';
    }
  }

  // Only show items with at least 1 report (keeps chart clean)
  const kVisible = kDetail.filter(k => k.cnt > 0);
  del('kronisk-detail');
  const kdEl = document.getElementById('c-kronisk-detail');
  if (kdEl) {
    if (kVisible.length > 0) {
      kdEl.style.display = '';
      // Dynamic height: min 160px, then ~38px per item
      kdEl.parentElement.style.height = Math.max(160, kVisible.length * 38 + 50) + 'px';
      // Build group-prefixed labels for visual grouping
      const groupedLabels = kVisible.map((k, i) => {
        const prev = kVisible[i-1];
        return (!prev || prev.grp !== k.grp) ? `[${k.grp}]  ${k.s}` : k.s;
      });
      ch['kronisk-detail'] = new Chart(kdEl, {
        type:'bar',
        data:{
          labels: groupedLabels,
          datasets:[{
            data: kVisible.map(k => k.pct),
            backgroundColor: kVisible.map(k => CT.kCol[k.grp] || k.col),
            borderRadius: 3,
            barThickness: 20,
          }]
        },
        options:{ indexAxis:'y', responsive:true, maintainAspectRatio:false,
          plugins:{
            legend:{display:false},
            tooltip:{callbacks:{label:c=>{
              const k=kVisible[c.dataIndex];
              return ` ${k.cnt} respondenter · ${c.raw}% af alle (n=${nAll})`;
            }, title:c=>kVisible[c[0].dataIndex].s }}
          },
          scales:{
            x:{ min:0, ticks:{callback:v=>v+'%',color:CT.tick}, grid:{color:CT.grid},
                title:{display:true,text:'% af alle respondenter',font:{size:10},color:CT.tick} },
            y:{ grid:{display:false}, ticks:{font:{size:10.5}, color:ctx=>{
                  const lbl = groupedLabels[ctx.index]||'';
                  if (lbl.startsWith('[')) return CT.kCol[Object.keys(CT.kCol).find(k=>lbl.includes(k))] || CT.tick;
                  return CT.tick;
                }}}
          }
        }
      });
    } else {
      kdEl.style.display = 'none';
      const p = kdEl.parentElement?.previousElementSibling;
      if (p?.classList.contains('chart-sub'))
        p.textContent = 'Ingen kroniske sygdomme indberettet endnu.';
    }
  }

  updateLongterm(resDocs);
  console.log('[Results] Alle grafer opdateret');
}


// ── "Hvad kan generne betyde på sigt?": andele fra egne data ──────────
// Hver respondent tæller én gang pr. gruppe (har mindst én af angivelserne).
const LT_GROUPS = {
  sovn: ['Besvær med at falde i søvn pga. flystøj', 'Tidlig opvågning eller afbrudt søvn pga. flystøj', 'Vedvarende træthed som følge af dårlig søvn'],
  psyk: ['Forhøjet stressniveau eller irritabilitet fra støjbelastning', 'Uro eller angstreaktioner ved kraftige flystøjshændelser', 'Vedvarende bekymring for eget eller families helbred'],
  hjem: ['Seriøst overvejet at flytte pga. generne fra lufthavnen'],
  luft: ['Irritation i øjne, næse eller svælg', 'Vedvarende eller tilbagevendende hoste', 'Vejrtrækningsbesvær eller åndenød i hjemmet eller haven', 'Hyppige luftvejsinfektioner (3 eller flere pr. år)', 'Forværring af eksisterende luftvejssygdom'],
};
function updateLongterm(resDocs) {
  const n = resDocs.length;
  for (const [k, vals] of Object.entries(LT_GROUPS)) {
    const el = document.getElementById('lt-' + k), ring = document.getElementById('lt-d-' + k);
    if (!el || !ring) continue;
    const hit = n ? resDocs.filter(d => uniqueItems(d).some(v => vals.includes(v))).length : 0;
    const pct = n ? Math.round(hit / n * 100) : null;
    el.innerHTML = pct == null ? '–' : `${pct}<small>%</small>`;
    ring.style.setProperty('--p', pct ?? 0);
    ring.title = n ? `${hit} af ${n} beboere` : '';
  }
}

// ── Datalists ─────────────────────────────────────────────────
function populateDataLists(docs) {
  // Foreslå kun andres EGNE formuleringer – ikke standardsymptomerne, som allerede er
  // afkrydsningsfelter. Ellers kan samme symptom blive gemt to gange (afkrydset + tilføjet).
  const standard = new Set([...ALL_SYMS.map(s => s.v), ...KRONISK_ITEMS.map(k => k.full), 'Ingen relevante diagnoser at angive']);
  const isStandard = v => standard.has(v) || v.startsWith('Anden kræfttype - diagnosticeret');
  const sets = {stoj:new Set(),luft:new Set(),psyko:new Set(),kronisk:new Set()};
  docs.forEach(d => ['stoj','luft','psyko','kronisk'].forEach(cat =>
    (d[cat]||[]).forEach(v => { if (!isStandard(v)) sets[cat].add(v); })));
  ['stoj','luft','psyko','kronisk'].forEach(cat => {
    const dl = document.getElementById(`dl-${cat}`);
    if (dl) dl.innerHTML=[...sets[cat]].sort().map(v=>`<option value="${v.replace(/"/g,'&quot;')}">`).join('');
  });
}

// ── Chi-squared helpers ───────────────────────────────────────
function logGamma(z) {
  const c=[76.18009172947146,-86.50532032941677,24.01409824083091,-1.231739572450155,0.001208650973866179,-5.395239384953e-6];
  let y=z,x=z,tmp=x+5.5; tmp-=(x+0.5)*Math.log(tmp);
  let ser=1.000000000190015; for(let j=0;j<6;j++) ser+=c[j]/(++y);
  return -tmp+Math.log(2.5066282746310005*ser/x);
}
function gammaIncP(a,x) {
  if(x<=0)return 0; let sum=1/a,term=1/a;
  for(let k=1;k<300;k++){term*=x/(a+k);sum+=term;if(Math.abs(term)<1e-12*Math.abs(sum))break;}
  return Math.exp(-x+a*Math.log(x)-logGamma(a))*sum;
}
function chiP(chi2,df) { return Math.max(0,Math.min(1,1-gammaIncP(df/2,chi2/2))); }
function pFmt(p)       { return p<0.001?'< 0,001':p.toFixed(4); }
function hasSym(d)     { return symCount(d) > 0; }

// Weighted linear regression - returns {slope, intercept, r2}
function weightedLinReg(xy) {
  // xy = [{x, y, w}]
  const pts = xy.filter(p=>p.w>0 && p.y!==null);
  if (pts.length < 2) return null;
  const sw=pts.reduce((a,p)=>a+p.w,0);
  const swx=pts.reduce((a,p)=>a+p.w*p.x,0), swy=pts.reduce((a,p)=>a+p.w*p.y,0);
  const swx2=pts.reduce((a,p)=>a+p.w*p.x*p.x,0), swxy=pts.reduce((a,p)=>a+p.w*p.x*p.y,0);
  const denom=sw*swx2-swx*swx;
  if(!denom)return null;
  const slope=(sw*swxy-swx*swy)/denom;
  const intercept=(swy-slope*swx)/sw;
  const yMean=swy/sw;
  const ssTot=pts.reduce((a,p)=>a+p.w*(p.y-yMean)**2,0);
  const ssRes=pts.reduce((a,p)=>a+p.w*(p.y-(slope*p.x+intercept))**2,0);
  const r2=ssTot>0?1-ssRes/ssTot:0;
  return {slope,intercept,r2};
}

// ── Mantel-Haenszel adjusted odds ratio ───────────────────────
// Pooler nær-vs-fjern odds ratio på tværs af confounder-strata, så vi får ÉN
// justeret OR der kan sammenlignes med den ujusterede (crude) OR.
// strata: [{a,b,c,d}]  hvor  a=nær+symptom, b=nær+ingen, c=fjern+symptom, d=fjern+ingen
// CI beregnes med Robins-Breslow-Greenland-variansestimatoren (standardmetoden).
function mhOddsRatio(strata) {
  let sumR = 0, sumS = 0, sPR = 0, sPSQR = 0, sQS = 0, used = 0, nTot = 0;
  const terms = [];
  strata.forEach(t => {
    const { a, b, c, d } = t, ni = a + b + c + d;
    if (ni === 0) return;
    const R = a * d / ni, S = b * c / ni, P = (a + d) / ni, Q = (b + c) / ni;
    sumR += R; sumS += S;
    sPR += P * R; sPSQR += P * S + Q * R; sQS += Q * S;
    if (a + b > 0 && c + d > 0) used++;
    nTot += ni;
    terms.push({ a, b, c, d, ni, R, S });
  });
  if (sumR <= 0 || sumS <= 0) return { or: null, terms, nTot, used, sumR, sumS };
  const or = sumR / sumS;
  const varLn = sPR / (2 * sumR * sumR) + sPSQR / (2 * sumR * sumS) + sQS / (2 * sumS * sumS);
  const se = Math.sqrt(varLn);
  return { or, lo: Math.exp(Math.log(or) - 1.96 * se), hi: Math.exp(Math.log(or) + 1.96 * se),
           se, terms, nTot, used, sumR, sumS };
}

// ══ Statistik-hjælpere ═══════════════════════════════════════
// Alle er krydstjekket mod scipy/statsmodels (Fisher, eksakt OR-KI, logistisk regression, WLS).
const Z95 = 1.96;
const logChoose = (n, k) => (k < 0 || k > n) ? -Infinity : logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
const logSumExp = arr => { const m = Math.max(...arr); return m === -Infinity ? -Infinity : m + Math.log(arr.reduce((s, v) => s + Math.exp(v - m), 0)); };

// Hypergeometrisk fordeling af celle a i 2×2-tabellen [[a,b],[c,d]] givet marginalerne.
function hyper2x2(a, b, c, d) {
  const r1 = a + b, c1 = a + c, N = a + b + c + d;
  const lo = Math.max(0, c1 - (N - r1)), hi = Math.min(r1, c1), xs = [];
  for (let x = lo; x <= hi; x++) xs.push(x);
  return { xs, lw: xs.map(x => logChoose(r1, x) + logChoose(N - r1, c1 - x)), lo, hi };
}
// Fishers eksakte test (tosidet): summen af alle tabeller, der er lige så eller mindre sandsynlige.
// Bruges når Pearsons χ² ikke er gyldig (forventet celletal < 5).
function fisherExact(a, b, c, d) {
  const { xs, lw } = hyper2x2(a, b, c, d), tot = logSumExp(lw), pObs = lw[xs.indexOf(a)];
  return Math.min(1, lw.filter(v => v <= pObs + 1e-7).reduce((s, v) => s + Math.exp(v - tot), 0));
}
// Eksakt (betinget) 95 %-konfidensinterval for odds ratio – via den ikke-centrale
// hypergeometriske fordeling. Gyldigt også med meget små celletal (modsat Woolf-metoden).
function exactOrCI(a, b, c, d, alpha = 0.05) {
  const { xs, lw, lo, hi } = hyper2x2(a, b, c, d);
  const tail = (lpsi, upper) => {
    const w = xs.map((x, i) => lw[i] + x * lpsi), tot = logSumExp(w);
    return Math.exp(logSumExp(w.filter((_, i) => upper ? xs[i] >= a : xs[i] <= a)) - tot);
  };
  const solve = (f, target) => { let L = -40, H = 40; for (let i = 0; i < 120; i++) { const m = (L + H) / 2; if (f(m) < target) L = m; else H = m; } return Math.exp((L + H) / 2); };
  return [a === lo ? 0 : solve(l => tail(l, true), alpha / 2),
          a === hi ? Infinity : solve(l => -tail(l, false), -alpha / 2)];
}
// Wilson-interval for en andel k/n (bedre end normalapproksimation ved små n og andele tæt på 0/100 %).
function wilson(k, n, z = Z95) {
  if (!n) return [null, null];
  const p = k / n, z2 = z * z, den = 1 + z2 / n, c = (p + z2 / (2 * n)) / den;
  const h = z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / den;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
function invertMatrix(M) {
  const n = M.length, A = M.map((r, i) => [...r, ...M.map((_, j) => +(i === j))]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) return null;
    [A[c], A[p]] = [A[p], A[c]];
    const v = A[c][c]; for (let j = 0; j < 2 * n; j++) A[c][j] /= v;
    for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c]; for (let j = 0; j < 2 * n; j++) A[r][j] -= f * A[c][j]; }
  }
  return A.map(r => r.slice(n));
}
// Logistisk regression (maksimum likelihood via Newton-Raphson/IRLS) på individniveau.
// X: rækker med 1 (intercept) først. Returnerer null ved manglende konvergens / separation.
function logisticRegression(X, y) {
  const n = X.length, p = X[0]?.length || 0;
  if (n < p + 5 || new Set(y).size < 2) return null;
  let beta = new Array(p).fill(0), cov = null, ok = false;
  for (let it = 0; it < 60; it++) {
    const H = Array.from({ length: p }, () => new Array(p).fill(0)), g = new Array(p).fill(0);
    for (let i = 0; i < n; i++) {
      const eta = X[i].reduce((s, v, j) => s + v * beta[j], 0), mu = 1 / (1 + Math.exp(-eta)), w = mu * (1 - mu);
      for (let j = 0; j < p; j++) { g[j] += X[i][j] * (y[i] - mu); for (let k = 0; k < p; k++) H[j][k] += w * X[i][j] * X[i][k]; }
    }
    cov = invertMatrix(H); if (!cov) return null;
    const step = cov.map(r => r.reduce((s, v, k) => s + v * g[k], 0));
    beta = beta.map((b, j) => b + step[j]);
    if (Math.max(...step.map(Math.abs)) < 1e-9) { ok = true; break; }
  }
  if (!ok || beta.some(b => !isFinite(b) || Math.abs(b) > 20)) return null;
  const se = cov.map((r, j) => Math.sqrt(r[j]));
  return { beta, se, cov, n, p: beta.map((b, j) => chiP((b / se[j]) ** 2, 1)) };
}
// Regulariseret ufuldstændig beta-funktion (Numerical Recipes) → Students t-fordeling.
function betacf(a, b, x) {
  let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < 1e-30) d = 1e-30; d = 1 / d; let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d;
    const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-14) break;
  }
  return h;
}
function betaInc(a, b, x) {
  if (x <= 0) return 0; if (x >= 1) return 1;
  const lbt = logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x);
  return x < (a + 1) / (a + b + 2) ? Math.exp(lbt) * betacf(a, b, x) / a : 1 - Math.exp(lbt) * betacf(b, a, 1 - x) / b;
}
const tTwoSidedP = (t, df) => betaInc(df / 2, 0.5, df / (df + t * t));
function tCrit95(df) { let L = 0, H = 200; for (let i = 0; i < 100; i++) { const m = (L + H) / 2; if (tTwoSidedP(m, df) > 0.05) L = m; else H = m; } return (L + H) / 2; }

// Datasæt til logistisk regression: udfald = ≥1 klinisk symptom; afstand = zonens midtpunkt (km).
// Justeret model: + alder ≥46, (tidl.) ryger, vejtrafikstøj (høj/nogen), bopæl ≥5 år. Komplette svar.
const LONG_YEARS = new Set(['5-10 år', '5–10 år', 'Over 10 år']);
function distanceModels(resDocs) {
  const rows = resDocs.filter(d => BAND_MIDPOINTS[d.dist_band] != null && d.dist_band !== EMPLOYEE_BAND);
  const y = r => hasSym(r) ? 1 : 0;
  const crude = logisticRegression(rows.map(r => [1, BAND_MIDPOINTS[r.dist_band]]), rows.map(y));
  const full = rows.filter(r => ageMid(r) !== null && r.smoking && r.traffic && r.years);
  const adj = logisticRegression(
    full.map(r => [1, BAND_MIDPOINTS[r.dist_band], +isOlder(r), +isSmoker(r), +isHighTraffic(r), +LONG_YEARS.has(r.years)]),
    full.map(y));
  // OR pr. 5 km med 95 % KI
  const per5 = m => m && { or: Math.exp(5 * m.beta[1]), lo: Math.exp(5 * (m.beta[1] - Z95 * m.se[1])), hi: Math.exp(5 * (m.beta[1] + Z95 * m.se[1])), p: m.p[1], n: m.n };
  return { crude, adj, crude5: per5(crude), adj5: per5(adj) };
}
// Vægtet lineær regression på zoneniveau, nu med standardfejl, 95 %-KI og p (t-fordeling, df = k-2).
function wlsInference(pts) {
  const reg = weightedLinReg(pts); const P = pts.filter(p => p.w > 0 && p.y !== null), k = P.length;
  if (!reg || k < 3) return reg && { ...reg, k };
  const sw = P.reduce((s, p) => s + p.w, 0), xm = P.reduce((s, p) => s + p.w * p.x, 0) / sw;
  const s2 = P.reduce((s, p) => s + p.w * (p.y - (reg.slope * p.x + reg.intercept)) ** 2, 0) / (k - 2);
  const se = Math.sqrt(s2 / P.reduce((s, p) => s + p.w * (p.x - xm) ** 2, 0)), tc = tCrit95(k - 2);
  return { ...reg, k, se, lo: reg.slope - tc * se, hi: reg.slope + tc * se, p: se > 0 ? tTwoSidedP(reg.slope / se, k - 2) : null };
}
// Samme talformat som resten af siden (punktum som decimaltegn).
const fmtP = p => p == null ? '–' : p < 0.001 ? '< 0,001' : p.toFixed(p < 0.01 ? 4 : 3);
const fmtN = (v, d = 2) => v == null ? '–' : !isFinite(v) ? '∞' : v.toFixed(d);

// Forest plot (HTML/CSS, logaritmisk skala) – standardformatet til at sammenligne OR'er med KI.
// rows: [{ label, sub?, m: {or, lo, hi}, ref?, bold? }]
function forestPlot(rows, dir = { left:'← lavere odds nær lufthavnen', right:'højere odds nær lufthavnen →' }) {
  const vals = rows.flatMap(r => r.m && r.m.or != null ? [r.m.or, r.m.lo, r.m.hi] : []).filter(v => v > 0 && isFinite(v));
  if (!vals.length) return '';
  const mn = Math.max(0.05, Math.min(1, ...vals)), mx = Math.min(500, Math.max(1, ...vals));
  const L = Math.log(mn / 1.4), H = Math.log(mx * 1.4);
  const pos = v => Math.max(0, Math.min(100, (Math.log(Math.max(v, 1e-9)) - L) / (H - L) * 100));
  const ticks = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500].filter(t => Math.log(t) >= L && Math.log(t) <= H);
  const one = pos(1);
  const row = r => {
    const m = r.m, ok = m && m.or != null;
    const lo = ok ? (m.lo > 0 ? m.lo : 1e-9) : 0, hi = ok ? m.hi : 0;
    const clipL = ok && lo < Math.exp(L), clipR = ok && (!isFinite(hi) || hi > Math.exp(H));
    return `<div class="forest-row${r.bold ? ' forest-bold' : ''}">
      <div class="forest-label">${r.label}${r.sub ? `<small>${r.sub}</small>` : ''}</div>
      <div class="forest-track"><span class="forest-ref" style="left:${one}%"></span>
        ${ok ? `<span class="forest-ci${clipL ? ' clip-l' : ''}${clipR ? ' clip-r' : ''}" style="left:${pos(lo)}%;width:${Math.max(.5, pos(isFinite(hi) ? hi : 1e9) - pos(lo))}%"></span>
               <span class="forest-pt${r.ref ? ' forest-pt-ref' : ''}" style="left:${pos(m.or)}%"></span>`
             : `<span class="forest-na">ikke estimerbar endnu</span>`}
      </div>
      <div class="forest-val">${ok ? `<strong>${fmtN(m.or)}</strong> <span>[${fmtN(m.lo)}; ${fmtN(m.hi)}]</span>` : '–'}</div>
    </div>`;
  };
  return `<div class="forest" role="img" aria-label="Forest plot af odds ratio for hver model">
    ${rows.map(row).join('')}
    <div class="forest-row forest-axisrow"><div class="forest-label"></div>
      <div class="forest-axis">${ticks.map(t => `<span style="left:${pos(t)}%">${t}</span>`).join('')}</div><div class="forest-val"></div></div>
    <div class="forest-row forest-caption"><div class="forest-label"></div>
      <div class="forest-dir"><span>${dir.left}</span><span>${dir.right}</span></div><div class="forest-val"></div></div>
  </div>`;
}

// ── Scientific analysis ───────────────────────────────────────
function updateScientific(docs) {
  const resDocs = docs.filter(d => !isEmployee(d));
  const n = resDocs.length;
  console.log(`[Results] updateScientific(): ${n} beboere.`);
  if (!n) return;

  const RES_BANDS = DIST_BANDS.filter(b => b !== EMPLOYEE_BAND);

  // 1. Dose-response table (all resident zones)
  const dd = RES_BANDS.map(zone => {
    const sub = resDocs.filter(d=>d.dist_band===zone);
    const nS  = sub.filter(hasSym).length;
    return { zone, n:sub.length, nS, rate:sub.length?nS/sub.length*100:null,
             mid:BAND_MIDPOINTS[zone] };
  });
  const SMALL_N = 5; // zoner under dette antal er statistisk usikre
  const maxR = Math.max(...dd.filter(d=>d.rate!==null).map(d=>d.rate), 1);
  const anySmall = dd.some(d=>d.n>0 && d.n<SMALL_N);
  document.getElementById('dose-tbl').innerHTML =
    `<table class="dose-table"><thead><tr>
      <th>Afstandszone</th><th>n</th><th>Med symptomer</th><th>Symptomrate</th>
    </tr></thead><tbody>
    ${dd.map(d=>{ const small=d.n>0&&d.n<SMALL_N; return `<tr${small?' style="opacity:.5"':''}>
      <td class="dzone">${d.zone}${small?' <span title="Lille stikprøve - usikker rate" style="color:var(--amber);font-weight:700">†</span>':''}</td>
      <td>${d.n}</td><td>${d.nS}</td>
      <td class="drate">${d.rate!==null?d.rate.toFixed(1)+'%':'-'}
      ${d.rate!==null&&!small?`<span class="dbar" style="width:${Math.round(d.rate/maxR*80)}px"></span>`:''}</td>
    </tr>`; }).join('')}</tbody></table>
    ${anySmall?`<div style="font-size:.72rem;color:var(--muted);margin-top:.5rem;line-height:1.5">† Zoner med under ${SMALL_N} svar er statistisk usikre - en enkelt besvarelse rykker raten meget (fx giver 2 svar kun raterne 0 %, 50 % eller 100 %). Brug intervallerne i grafen nedenfor og den logistiske regression i afsnit 2, som bruger alle svar, frem for de enkelte procenter.</div>`:''}`;

  // Gradient note
  const active    = dd.filter(d=>d.n>0);
  const doseNote  = document.getElementById('dose-note');
  const withData  = dd.filter(d=>d.n>=3);
  if (withData.length >= 2) {
    doseNote.style.display = 'block';
    const firstZ=withData[0], lastZ=withData[withData.length-1];
    const first=firstZ.rate, last=lastZ.rate;
    doseNote.className = first>last?'notice notice-success':'notice notice-warn';
    doseNote.innerHTML = first>last
      ? `<strong>Gradient observeret:</strong> Symptomraten falder fra ${first.toFixed(1)} % i ${firstZ.zone} til ${last.toFixed(1)} % i ${lastZ.zone} (kun zoner med ≥3 svar sammenlignes). Om faldet er statistisk signifikant, testes i afsnit 2.`
      : `Gradienten er endnu ikke entydig - sandsynligvis pga. få svar i visse zoner.`;
  }

  // ── Modeller der bruges af flere afsnit ──────────────────
  const models = distanceModels(resDocs);
  const L5 = models.crude5, A5 = models.adj5;

  // ── 1. Dosis-respons-plot: andel pr. zone (95 % Wilson-KI) + logistisk kurve ──
  const pts = active.map(d => ({ ...d, ci: wilson(d.nS, d.n) }));
  const maxN = Math.max(...pts.map(d => d.n), 1);
  const curveX = Array.from({ length: 89 }, (_, i) => 0.5 + i * 0.25); // 0,5–22,5 km
  const curve = [], bandLo = [], bandHi = [];
  if (models.crude) {
    const [b0, b1] = models.crude.beta, V = models.crude.cov;
    for (const x of curveX) {
      const eta = b0 + b1 * x, se = Math.sqrt(V[0][0] + x * x * V[1][1] + 2 * x * V[0][1]);
      const ex = v => 100 / (1 + Math.exp(-v));
      curve.push({ x, y: ex(eta) }); bandLo.push({ x, y: ex(eta - Z95 * se) }); bandHi.push({ x, y: ex(eta + Z95 * se) });
    }
  }
  const errorBars = {
    id: 'errorBars',
    afterDatasetsDraw(chart) {
      const i = chart.data.datasets.findIndex(ds => ds._ci); if (i < 0) return;
      const meta = chart.getDatasetMeta(i), ys = chart.scales.y, ctx = chart.ctx;
      ctx.save(); ctx.strokeStyle = CT.risk(0.85); ctx.lineWidth = 1.6;
      chart.data.datasets[i]._ci.forEach((ci, j) => {
        const el = meta.data[j]; if (!el || ci[0] == null) return;
        const y1 = ys.getPixelForValue(ci[0] * 100), y2 = ys.getPixelForValue(ci[1] * 100);
        ctx.beginPath(); ctx.moveTo(el.x, y1); ctx.lineTo(el.x, y2);
        ctx.moveTo(el.x - 5, y1); ctx.lineTo(el.x + 5, y1); ctx.moveTo(el.x - 5, y2); ctx.lineTo(el.x + 5, y2); ctx.stroke();
      });
      ctx.restore();
    }
  };
  del('dose');
  ch['dose'] = new Chart(document.getElementById('c-dose'), {
    type: 'scatter',
    data: { datasets: [
      { label: '95 % KI for kurven', data: bandHi, showLine: true, pointRadius: 0, borderWidth: 0, fill: '+1', backgroundColor: CT.priA(dark ? .16 : .12), order: 3 },
      { label: '_lo', data: bandLo, showLine: true, pointRadius: 0, borderWidth: 0, fill: false, order: 3 },
      { label: 'Logistisk model', data: curve, showLine: true, pointRadius: 0, borderColor: CT.pri, borderWidth: 2.5, fill: false, order: 2 },
      { label: 'Observeret andel pr. zone (± 95 % KI)', data: pts.map(d => ({ x: d.mid, y: d.rate })), _ci: pts.map(d => d.ci),
        pointRadius: pts.map(d => 4 + 9 * Math.sqrt(d.n / maxN)), pointHoverRadius: pts.map(d => 6 + 9 * Math.sqrt(d.n / maxN)),
        pointBackgroundColor: pts.map(d => d.n < 5 ? 'transparent' : CT.risk(dark ? .85 : .8)),
        pointBorderColor: CT.risk(1), pointBorderWidth: 2, order: 1 },
    ] },
    plugins: [errorBars],
    options: { responsive: true, maintainAspectRatio: false, animation: { duration: 400 },
      plugins: {
        legend: { position: 'bottom', labels: { color: CT.legend, boxWidth: 12, font: { size: 11 }, filter: i => !i.text.startsWith('_') } },
        tooltip: { filter: i => i.datasetIndex === 3 || i.datasetIndex === 2,
          callbacks: { label: c => {
            if (c.datasetIndex === 2) return ` Model: ${c.parsed.y.toFixed(1)} % ved ${c.parsed.x.toFixed(1)} km`;
            const d = pts[c.dataIndex];
            return ` ${d.zone}: ${d.rate.toFixed(1)} % (${d.nS}/${d.n}), 95 % KI ${(d.ci[0] * 100).toFixed(1)}–${(d.ci[1] * 100).toFixed(1)} %`;
          } } } },
      scales: {
        x: { type: 'linear', min: 0, max: 22, ticks: { stepSize: 5, maxRotation: 0, color: CT.tick, callback: v => v + ' km' }, grid: { color: CT.grid },
             title: { display: true, text: 'Afstand til lufthavnen (zonens midtpunkt)', font: { size: 11 }, color: CT.tick } },
        y: { min: 0, max: 100, ticks: { callback: v => v + '%', color: CT.tick }, grid: { color: CT.grid },
             title: { display: true, text: 'Andel med ≥1 symptom', font: { size: 11 }, color: CT.tick } } } }
  });

  // ── 2. Logistisk regression: odds pr. 5 km (hovedanalyse) ──
  const reg = wlsInference(active.map(d => ({ x: d.mid, y: d.rate ?? 0, w: d.n })));
  const gradEl = document.getElementById('gradient-body');
  const sigDir = m => !m ? 'na' : m.hi < 1 ? 'down' : m.lo > 1 ? 'up' : 'ns';
  if (gradEl && L5) {
    const main = A5 || L5, s = sigDir(main), pctLess = (1 - main.or) * 100;
    const box = (v, ci, lbl) => `<div class="rr-box"><div class="rr-num" style="color:var(--text)">${v}</div>${ci ? `<div class="rr-lbl" style="margin-bottom:.15rem">${ci}</div>` : ''}<div class="rr-lbl">${lbl}</div></div>`;
    const adjRows = models.adj ? [
      ['Afstand (pr. 5 km)', 1, 5], ['Alder ≥ 46 år', 2, 1], ['Ryger / tidligere ryger', 3, 1], ['Vejtrafikstøj (høj/nogen)', 4, 1], ['Bopæl ≥ 5 år', 5, 1],
    ].map(([lbl, j, k]) => {
      const b = models.adj.beta[j], se = models.adj.se[j];
      return `<tr><td class="dzone">${lbl}</td><td class="drate">${fmtN(Math.exp(k * b))}</td><td>[${fmtN(Math.exp(k * (b - Z95 * se)))}; ${fmtN(Math.exp(k * (b + Z95 * se)))}]</td><td>${fmtP(models.adj.p[j])}</td></tr>`;
    }).join('') : '';
    gradEl.innerHTML = `
      <div class="rr-grid" style="margin-bottom:.9rem">
        ${box(fmtN(L5.or), `95 % KI ${fmtN(L5.lo)}–${fmtN(L5.hi)}`, `OR pr. 5 km, ujusteret (n=${L5.n})`)}
        ${box(A5 ? fmtN(A5.or) : '–', A5 ? `95 % KI ${fmtN(A5.lo)}–${fmtN(A5.hi)}` : '', `OR pr. 5 km, justeret${A5 ? ` (n=${A5.n})` : ''}`)}
        ${box(fmtP(main.p), '', `p-værdi (${A5 ? 'justeret' : 'ujusteret'})`)}
      </div>
      <div class="rr-interp" style="border-left-color:var(--navy-light)">
        ${s === 'down' ? `<span class="status status-pos"><svg class="icon"><use href="#i-check"/></svg>Statistisk signifikant fald med afstand.</span> ` :
          s === 'up' ? `<span class="status status-warn"><svg class="icon"><use href="#i-alert"/></svg>Symptomerne stiger med afstand.</span> ` :
          `<span class="status status-warn"><svg class="icon"><use href="#i-clock"/></svg>Endnu ikke statistisk signifikant.</span> `}
        For hver 5 km længere væk fra lufthavnen er oddsen for at rapportere mindst ét symptom
        <strong>${pctLess >= 0 ? `${pctLess.toFixed(0)} % lavere` : `${(-pctLess).toFixed(0)} % højere`}</strong>
        (OR ${fmtN(main.or)}, 95 % KI ${fmtN(main.lo)}–${fmtN(main.hi)}${A5 ? ', justeret for alder, rygning, vejtrafikstøj og bopælstid' : ''}).
        ${s === 'ns' ? 'Konfidensintervallet indeholder 1,0, så sammenhængen kan endnu skyldes tilfældigheder.' : ''}
        <div style="margin-top:.55rem;font-size:.84rem;color:var(--muted);border-top:1px solid var(--border);padding-top:.5rem">
          <strong>Hvorfor er dette hovedanalysen?</strong> Modellen bruger <em>alle</em> beboere og afstanden som et tal (ikke kun yder-zonerne), og den justerer for flere baggrundsfaktorer på én gang. Den er derfor langt mindre følsom over for, at enkelte zoner har få svar.
        </div>
      </div>
      <details style="margin-top:.9rem">
        <summary>Modellen og alle koefficienter</summary>
        <div id="grad-formula-math" class="formula-katex"></div>
        ${models.adj ? `<div style="overflow-x:auto"><table class="dose-table" style="margin-top:.6rem;min-width:420px">
          <thead><tr><th>Variabel (justeret model)</th><th>OR</th><th>95 % KI</th><th>p</th></tr></thead><tbody>${adjRows}</tbody></table></div>` : ''}
        <div class="formula-num">Udfald: mindst ét klinisk symptom (ja/nej). Afstand = zonens midtpunkt i km.
Ujusteret: n = ${L5.n}, β(afstand) = ${models.crude.beta[1].toFixed(4)} pr. km (SE ${models.crude.se[1].toFixed(4)}).
${A5 ? `Justeret: n = ${A5.n} (svar med alle baggrundsoplysninger), β(afstand) = ${models.adj.beta[1].toFixed(4)} pr. km (SE ${models.adj.se[1].toFixed(4)}).` : 'Justeret model kunne ikke estimeres (for få komplette svar eller fuld adskillelse).'}
OR pr. 5 km = exp(5·β);  95 % KI = exp(5·(β ± 1,96·SE)).  Estimeret med maksimum likelihood.</div>
      </details>
      ${reg && reg.p != null ? `<details style="margin-top:.4rem">
        <summary>Supplerende: lineær regression på zoneniveau</summary>
        <div class="formula-num">Hældning = ${reg.slope.toFixed(2)} procentpoint pr. km, 95 % KI [${reg.lo.toFixed(2)}; ${reg.hi.toFixed(2)}], p = ${fmtP(reg.p)}, R² = ${(reg.r2 * 100).toFixed(1)} %.
Bygger på kun ${reg.k} zonepunkter (vægtet med antal svar), så den har lav statistisk styrke, og R² på så få punkter siger meget lidt.
Den bruges derfor ikke som hovedanalyse.
${active.map(d => `${d.zone}: rate=${d.rate?.toFixed(1) ?? '-'}%, n=${d.n}, midtpunkt=${d.mid} km`).join('\n')}</div>
      </details>` : ''}`;
    renderKatex('grad-formula-math',
      `\\operatorname{logit} P(\\text{symptom}) = \\beta_0 + \\beta_1\\,\\text{afstand}${A5 ? ' + \\beta_2\\,\\text{alder} + \\beta_3\\,\\text{rygning} + \\beta_4\\,\\text{trafik} + \\beta_5\\,\\text{bopæl}' : ''}`);
  } else if (gradEl) {
    gradEl.innerHTML = `<div class="notice notice-warn">Kræver flere svar fra mindst to afstandszoner (både med og uden symptomer), før modellen kan beregnes.</div>`;
  }

  // ── 3. Odds Ratio (nærzone 1,25–5 km vs. fjernzone 7,5–25 km) ─
  // Tværsnitsundersøgelse → OR (ikke RR). Nær/fjern er samme 2×2-tabel som testen i afsnit 4
  // og den ujusterede OR i afsnit 6. KI beregnes eksakt (gyldigt også ved små celletal).
  const OR_NEAR = ['1.25-3 km','3-5 km'];
  const OR_FAR  = ['7.5-15 km','15-25 km'];
  const NEAR_LBL = '1,25–5 km', FAR_LBL = '7,5–25 km';
  const exp   = resDocs.filter(d=>OR_NEAR.includes(d.dist_band));
  const unexp = resDocs.filter(d=>OR_FAR.includes(d.dist_band));
  const a=exp.filter(hasSym).length,   b=exp.length-a;
  const c=unexp.filter(hasSym).length, d2=unexp.length-c;
  const or = (b>0&&c>0) ? (a*d2)/(b*c) : null;
  const okTable = (a+b)>0 && (c+d2)>0 && (a+c)>0 && (b+d2)>0;
  const [lo, hi] = okTable && or ? exactOrCI(a, b, c, d2) : [null, null];
  let wLo=null, wHi=null, se=null;
  if (a>0&&b>0&&c>0&&d2>0) { se = Math.sqrt(1/a+1/b+1/c+1/d2); wLo = Math.exp(Math.log(or)-Z95*se); wHi = Math.exp(Math.log(or)+Z95*se); }
  const rE=(a+b)?a/(a+b):0, rU=(c+d2)?c/(c+d2):0;
  const rr = or;
  const farSmall = (c+d2) < 10;
  document.getElementById('rr-v').textContent  = or!=null ? fmtN(or)+'×' : '–';
  document.getElementById('rr-lo').textContent = lo!=null ? fmtN(lo)+'×' : '–';
  document.getElementById('rr-hi').textContent = hi!=null ? fmtN(hi)+(isFinite(hi)?'×':'') : '–';
  document.getElementById('rr-bands').textContent = `${NEAR_LBL} vs. ${FAR_LBL}`;
  const rrI = document.getElementById('rr-interp');
  if (or!=null && lo!=null) {
    const sigBadge = lo>1
      ? `<span class="status status-pos"><svg class="icon"><use href="#i-check"/></svg>statistisk signifikant</span> – intervallet indeholder ikke 1,0.`
      : `<span class="status status-warn"><svg class="icon"><use href="#i-clock"/></svg>ikke signifikant endnu</span> – intervallet indeholder 1,0.`;
    rrI.innerHTML=`Beboere i <strong>nærzonen (${NEAR_LBL})</strong> har <strong>${fmtN(or)} gange så høj odds</strong> for at rapportere helbredssymptomer som beboere i <strong>fjernzonen (${FAR_LBL})</strong>. Eksakt 95 % KI: ${fmtN(lo)}–${fmtN(hi)} – ${sigBadge}
      ${farSmall?`<div style="margin-top:.5rem"><span class="status status-warn"><svg class="icon"><use href="#i-alert"/></svg>Bred usikkerhed:</span> fjernzonen har kun ${c+d2} svar. Brug den logistiske regression (afsnit 2), som bruger alle svar, som hovedresultat.</div>`:''}
      <div style="margin-top:.55rem;font-size:.84rem;color:var(--muted);border-top:1px solid var(--border);padding-top:.5rem">
        <strong>Hvorfor OR og ikke RR?</strong> Dette er en tværsnitsundersøgelse uden opfølgning over tid, så den klassiske relative risiko kan ikke beregnes. Odds ratio er det passende mål; den ligner RR, når udfaldet er sjældent, men er større end RR, når udfaldet er hyppigt, som her.
      </div>`;
  } else if(!(a+b)||!(c+d2))
    rrI.innerHTML=`Mangler svar fra <em>nær- eller fjernzonen</em> for at beregne OR. Nær (${NEAR_LBL}): n=${a+b} &nbsp;|&nbsp; Fjern (${FAR_LBL}): n=${c+d2}.`;
  else
    rrI.innerHTML=`Nær (${NEAR_LBL}): ${(rE*100).toFixed(1)} % (n=${a+b}) &nbsp;|&nbsp; Fjern (${FAR_LBL}): ${(rU*100).toFixed(1)} % (n=${c+d2}). Kræver mindst én med og én uden symptomer i begge zoner for et OR-estimat.`;

  renderKatex('rr-formula-math',
    `\\text{OR} = \\dfrac{a/b}{c/d} = \\dfrac{a \\cdot d}{b \\cdot c}`);
  document.getElementById('rr-formula').textContent=
    `2×2-tabel (samme som testen i afsnit 4):\n`+
    `                    Symptom   Ingen\n`+
    `  Nær (${NEAR_LBL}):   a = ${a}       b = ${b}   (n=${a+b})\n`+
    `  Fjern (${FAR_LBL}):  c = ${c}       d = ${d2}   (n=${c+d2})\n\n`+
    `OR = (a×d) / (b×c) = (${a}×${d2}) / (${b}×${c}) = ${or!=null?or.toFixed(4):'-'}\n\n`+
    `Eksakt (betinget) 95 % KI = [${lo!=null?lo.toFixed(4):'-'}; ${hi!=null?(isFinite(hi)?hi.toFixed(4):'∞'):'-'}]\n`+
    `  Beregnet ud fra den ikke-centrale hypergeometriske fordeling – gyldig også ved små celletal.\n`+
    (se?`Til sammenligning, Woolf (normalapproksimation): SE(ln OR) = √(1/a+1/b+1/c+1/d) = ${se.toFixed(4)},\n  95 % KI = [${wLo.toFixed(4)}; ${wHi.toFixed(4)}] – upålidelig når en celle er lille.`:'');

  // ── 4. Signifikanstest: Fisher (eksakt) når χ² ikke er gyldig ─
  const cA=a, cB=b, cC=c, cD=d2, cN=a+b+c+d2;
  const denom=(cA+cB)*(cC+cD)*(cA+cC)*(cB+cD);
  const chi2=cN>0&&denom>0?cN*Math.pow(cA*cD-cB*cC,2)/denom:0;
  const pPearson = denom>0 ? chiP(chi2,1) : null;
  const minExp = denom>0 ? Math.min((cA+cB)*(cA+cC), (cA+cB)*(cB+cD), (cC+cD)*(cA+cC), (cC+cD)*(cB+cD)) / cN : null;
  const pFisher = denom>0 ? fisherExact(cA,cB,cC,cD) : null;
  const useFisher = minExp != null && minExp < 5;
  const pv = useFisher ? pFisher : pPearson;
  document.getElementById('chi-v').textContent = denom>0 ? chi2.toFixed(2) : '–';
  document.getElementById('chi-p').textContent = pv!=null ? fmtP(pv) : '–';
  document.getElementById('chi-df').textContent = denom>0 ? (useFisher ? 'Fisher' : 'Pearson χ²') : '–';
  const verd=document.getElementById('chi-verdict');
  const ic = name => `<svg class="icon icon-lg"><use href="#i-${name}"/></svg>`;
  const why = useFisher ? `<br><small>Mindste forventede celletal er ${minExp.toFixed(1)} (&lt; 5), så Pearsons χ² er ikke gyldig her. Derfor bruges Fishers eksakte test. Til sammenligning ville Pearsons χ² give p ${pPearson<0.001?'&lt; 0,001':'= '+fmtP(pPearson)}.</small>` : '';
  if (pv==null || cN<10) verd.innerHTML=`<div class="verdict verdict-ns"><span class="status status-pending">${ic('clock')}</span> <span><strong>For lille datamængde (n=${cN})</strong><br>Der mangler svar fra nær- og/eller fjernzonen.</span></div>`;
  else if(pv<0.05) verd.innerHTML=`<div class="verdict verdict-sig"><span class="status status-pos">${ic('check')}</span> <span><strong>H₀ forkastes (p ${pv<0.001?'&lt; 0,001':'= '+fmtP(pv)})</strong><br>Symptomandelen er statistisk signifikant forskellig mellem nær- og fjernzonen.${why}</span></div>`;
  else verd.innerHTML=`<div class="verdict verdict-ns"><span class="status status-warn">${ic('alert')}</span> <span><strong>H₀ kan ikke forkastes (p = ${fmtP(pv)})</strong><br>Forskellen er endnu ikke statistisk signifikant.${why}</span></div>`;
  const rNear=(cA+cB)?`${(cA/(cA+cB)*100).toFixed(1)} %`:'-';
  const rFar =(cC+cD)?`${(cC/(cC+cD)*100).toFixed(1)} %`:'-';
  renderKatex('chi-formula-math',
    `\\chi^{2} = \\dfrac{N\\,(ad - bc)^{2}}{(a+b)(c+d)(a+c)(b+d)} \\qquad \\text{df} = 1`);
  document.getElementById('chi-tbl').innerHTML=`<table class="dose-table"><thead><tr>
    <th></th><th>Symptomer: Ja</th><th>Symptomer: Nej</th><th>I alt</th><th>Rate</th></tr></thead><tbody>
    <tr><td class="dzone">Nær (1,25–5 km) <small style="color:var(--muted)">a, b</small></td><td>${cA}</td><td>${cB}</td><td>${cA+cB}</td><td class="drate">${rNear}</td></tr>
    <tr><td class="dzone">Fjern (7,5–25 km) <small style="color:var(--muted)">c, d</small></td><td>${cC}</td><td>${cD}</td><td>${cC+cD}</td><td class="drate">${rFar}</td></tr>
    <tr style="font-weight:600"><td>I alt N</td><td>${cA+cC}</td><td>${cB+cD}</td><td>${cN}</td><td></td></tr>
    </tbody></table>
    <div class="formula-num">a = ${cA},  b = ${cB},  c = ${cC},  d = ${cD},  N = ${cN}
Pearsons χ² = ${chi2.toFixed(4)},  p = ${pPearson!=null?pPearson.toPrecision(4):'-'}
Mindste forventede celletal = ${minExp!=null?minExp.toFixed(2):'-'}  (χ² kræver ≥ 5)
Fishers eksakte test (tosidet): p = ${pFisher!=null?pFisher.toPrecision(4):'-'}
Anvendt: ${useFisher?'Fisher':'Pearson χ²'}</div>`;

  // ── 5. Conclusion ─────────────────────────────────────────
  const main = A5 || L5;
  const lrSig = !!(main && main.hi < 1);
  const nfSig = pv != null && pv < 0.05 && or > 1;
  const change = (L5 && A5) ? (A5.or / L5.or - 1) * 100 : null; // ændring på OR-skalaen (change-in-estimate)
  const strong = lrSig && nfSig;
  window.__resultStats = { n, crude5: L5, adj5: A5, or, exactCI: [lo, hi], woolfCI: [wLo, wHi], chi2, pPearson, pFisher, minExp, useFisher, wls: reg && { slope: reg.slope, lo: reg.lo, hi: reg.hi, p: reg.p, r2: reg.r2 } };
  document.getElementById('concl-body').innerHTML=`
  <p style="color:var(--muted);font-size:.92rem;line-height:1.8;margin-bottom:1rem">Analysen af <strong>${n} beboerrespondenter</strong> viser:</p>
  <div class="concl-grid">
    <div class="concl-item"><div class="concl-n">1.</div>
      <div style="font-weight:600;margin-bottom:.25rem;font-size:.95rem;color:var(--text)">Afstand og symptomer</div>
      <div class="concl-desc">${main ? `OR ${fmtN(main.or)} pr. 5 km (95 % KI ${fmtN(main.lo)}–${fmtN(main.hi)}, p ${main.p<0.001?'< 0,001':'= '+fmtP(main.p)})${A5?', justeret':''}. ${lrSig?'Færre symptomer jo længere væk – statistisk signifikant.':'Endnu ikke statistisk signifikant.'}` : 'Kræver flere svar.'}</div>
    </div>
    <div class="concl-item"><div class="concl-n">2.</div>
      <div style="font-weight:600;margin-bottom:.25rem;font-size:.95rem;color:var(--text)">Nær vs. fjern</div>
      <div class="concl-desc">${or!=null && lo!=null ? `OR ${fmtN(or)} (eksakt 95 % KI ${fmtN(lo)}–${fmtN(hi)}). ${useFisher?'Fishers test':'χ²-test'}: p ${pv<0.001?'< 0,001':'= '+fmtP(pv)}. ${nfSig?'Signifikant forskel.':'Endnu ikke signifikant.'}` : 'Kræver svar fra begge zoner.'}</div>
    </div>
    <div class="concl-item"><div class="concl-n">3.</div>
      <div style="font-weight:600;margin-bottom:.25rem;font-size:.95rem;color:var(--text)">Confounding</div>
      <div class="concl-desc">${change!=null ? `Justering for alder, rygning, vejtrafikstøj og bopælstid ændrer afstandseffekten med ${Math.abs(change).toFixed(0)} % (OR ${fmtN(L5.or)} → ${fmtN(A5.or)}). ${Math.abs(change)<=10?'De målte baggrundsfaktorer forklarer ikke mønsteret.':'Baggrundsfaktorerne forklarer en del af mønsteret.'}` : 'Kræver flere komplette svar.'}</div>
    </div>
  </div>
  <div class="notice notice-warn" style="margin:0">
    <strong>Anbefaling:</strong>
    ${strong
      ? `Data viser en statistisk signifikant sammenhæng mellem afstand til lufthavnen og selvrapporterede symptomer, som består efter justering for de målte baggrundsfaktorer – i overensstemmelse med Bradford Hills dosis-respons-kriterium. En borgerundersøgelse kan ikke alene bevise årsagssammenhæng (selvudvalgte deltagere og selvrapporterede symptomer), men resultaterne begrunder en officiel undersøgelse. De bør fremsendes til <strong>Miljøstyrelsen</strong> og <strong>Styrelsen for Patientsikkerhed</strong> med krav om en registerbaseret epidemiologisk undersøgelse af lufthavnsnære beboeres helbred – herunder kobling til CPR-registret og Landspatientregisteret.`
      : `Resultaterne er endnu ikke statistisk robuste på alle punkter – fortsæt dataindsamlingen. Når datamaterialet er tilstrækkeligt, bør det fremsendes til <strong>Miljøstyrelsen</strong> og <strong>Styrelsen for Patientsikkerhed</strong>.`}
    ${n<50?' <em>Del linket – jo flere svar, jo stærkere evidens.</em>':''}
  </div>`;
}

// ── KaTeX renderer (safe even if KaTeX hasn't loaded yet) ────
function renderKatex(elId, tex) {
  const el = document.getElementById(elId);
  if (!el) return;
  const tryRender = () => {
    if (typeof katex === 'undefined') return setTimeout(tryRender, 80);
    try {
      katex.render(tex, el, { displayMode: true, throwOnError: false, output: 'html' });
    } catch (e) {
      el.textContent = tex;
    }
  };
  tryRender();
}

// ── Confounder analysis ───────────────────────────────────────
function isSmoker(d) {
  const s = d.smoking || '';
  // Handle both old schema (Ex-ryger…) and new schema (Nej, men har røget / Ja, nuværende ryger)
  return s.startsWith('Ja') || s.startsWith('Ex-ryger') || s === 'Nej, men har røget';
}
function isHighTraffic(d) {
  const t = d.traffic || '';
  // Handle both old schema (Kraftig trafikstøj) and new schema (Ja, i høj grad / Ja, i nogen grad)
  return t === 'Kraftig trafikstøj' || t === 'Ja, i høj grad' || t === 'Ja, i nogen grad';
}
// Approximate midpoint of age band, used for stratification
function ageMid(d) {
  const a = d.age || '';
  if (a === 'Under 18')   return 16;
  if (a === '18-30 år' || a === '18–30 år') return 24;
  if (a === '31-45 år' || a === '31–45 år') return 38;
  if (a === '46-60 år' || a === '46–60 år') return 53;
  if (a === 'Over 60 år') return 68;
  // legacy bins from older test data
  if (a === '18-29') return 24;
  if (a === '30-39') return 35;
  if (a === '40-49') return 45;
  if (a === '50-59') return 55;
  if (a === '60-69') return 65;
  if (a === '70+')   return 75;
  return null;
}
function isYounger(d) { const m = ageMid(d); return m !== null && m < 46; }
function isOlder(d)   { const m = ageMid(d); return m !== null && m >= 46; }

function updateConfounders(docs) {
  const el = document.getElementById('confounder-body');
  if (!el) return;

  const resDocs   = docs.filter(d => !isEmployee(d));
  const RES_BANDS = DIST_BANDS.filter(b => b !== EMPLOYEE_BAND);

  // Subset: answered smoking/traffic/age questions
  const withSmoking = resDocs.filter(d => d.smoking);
  const withTraffic = resDocs.filter(d => d.traffic);
  const withAge     = resDocs.filter(d => ageMid(d) !== null);
  const neverSmoke  = withSmoking.filter(d => !isSmoker(d));
  const noHighTraff = withTraffic.filter(d => !isHighTraffic(d));
  const younger     = withAge.filter(isYounger);
  const older       = withAge.filter(isOlder);
  const cleanSubset = resDocs.filter(d => d.smoking && !isSmoker(d) && d.traffic && !isHighTraffic(d));

  // ══ Del A: Mantel-Haenszel justeret odds ratio (nær vs. fjern) ══
  // Bygger en 2×2-tabel (nær/fjern × symptom/ingen) for et givent subset.
  const NEAR_BANDS = ['1.25-3 km','3-5 km'], FAR_BANDS = ['7.5-15 km','15-25 km'];
  function table2x2(subset) {
    const near = subset.filter(d => NEAR_BANDS.includes(d.dist_band));
    const far  = subset.filter(d => FAR_BANDS.includes(d.dist_band));
    const aS = near.filter(hasSym).length, cS = far.filter(hasSym).length;
    return { a: aS, b: near.length - aS, c: cS, d: far.length - cS };
  }

  const crude  = mhOddsRatio([ table2x2(resDocs) ]);                       // ujusteret
  const ageMH  = mhOddsRatio([ table2x2(younger),    table2x2(older)    ]);
  const smMH   = mhOddsRatio([ table2x2(neverSmoke), table2x2(withSmoking.filter(isSmoker)) ]);
  const trMH   = mhOddsRatio([ table2x2(noHighTraff), table2x2(withTraffic.filter(isHighTraffic)) ]);

  const fullDocs   = resDocs.filter(d => ageMid(d) !== null && d.smoking && d.traffic);
  const fullStrata = [];
  [true,false].forEach(ag => [true,false].forEach(sm => [true,false].forEach(tr => {
    const sub = fullDocs.filter(d => isYounger(d) === ag && isSmoker(d) === sm && isHighTraffic(d) === tr);
    if (sub.length) fullStrata.push(table2x2(sub));
  })));
  const fullMH = mhOddsRatio(fullStrata);

  const FAR_T  = resDocs.filter(d => FAR_BANDS.includes(d.dist_band)).length;
  const NEAR_T = resDocs.filter(d => NEAR_BANDS.includes(d.dist_band)).length;
  const crudeOR = crude.or;
  const fmtOR = mh => (mh && mh.or !== null) ? mh.or.toFixed(2) + '×' : '–';
  const fmtCI = mh => (mh && mh.or !== null && mh.lo) ? `[${mh.lo.toFixed(2)}; ${mh.hi.toFixed(2)}]` : '–';
  function mhVerdict(mh) {
    const ic = name => `<svg class="icon" style="margin-right:.3rem"><use href="#i-${name}"/></svg>`;
    if (!mh || mh.or === null) {
      // OR kan kun beregnes hvis mindst ét informativt lag har både 'fjern+symptom' og 'nær uden symptom'.
      // Skeln mellem "for få svar i alt" og "fjernzonen for tynd til denne stratificering".
      if (!mh || mh.nTot < 20)
        return `<span class="status status-pending">${ic('clock')}For få svar (n=${mh?.nTot ?? 0})</span>`;
      return `<span class="status status-warn">${ic('alert')}Ikke estimerbar endnu - fjernzonen (n=${FAR_T}) er for lille til denne stratificering</span>`;
    }
    if (!crudeOR) return `<span class="status status-pending">${ic('clock')}Mangler ujusteret OR</span>`;
    const change = (mh.or - crudeOR) / crudeOR;
    // Konventionel "change-in-estimate"-grænse: ≤10 % ændring = ingen væsentlig confounding.
    if (mh.or > 1.2 && Math.abs(change) <= 0.10)
      return `<span class="status status-pos">${ic('check')}Effekt robust – ændres ${Math.abs(change*100).toFixed(0)} %</span>`;
    if (mh.or > 1.2)
      return `<span class="status status-pos">${ic('check')}Effekt består (justeret ${change>0?'+':''}${(change*100).toFixed(0)} %)</span>`;
    return `<span class="status status-warn">${ic('alert')}Effekt svækkes ved justering</span>`;
  }
  function mhRow(label, sublabel, mh, verdictHtml, isHeader=false) {
    return `<tr${isHeader?' style="border-top:2px solid var(--border)"':''}>
      <td class="dzone">${isHeader?'<strong>':''}${label}${isHeader?'</strong>':''}${sublabel?`<br><small style="font-weight:400;color:var(--muted)">${sublabel}</small>`:''}</td>
      <td class="drate">${fmtOR(mh)}</td>
      <td>${fmtCI(mh)}</td>
      <td>${mh?.nTot ?? 0}</td>
      <td style="font-size:.79rem">${verdictHtml}</td>
    </tr>`;
  }

  const mhEl = document.getElementById('mh-body');
  if (mhEl) {
    // Kan den fuldt justerede model beregnes med det nuværende fjern-sample?
    const fullOk = !!(fullMH && fullMH.or !== null);
    mhEl.innerHTML = `
      ${forestPlot([
        { label:'Ujusteret', sub:'Nær vs. fjern', m:crude, ref:true },
        { label:'Justeret for alder', m:ageMH },
        { label:'Justeret for rygning', m:smMH },
        { label:'Justeret for vejtrafikstøj', m:trMH },
        { label:'Fuldt justeret', sub:'Alle tre faktorer', m:fullMH, bold:true },
      ])}
      <table class="dose-table" style="margin-bottom:1rem">
        <thead><tr><th>Model</th><th>OR</th><th>95 % KI</th><th>n</th><th>Fortolkning</th></tr></thead>
        <tbody>
          ${mhRow('Ujusteret','Nær 1,25–5 km vs. fjern 7,5–25 km', crude, '<span style="color:var(--muted)">Referencelinje</span>')}
          ${mhRow('Justeret for alder','Strata: &lt;46 / ≥46 år', ageMH, mhVerdict(ageMH))}
          ${mhRow('Justeret for rygning','Strata: aldrig / nogensinde ryger', smMH, mhVerdict(smMH))}
          ${mhRow('Justeret for vejtrafikstøj','Strata: lav / høj trafikstøj', trMH, mhVerdict(trMH))}
          ${mhRow('Fuldt justeret','Alder × rygning × vejtrafikstøj', fullMH, mhVerdict(fullMH), true)}
        </tbody>
      </table>
      <div class="rr-interp" style="border-left-color:var(--navy-light)">
        <strong>Sådan læses tabellen:</strong> Den <strong>ujusterede</strong> OR er odds ratio for symptomer nær vs. fjern lufthavnen, uden hensyn til baggrundsfaktorer. De justerede rækker pooler den <em>samme</em> nær-vs-fjern-sammenligning <em>inden for</em> strata af hver confounder (Mantel-Haenszel), så fx en skæv aldersfordeling mellem nær- og fjernzone ikke kan skabe et falsk signal. <strong>Forbliver den justerede OR tæt på den ujusterede og stadig &gt; 1, er mønsteret ikke forklaret af confounding.</strong> Falder OR derimod mod 1,0 ved justering, forklarede confounderen en del af effekten. ${crude.or!=null?'I diagrammet øverst er hver model et punkt med sit 95 %-konfidensinterval på logaritmisk skala; den lodrette linje ved 1,0 betyder "ingen forskel".':''}${fullOk ? '' : ` En <em>fuldt</em> justeret model kræver flere svar fra fjernzonen (nu n=${FAR_T}), før den kan beregnes.`}
        <div style="margin-top:.55rem;font-size:.84rem;border-top:1px solid var(--border);padding-top:.5rem">Intervallerne her er normalapproksimationer, og med kun ${FAR_T} svar i fjernzonen er de brede og usikre. Den logistiske regression i afsnit 2 justerer for de samme faktorer ved at bruge <em>alle</em> svar og er hovedanalysen.</div>
      </div>
      <details style="margin-top:.9rem">
        <summary>Beregningsgrundlag - Mantel-Haenszel-formel og strata</summary>
        <div id="mh-formula-math" class="formula-katex"></div>
        <div id="mh-formula" class="formula-num"></div>
      </details>`;

    renderKatex('mh-formula-math',
      `\\text{OR}_{MH} = \\dfrac{\\sum_i a_i d_i / n_i}{\\sum_i b_i c_i / n_i} \\\\[0.5em]` +
      `\\text{KI}_{95\\%} = \\exp\\!\\left(\\ln\\text{OR}_{MH} \\pm 1{,}96\\,\\sqrt{\\widehat{\\operatorname{Var}}(\\ln\\text{OR}_{MH})}\\right)`
    );
    const mhFx = document.getElementById('mh-formula');
    if (mhFx) {
      mhFx.textContent = (fullMH.terms && fullMH.terms.length)
        ? `Fuldt justeret model - bidrag pr. stratum (a=nær+symptom, b=nær+ingen, c=fjern+symptom, d=fjern+ingen):\n`
          + fullMH.terms.map((t,i)=>`  Stratum ${i+1}:  a=${t.a}  b=${t.b}  c=${t.c}  d=${t.d}  (n=${t.ni})  →  aᵢdᵢ/nᵢ = ${t.R.toFixed(3)},  bᵢcᵢ/nᵢ = ${t.S.toFixed(3)}`).join('\n')
          + `\n\n  Σ aᵢdᵢ/nᵢ = ${fullMH.sumR.toFixed(3)}     Σ bᵢcᵢ/nᵢ = ${fullMH.sumS.toFixed(3)}`
          + (fullMH.or !== null
              ? `\n  OR_MH = ${fullMH.sumR.toFixed(3)} / ${fullMH.sumS.toFixed(3)} = ${fullMH.or.toFixed(3)}`
                + `\n  95 % KI = [${fullMH.lo.toFixed(3)}; ${fullMH.hi.toFixed(3)}]   (Robins-Breslow-Greenland-varians)`
              : `\n  OR_MH = ${fullMH.sumR.toFixed(3)} / ${fullMH.sumS.toFixed(3)} → ikke defineret (nævneren er 0).`
                + `\n\n  Med fuld stratificering (alder × rygning × vejtrafikstøj) fordeles fjernzonens ${FAR_T} svar på op til 8 lag.`
                + `\n  Ingen af de informative lag indeholder samtidig et 'fjern + symptom'- og et 'nær uden symptom'-svar,`
                + `\n  så Σ bᵢcᵢ/nᵢ = 0 og forholdet kan ikke beregnes. De enkeltvise justeringer ovenfor er derfor`
                + `\n  det mest robuste, datamaterialet tillader nu. Flere svar fra > 7,5 km vil gøre modellen estimerbar.`)
        : 'Endnu ikke nok svar med fuldstændige baggrundsoplysninger (alder + rygning + vejtrafikstøj) til den fuldt justerede model. Del linket for at indsamle flere svar.';
    }
  }

  // ══ Del B: Afstandseffekt pr. undergruppe (logistisk regression i hver gruppe) ══
  // Samme model som hovedanalysen (afsnit 2), men kørt separat i hver undergruppe.
  // Erstatter den tidligere lineære hældning over 5 zonepunkter, som ikke kunne testes meningsfuldt.
  const sub5 = subset => distanceModels(subset).crude5;
  const groups = [
    { label:"Alle beboere", sub:"Reference", g:sub5(resDocs), n:resDocs.length, ref:true },
    { label:"Aldrigrygere", g:sub5(neverSmoke), n:neverSmoke.length },
    { label:"Ingen/lav vejtrafikstøj", g:sub5(noHighTraff), n:noHighTraff.length },
    { label:"Yngre (<46 år)", g:sub5(younger), n:younger.length },
    { label:"Ældre (≥46 år)", g:sub5(older), n:older.length },
    { label:"Aldrigrygere uden trafikstøj", sub:"Begge dele", g:sub5(cleanSubset), n:cleanSubset.length, bold:true },
  ];
  const ic2 = name => `<svg class="icon" style="margin-right:.3rem"><use href="#i-${name}"/></svg>`;
  const verdictB = x => {
    if (x.ref) return '<span style="color:var(--muted)">Referencelinje</span>';
    if (!x.g || x.n < 20) return `<span class="status status-pending">${ic2("clock")}For få svar (n=${x.n})</span>`;
    if (x.g.hi < 1) return `<span class="status status-pos">${ic2("check")}Signifikant fald med afstand</span>`;
    if (x.g.or < 1) return `<span class="status status-warn">${ic2("clock")}Samme retning, men usikkert</span>`;
    return `<span class="status status-warn">${ic2("alert")}Intet fald i denne gruppe</span>`;
  };
  el.innerHTML = `
    ${forestPlot(groups.map(x => ({ label:x.label, sub:x.sub, m:x.g, ref:x.ref, bold:x.bold })),
      { left:"← færre symptomer længere væk", right:"flere symptomer længere væk →" })}
    <table class="dose-table" style="margin-bottom:1rem">
      <thead><tr><th>Undergruppe</th><th>n</th><th>OR pr. 5 km</th><th>95 % KI</th><th>Fortolkning</th></tr></thead>
      <tbody>
        ${groups.map(x => `<tr${x.bold?' style="border-top:2px solid var(--border)"':''}>
          <td class="dzone">${x.bold?"<strong>":""}${x.label}${x.bold?"</strong>":""}</td><td>${x.n}</td>
          <td class="drate">${x.g?fmtN(x.g.or):"–"}</td><td>${x.g?`[${fmtN(x.g.lo)}; ${fmtN(x.g.hi)}]`:"–"}</td>
          <td style="font-size:.82rem">${verdictB(x)}</td></tr>`).join("")}
      </tbody>
    </table>
    <div class="rr-interp" style="border-left-color:var(--stoj)">
      <strong>Fortolkning:</strong> Hvis oddsen for symptomer også falder med afstanden <em>inden for</em> hver undergruppe – blandt aldrigrygere, dem uden vejtrafikstøj og i begge aldersgrupper – kan mønsteret ikke forklares af forskelle i rygning, trafikstøj eller alder mellem zonerne. Mindre grupper giver bredere intervaller; "samme retning, men usikkert" betyder, at gruppen peger samme vej, men har for få svar til et sikkert resultat. <strong>Alder</strong> er især vigtig for kræft og hjerte-karsygdomme, hvor baggrundsrisikoen stiger kraftigt med årene.
    </div>`;
  window.__resultStats = { ...(window.__resultStats || {}), subgroups: groups.map(x => ({ label:x.label, n:x.n, g:x.g })) };
}

// ── Signatursymptomer (specificitet) ─────────────────────────
// Hovedpine + kvalme er fysiologiske, relativt specifikke symptomer. Generel
// støjgene/søvnforstyrrelse er uspecifik og forventelig ved enhver støjkilde -
// at de specifikke symptomer er hyppigere TÆT på lufthavnen er et stærkere
// kausalt fingeraftryk. Vi viser prævalens nær (1,25-5 km) vs. fjern (7,5-25 km).
// Hver post kan matche flere svarmuligheder (fx to slags "hovedpine"): tælles hvis MINDST én er afkrydset.
const SIGNATURE_SYMS = [
  { label:'Hovedpine', vals:['Hovedpine eller trykfornemmelse i hovedet ved kraftig flystøj','Hovedpine'] },
  { label:'Kvalme eller utilpashed',        vals:['Kvalme eller utilpashed'] },
  { label:'Irritation i øjne, næse, svælg', vals:['Irritation i øjne, næse eller svælg'] },
];
function updateUnique(docs) {
  const el = document.getElementById('unique-sym-body');
  if (!el) return;
  const resDocs = docs.filter(d => !isEmployee(d));
  const n = resDocs.length;
  if (!n) { el.innerHTML = '<div class="notice notice-warn">Endnu ingen beboersvar.</div>'; return; }

  const has  = (d, vals) => ['stoj','luft','psyko'].some(cat => (d[cat]||[]).some(v => vals.includes(v)));
  const near = resDocs.filter(d => ['1.25-3 km','3-5 km'].includes(d.dist_band));
  const far  = resDocs.filter(d => ['7.5-15 km','15-25 km'].includes(d.dist_band));
  const pct  = (arr, vals) => arr.length ? arr.filter(d => has(d, vals)).length / arr.length * 100 : null;
  const cell = v => v === null ? '<td class="drate">-</td>' : `<td class="drate">${v.toFixed(1)} %</td>`;
  const farReliable = far.length >= 10; // fjernzonen er lige nu tyndt besat

  const rows = SIGNATURE_SYMS.map(s => {
    const pNear = pct(near, s.vals), pFar = pct(far, s.vals), pAll = pct(resDocs, s.vals);
    // Nær/fjern-forhold: kun meningsfuldt hvis fjernzonen har nok svar OG >0 %.
    let ratioCell;
    if (pNear === null || pFar === null) ratioCell = '<td class="drate">-</td>';
    else if (!farReliable)               ratioCell = '<td class="drate" style="color:var(--muted)">for få fjern-svar</td>';
    else if (pFar === 0 && pNear > 0)    ratioCell = '<td class="drate"><strong>kun nær</strong></td>';
    else if (pFar === 0)                 ratioCell = '<td class="drate">-</td>';
    else                                 ratioCell = `<td class="drate"><strong>${(pNear/pFar).toFixed(1)}×</strong></td>`;
    return `<tr>
      <td class="dzone">${s.label}</td>
      ${cell(pNear)}${cell(pFar)}${cell(pAll)}
      ${ratioCell}
    </tr>`;
  }).join('');

  el.innerHTML = `
    <table class="dose-table" style="margin-bottom:.9rem">
      <thead><tr>
        <th>Signatursymptom</th>
        <th>Nær<br><small style="font-weight:400;color:var(--muted)">1,25–5 km (n=${near.length})</small></th>
        <th>Fjern<br><small style="font-weight:400;color:var(--muted)">7,5–25 km (n=${far.length})</small></th>
        <th>Alle<br><small style="font-weight:400;color:var(--muted)">(n=${n})</small></th>
        <th>Nær/fjern</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="rr-interp" style="border-left-color:var(--luft)">
      <strong>Hvorfor er disse symptomer afgørende?</strong> Søvnforstyrrelse, irritabilitet og generel støjgene er <em>uspecifikke</em> - de optræder ved næsten enhver støjkilde og kan ikke i sig selv adskille lufthavnen fra fx vejtrafik. Derimod er <strong>hovedpine, kvalme og slimhindeirritation</strong> fysiologiske reaktioner, der typisk knyttes til <em>luftbåren</em> forurening (ultrafine partikler og dampe fra jetbrændstof). Forekomsten i <strong>nærzonen</strong> (kolonnen "Nær") er det stærke signal - et langt mere specifikt kausalt fingeraftryk end støjgene alene. Det er denne kombination, der gør undersøgelsens fund usædvanligt.
      ${!farReliable?`<br><span class="status status-warn" style="margin-top:.4rem;display:inline-flex"><svg class="icon" style="margin-right:.3rem"><use href="#i-alert"/></svg>Fjernzonen har kun ${far.length} svar - et præcist nær/fjern-forhold kræver flere svar fra &gt; 7,5 km. Nær-tallene står dog på solidt grundlag (n=${near.length}).</span>`:''}
    </div>`;
}

// ── Full refresh ──────────────────────────────────────────────
function refreshResults() {
  console.log('[Results] refreshResults() kaldt.');
  if (!rMap) {
    initResultsMap();
  } else {
    setTimeout(() => { rMap.invalidateSize(); }, 150);
  }
  if (_latestDocs !== null) {
    console.log(`[Results] Genrenderer med ${_latestDocs.length} cached docs.`);
    updateAll(_latestDocs);
    updateScientific(_latestDocs);
    updateUnique(_latestDocs);
    updateConfounders(_latestDocs);
    if (rMap) updateResultsMap(_latestDocs);
  } else {
    console.warn('[Results] Ingen data i cache endnu.');
  }
}
registerResultsRefresh(refreshResults);

// ── CSV Download ──────────────────────────────────────────────
window.downloadCSV = () => {
  if (!_latestDocs || _latestDocs.length === 0) {
    alert('Ingen data at downloade endnu.'); return;
  }
  // Build a flat, analysis-friendly CSV
  const cols = [
    // Placering er bevidst kun område (zone + retning) - ingen koordinater/eksakt afstand.
    'dist_band','dir',
    'years','age','smoking','smoking_years','traffic','is_employee',
    'stoj_sev','luft_sev','onset','onset_luft','got_worse','got_worse_luft',
    // Symptom presence flags (0/1) - one column per category
    'has_stoj','has_luft','has_psyko','has_kronisk',
    // Aggregate counts
    'n_stoj','n_luft','n_psyko','n_kronisk',
    // All symptom arrays as pipe-separated text
    'stoj_items','luft_items','psyko_items','kronisk_items'
  ];
  const esc = v => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [cols.join(',')];
  _latestDocs.forEach(d => {
    const stojArr    = d.stoj    || [];
    const luftArr    = d.luft    || [];
    const psykoArr   = d.psyko   || [];
    const kroniskArr = d.kronisk || [];
    rows.push([
      esc(d.dist_band),
      esc(d.dir),
      esc(d.years),
      esc(d.age),
      esc(d.smoking),
      esc(d.smoking_years),
      esc(d.traffic),
      esc(d.is_employee ? 1 : 0),
      esc(d.stoj_sev ?? ''),
      esc(d.luft_sev ?? ''),
      esc(d.onset),
      esc(d.onset_luft),
      esc(d.got_worse),
      esc(d.got_worse_luft),
      esc(stojArr.length    > 0 ? 1 : 0),
      esc(luftArr.length    > 0 ? 1 : 0),
      esc(psykoArr.length   > 0 ? 1 : 0),
      esc(kroniskArr.length > 0 ? 1 : 0),
      esc(stojArr.length),
      esc(luftArr.length),
      esc(psykoArr.length),
      esc(kroniskArr.length),
      esc(stojArr.join('|')),
      esc(luftArr.join('|')),
      esc(psykoArr.join('|')),
      esc(kroniskArr.join('|')),
    ].join(','));
  });
  const blob = new Blob([rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url;
  a.download = `cph-lufthavn-data-${new Date().toISOString().slice(0,10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  console.log(`[Results] CSV downloadet: ${_latestDocs.length} rækker.`);
};


// ── Indlæsningsstatus (banner øverst i resultatfanen) ─────────
// Live-data kræver: scripts → reCAPTCHA/App Check-token → Firestore. Det tager typisk 2–3 s;
// brugeren skal kunne se, at der sker noget – og få en forståelig besked, hvis det fejler.
function setDataStatus(state, info = {}) {
  const el = document.getElementById('data-status'), tx = document.getElementById('data-status-text');
  if (!el || !tx) return;
  el.className = 'data-status' + (state === 'ready' ? '' : ' is-' + state);
  const n = info.n != null ? ` (${info.n} svar)` : '';
  const retry = '<button class="btn-secondary" type="button" onclick="location.reload()">Prøv igen</button>';
  if (state === 'loading') tx.textContent = 'Henter svar fra databasen …';
  else if (state === 'cache') tx.textContent = `Viser svarene fra dit sidste besøg${n} – henter de nyeste …`;
  else if (state === 'slow') tx.innerHTML = 'Det tager længere end normalt at hente svarene. Bruger du VPN, en adblocker eller streng privatlivsbeskyttelse, kan det blokere forbindelsen.<span style="display:block;margin-top:.5rem">' + retry + '</span>';
  else if (state === 'error') tx.innerHTML = (info.hasData
      ? '<strong>Kunne ikke hente de nyeste svar</strong> – viser de senest hentede.'
      : '<strong>Svarene kunne ikke hentes.</strong>')
    + ' Det skyldes oftest en VPN, en adblocker eller streng privatlivsbeskyttelse, som blokerer databasens sikkerhedstjek. Prøv at genindlæse siden eller åbne den i en anden browser.'
    + (info.code ? ` <small style="color:var(--muted)">(fejlkode: ${info.code})</small>` : '')
    + '<span style="display:block;margin-top:.5rem">' + retry + '</span>';
}

if (db) {
  console.log('[Results] Opretter onSnapshot-lytter…');
  setDataStatus('loading');
  const slowTimer = setTimeout(() => { if (_latestDocs === null) setDataStatus('slow'); }, 12000);
  // includeMetadataChanges: så vi også får besked, når gemte (cache) data er bekræftet af serveren.
  onSnapshot(query(collection(db,'responses')), { includeMetadataChanges: true }, snap => {
    const fromCache = snap.metadata.fromCache;
    const docs = snap.docs.map(d=>d.data());
    if (fromCache && docs.length === 0) return;          // tom cache ved første besøg – vent på serveren
    clearTimeout(slowTimer);
    setDataStatus(fromCache ? 'cache' : 'ready', { n: docs.length });
    const changed = _latestDocs === null || snap.docChanges().length > 0;
    console.log(`[Results] onSnapshot: ${docs.length} docs (${snap.docChanges().length} ændringer, ${fromCache ? 'cache' : 'server'}).`);
    if (!changed) return;                                  // kun metadata ændret – intet at tegne om
    _latestDocs = docs;
    populateDataLists(docs);
    const tab = document.getElementById('tab-results');
    if (tab?.classList.contains('active')) {
      console.log('[Results] Tab aktiv - opdaterer live.');
      updateAll(docs);
      updateScientific(docs);
      updateUnique(docs);
      updateConfounders(docs);
    } else {
      console.log('[Results] Tab skjult - data cached.');
    }
  }, err => {
    clearTimeout(slowTimer);
    console.error('[Results] ❌ onSnapshot fejl:', err.code, err.message);
    setDataStatus('error', { code: err.code, hasData: _latestDocs !== null });
  });
} else {
  _latestDocs = [];
  setDataStatus('error', { code: 'firebase-init' });
  updateAll([]);
}
