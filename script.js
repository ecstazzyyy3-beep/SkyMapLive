/* ═══════════════════════════════════════════════════════════
   SkyMapLive v6.0  —  @UkraineAlarmSignal
   · Всі 25 областей України з реальними полігонами
   · Замість іконок — кружки з кількістю загроз
   · Клік на кружок → бокова панель зі списком загроз
   · Canvas рендер, черга Nominatim, без симуляцій
   ═══════════════════════════════════════════════════════════ */
'use strict';

/* ──────────────────────────────────────────────────────────
   1. КОНФІГ
────────────────────────────────────────────────────────── */
const CFG = {
  CENTER: [48.9, 31.0],
  ZOOM:   6,
  TTL:    60 * 60 * 1000,        // 1 год — після цього загроза "старіє"
  POLL:   30 * 1000,             // опитування Telegram
  NOM:    'https://nominatim.openstreetmap.org/search',
  NOM_DELAY: 1200,               // мс між запитами до Nominatim
  TG:     'UkraineAlarmSignal',
  PROXIES: [
    u => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
    u => `https://corsproxy.io/?${encodeURIComponent(u)}`,
    u => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`,
  ],
};

/* ──────────────────────────────────────────────────────────
   2. ТИПИ ЗАГРОЗ з ключовими словами
────────────────────────────────────────────────────────── */
const TYPES = {
  alarm_clear: {
    emoji:'🟢', label:'Відбій тривоги', priority:0,
    kw:['відбій','all clear','скасовано тривог','тривогу скасован','відбій повітряної','🟢','відновлення руху'],
  },
  alarm_start: {
    emoji:'🔴', label:'Тривога оголошена', priority:1,
    kw:['тривога','тривогу','оголошена тривога','оголошено тривог','повітряна тривога','повітряної тривог','🔴','air alarm','air raid','sirens','загроза ракетного','загроза балістич'],
  },
  drone: {
    emoji:'🛸', label:'БпЛА / Дрон / Shahed', priority:2,
    kw:['бпла','дрон','шахед','shahed','uav','герань','геран','камікадзе','kamikaze','fpv','барраж','mavic','мavic','орлан','orlan','lancet','ланцет','zala','стрикс','strix','м-21','вгла'],
  },
  rocket: {
    emoji:'🚀', label:'Ракета / Балістична', priority:3,
    kw:['ракет','балістич','кинджал','іскандер','iskander','калібр','kalibr','крилат','х-101','х-22','х-55','х101','х22','х555','х32','кх-','р-300','скад','кинжал','гіперзвук','циркон','zircon','онікс'],
  },
  explosion: {
    emoji:'💥', label:'Вибух / Влучання', priority:4,
    kw:['вибух','вибухи','влучан','прильот','прилет','вибухнул','пролунав','пролунали','детонац','підрив','підірвано'],
  },
  aircraft: {
    emoji:'✈️', label:'Авіація / Літак', priority:5,
    kw:['літак','авіац','бомбардув','штурмов','су-24','су-25','су-27','су-34','су-35','ту-95','ту-160','ту-22','міг-31','a-50','а-50','іл-76'],
  },
  artillery: {
    emoji:'💣', label:'Артилерія / Обстріл', priority:6,
    kw:['артилер','обстріл','мінометн','гаубиц','рсзо','гради','смерч','ураган','торнадо','caesar','цезар','д-30','м777','арта '],
  },
  ppo: {
    emoji:'🛡️', label:'ППО / Перехоплення', priority:7,
    kw:['ппо','перехоплен','збито','знищено','зенітн','патріот','patriot','iris-t','nasams','s-300','с-300','стінгер','протиповітряна','засоби ппо'],
  },
  fire: {
    emoji:'🔥', label:'Пожежа / Руйнування', priority:8,
    kw:['пожеж','горить','горять','загорілос','руйнуван','зруйновано','зруйнована','обвал','підрив','завали','пошкоджен'],
  },
  infra: {
    emoji:'⚡', label:'Удар по інфраструктурі', priority:9,
    kw:['підстанц','електростанц','теплостанц','водостанц','інфраструктур','енергосистем','газопровід','нафтоперероб','залізнич','вокзал','аеропорт','дамба','гес ','гідроелектр'],
  },
  threat: {
    emoji:'⚠️', label:'Загроза / Увага', priority:10,
    kw:['загроза','попередження','увага!','небезпека','можливий удар','рухається','наближаєть','перетнул','виявлено','фіксуємо','зафіксовано'],
  },
};

function detectType(text) {
  const t = text.toLowerCase();
  // Відбій — найвищий пріоритет
  if (TYPES.alarm_clear.kw.some(k => t.includes(k))) return 'alarm_clear';
  if (TYPES.alarm_start.kw.some(k => t.includes(k))) return 'alarm_start';
  for (const key of ['rocket','aircraft','drone','explosion','ppo','fire','infra','artillery','threat']) {
    if (TYPES[key].kw.some(k => t.includes(k))) return key;
  }
  return 'threat';
}

/* ──────────────────────────────────────────────────────────
   3. ВСІ 25 ОБЛАСТЕЙ УКРАЇНИ
   forms[] — всі варіанти написання в повідомленнях
   (місто обласного центру + назва області + популярні скорочення)
────────────────────────────────────────────────────────── */
const REGIONS = [
  {
    id:'vinnytsia', name:'Вінницька область', short:'Вінниця',
    center:[49.233, 28.468],
    nominatim:'Vinnytsia Oblast, Ukraine',
    forms:['вінниця','вінниці','вінницею','вінниць','вінницька','вінницькій','вінницької','вінниччина','вінниччині','вінницька обл','вінницька область'],
  },
  {
    id:'volyn', name:'Волинська область', short:'Луцьк',
    center:[50.747, 25.325],
    nominatim:'Volyn Oblast, Ukraine',
    forms:['луцьк','луцька','луцьку','волинська','волинській','волинської','волинщина','волинщині','волинська обл','волинська область','волинь'],
  },
  {
    id:'dnipro', name:'Дніпропетровська область', short:'Дніпро',
    center:[48.464, 35.046],
    nominatim:'Dnipropetrovsk Oblast, Ukraine',
    forms:['дніпро','дніпром','дніпрі','дніпра','дніпропетровськ','дніпропетровська','дніпропетровській','дніпропетровської','дніпропетровщина','дніпровська обл','дніпропетровська обл','дніпропетровська область','днепр','днепре','дніпровська область','кривий ріг','кривому розі','кривого рогу'],
  },
  {
    id:'donetsk', name:'Донецька область', short:'Донецька',
    center:[48.015, 37.803],
    nominatim:'Donetsk Oblast, Ukraine',
    forms:['донецьк','донецька','донецьку','донецькій','донецької','доначина','донецька обл','донецька область','донбас','донбасі','краматорськ','краматорська','краматорськом','бахмут','бахмута','бахмуті','артемівськ','покровськ','покровська','покровськом','слов\'янськ','слов\'янська'],
  },
  {
    id:'zhytomyr', name:'Житомирська область', short:'Житомир',
    center:[50.254, 28.659],
    nominatim:'Zhytomyr Oblast, Ukraine',
    forms:['житомир','житомира','житомирі','житомирська','житомирській','житомирської','житомирщина','житомирщині','житомирська обл','житомирська область'],
  },
  {
    id:'zakarpattia', name:'Закарпатська область', short:'Ужгород',
    center:[48.620, 22.879],
    nominatim:'Zakarpattia Oblast, Ukraine',
    forms:['ужгород','ужгорода','ужгороді','закарпатська','закарпатській','закарпатської','закарпатська обл','закарпатська область','закарпаття','закарпатті'],
  },
  {
    id:'zaporizhzhia', name:'Запорізька область', short:'Запоріжжя',
    center:[47.838, 35.139],
    nominatim:'Zaporizhzhia Oblast, Ukraine',
    forms:['запоріжжя','запоріжжі','запоріжжям','запорізька','запорізькій','запорізької','запорізька обл','запорізька область','запорожье'],
  },
  {
    id:'ivano', name:'Івано-Франківська область', short:'Ів.-Франківськ',
    center:[48.922, 24.711],
    nominatim:'Ivano-Frankivsk Oblast, Ukraine',
    forms:['івано-франківськ','івано-франківська','івано-франківській','івано-франківської','івано-франківська обл','івано-франківська область','прикарпатська обл','прикарпатська область','прикарпаття','прикарпатті'],
  },
  {
    id:'kyiv_obl', name:'Київська область', short:'Київ обл.',
    center:[50.100, 30.200],
    nominatim:'Kyiv Oblast, Ukraine',
    forms:['київська','київській','київської','київщина','київщині','київська обл','київська область'],
  },
  {
    id:'kyiv_city', name:'Київ (місто)', short:'Київ',
    center:[50.450, 30.523],
    nominatim:'Kyiv city, Ukraine',
    forms:['київ','києва','киев','киева','київський','столиця'],
  },
  {
    id:'kirovograd', name:'Кіровоградська область', short:'Кропивницький',
    center:[48.507, 32.262],
    nominatim:'Kirovohrad Oblast, Ukraine',
    forms:['кропивницький','кропивницького','кропивницькому','кіровоградська','кіровоградській','кіровоградської','кіровоградщина','кіровоградська обл','кіровоградська область','кіровоград'],
  },
  {
    id:'luhansk', name:'Луганська область', short:'Луганська',
    center:[48.574, 39.307],
    nominatim:'Luhansk Oblast, Ukraine',
    forms:['луганськ','луганська','луганськом','луганській','луганської','луганщина','луганщині','луганська обл','луганська область','сєвєродонецьк','лисичанськ'],
  },
  {
    id:'lviv', name:'Львівська область', short:'Львів',
    center:[49.839, 24.029],
    nominatim:'Lviv Oblast, Ukraine',
    forms:['львів','львова','львові','львовом','львівська','львівській','львівської','галичина','галичині','львівська обл','львівська область'],
  },
  {
    id:'mykolaiv', name:'Миколаївська область', short:'Миколаїв',
    center:[46.975, 31.994],
    nominatim:'Mykolaiv Oblast, Ukraine',
    forms:['миколаїв','миколаєва','миколаєві','миколаємо','николаев','миколаївська','миколаївській','миколаївської','миколаївщина','миколаївська обл','миколаївська область'],
  },
  {
    id:'odesa', name:'Одеська область', short:'Одеса',
    center:[46.482, 30.723],
    nominatim:'Odessa Oblast, Ukraine',
    forms:['одеса','одесі','одеси','одесою','одесса','одеська','одеській','одеської','одещина','одещині','одеська обл','одеська область'],
  },
  {
    id:'poltava', name:'Полтавська область', short:'Полтава',
    center:[49.588, 34.551],
    nominatim:'Poltava Oblast, Ukraine',
    forms:['полтава','полтаві','полтавою','полтавах','полтавська','полтавській','полтавської','полтавщина','полтавщині','полтавська обл','полтавська область'],
  },
  {
    id:'rivne', name:'Рівненська область', short:'Рівне',
    center:[50.619, 26.251],
    nominatim:'Rivne Oblast, Ukraine',
    forms:['рівне','рівного','рівному','рівні','рівненська','рівненській','рівненської','рівненщина','рівненська обл','рівненська область'],
  },
  {
    id:'sumy', name:'Сумська область', short:'Суми',
    center:[50.907, 34.798],
    nominatim:'Sumy Oblast, Ukraine',
    forms:['суми','сумах','сумами','сумська','сумській','сумської','сумщина','сумщині','сумська обл','сумська область'],
  },
  {
    id:'ternopil', name:'Тернопільська область', short:'Тернопіль',
    center:[49.553, 25.594],
    nominatim:'Ternopil Oblast, Ukraine',
    forms:['тернопіль','тернополі','тернополем','тернополя','тернопільська','тернопільській','тернопільської','тернопільщина','тернопільська обл','тернопільська область'],
  },
  {
    id:'kharkiv', name:'Харківська область', short:'Харків',
    center:[49.993, 36.230],
    nominatim:'Kharkiv Oblast, Ukraine',
    forms:['харків','харкові','харкова','харківський','харьков','харькове','харькова','харківська','харківській','харківської','харківщина','харківщині','харківська обл','харківська область','ізюм','куп\'янськ','чугуїв','балаклія','лозова','богодухів'],
  },
  {
    id:'kherson', name:'Херсонська область', short:'Херсон',
    center:[46.635, 32.616],
    nominatim:'Kherson Oblast, Ukraine',
    forms:['херсон','херсона','херсоні','херсоном','херсонська','херсонській','херсонської','херсонщина','херсонщині','херсонська обл','херсонська область'],
  },
  {
    id:'khmelnytskyi', name:'Хмельницька область', short:'Хмельницький',
    center:[49.422, 26.987],
    nominatim:'Khmelnytskyi Oblast, Ukraine',
    forms:['хмельницький','хмельницького','хмельницькому','хмельницька','хмельницькій','хмельницької','хмельниччина','хмельниччині','хмельницька обл','хмельницька область'],
  },
  {
    id:'cherkasy', name:'Черкаська область', short:'Черкаси',
    center:[49.428, 32.061],
    nominatim:'Cherkasy Oblast, Ukraine',
    forms:['черкаси','черкас','черкасах','черкасами','черкаська','черкаській','черкаської','черкащина','черкащині','черкаська обл','черкаська область'],
  },
  {
    id:'chernivtsi', name:'Чернівецька область', short:'Чернівці',
    center:[48.292, 25.935],
    nominatim:'Chernivtsi Oblast, Ukraine',
    forms:['чернівці','чернівців','чернівцях','чернівецька','чернівецькій','чернівецької','буковина','буковині','чернівецька обл','чернівецька область'],
  },
  {
    id:'chernihiv', name:'Чернігівська область', short:'Чернігів',
    center:[51.498, 31.289],
    nominatim:'Chernihiv Oblast, Ukraine',
    forms:['чернігів','чернігова','чернігові','черніговом','чернигов','чернігівська','чернігівській','чернігівської','чернігівщина','чернігівська обл','чернігівська область'],
  },
];

/* ──────────────────────────────────────────────────────────
   4. ІНДЕКС ФОРМ → РЕГІОН (для швидкого пошуку)
────────────────────────────────────────────────────────── */
const RIDX = new Map(); // form (lower) → region
for (const r of REGIONS) {
  r.threats   = [];    // активні загрози
  r.marker    = null;  // L.marker (кружок)
  r.polygon   = null;  // L.geoJSON полігон
  r.polyLoaded = false;
  for (const f of r.forms) {
    if (!RIDX.has(f)) RIDX.set(f, r);
  }
}
// Сортуємо від довших до коротших для greedy-matching
const FORMS_SORTED = [...RIDX.keys()].sort((a, b) => b.length - a.length);

function escRe(s) { return s.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'); }

/* Витяг регіонів з тексту повідомлення */
function extractRegions(rawText) {
  const text = rawText.toLowerCase().replace(/[\n\r]/g, ' ');
  const found = [];
  const seen  = new Set();
  let   buf   = text;

  for (const form of FORMS_SORTED) {
    const re = new RegExp(
      `(?:^|[\\s,.:;!?«»"'\\/()|\\-])${escRe(form)}(?=[\\s,.:;!?«»"'\\/()|\\-]|$)`, 'i'
    );
    const m = re.exec(buf);
    if (m) {
      const region = RIDX.get(form);
      if (!seen.has(region.id)) {
        seen.add(region.id);
        found.push(region);
      }
      // Затираємо знайдену форму щоб уникнути повторів
      const idx = m.index + m[0].indexOf(form);
      buf = buf.slice(0, idx) + ' '.repeat(form.length) + buf.slice(idx + form.length);
    }
  }
  return found;
}

/* ──────────────────────────────────────────────────────────
   5. СТАН
────────────────────────────────────────────────────────── */
const S = {
  seenIds:    new Set(),
  totalAll:   0,
  totalAlarm: 0,
  totalClear: 0,
  proxyIdx:   0,
  tickerQ:    [],
  activeRegion: null, // поточний відкритий ящик
};

/* ──────────────────────────────────────────────────────────
   6. КАРТА (без обмежень зуму / меж)
────────────────────────────────────────────────────────── */
const map = L.map('map', {
  center: CFG.CENTER, zoom: CFG.ZOOM,
  zoomControl: true,
  preferCanvas: true,   // Canvas рендер — набагато швидше
});

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, crossOrigin: true,
}).addTo(map);

/* ──────────────────────────────────────────────────────────
   7. ЧЕРГА NOMINATIM (1 запит / 1.2 сек)
────────────────────────────────────────────────────────── */
const nomCache = {};
let   nomQ     = [];
let   nomBusy  = false;

function nomRequest(query, withPoly) {
  const key = query + (withPoly ? '|p' : '');
  if (nomCache[key]) return Promise.resolve(nomCache[key]);
  return new Promise(res => { nomQ.push({ query, withPoly, key, res }); if (!nomBusy) processNomQ(); });
}

async function processNomQ() {
  if (!nomQ.length) { nomBusy = false; return; }
  nomBusy = true;
  const { query, withPoly, key, res } = nomQ.shift();
  try {
    const p = { q: query, format: 'json', limit: 1, countrycodes: 'ua', 'accept-language': 'uk' };
    if (withPoly) { p.polygon_geojson = 1; p.polygon_threshold = 0.005; }
    const r    = await fetch(`${CFG.NOM}?${new URLSearchParams(p)}`, {
      headers: { 'User-Agent': 'SkyMapLive/6.0' },
      signal: AbortSignal.timeout(9000),
    });
    const data = r.ok ? await r.json() : [];
    const result = data.length ? {
      coords:  [parseFloat(data[0].lat), parseFloat(data[0].lon)],
      geojson: data[0].geojson || null,
    } : null;
    nomCache[key] = result;
    res(result);
  } catch(e) {
    console.warn(`[Nom] "${query}": ${e.message}`);
    nomCache[key] = null;
    res(null);
  }
  setTimeout(processNomQ, CFG.NOM_DELAY);
}

/* ──────────────────────────────────────────────────────────
   8. ПОЛІГОНИ ОБЛАСТЕЙ (завантаження у фоні)
────────────────────────────────────────────────────────── */
let polyLoaded = 0;

function startLoadingPolygons() {
  for (const r of REGIONS) {
    nomRequest(r.nominatim, true).then(gd => {
      polyLoaded++;
      document.getElementById('regionLoadLabel').textContent =
        polyLoaded < REGIONS.length ? `Карта: ${polyLoaded}/${REGIONS.length}` : '';

      if (!gd || !gd.geojson) return;
      r.polygon = L.geoJSON(gd.geojson, {
        style: {
          fillColor:   '#1a2030',
          fillOpacity: 0.0,          // невидима заливка до тривоги
          color:       'rgba(255,255,255,0.15)',
          weight:      1.2,
          opacity:     0.6,
        },
      }).addTo(map);

      // Клік на полігон = відкрити drawer
      r.polygon.on('click', () => openRegionDrawer(r));
      r.polyLoaded = true;
    });
  }
}

/* Оновлення кольору полігону при тривозі */
function refreshPolygon(region) {
  if (!region.polygon) return;
  const active  = region.threats.filter(t => t.typeKey === 'alarm_start').length;
  const cleared = region.threats.filter(t => t.typeKey === 'alarm_clear').length;
  const other   = region.threats.length - active - cleared;

  let fill = 'rgba(255,34,51,0)';
  let fillOp = 0;
  let stroke = 'rgba(255,255,255,0.15)';

  if (active > 0)      { fill = '#ff2233'; fillOp = 0.18; stroke = '#ff2233'; }
  else if (cleared > 0){ fill = '#00cc66'; fillOp = 0.14; stroke = '#00cc66'; }
  else if (other > 0)  { fill = '#ffaa00'; fillOp = 0.13; stroke = '#ffaa00'; }

  region.polygon.setStyle({ fillColor: fill, fillOpacity: fillOp, color: stroke, weight: active>0?2:1.2 });
}

/* ──────────────────────────────────────────────────────────
   9. КРУЖКИ РЕГІОНІВ
────────────────────────────────────────────────────────── */
function circleClass(region) {
  const active  = region.threats.filter(t => t.typeKey === 'alarm_start').length;
  const cleared = region.threats.filter(t => t.typeKey === 'alarm_clear').length;
  if (!region.threats.length) return 'c-empty';
  if (active > 0)  return 'c-alarm';
  if (cleared > 0) return 'c-clear';
  return 'c-threat';
}

function circleMini(region) {
  // Кількість по типах: 🔴3 🛸2 ...
  const counts = {};
  for (const t of region.threats) {
    counts[t.typeKey] = (counts[t.typeKey] || 0) + 1;
  }
  return Object.entries(counts)
    .sort((a,b) => a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([k, n]) => `${TYPES[k]?.emoji || '⚠️'}${n}`)
    .join(' ');
}

function makeCircleIcon(region) {
  const cls   = circleClass(region);
  const count = region.threats.length;
  const mini  = count > 0 ? circleMini(region) : '';
  return L.divIcon({
    className: '',
    html: `<div class="reg-circle ${cls}" id="rc-${region.id}">
             <span class="rc-count">${count}</span>
             ${mini ? `<span class="rc-mini">${mini}</span>` : ''}
           </div>`,
    iconSize:    [52, 52],
    iconAnchor:  [26, 26],
    popupAnchor: [0, -30],
  });
}

function initRegionMarkers() {
  for (const r of REGIONS) {
    r.marker = L.marker(r.center, { icon: makeCircleIcon(r), zIndexOffset: 100 })
      .addTo(map)
      .on('click', () => openRegionDrawer(r));
  }
}

function refreshCircle(region) {
  if (!region.marker) return;
  // Оновлюємо DOM напряму — без recreate
  const el = document.getElementById(`rc-${region.id}`);
  if (el) {
    el.className = `reg-circle ${circleClass(region)}`;
    el.innerHTML = `<span class="rc-count">${region.threats.length}</span>
                    <span class="rc-mini">${region.threats.length > 0 ? circleMini(region) : ''}</span>`;
    // Пульсація
    el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse');
    setTimeout(() => el.classList.remove('pulse'), 900);
  } else {
    // fallback — recreate icon
    region.marker.setIcon(makeCircleIcon(region));
  }
}

/* ──────────────────────────────────────────────────────────
   10. ОБРОБКА ПОВІДОМЛЕННЯ
────────────────────────────────────────────────────────── */
function handleMessage(msg) {
  const { text, datetime } = msg;
  const regions  = extractRegions(text);
  const typeKey  = detectType(text);

  if (!regions.length) {
    console.log(`[skip] регіон не знайдено: "${text.slice(0, 70)}"`);
    return;
  }

  const ts      = datetime ? new Date(datetime) : new Date();
  const timeStr = ts.toLocaleTimeString('uk-UA', { hour12: false });
  const dateStr = ts.toLocaleDateString('uk-UA');
  const safeTxt = text.replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\n/g,' ');

  const entry = { typeKey, text: safeTxt, time: timeStr, date: dateStr, ts: ts.getTime() };

  for (const region of regions) {
    region.threats.unshift(entry);   // новіші — зверху
    // Обмежуємо до 100 записів на регіон
    if (region.threats.length > 100) region.threats.pop();

    refreshCircle(region);
    refreshPolygon(region);

    S.totalAll++;
    if (typeKey === 'alarm_start') S.totalAlarm++;
    if (typeKey === 'alarm_clear') S.totalClear++;

    addLogEntry(timeStr, safeTxt, region.short, typeKey, region);
    addToTicker(TYPES[typeKey]?.emoji || '⚠️', region.short, text);
  }

  updateCounters();
}

/* ──────────────────────────────────────────────────────────
   11. REGION DRAWER (бокова панель)
────────────────────────────────────────────────────────── */
function openRegionDrawer(region) {
  S.activeRegion = region;
  const drawer = document.getElementById('regionDrawer');
  document.getElementById('rdTitle').textContent = region.name;

  const n = region.threats.length;
  document.getElementById('rdSub').textContent =
    `Загрози: ${n} · Тривога: ${region.threats.filter(t=>t.typeKey==='alarm_start').length} · Відбій: ${region.threats.filter(t=>t.typeKey==='alarm_clear').length}`;

  // Підрахунок по типах
  const typeCounts = {};
  for (const t of region.threats) typeCounts[t.typeKey] = (typeCounts[t.typeKey]||0)+1;
  const tcEl = document.getElementById('rdTypeCounts');
  tcEl.innerHTML = Object.entries(typeCounts)
    .sort((a,b) => (TYPES[a[0]]?.priority||99) - (TYPES[b[0]]?.priority||99))
    .map(([k,c]) => `<div class="rd-tc-item"><span class="tc-emoji">${TYPES[k]?.emoji||'⚠️'}</span><span class="tc-n">${c}</span></div>`)
    .join('');

  // Список загроз
  const listEl = document.getElementById('rdList');
  if (!n) {
    listEl.innerHTML = '<div class="rd-list-empty">Загроз не зафіксовано.</div>';
  } else {
    listEl.innerHTML = region.threats.slice(0, 50).map(t => `
      <div class="rd-item">
        <span class="rd-item-icon">${TYPES[t.typeKey]?.emoji || '⚠️'}</span>
        <span class="rd-item-time">${t.time}</span>
        <span class="rd-item-text">${t.text.slice(0, 100)}${t.text.length>100?'…':''}</span>
      </div>`).join('');
  }

  drawer.classList.add('open');

  // Злітаємо до регіону на карті
  map.flyTo(region.center, Math.max(map.getZoom(), 7), { duration: 0.7 });
}

document.getElementById('rdClose').addEventListener('click', () => {
  document.getElementById('regionDrawer').classList.remove('open');
});

/* ──────────────────────────────────────────────────────────
   12. TELEGRAM ПАРСИНГ
────────────────────────────────────────────────────────── */
async function fetchTg() {
  const url = `https://t.me/s/${CFG.TG}`;
  for (let i = 0; i < CFG.PROXIES.length; i++) {
    const idx = (S.proxyIdx + i) % CFG.PROXIES.length;
    try {
      const r = await fetch(CFG.PROXIES[idx](url), { signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const html = await r.text();
      if (html.length < 400) throw new Error('Empty');
      S.proxyIdx = idx;
      return html;
    } catch(e) { console.warn(`[Proxy ${idx}] ${e.message}`); }
  }
  return null;
}

function parseMessages(html) {
  const doc   = new DOMParser().parseFromString(html, 'text/html');
  const wraps = doc.querySelectorAll('.tgme_widget_message_wrap');
  const items = [];
  wraps.forEach(w => {
    const postEl   = w.querySelector('[data-post]');
    const id       = postEl?.getAttribute('data-post');
    const textEl   = w.querySelector('.tgme_widget_message_text');
    const text     = textEl ? (textEl.innerText || textEl.textContent || '').trim() : '';
    const timeEl   = w.querySelector('.tgme_widget_message_date time');
    const datetime = timeEl?.getAttribute('datetime') || null;
    if (id && text) items.push({ id, text, datetime });
  });
  return items;
}

async function poll() {
  setStatus('connecting');
  const html = await fetchTg();
  if (!html) { setStatus('error'); return; }
  const msgs = parseMessages(html);
  if (!msgs.length) { setStatus('error'); return; }
  setStatus('live');

  let newN = 0;
  for (const m of msgs) {
    if (!S.seenIds.has(m.id)) {
      S.seenIds.add(m.id);
      handleMessage(m);
      newN++;
    }
  }
  console.log(`[SkyMapLive] poll: ${msgs.length} msg, нових: ${newN}`);
}

/* ──────────────────────────────────────────────────────────
   13. UI HELPERS
────────────────────────────────────────────────────────── */
function setStatus(m) {
  const dot = document.getElementById('statusDot');
  const lbl = document.getElementById('statusLabel');
  dot.className = 'status-dot';
  if (m === 'live')  { dot.classList.add('live');  lbl.textContent = 'LIVE'; }
  else if (m==='error') { dot.classList.add('error'); lbl.textContent = 'ПОМИЛКА'; }
  else { lbl.textContent = 'З\'ЄДНАННЯ...'; }
}

let _cRaf = null;
function updateCounters() {
  if (_cRaf) return;
  _cRaf = requestAnimationFrame(() => {
    _cRaf = null;
    document.getElementById('cntAlarm').textContent = S.totalAlarm;
    document.getElementById('cntClear').textContent = S.totalClear;
    document.getElementById('cntTotal').textContent = S.totalAll;
  });
}

function addLogEntry(time, text, regionShort, typeKey, region) {
  const c  = document.getElementById('logContainer');
  c.querySelector('.log-empty')?.remove();
  const t  = TYPES[typeKey] || TYPES.threat;
  const el = document.createElement('div');
  el.className = `log-entry new${typeKey==='alarm_clear'?' is-clear':''}`;
  const short = text.replace(/\n/g,' ').slice(0, 48) + (text.length > 48 ? '…' : '');
  el.innerHTML =
    `<span class="log-icon">${t.emoji}</span>` +
    `<span class="log-time">${time}</span>` +
    `<span class="log-text">${short}</span>` +
    `<span class="log-city">📍 ${regionShort}</span>`;
  el.addEventListener('click', () => openRegionDrawer(region));
  c.prepend(el);
  setTimeout(() => el.classList.remove('new'), 3000);
  const all = c.querySelectorAll('.log-entry');
  if (all.length > 40) all[all.length-1].remove();
}

function addToTicker(emoji, city, text) {
  S.tickerQ.push(`${emoji} ${city}: ${text.replace(/\n/g,' ').slice(0, 60)}`);
  if (S.tickerQ.length > 10) S.tickerQ.shift();
  const el = document.getElementById('tickerText');
  el.textContent = '  ///  ' + S.tickerQ.join('  ///  ');
  el.style.animation = 'none'; void el.offsetWidth;
  el.style.animation = 'tScroll 65s linear infinite';
}

function startClock() {
  const tick = () => {
    document.getElementById('clockDisplay').textContent =
      new Date().toLocaleTimeString('uk-UA', { hour12: false });
  };
  tick(); setInterval(tick, 1000);
}

/* Видалення застарілих загроз кожні 5 хв */
function startCleanup() {
  setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const r of REGIONS) {
      const before = r.threats.length;
      r.threats = r.threats.filter(t => now - t.ts < CFG.TTL);
      if (r.threats.length !== before) {
        refreshCircle(r);
        refreshPolygon(r);
        changed = true;
      }
    }
    if (changed) updateCounters();
  }, 5 * 60 * 1000);
}

/* ──────────────────────────────────────────────────────────
   14. КНОПКИ
────────────────────────────────────────────────────────── */
document.getElementById('btnReset').addEventListener('click', () => {
  map.flyTo(CFG.CENTER, CFG.ZOOM, { animate: true, duration: 1.2 });
});

document.getElementById('btnClearZones').addEventListener('click', () => {
  for (const r of REGIONS) {
    if (r.polygon) r.polygon.setStyle({ fillOpacity: 0, color: 'rgba(255,255,255,0.15)', weight: 1.2 });
  }
});

document.getElementById('btnClear').addEventListener('click', () => {
  for (const r of REGIONS) {
    r.threats = [];
    refreshCircle(r);
    refreshPolygon(r);
  }
  S.totalAll = 0; S.totalAlarm = 0; S.totalClear = 0;
  document.getElementById('logContainer').innerHTML = '<div class="log-empty">Очищено.</div>';
  document.getElementById('regionDrawer').classList.remove('open');
  updateCounters();
});

document.getElementById('legendToggle').addEventListener('click', () => {
  document.getElementById('legend').classList.toggle('open');
});

/* ──────────────────────────────────────────────────────────
   15. ПЕРЕТЯГУВАННЯ ПАНЕЛІ
────────────────────────────────────────────────────────── */
(function() {
  const panel = document.getElementById('panel');
  const hdr   = document.getElementById('panelHeader');
  let drag=false, sx,sy,sl,st;
  const begin=(cx,cy)=>{
    const r=panel.getBoundingClientRect();
    drag=true; sx=cx; sy=cy; sl=r.left; st=r.top;
    panel.style.right='auto'; panel.style.left=sl+'px'; panel.style.top=st+'px';
  };
  const move=(cx,cy)=>{
    if(!drag)return;
    panel.style.left=Math.max(4,Math.min(sl+cx-sx,window.innerWidth-panel.offsetWidth-4))+'px';
    panel.style.top =Math.max(4,Math.min(st+cy-sy,window.innerHeight-panel.offsetHeight-4))+'px';
  };
  const end=()=>{drag=false;document.body.style.cursor='';};
  hdr.addEventListener('mousedown',e=>{if(e.target.closest('.collapse-btn'))return;begin(e.clientX,e.clientY);document.body.style.cursor='grabbing';e.preventDefault();});
  document.addEventListener('mousemove',e=>move(e.clientX,e.clientY));
  document.addEventListener('mouseup',end);
  hdr.addEventListener('touchstart',e=>{if(e.target.closest('.collapse-btn'))return;const t=e.touches[0];begin(t.clientX,t.clientY);},{passive:true});
  document.addEventListener('touchmove',e=>{const t=e.touches[0];move(t.clientX,t.clientY);},{passive:true});
  document.addEventListener('touchend',end);
})();

(function(){
  const btn=document.getElementById('collapseBtn');
  const body=document.getElementById('panelBody');
  btn.addEventListener('click',()=>{
    const c=body.classList.toggle('collapsed');
    btn.classList.toggle('collapsed',c);
    btn.title=c?'Розгорнути':'Згорнути';
  });
})();

/* ──────────────────────────────────────────────────────────
   16. СТАРТ
────────────────────────────────────────────────────────── */
startClock();
startCleanup();
initRegionMarkers();       // кружки відразу
startLoadingPolygons();    // полігони у фоні (25 запитів × 1.2 сек = ~30 сек)
poll();
setInterval(poll, CFG.POLL);

console.log('%c[SkyMapLive v6] 25 областей · Canvas · Кружки · Без симуляцій', 'color:#ff2233;font-weight:bold;font-size:13px');
