'use strict';
/* Circling (서클링) — family location app. Until the server step is added, only your own position
   is real (phone GPS); circles, places, trips and alerts are kept on this phone. */
(function () {

var VERSION = '1.0';
var R = {
  DEFAULT_PLACE_RADIUS: 304.8,
  MIN_MATCH_RADIUS: 76.2,
  RADIUS_MIN: 76.2,
  RADIUS_MAX: 3000,
  BATT_LOW: 19,
  BATT_MED: 49,
  BATT_DEAD: 10,
  BATT_DEAD_STALE: 7200,
  DRIVE_KMH: 25,
  FLY_KMH: 350,        // faster than any train: a plane
  FLY_HIGH_KMH: 150,   // or fast and well above the ground
  FLY_ALT_M: 2000,
  STOP_KMH: 5,
  TRIP_END_S: 300,
  TRIP_MIN_M: 300,
  HARD_BRAKE_MS2: 3.5,
  CRUMB_S: 60,
  CRUMB_M: 15
};
var DEFAULT_TILE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
// Vector map styles from OpenFreeMap (free, no key). Colors are re-tinted to the app's sage palette,
// and a dark version is derived from the same style. 'custom' = a raster tile URL the user typed.
var OFM = 'https://tiles.openfreemap.org/styles/';
var MAP_STYLES = ['liberty', 'positron', 'satellite'];
var VECTOR_CREDIT = '© OpenFreeMap © OpenMapTiles © OpenStreetMap · Overture Maps';
// Building shapes from Overture Maps (OSM plus machine-detected footprints), which fill in the many
// Korean towns where OpenStreetMap has roads but no buildings. Releases come monthly and old ones are
// removed, so the newest release is looked up at start and remembered.
var OVERTURE_BUCKET = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/';
var OVERTURE_DEFAULT = '2026-12-16.0';
function overtureUrl() { return 'pmtiles://' + OVERTURE_BUCKET + 'tiles/' + (S.overtureRelease || OVERTURE_DEFAULT) + '/buildings.pmtiles'; }
function findOvertureRelease() {
  fetch(OVERTURE_BUCKET + '?list-type=2&prefix=tiles/&delimiter=/').then(function (r) { return r.text(); }).then(function (xml) {
    var found = (xml.match(/tiles\/\d{4}-\d{2}-\d{2}\.\d+\//g) || []).map(function (p) { return p.slice(6, -1); }).sort();
    var newest = found[found.length - 1];
    if (newest && newest !== S.overtureRelease) { S.overtureRelease = newest; save(); resetTiles(); }
  }).catch(function () { });
}
var KINDS = [['home', 'kHome', '⌂'], ['school', 'kSchool', '✎'], ['work', 'kWork', '■'], ['shop', 'kShop', '◆'], ['gym', 'kGym', '▲'], ['other', 'kOther', '●']];
var COLORS = ['#1F8A6B', '#E07A5F', '#3D7DD8', '#D9A23B', '#8E6CC9', '#D6597A', '#2BA3B5', '#7A8C3C'];
var MI_COUNTRIES = ['US', 'GB', 'LR', 'MM'];
var TZ_FALLBACK = {
  'Asia/Seoul': [37.5665, 126.9780], 'Asia/Tokyo': [35.6812, 139.7671], 'Asia/Shanghai': [31.2304, 121.4737], 'Asia/Taipei': [25.0330, 121.5654],
  'Asia/Hong_Kong': [22.3193, 114.1694], 'Asia/Singapore': [1.3521, 103.8198], 'Asia/Bangkok': [13.7563, 100.5018], 'Asia/Ho_Chi_Minh': [10.8231, 106.6297],
  'Asia/Manila': [14.5995, 120.9842], 'Australia/Sydney': [-33.8688, 151.2093], 'Pacific/Honolulu': [21.3069, -157.8583],
  'America/New_York': [40.7128, -74.0060], 'America/Chicago': [41.8781, -87.6298], 'America/Los_Angeles': [34.0522, -118.2437], 'America/Toronto': [43.6532, -79.3832],
  'Europe/London': [51.5074, -0.1278], 'Europe/Paris': [48.8566, 2.3522], 'Europe/Berlin': [52.5200, 13.4050]
};

// ------------------------------------------------------------------ icons
var ICONS = {
  download: '<path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 20h14"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  route: '<circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5"/>',
  chat: '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4A1.5 1.5 0 0 1 4 14.5z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8l1.6 2.3 2.8-.6.9 2.7 2.6 1.2-.6 2.8 1.9 2.1-1.9 2.1.6 2.8-2.6 1.2-.9 2.7-2.8-.6L12 21.2l-1.6-2.3-2.8.6-.9-2.7-2.6-1.2.6-2.8L2.8 12l1.9-2.1-.6-2.8 2.6-1.2.9-2.7 2.8.6z"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  fit: '<path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  chev: '<path d="M9 5l7 7-7 7"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  pause: '<path d="M9 6v12M15 6v12"/>',
  pano: '<circle cx="12" cy="5.5" r="2.3"/><path d="M9.5 20.5v-5.5L8 14v-3.5A2 2 0 0 1 10 8.5h4a2 2 0 0 1 2 2V14l-1.5 1v5.5"/>',
  spotplus: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0"/><path d="M18 14v6M15 17h6"/>',
  nav: '<path d="M3.5 11L20 4l-7 16.5-2-7.5z"/>',
  star: '<path d="M12 3.8l2.5 5.1 5.6.8-4 3.9.9 5.6-5-2.6-5 2.6.9-5.6-4-3.9 5.6-.8z"/>',
  walk: '<circle cx="13.5" cy="4.5" r="1.8"/><path d="M9.5 21l2.2-6.5 2.8 2.7V21M8 12.5l2.2-4.2 3.8.9 1.8 2.8 2.2 1M11.7 14.5l-.9-4"/>',
  plane: '<path d="M10.5 4.5a1.5 1.5 0 0 1 3 0V9l7.5 4.5v2l-7.5-2.3V18l2 1.6V21L12 20l-3.5 1v-1.4l2-1.6v-4.8L3 15.5v-2L10.5 9z"/>',
  car: '<path d="M5 16v2.5M19 16v2.5M4 16h16v-4l-2-5H6l-2 5z"/><path d="M7.5 13h.01M16.5 13h.01"/>',
  userplus: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M19 8v6M16 11h6"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  share: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  map: '<path d="M9 4L3 6.5v13L9 17l6 2.5 6-2.5v-13L15 6.5 9 4z"/><path d="M9 4v13M15 6.5v13"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
  shield: '<path d="M12 3l7.5 3v5.5c0 4.5-3.2 8.2-7.5 9.5-4.3-1.3-7.5-5-7.5-9.5V6z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.5"/>',
  nav: '<path d="M20 4L3.5 11l7 2.5 2.5 7z"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12.5l9 5 9-5"/><path d="M3 17l9 5 9-5"/>'
};
function icon(name, cls) { return '<svg class="i ' + (cls || '') + '" viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[name] || '') + '</svg>'; }

// ------------------------------------------------------------------ phone bridge
var hasNative = typeof window.Android !== 'undefined';
function call(fn) { try { return fn(); } catch (e) { return null; } }
var N = {
  notify: function (t, x, place) { if (hasNative) call(function () { Android.notify(t, x, !!place); }); },
  bgDrain: function () { var s = hasNative && call(function () { return Android.bgDrain(); }); try { return s ? JSON.parse(s) : []; } catch (e) { return []; } },
  bgState: function () { var s = hasNative && call(function () { return Android.bgState(); }); try { return s ? JSON.parse(s) : null; } catch (e) { return null; } },
  bgSet: function (on) { if (hasNative) call(function () { Android.bgSet(!!on); }); },
  bgAskAlways: function () { if (hasNative) call(function () { Android.bgAskAlways(); }); },
  haptic: function (name) {
    if (hasNative) call(function () { Android.haptic(name); });
    else if (navigator.vibrate) navigator.vibrate(name === 'error' ? [25, 40, 25, 40, 35] : name === 'success' ? [16, 48, 24] : name === 'longpress' ? 22 : 12);
  },
  vibrate: function (ms) { if (hasNative) call(function () { Android.vibrate(ms); }); else if (navigator.vibrate) navigator.vibrate(ms); },
  share: function (t) { if (hasNative) call(function () { Android.share(t); }); else if (navigator.share) navigator.share({ text: t }).catch(function () { }); else toast(t); },
  openUrl: function (u) { if (hasNative) call(function () { Android.openUrl(u); }); else window.open(u, '_blank'); },
  openMap: function (a, b, l) { if (hasNative) call(function () { Android.openMap(a, b, l); }); else window.open('https://www.google.com/maps/search/?api=1&query=' + a + ',' + b, '_blank'); },
  requestLocation: function () { if (hasNative) call(function () { Android.requestLocation(); }); else browserGeo(); },
  appSettings: function () { if (hasNative) call(function () { Android.openAppSettings(); }); },
  safety: function () { if (hasNative) call(function () { Android.openSafetySettings(); }); else toast(T('phoneSosHint')); },
  geocode: function (id, lat, lon) { if (hasNative) call(function () { Android.reverseGeocode(id, lat, lon, LANG); }); },
  tileInfo: function () { if (!hasNative) return null; var s = call(function () { return Android.tileCacheInfo(); }); try { return s ? JSON.parse(s) : null; } catch (e) { return null; } },
  clearTiles: function () { if (hasNative) call(function () { Android.clearTileCache(); }); }
};

// ------------------------------------------------------------------ language, units, theme
var LANG = 'ko', L = window.I18N.ko;
var sys = { dark: false, country: '' };
try { sys.dark = window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) { }
function resolveLang() {
  var l = S.lang;
  if (l === 'auto') { var n = (navigator.language || 'en').toLowerCase(); l = n.indexOf('ko') === 0 ? 'ko' : n.indexOf('ja') === 0 ? 'ja' : 'en'; }
  LANG = window.I18N[l] ? l : 'en'; L = window.I18N[LANG];
  document.documentElement.lang = LANG; fmtCache = {};
}
function T(k, p) {
  var s = L[k]; if (s == null) s = window.I18N.en[k]; if (s == null) return k;
  if (p) s = String(s).replace(/\{(\w+)\}/g, function (m, n) { return p[n] != null ? p[n] : m; });
  return s;
}
function who(m) { if (m.isMe) return LANG === 'ko' ? '내가' : LANG === 'ja' ? '自分' : 'You'; var n = dispName(m); return LANG === 'ko' ? n + '님이' : LANG === 'ja' ? n + 'さん' : n; }
function whose(m) { if (m.isMe) return LANG === 'ko' ? '내' : LANG === 'ja' ? '自分' : 'Your'; var n = dispName(m); return LANG === 'ko' ? n + '님의' : LANG === 'ja' ? n + 'さん' : n + "'s"; }
function regionFromLang() { var m = (navigator.language || '').match(/[-_]([A-Za-z]{2})$/); return m ? m[1].toUpperCase() : ''; }
function autoUnits() { return MI_COUNTRIES.indexOf((sys.country || regionFromLang()).toUpperCase()) >= 0 ? 'mi' : 'km'; }
function units() { return S.units === 'auto' ? autoUnits() : S.units; }
var isDark = false;
function applyTheme() {
  isDark = S.theme === 'dark' || (S.theme === 'auto' && sys.dark);
  document.documentElement.classList.toggle('dark', isDark); resetTiles();
}
var reduced = false;
try { reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { }

// ------------------------------------------------------------------ helpers
function $(id) { return document.getElementById(id); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function now() { return Date.now() / 1000; }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function rad(d) { return d * Math.PI / 180; }
function dist(aLat, aLon, bLat, bLon) {
  var dLat = rad(bLat - aLat), dLon = rad(bLon - aLon);
  var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 6371008.8 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
var fmtCache = {};
function fmt(kind) {
  if (fmtCache[kind]) return fmtCache[kind];
  var o = kind === 'time' ? { hour: 'numeric', minute: '2-digit' } : kind === 'date' ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', weekday: 'short' };
  try { fmtCache[kind] = new Intl.DateTimeFormat(LANG, o); } catch (e) { fmtCache[kind] = new Intl.DateTimeFormat('en', o); }
  return fmtCache[kind];
}
function sameDay(a, b) { return a.toDateString() === b.toDateString(); }
function clock(t) { var d = new Date(t * 1000), s = fmt('time').format(d); return sameDay(d, new Date()) ? s : fmt('date').format(d) + ' ' + s; }
function dayLabel(t) {
  var d = new Date(t * 1000), td = new Date(), y = new Date(Date.now() - 86400000);
  return sameDay(d, td) ? T('todayH') : sameDay(d, y) ? T('yesterdayH') : fmt('day').format(d);
}
function dur(s) { var m = Math.max(1, Math.round(s / 60)); return m < 60 ? T('minutes', { n: m }) : T('hoursMin', { h: Math.floor(m / 60), m: m % 60 }); }
function fmtDist(m) {
  if (units() === 'mi') { var mi = m / 1609.344; return mi < 0.1 ? Math.round(m * 3.28084) + ' ft' : mi.toFixed(1) + ' mi'; }
  return m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(1) + ' km';
}
function fmtSpeed(kmh) { return units() === 'mi' ? Math.round(kmh / 1.609344) + ' mph' : Math.round(kmh) + ' km/h'; }
function fmtBytes(b) { return b < 1048576 ? Math.round(b / 1024) + ' KB' : Math.round(b / 1048576) + ' MB'; }
function kindOf(k) { for (var i = 0; i < KINDS.length; i++) if (KINDS[i][0] === k) return KINDS[i]; return KINDS[5]; }
function code6() { var ch = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', s = ''; for (var i = 0; i < 6; i++) { if (i === 3) s += '-'; s += ch[Math.floor(Math.random() * ch.length)]; } return s; }
var toastTimer = null;
function toast(t) {
  var el = $('toast'); el.textContent = t; el.classList.remove('hidden'); el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
  clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.classList.add('hidden'); }, 2600);
}
function fallbackSpot() {
  var tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { }
  var p = TZ_FALLBACK[tz];
  if (!p) { var l = (navigator.language || '').toLowerCase(); p = l.indexOf('ja') === 0 ? TZ_FALLBACK['Asia/Tokyo'] : l.indexOf('ko') === 0 ? TZ_FALLBACK['Asia/Seoul'] : TZ_FALLBACK['Europe/London']; }
  return { lat: p[0], lon: p[1] };
}

// ------------------------------------------------------------------ rules
function placeAt(lat, lon, places) {
  var best = null, bd = Infinity;
  for (var i = 0; i < places.length; i++) {
    var p = places[i], r = Math.max(p.radius > 0 ? p.radius : R.DEFAULT_PLACE_RADIUS, R.MIN_MATCH_RADIUS), d = dist(lat, lon, p.lat, p.lon);
    if (d <= r && d < bd) { bd = d; best = p.id; }
  }
  return best;
}
function batteryBucket(level, charging) {
  if (level == null || level < 0) return null;
  if (charging) return 'chg';
  if (level <= R.BATT_LOW) return 'low';
  if (level <= R.BATT_MED) return 'med';
  return 'high';
}
function batteryDead(level, lastSeen, t) { return level != null && level >= 0 && level < R.BATT_DEAD && t - lastSeen > R.BATT_DEAD_STALE; }
function speedLimitKmh() { if (S.speedLimit) return S.speedLimit; return units() === 'mi' ? 70 * 1.609344 : 110; }

// ------------------------------------------------------------------ state
var KEY = 'circling.v1';
var S = null;
function defaults() {
  return {
    v: 1, nextId: 1, active: 0, circles: [], meName: '', lang: 'auto', units: 'auto', theme: 'auto', retention: 7, tileUrl: DEFAULT_TILE, mapStyle: 'liberty', map3d: false, maptilerKey: '', overtureRelease: '', kakaoKey: '', mePhoto: '', nativeMap: true, updateUrl: 'http://192.168.50.243/local/circling/',
    sharing: true, driveDetect: true, notif: { arrive: true, leave: true, battery: true, chat: true, speed: false, brake: false }, speedLimit: null,
    origin: null, originFallback: true, seeded: false, gps: null, phoneBattery: -1, phoneCharging: false, myTrip: null, addr: {}, lastTick: now(), lastPrune: 0
  };
}
function load() { try { var s = JSON.parse(localStorage.getItem(KEY)); return s && s.v === 1 ? s : null; } catch (e) { return null; } }
function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { } }
function nid() { return S.nextId++; }
function circle() { return S.circles[S.active] || S.circles[0]; }
function memberById(c, id) { for (var i = 0; i < c.members.length; i++) if (c.members[i].id === id) return c.members[i]; return null; }
function placeById(c, id) { for (var i = 0; i < c.places.length; i++) if (c.places[i].id === id) return c.places[i]; return null; }
function me(c) { for (var i = 0; i < c.members.length; i++) if (c.members[i].isMe) return c.members[i]; return null; }
function dispName(m) { return m.isMe ? (S.meName || T('me')) : m.name; }
function photoOf(m) { return m.isMe ? S.mePhoto : m.photo; }
var photoImgs = {};
/** Decoded photo for the canvas map; null until it has loaded. */
function photoImg(m) {
  var src = photoOf(m); if (!src) return null;
  var im = photoImgs[src];
  if (!im) { im = photoImgs[src] = new Image(); im.onload = function () { map.dirty = true; }; im.src = src; }
  return im.complete && im.naturalWidth ? im : null;
}
/** Square crop from the middle of the picture, 192 px, JPEG: small enough to keep in the phone and send later. */
/** Photo editor: drag to place, slider or two fingers to zoom; saved as a 256 px circle-ready square. */
var crop = null, CROP = 560;
function pickPhoto(file) {
  if (!file) return;
  var url = URL.createObjectURL(file), im = new Image();
  im.onload = function () { openCrop(im, url); };
  im.onerror = function () { URL.revokeObjectURL(url); toast(T('photoFail')); };
  im.src = url;
}
function openCrop(im, url, fit) {
  crop = { im: im, url: url, z: fit ? fit.z : 1, ox: fit ? fit.ox * CROP : 0, oy: fit ? fit.oy * CROP : 0, pts: {}, pinch: 0 };
  openModal('<h2>' + esc(T('fitPhoto')) + '</h2><div class="crop"><canvas id="crop-cv" width="' + CROP + '" height="' + CROP + '"></canvas></div>' +
    '<input type="range" id="crop-zoom" min="1" max="4" step="0.01" value="1" aria-label="zoom">' +
    '<div class="muted" style="text-align:center;margin:2px 0 12px">' + esc(T('fitPhotoHint')) + '</div>' +
    '<button class="btn wide primary" data-act="crop-save">' + esc(T('save')) + '</button>' +
    '<button class="btn wide text" data-act="close-modal" style="margin-top:4px">' + esc(T('cancel')) + '</button>');
  var cv = $('crop-cv'), zs = $('crop-zoom');
  function scaleOf() { return CROP / Math.min(im.naturalWidth, im.naturalHeight) * crop.z; }
  function clampPos() {
    var s = scaleOf(), mx = Math.max(0, (im.naturalWidth * s - CROP) / 2), my = Math.max(0, (im.naturalHeight * s - CROP) / 2);
    crop.ox = clamp(crop.ox, -mx, mx); crop.oy = clamp(crop.oy, -my, my);
  }
  crop.draw = function (g, size) {
    var k = size / CROP, s = scaleOf() * k, w = im.naturalWidth * s, h = im.naturalHeight * s;
    g.fillStyle = '#000'; g.fillRect(0, 0, size, size);
    g.drawImage(im, size / 2 - w / 2 + crop.ox * k, size / 2 - h / 2 + crop.oy * k, w, h);
  };
  function paint() { clampPos(); crop.draw(cv.getContext('2d'), CROP); zs.value = crop.z; }
  function setZoom(z) { crop.z = clamp(z, 1, 4); paint(); }
  zs.addEventListener('input', function () { setZoom(+zs.value); });
  cv.addEventListener('wheel', function (e) { e.preventDefault(); setZoom(crop.z * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); }, { passive: false });
  cv.addEventListener('pointerdown', function (e) { cv.setPointerCapture(e.pointerId); crop.pts[e.pointerId] = [e.clientX, e.clientY]; crop.pinch = 0; e.stopPropagation(); });
  cv.addEventListener('pointermove', function (e) {
    var p = crop.pts[e.pointerId]; if (!p) return; e.stopPropagation();
    var ids = Object.keys(crop.pts), ratio = CROP / cv.getBoundingClientRect().width;
    if (ids.length >= 2) {
      var o = crop.pts[ids[0] == e.pointerId ? ids[1] : ids[0]], d = Math.hypot(e.clientX - o[0], e.clientY - o[1]);
      if (crop.pinch) setZoom(crop.z * d / crop.pinch);
      crop.pinch = d;
    } else { crop.ox += (e.clientX - p[0]) * ratio; crop.oy += (e.clientY - p[1]) * ratio; paint(); }
    crop.pts[e.pointerId] = [e.clientX, e.clientY];
  });
  function up(e) { delete crop.pts[e.pointerId]; crop.pinch = 0; }
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  paint();
}
function saveCrop() {
  if (!crop) return;
  var out = document.createElement('canvas'); out.width = out.height = 256;
  crop.draw(out.getContext('2d'), 256);
  if (crop.url) {   // a new picture: keep a 1024 px copy so it can be re-fitted later without losing the edges
    var im = crop.im, k = Math.min(1, 1024 / Math.max(im.naturalWidth, im.naturalHeight)), src = document.createElement('canvas');
    src.width = Math.round(im.naturalWidth * k); src.height = Math.round(im.naturalHeight * k);
    src.getContext('2d').drawImage(im, 0, 0, src.width, src.height);
    S.mePhotoSrc = src.toDataURL('image/jpeg', 0.85); URL.revokeObjectURL(crop.url);
  }
  S.mePhotoFit = { z: crop.z, ox: crop.ox / CROP, oy: crop.oy / CROP };
  crop = null;
  S.mePhoto = out.toDataURL('image/jpeg', 0.88); save(); closeModal(); renderAll(); map.dirty = true;
  kk.placeSig = ''; toast(T('photoSaved'));
}
function initial(m) { var n = dispName(m); return n ? n.charAt(0).toUpperCase() : '?'; }

function newMember(isMe, color, lat, lon, t) {
  return { id: nid(), name: '', isMe: !!isMe, color: color, lat: lat, lon: lon, shownLat: lat, shownLon: lon, battery: -1, charging: false, sharing: true,
    lastSeen: t, since: t, atPlace: null, speed: 0, mode: 'stay', history: [[t, lat, lon, 0]], stops: [], trips: [], lowSent: false, lastCrumb: t };
}
function newPlace(name, kind, lat, lon, radius, arrive, leave) { return { id: nid(), name: name, kind: kind, lat: lat, lon: lon, radius: radius, arrive: arrive !== false, leave: leave !== false }; }
function newCircle(name) { return { id: nid(), name: name, code: code6(), members: [], places: [], events: [], messages: [], unread: 0, chatUnread: 0 }; }
function makeCircle(name) {
  var c = newCircle(name), t = now(), o = S.gps || S.origin || fallbackSpot();
  var m = newMember(true, COLORS[0], o.lat, o.lon, t); m.battery = S.phoneBattery;
  c.members.push(m); m.stops.push({ label: '', lat: o.lat, lon: o.lon, start: t, end: null });
  S.circles.push(c); return c;
}
/** First run: one empty circle with only you in it. */
function seed(lat, lon, fallback) {
  S.origin = { lat: lat, lon: lon }; S.originFallback = !!fallback; S.seeded = true;
  S.circles = []; makeCircle(T('myFamily')); S.active = 0; save();
}

// ------------------------------------------------------------------ addresses (phone geocoder)
var addrReq = {}, addrTried = {}, addrSeq = 1;
function addrKey(lat, lon) { return lat.toFixed(3) + ',' + lon.toFixed(3); }
function addrOf(lat, lon) {
  var k = addrKey(lat, lon);
  if (S.addr[k]) return S.addr[k];
  if (hasNative && (!addrTried[k] || Date.now() - addrTried[k] > 600000)) { addrTried[k] = Date.now(); var id = addrSeq++; addrReq[id] = k; N.geocode(id, lat, lon); }
  return approxAddress(lat, lon);
}
function approxAddress(lat, lon) {
  if (!S.origin) return T('unknownPlace');
  var d = dist(S.origin.lat, S.origin.lon, lat, lon);
  if (d < 60) return T('nearStart');
  var dy = (lat - S.origin.lat) * 111320, dx = (lon - S.origin.lon) * 111320 * Math.cos(rad(lat));
  var ang = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
  return T('dirFromStart', { dir: L.dirs[Math.round(ang / 45) % 8], d: fmtDist(d) });
}
function whereLabel(c, m) {
  if (m.atPlace) { var p = placeById(c, m.atPlace); if (p) return p.name; }
  return addrOf(m.shownLat, m.shownLon);
}
function stopLabel(c, s) { return s.label || (s.lat != null ? addrOf(s.lat, s.lon) : T('unknownPlace')); }

// ------------------------------------------------------------------ events & notifications
var bannerTimer = null;
var KIND_NOTIF = { arrive: 'arrive', leave: 'leave', battery: 'battery', speed: 'speed', brake: 'brake', checkin: 'arrive', chat: 'chat' };
var KIND_COLOR = { arrive: '#1F8A6B', leave: '#3D7DD8', battery: '#D9902B', speed: '#E07A5F', brake: '#E07A5F', checkin: '#1F8A6B', place: '#8A9690', join: '#8A9690', chat: '#1F8A6B' };
/** self: an event about you, shown in the app but not as a phone notification. */
function pushEvent(c, kind, memberId, text, self) {
  c.events.push({ t: now(), kind: kind, member: memberId, text: text });
  if (c.events.length > 400) c.events.splice(0, c.events.length - 400);
  var key = KIND_NOTIF[kind];
  if (key && S.notif[key] === false) return;
  if (c === circle()) { c.unread++; showBanner(text, KIND_COLOR[kind]); updateBadges(); }
  if (!self && (document.hidden || c !== circle())) N.notify(c.name, text, kind === 'arrive' || kind === 'leave');
}
function showBanner(text, color) {
  var b = $('banner'); b.innerHTML = '<i style="background:' + (color || 'var(--accent)') + '"></i><span>' + esc(text) + '</span>';
  b.classList.remove('hidden'); b.style.animation = 'none'; void b.offsetWidth; b.style.animation = '';
  clearTimeout(bannerTimer); bannerTimer = setTimeout(function () { b.classList.add('hidden'); }, 4000);
}
function updateBadges() {
  var total = 0; S.circles.forEach(function (c) { total += (c.unread || 0) + (c.chatUnread || 0); });
  var b = $('inbox-badge'); b.textContent = total > 99 ? '99+' : total; b.classList.toggle('hidden', !total);
}

// ------------------------------------------------------------------ my position (GPS)
var gotFix = false, drvCount = 0, stopSince = null, permissionOk = true, online = true, flyN = 0, jumpN = 0;
function myKmh() { return S.gps && now() - S.gps.time < 30 ? Math.max(0, S.gps.speed) * 3.6 : 0; }
function syncMe(t) {
  var g = S.gps;
  S.circles.forEach(function (c) {
    var m = me(c); if (!m) return;
    m.sharing = S.sharing; m.battery = S.phoneBattery; m.charging = S.phoneCharging;
    if (g) { m.lat = g.lat; m.lon = g.lon; m.speed = Math.max(0, g.speed); if (S.sharing) { m.shownLat = g.lat; m.shownLon = g.lon; m.lastSeen = g.time; } }
    var v = myKmh(), alt = g && g.alt != null ? g.alt : 0;
    m.mode = flyN >= 3 && (v >= R.FLY_KMH || (v >= R.FLY_HIGH_KMH && alt >= R.FLY_ALT_M)) ? 'fly' : S.myTrip && v >= R.DRIVE_KMH ? 'drive' : (v >= 2 ? 'walk' : 'stay');
  });
}
function bookkeep(m, c, t) {
  if (m.battery >= 0 && m.battery <= R.BATT_LOW && !m.lowSent && !m.charging) {
    m.lowSent = true; pushEvent(c, 'battery', m.id, T('evBattery', { whose: whose(m), n: Math.round(m.battery) }), m.isMe);
  }
  if (m.battery > R.BATT_LOW + 5 || m.charging) m.lowSent = false;
  var nowAt = placeAt(m.shownLat, m.shownLon, c.places);
  if (nowAt !== m.atPlace) {
    var old = m.atPlace && placeById(c, m.atPlace), neu = nowAt && placeById(c, nowAt);
    if (old && old.leave) pushEvent(c, 'leave', m.id, T('evLeave', { who: who(m), p: old.name }), m.isMe);
    if (neu && neu.arrive) pushEvent(c, 'arrive', m.id, T('evArrive', { who: who(m), p: neu.name }), m.isMe);
    m.atPlace = nowAt; m.since = t;
    var last = m.stops[m.stops.length - 1]; if (last && last.end == null) last.end = t;
    if (neu) { m.stops.push({ label: neu.name, lat: neu.lat, lon: neu.lon, start: t, end: null }); if (m.stops.length > 200) m.stops.shift(); }
  }
  var moving = m.isMe ? myKmh() >= 2 : m.mode !== 'stay';
  var lastStop = m.stops[m.stops.length - 1];
  if (moving && !m.atPlace && lastStop && lastStop.end == null) lastStop.end = t;
  if (!moving && !m.atPlace && (!lastStop || lastStop.end != null)) m.stops.push({ label: '', lat: m.shownLat, lon: m.shownLon, start: t, end: null });
  if (t - m.lastCrumb >= R.CRUMB_S && m.sharing) {
    m.lastCrumb = t;
    var h = m.history[m.history.length - 1];
    if (!h || dist(h[1], h[2], m.shownLat, m.shownLon) > R.CRUMB_M) { m.history.push([t, m.shownLat, m.shownLon, Math.round(m.isMe ? myKmh() : m.speed * 3.6)]); if (m.history.length > 5000) m.history.shift(); }
  }
}
/** Removes out-and-back spikes (A ??far B ??back near A) that indoor position jumps left in the route. */
function despike(hist) {
  var changed = true, n0 = hist.length;
  while (changed) {
    changed = false;
    for (var i = 1; i < hist.length - 1; i++) {
      var a = hist[i - 1], b = hist[i], c = hist[i + 1], ab = dist(a[1], a[2], b[1], b[2]), bc = dist(b[1], b[2], c[1], c[2]), ac = dist(a[1], a[2], c[1], c[2]);
      if (ab > 60 && bc > 60 && ac < 0.5 * Math.min(ab, bc)) { hist.splice(i, 1); changed = true; break; }
    }
  }
  hist.forEach(function (h) { if (h[3] > 300) h[3] = 0; });
  return n0 - hist.length;
}
/** A long silence followed by a far-away point is a gap (the app was closed), not a straight-line trip. */
function isGap(a, b) { return b[0] - a[0] > 600 && dist(a[1], a[2], b[1], b[2]) > 300; }
/** Today's route (since midnight) in pieces, split at gaps, ending at the shown position. */
function trailSegs(m) {
  var d0 = new Date(); d0.setHours(0, 0, 0, 0);
  var from = d0.getTime() / 1000, segs = [], cur = null, last = null;
  var pts = (m.history || []).filter(function (h) { return h[0] >= from; }).map(function (h) { return [h[0], h[1], h[2]]; });
  var dp = dispPos(m); pts.push([now(), dp[0], dp[1]]);
  pts.forEach(function (p) {
    if (!last || isGap(last, p)) { cur = []; segs.push(cur); }
    cur.push([p[1], p[2]]); last = p;
  });
  return segs.filter(function (s) { return s.length > 1; });
}
/** Moves rebuilt from the saved route: breadcrumbs with no long pause, long enough and really going somewhere. */
function histMoves(c, m) {
  var H = m.history || [], out = [], run = null;
  function start(p, t) { run = { start: t, end: t, path: [[p[1], p[2]]], dist: 0, top: p[3] || 0, far: 0 }; }
  function add(p) {
    var q = run.path[run.path.length - 1], o = run.path[0];
    run.dist += dist(q[0], q[1], p[1], p[2]); run.path.push([p[1], p[2]]); run.end = p[0];
    run.top = Math.max(run.top, p[3] || 0); run.far = Math.max(run.far, dist(o[0], o[1], p[1], p[2]));
  }
  function close() { if (run && run.path.length >= 3 && run.dist >= R.TRIP_MIN_M && run.far >= 200) out.push(run); run = null; }
  for (var i = 1; i < H.length; i++) {
    var a = H[i - 1], b = H[i];
    if (b[0] - a[0] > R.TRIP_END_S) {                       // stood still, or the app was closed
      close();
      if (isGap(a, b)) start(b, b[0]); else { start(a, b[0] - R.CRUMB_S); add(b); }
      continue;
    }
    if (!run) start(a, a[0]);
    add(b);
  }
  close();
  var live = m.isMe && S.myTrip;
  return out.filter(function (r) {
    return !m.trips.some(function (t) { return t.start < r.end && t.end > r.start; }) && !(live && live.start < r.end);
  }).map(function (r) {
    var a = r.path[0], z = r.path[r.path.length - 1], pa = placeAt(a[0], a[1], c.places), pz = placeAt(z[0], z[1], c.places);
    r.from = pa ? placeById(c, pa).name : addrOf(a[0], a[1]);
    r.to = pz ? placeById(c, pz).name : addrOf(z[0], z[1]);
    r.car = r.dist / Math.max(60, r.end - r.start) * 3.6 >= 20;
    return r;
  });
}
/** Folds in the positions the phone recorded while the app was closed ([timeMs, lat, lon, acc, speed]). */
function importBg() {
  var fx = N.bgDrain(); if (!fx.length) return 0;
  fx.sort(function (a, b) { return a[0] - b[0]; });
  var added = 0;
  S.circles.forEach(function (c) {
    var m = me(c); if (!m || !m.sharing) return;
    var H = m.history, last = H[H.length - 1], p = null, jumps = 0;
    var st = last ? { lat: last[1], lon: last[2], acc: 30, moving: false, outN: 0, t: last[0], keep: true } : { lat: null, keep: true };
    fx.forEach(function (f) {
      var t = f[0] / 1000, acc = f[3] > 0 ? f[3] : 50, spd = f[4];
      if (last && t <= last[0]) return;
      if (acc > 100) return;
      if (p) {
        var d = dist(p.lat, p.lon, f[1], f[2]), dt = Math.max(1, t - p.t), noise = acc + Math.min(p.acc, 100) * 0.5;
        if (acc > 40 && acc > p.acc * 2 && dt < 120 && !(spd > 3)) return;                    // much worse than the fix just before
        if (!(spd >= 0) && dt < 600 && (d - noise) / dt > 70 && ++jumps < 3) return;          // impossible jump
        jumps = 0;
      }
      p = { t: t, lat: f[1], lon: f[2], acc: acc };
      if (stayGate(st, { t: t, lat: f[1], lon: f[2], acc: acc, spd: spd }).still) return;    // resting: wander is not a route
      var kmh = spd >= 0 ? spd * 3.6 : 0;
      if (last && t - last[0] < 20 && dist(last[1], last[2], f[1], f[2]) < 150) return;       // keep a crumb every 20 s or so
      last = [Math.round(t), f[1], f[2], Math.round(kmh)];
      H.push(last); added++;
    });
    if (H.length > 5000) H.splice(0, H.length - 5000);
    despike(H);
  });
  if (added) { save(); map.dirty = true; var cp = currentPage(); if (cp && cp.name === 'trips') renderPage(); }
  return added;
}
/**
 * Resting or moving. While resting, every fix within a generous circle around the resting spot is GPS
 * wander, not movement: the position stays put. Leaving takes a walking speed measured by GPS three times
 * in a row, or 30 s outside the circle while getting further away. Moving turns back into resting after 45 s of slow speed.
 * st is the gate's state; f = {t (s), lat, lon, acc (m), spd (m/s, -1 unknown)}. Returns the position to use.
 */
function stayGate(st, f) {
  if (st.lat == null || (!st.keep && f.t - (st.t || 0) > 300)) {                   // first fix, or a long silence: start resting here
    st.lat = f.lat; st.lon = f.lon; st.acc = f.acc; st.moving = false; st.outN = 0; st.fastN = 0; st.slowT = null; st.t = f.t;
    return { lat: f.lat, lon: f.lon, still: true };
  }
  var d = dist(st.lat, st.lon, f.lat, f.lon), R = Math.min(200, Math.max(60, f.acc * 2 + 30)), dt = Math.max(1, f.t - st.t);
  var fast = f.spd > 1.0 && f.acc < 25;
  st.t = f.t;
  if (!st.moving) {
    st.fastN = fast ? (st.fastN || 0) + 1 : 0;
    if (st.fastN >= 3 && d > 25) {                                    // walking or driving, measured by GPS
      st.moving = true; st.slowT = null; st.lat = f.lat; st.lon = f.lon; st.acc = f.acc;
      return { lat: f.lat, lon: f.lon, still: false };
    }
    if (d <= R) {
      st.outN = 0;
      if (f.acc <= 15 && f.acc < st.acc * 0.6) { st.lat = f.lat; st.lon = f.lon; st.acc = f.acc; }   // a much sharper fix of the same spot
      return { lat: st.lat, lon: st.lon, still: true };
    }
    if (f.spd >= 0 && f.spd < 0.5 && f.acc < 40) { st.outN = 0; return { lat: st.lat, lon: st.lon, still: true }; }   // GPS says: standing still
    if (!st.outN) { st.outT = f.t; st.outLat = f.lat; st.outLon = f.lon; st.outD = d; }
    st.outN++;
    // no usable speed: stay outside for 30 s and keep getting further away
    if (st.outN >= 3 && f.t - st.outT >= 30 && d > st.outD + 15 && dist(st.outLat, st.outLon, f.lat, f.lon) > 25) {
      st.moving = true; st.slowT = null; st.lat = f.lat; st.lon = f.lon; st.acc = f.acc;
      return { lat: f.lat, lon: f.lon, still: false };
    }
    return { lat: st.lat, lon: st.lon, still: true };
  }
  var v = f.spd >= 0 ? f.spd : d / dt;
  if (v < 0.8) { if (st.slowT == null) st.slowT = f.t; } else st.slowT = null;
  st.stopN = f.spd >= 0 && f.spd < 0.5 && f.acc < 30 ? (st.stopN || 0) + 1 : 0;      // GPS itself says standing still
  st.lat = f.lat; st.lon = f.lon; st.acc = f.acc;
  if (st.stopN >= 5 || (st.slowT != null && f.t - st.slowT >= 45)) { st.moving = false; st.outN = 0; st.fastN = 0; st.stopN = 0; return { lat: f.lat, lon: f.lon, still: true }; }
  return { lat: f.lat, lon: f.lon, still: false };
}
var gate = { lat: null };
/** Once: runs the saved route through the same resting check, removing the wander already recorded. */
function regate(H) {
  var st = { lat: null, keep: true }, out = [];
  H.forEach(function (h) { var g = stayGate(st, { t: h[0], lat: h[1], lon: h[2], acc: 20, spd: (h[3] || 0) / 3.6 }); if (!g.still || !out.length) out.push(h); });
  var n = H.length - out.length; H.length = 0; out.forEach(function (h) { H.push(h); }); return n;
}
function syncBg() { N.bgSet(S.sharing && S.bgTrack !== false); }
/** Where a saved trip began and ended: from its own path (an address found later replaces the rough one). */
function tripEnds(c, tr) {
  var P = tr.path;
  if (!P || !P.length) return { from: tr.from, to: tr.to };
  function lbl(p) { var at = placeAt(p[0], p[1], c.places); return at ? placeById(c, at).name : addrOf(p[0], p[1]); }
  return { from: lbl(P[0]), to: lbl(P[P.length - 1]) };
}
/** Older versions ended a trip when the app woke up (hours later): end it where it arrived instead. */
function repairTrips(m) {
  var H = m.history || [], n = 0;
  m.trips.forEach(function (tr) {
    var d = tr.end - tr.start, P = tr.path || [];
    if (d < 2 * 3600 || tr.dist / d * 3.6 >= 3 || !P.length) return;
    var z = P[P.length - 1], end = 0;
    for (var i = 0; i < H.length; i++) { var h = H[i]; if (h[0] > tr.start && h[0] <= tr.end && dist(h[1], h[2], z[0], z[1]) < 120) { end = h[0]; break; } }
    tr.end = end || Math.round(tr.start + Math.max(60, tr.dist / 8)); n++;
  });
  return n;
}
/**
 * One person's stays and moves, rebuilt from the saved route (with what the phone recorded in the background):
 * moves are the saved trips plus the walks and drives found in the route; everything between them is a stay,
 * one per spot (a stay starts where a move ended and lasts until the next move begins). Newest last.
 */
var dayCache = {};
function timeline(c, m) {
  var t = now(), H = m.history || [], lh = H[H.length - 1], dp = dispPos(m), live = m.isMe && S.myTrip;
  var key = [H.length, lh && lh[0], m.trips.length, dp[0].toFixed(4), dp[1].toFixed(4), live ? live.start : '', c.places.length, Math.floor(t / 60)].join('|');
  var ck = dayCache[c.id + m.id]; if (ck && ck.key === key) return ck.val;
  var moves = m.trips.map(function (tr) { var e = tripEnds(c, tr); return { kind: 'move', start: tr.start, end: tr.end, dist: tr.dist, from: e.from, to: e.to, car: true }; })
    .concat(histMoves(c, m).map(function (r) { return { kind: 'move', start: r.start, end: r.end, dist: r.dist, from: r.from, to: r.to, car: r.car }; }));
  if (live) moves.push({ kind: 'move', start: live.start, end: t, dist: live.dist, from: live.from, to: '', car: true, live: true });
  moves.sort(function (a, b) { return a.start - b.start; });
  function inMove(ts) { for (var i = 0; i < moves.length; i++) if (ts > moves[i].start && ts < moves[i].end) return true; return false; }
  function moveBetween(a, b) { for (var i = 0; i < moves.length; i++) if (moves[i].start >= a && moves[i].start < b) return true; return false; }
  var pts = H.slice();
  if (!lh || dist(lh[1], lh[2], dp[0], dp[1]) > 60) pts.push([t, dp[0], dp[1], 0]);
  var stays = [], cur = null;
  pts.forEach(function (p) {
    if (inMove(p[0]) || (live && p[0] >= live.start)) { cur = null; return; }
    if (cur && !moveBetween(cur.last, p[0]) && dist(cur.lat, cur.lon, p[1], p[2]) <= 250) { cur.last = p[0]; return; }
    cur = { kind: 'stay', start: p[0], last: p[0], lat: p[1], lon: p[2] }; stays.push(cur);
  });
  // each stay lasts until whatever comes next (the next move, or the next spot seen after the app was closed)
  stays.forEach(function (s, i) {
    var next = Infinity;
    moves.forEach(function (mv) { if (mv.start >= s.last && mv.start < next) next = mv.start; });
    if (stays[i + 1] && stays[i + 1].start < next) next = stays[i + 1].start;
    s.end = next === Infinity ? null : next;
    var prevMove = null; moves.forEach(function (mv) { if (mv.end <= s.start + 1 && (!prevMove || mv.end > prevMove.end)) prevMove = mv; });
    if (prevMove && s.start - prevMove.end < 900) s.start = prevMove.end;   // arrived when the move ended
    var at = placeAt(s.lat, s.lon, c.places); s.label = at ? placeById(c, at).name : addrOf(s.lat, s.lon);
  });
  var all = stays.filter(function (s) { return s.end == null || s.end - s.start >= 180; }).concat(moves);
  all.sort(function (a, b) { return a.start - b.start || (a.kind === 'stay' ? 1 : -1); });
  dayCache[c.id + m.id] = { key: key, val: all };
  return all;
}
/** When the stay someone is in right now began (null while moving). */
function stayStart(c, m) { var l = timeline(c, m), x = l[l.length - 1]; return x && x.kind === 'stay' && x.end == null ? x.start : null; }
function moveAt(c, m, t) { var l = histMoves(c, m); for (var i = 0; i < l.length; i++) if (l[i].start === t) return l[i]; return null; }
window.App = window.App || {};
App.onGps = function (lat, lon, acc, speed, alt, timeMs, provider) {
  var t = now(), first = !S.seeded;
  if (first) seed(lat, lon, false);
  else if (S.originFallback) { S.origin = { lat: lat, lon: lon }; S.originFallback = false; }
  var prev = S.gps, hasSpd = speed != null && speed >= 0, spd = hasSpd ? speed : 0, posTime = t;
  acc = acc > 0 ? acc : 50;
  // Indoors the phone mixes GPS with Wi-Fi/cell positions that jump tens to hundreds of metres.
  // Those jumps are not movement: drop worse fixes, hold still inside the accuracy, and distrust impossible speeds.
  if (prev && !first) {
    var gap = t - prev.time, dt = Math.max(0.5, t - (prev.posTime || prev.time)), d = dist(prev.lat, prev.lon, lat, lon), noise = acc + Math.min(prev.acc || 0, 100) * 0.5;
    var hold = false;
    if (gap < 120) {
      if (acc > 40 && acc > (prev.acc || 0) * 2 && t - (prev.goodAt || 0) < 120 && !(hasSpd && speed > 3)) hold = true;          // much worse than a recent good fix
      else if (d < noise * 0.9 && !(hasSpd && speed > 1.5)) hold = true;                                                      // still inside the uncertainty: not moving
      else if (!hasSpd && (d - noise) / dt > 70) { if (++jumpN < 3) hold = true; else jumpN = 0; }                             // > 250 km/h with no measured speed
      else jumpN = 0;
    }
    if (hold) { lat = prev.lat; lon = prev.lon; acc = Math.min(acc, prev.acc || acc); spd = 0; posTime = prev.posTime || prev.time; }
    else if (!hasSpd) spd = gap < 120 ? Math.min(70, Math.max(0, d - noise) / dt) : 0;
  }
  // resting: GPS wander inside the resting circle is not movement
  var gq = stayGate(gate, { t: t, lat: lat, lon: lon, acc: acc, spd: hasSpd ? speed : -1 });
  if (gq.still) { if (gq.lat !== lat || gq.lon !== lon) posTime = prev ? prev.posTime || prev.time : t; lat = gq.lat; lon = gq.lon; spd = 0; }
  // a flight needs several measured fast fixes in a row
  if (hasSpd && speed * 3.6 >= R.FLY_HIGH_KMH && acc < 200) flyN++; else flyN = 0;
  var accel = prev && t > prev.time ? (spd - prev.speed) / (t - prev.time) : 0;
  S.gps = { lat: lat, lon: lon, acc: acc, speed: spd, alt: alt, time: t, provider: provider, posTime: posTime, goodAt: acc <= 30 ? t : (prev && prev.goodAt) || 0 };
  if (!gotFix) { gotFix = true; map.lat = lat; map.lon = lon; if (map.zoom < 13) map.zoom = 15; }
  syncMe(t);
  myDriving(spd * 3.6, accel, prev, t);
  if (first) renderAll();
  updateChips(); map.dirty = true;
};
App.onBattery = function (pct, charging) { S.phoneBattery = pct; S.phoneCharging = !!charging; };
App.onPermission = function (ok) { permissionOk = !!ok; updateChips(); };
App.onProviderOff = function () { updateChips(); };
App.onResume = function () { importBg(); staleTrip(now()); tick(); upd.check(false); var cp = currentPage(); if (cp && cp.name === 'loc') renderPage(); };
App.onBgState = function () { var cp = currentPage(); if (cp && cp.name === 'loc') renderPage(); };
App.onPause = function () { save(); };
App.onNetwork = function (on) {
  var was = online; online = !!on;
  if (was && !online) N.haptic('error');
  if (online && !was) resetTiles();
  checkEngine();
  updateChips();
};
App.onSystem = function (dark, country) {
  var unitsBefore = units(); sys.dark = !!dark; sys.country = country || '';
  applyTheme(); if (units() !== unitsBefore) renderAll();
};
App.onAddress = function (id, text) {
  var k = addrReq[id]; delete addrReq[id];
  if (!k || !text) return;
  S.addr[k] = text;
  var keys = Object.keys(S.addr); if (keys.length > 400) keys.slice(0, keys.length - 400).forEach(function (x) { delete S.addr[x]; });
  if (ui.tab === 'location') renderSheet();
};

function myDriving(kmh, accel, prev, t) {
  if (!S.driveDetect) return;
  var g = S.gps, c0 = circle(), m0 = c0 && me(c0);
  if (kmh >= R.DRIVE_KMH) drvCount++; else drvCount = 0;
  if (!S.myTrip && drvCount >= 2) {
    S.myTrip = { start: t, end: t, from: m0 ? whereLabel(c0, m0) : '', to: '', dist: 0, top: 0, path: [[g.lat, g.lon]], speedSent: false };
  }
  staleTrip(t);
  var tr = S.myTrip; if (!tr) return;
  if (prev) tr.dist += dist(prev.lat, prev.lon, g.lat, g.lon);
  tr.top = Math.max(tr.top, kmh);
  var lp = tr.path[tr.path.length - 1];
  if (tr.path.length < 4000 && (!lp || dist(lp[0], lp[1], g.lat, g.lon) > 10)) tr.path.push([g.lat, g.lon]);
  if (m0 && S.notif.brake && accel <= -R.HARD_BRAKE_MS2 && prev && prev.speed * 3.6 >= R.DRIVE_KMH) pushEvent(c0, 'brake', m0.id, T('evBrake', { who: who(m0) }), true);
  if (m0 && S.notif.speed && kmh >= speedLimitKmh() && !tr.speedSent) { tr.speedSent = true; pushEvent(c0, 'speed', m0.id, T('evSpeed', { who: who(m0), s: fmtSpeed(kmh) }), true); }
  if (kmh < R.STOP_KMH) { if (stopSince == null) stopSince = t; if (t - stopSince >= R.TRIP_END_S) endMyTrip(stopSince); }
  else { stopSince = null; tr.end = t; }
}
/** A trip left open while the app slept ends where it last moved, not when the app wakes up. */
function staleTrip(t) { var tr = S.myTrip; if (tr && t - Math.max(tr.end || tr.start, tr.start) > R.TRIP_END_S + 60) endMyTrip(Math.max(tr.end || tr.start, tr.start)); }
function endMyTrip(t) {
  var tr = S.myTrip; if (!tr) return; S.myTrip = null; stopSince = null; drvCount = 0;
  if (tr.dist < R.TRIP_MIN_M) return;
  S.circles.forEach(function (c) {
    var m = me(c); if (!m) return;
    var copy = JSON.parse(JSON.stringify(tr)); copy.end = Math.max(tr.start + 60, t);
    var z = tr.path[tr.path.length - 1] || [m.lat, m.lon];
    var at = placeAt(z[0], z[1], c.places); copy.to = at ? placeById(c, at).name : addrOf(z[0], z[1]);
    if (!copy.from) copy.from = T('unknownPlace');
    m.trips.push(copy); if (m.trips.length > 500) m.trips.shift();
  });
  save();
}

function browserGeo() {
  if (!navigator.geolocation) return;
  navigator.geolocation.watchPosition(function (p) {
    App.onGps(p.coords.latitude, p.coords.longitude, p.coords.accuracy, p.coords.speed == null ? -1 : p.coords.speed, p.coords.altitude, p.timestamp, 'browser');
  }, function (e) { if (e && e.code === 1) App.onPermission(false); }, { enableHighAccuracy: true, maximumAge: 5000 });
}
function updateChips() {
  var net = $('net-chip');
  if (!online) { net.textContent = T('offline'); net.className = 'float-chip offline'; } else net.className = 'float-chip hidden';
  var chip = $('gps-chip'), txt = '';
  if (!permissionOk) txt = T('gpsNeedPerm');
  else if (!S.gps) txt = S.seeded ? T('gpsSearchingTemp') : T('gpsSearching');
  else if (now() - S.gps.time > 120) txt = T('gpsWeak', { t: clock(S.gps.time) });
  else if (!S.sharing) txt = T('sharingOff');
  chip.textContent = txt; chip.classList.toggle('hidden', !txt);
}

// ------------------------------------------------------------------ housekeeping
function prune(t) {
  var cut = t - S.retention * 86400;
  S.circles.forEach(function (c) {
    c.events = c.events.filter(function (e) { return e.t >= cut; });
    c.members.forEach(function (m) {
      m.history = m.history.filter(function (h) { return h[0] >= cut; });
      if (!m.history.length) m.history.push([t, m.shownLat, m.shownLon, 0]);
      m.stops = m.stops.filter(function (s) { return (s.end == null ? t : s.end) >= cut; });
      m.trips = m.trips.filter(function (tr) { return tr.end >= cut; });
    });
  });
}
function tick() {
  if (!S.seeded) return;
  var t = now(); S.lastTick = t;
  syncMe(t);
  S.circles.forEach(function (c) { c.members.forEach(function (m) { if (m.isMe) bookkeep(m, c, t); }); });
  if (S.myTrip && S.gps && t - S.gps.time > 300) endMyTrip(t);
  if (t - S.lastPrune > 60) { S.lastPrune = t; prune(t); }
  map.dirty = true;
  if (Date.now() - kk.lastCheck > 3000) checkEngine();
  refreshUi();
}

// ------------------------------------------------------------------ map
// MapLibre draws the base map (vector, smooth zoom). This canvas sits on top (no pointer events) and
// draws places, trails and people. map.lat/lon/zoom are the camera: code that sets them moves the map.
var map = { lat: 37.5665, lon: 126.978, zoom: 13.5, W: 0, H: 0, dpr: 1, dirty: true, follow: null, followAt: null, trail: true, draft: null, cam: null, gl: null, styleKey: '' };
var canvas = $('map'), ctx = canvas.getContext('2d');
function lon2x(lon) { return (lon + 180) / 360; }
function lat2y(lat) { var s = Math.sin(rad(clamp(lat, -85, 85))); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); }
function x2lon(x) { return x * 360 - 180; }
function y2lat(y) { var n = Math.PI - 2 * Math.PI * y; return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); }
function ws(z) { return 512 * Math.pow(2, z); }
function toScreen(lat, lon) {
  if (knAt) return knAt;   // drawing a pin picture for the native map
  if (map.engine === 'kn') { var wn = ws(kn.zoom); return [kn.cx + (lon2x(lon) - lon2x(kn.lon)) * wn, kn.cy + (lat2y(lat) - lat2y(kn.lat)) * wn]; }
  if (map.engine === 'kakao' && kk.map) { var kp = kk.map.getProjection().containerPointFromCoords(new kakao.maps.LatLng(lat, lon)); return [kp.x, kp.y]; }
  if (map.gl) { var p = map.gl.project([lon, lat]); return [p.x, p.y]; }
  var w = ws(map.zoom); return [map.W / 2 + (lon2x(lon) - lon2x(map.lon)) * w, map.H / 2 + (lat2y(lat) - lat2y(map.lat)) * w];
}
function toLatLon(sx, sy) {
  if (map.engine === 'kn') { var wk = ws(kn.zoom); return { lon: x2lon(lon2x(kn.lon) + (sx - kn.cx) / wk), lat: y2lat(lat2y(kn.lat) + (sy - kn.cy) / wk) }; }
  if (map.engine === 'kakao' && kk.map) { var kc = kk.map.getProjection().coordsFromContainerPoint(new kakao.maps.Point(sx, sy)); return { lat: kc.getLat(), lon: kc.getLng() }; }
  if (map.gl) { var ll = map.gl.unproject([sx, sy]); return { lat: ll.lat, lon: ll.lng }; }
  var w = ws(map.zoom); return { lon: x2lon(lon2x(map.lon) + (sx - map.W / 2) / w), lat: y2lat(lat2y(map.lat) + (sy - map.H / 2) / w) };
}
function mPerPx(lat) { return 78271.51696 * Math.cos(rad(lat)) / Math.pow(2, map.zoom); }
function resize() {
  map.dpr = window.devicePixelRatio || 1; map.W = canvas.clientWidth; map.H = canvas.clientHeight;
  canvas.width = Math.round(map.W * map.dpr); canvas.height = Math.round(map.H * map.dpr); map.dirty = true;
  if (map.gl) map.gl.resize();
}

// --- colors: tint the vector style to the sage palette, or derive a dark version
function parseColor(s) {
  if (typeof s !== 'string') return null;
  var m, t = s.trim().toLowerCase();
  if ((m = t.match(/^#([0-9a-f]{3,8})$/))) {
    var h = m[1]; if (h.length === 3 || h.length === 4) h = h.split('').map(function (c) { return c + c; }).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    return [parseInt(h.substr(0, 2), 16), parseInt(h.substr(2, 2), 16), parseInt(h.substr(4, 2), 16), h.length === 8 ? parseInt(h.substr(6, 2), 16) / 255 : 1];
  }
  if ((m = t.match(/^rgba?\(([^)]+)\)$/))) { var p = m[1].split(',').map(parseFloat); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; }
  if ((m = t.match(/^hsla?\(([^)]+)\)$/))) {
    var q = m[1].split(',').map(parseFloat), rgb = hsl2rgb(q[0] / 360, q[1] / 100, q[2] / 100);
    return [rgb[0], rgb[1], rgb[2], q.length > 3 ? q[3] : 1];
  }
  return null;
}
function rgb2hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  var mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, h = 0, s = 0, d = mx - mn;
  if (d) { s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; }
  return [h, s, l];
}
function hsl2rgb(h, s, l) {
  function f(p, q, t) { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }
  if (!s) return [l * 255, l * 255, l * 255];
  var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  return [f(p, q, h + 1 / 3) * 255, f(p, q, h) * 255, f(p, q, h - 1 / 3) * 255];
}
function tint(c, dark) {
  var hsl = rgb2hsl(c[0], c[1], c[2]), h = hsl[0] * 360, s = hsl[1], l = hsl[2];
  if (h >= 60 && h <= 170 && s > 0.08) { h += (152 - h) * 0.55; s = Math.min(s, 0.42); }      // greens → soft mint
  else if (h >= 25 && h < 60 && s > 0.3) { s *= 0.72; l = l + (1 - l) * 0.12; }              // yellow/orange roads → light peach
  else if (h >= 180 && h <= 240 && s > 0.15) { h += (200 - h) * 0.4; s *= 0.8; }              // water → light sky
  else s *= 0.45;
  if (l > 0.85 && s < 0.25) { h = 140; s = 0.12; l = Math.max(l, 0.955); }                    // near-white land → warm sage white
  if (dark) { l = l >= 0.97 ? 0.24 : 0.07 + (1 - l) * 0.8; s *= 0.5; }   // pure white (roads) stays lighter than the land
  var rgb = hsl2rgb(h / 360, s, l);
  return 'rgba(' + Math.round(rgb[0]) + ',' + Math.round(rgb[1]) + ',' + Math.round(rgb[2]) + ',' + c[3] + ')';
}
function tintValue(v, dark) {
  if (typeof v === 'string') { var c = parseColor(v); return c ? tint(c, dark) : v; }
  if (Array.isArray(v)) return v.map(function (x) { return tintValue(x, dark); });
  if (v && typeof v === 'object') { var o = {}; Object.keys(v).forEach(function (k) { o[k] = tintValue(v[k], dark); }); return o; }
  return v;
}
function labelField() { return ['coalesce', ['get', 'name:' + LANG], ['get', 'name']]; }
function hide(l) { l.layout = Object.assign(l.layout || {}, { visibility: 'none' }); }
function setPaint(l, k, v) { l.paint = l.paint || {}; l.paint[k] = v; }
/** Height for 3D: real height when the map has one, else a plain 12 m block (most Korean buildings carry none). */
var EXTRUDE_H = ['case', ['>', ['coalesce', ['get', 'render_height'], 0], 6], ['get', 'render_height'], 12];
/** Apple-Maps-like pastel palette over OpenFreeMap Liberty. */
var PALETTE = {
  light: { bg: '#F4F4F1', green: '#D7ECC9', water: '#C2E0F5', soft: '#ECECE7', sand: '#EFEBDD', road: '#FFFFFF', casing: '#DCDCD6', motorway: '#B8C0C8', motorwayCase: '#A6AEB7',
    path: '#E4E4DE', rail: '#CFCFC9', building: '#E5E5E0', buildingLine: '#D3D3CC', extrude: '#E8E8E3', boundary: '#C4C4BC', text: '#3A3F45', halo: '#FFFFFF' },
  dark: { bg: '#161D1A', green: '#1E3327', water: '#1D3444', soft: '#1B2320', sand: '#2A2A24', road: '#2F3A35', casing: '#101614', motorway: '#4C5763', motorwayCase: '#1A2026',
    path: '#28322E', rail: '#36403C', building: '#232C28', buildingLine: '#2E3833', extrude: '#2A3430', boundary: '#4A554F', text: '#D5DDD9', halo: '#161D1A' }
};
function libertyStyle(raw, dark) {
  var st = JSON.parse(JSON.stringify(raw)), P = dark ? PALETTE.dark : PALETTE.light;
  st.layers.forEach(function (l) {
    var id = l.id;
    if (/poi|shield|one_way|aerodrome|airport|road_area_pattern|natural_earth|park_outline|housenum/.test(id)) { hide(l); return; }
    if (l.type === 'background') { setPaint(l, 'background-color', P.bg); return; }
    if (l.type === 'symbol') {
      if (l.layout && l.layout['text-field'] && JSON.stringify(l.layout['text-field']).indexOf('name') >= 0) l.layout['text-field'] = labelField();
      setPaint(l, 'text-color', P.text); setPaint(l, 'text-halo-color', P.halo); setPaint(l, 'text-halo-width', 1.5); setPaint(l, 'text-halo-blur', 0);
      return;
    }
    if (id === 'building' || id === 'building-3d') { hide(l); return; }   // replaced by Overture buildings below
    if (id === 'building-osm') {
      setPaint(l, 'fill-color', P.building); setPaint(l, 'fill-outline-color', P.buildingLine);
      setPaint(l, 'fill-opacity', ['interpolate', ['linear'], ['zoom'], 13, 0, 14, 1]); l.minzoom = 13; delete l.maxzoom; return;   // Liberty stops flat buildings at z14 (it shows 3D above): keep them at every zoom
    }
    if (id === 'building-3d') {
      l.minzoom = 15; setPaint(l, 'fill-extrusion-color', P.extrude); setPaint(l, 'fill-extrusion-opacity', 0.9);
      setPaint(l, 'fill-extrusion-height', ['interpolate', ['linear'], ['zoom'], 15, 0, 15.6, EXTRUDE_H]);
      setPaint(l, 'fill-extrusion-base', ['coalesce', ['get', 'render_min_height'], 0]);
      if (!map.is3d) hide(l);
      return;
    }
    if (/^(park|landcover_wood|landcover_grass|landuse_pitch|landuse_cemetery|landcover_wetland)$/.test(id)) { setPaint(l, 'fill-color', P.green); return; }
    if (id === 'landuse_residential') { hide(l); return; }
    if (/^landuse_(hospital|school|track)$/.test(id) || id === 'aeroway_fill') { setPaint(l, 'fill-color', P.soft); return; }
    if (id === 'landcover_sand') { setPaint(l, 'fill-color', P.sand); return; }
    if (id === 'water') { setPaint(l, 'fill-color', P.water); return; }
    if (/^waterway/.test(id)) { setPaint(l, 'line-color', P.water); return; }
    if (/^aeroway_/.test(id)) { setPaint(l, 'line-color', P.road); return; }
    if (/^boundary/.test(id)) { setPaint(l, 'line-color', P.boundary); return; }
    if (l.type === 'line' && /^(road|bridge|tunnel)_/.test(id)) {
      if (/rail/.test(id)) setPaint(l, 'line-color', P.rail);
      else if (/path_pedestrian/.test(id)) setPaint(l, 'line-color', P.path);
      else if (/motorway/.test(id)) setPaint(l, 'line-color', /casing/.test(id) ? P.motorwayCase : P.motorway);
      else setPaint(l, 'line-color', /casing/.test(id) ? P.casing : P.road);
    }
  });
  addOverture(st, P);
  st.light = { anchor: 'viewport', color: '#FFFFFF', intensity: 0.35 };
  return st;
}
/** Overture buildings: flat fill under the roads, 3D blocks under the labels. */
function addOverture(st, P) {
  if (!window.pmtiles) return;
  st.sources.overture = { type: 'vector', url: overtureUrl(), attribution: '© Overture Maps Foundation' };
  var firstRoad = -1, firstLabel = -1;
  st.layers.forEach(function (l, i) {
    if (firstRoad < 0 && l['source-layer'] === 'transportation') firstRoad = i;
    if (firstLabel < 0 && l.type === 'symbol') firstLabel = i;
  });
  var fill = { id: 'ob-fill', type: 'fill', source: 'overture', 'source-layer': 'building', minzoom: 13,
    paint: { 'fill-color': P.building, 'fill-outline-color': P.buildingLine, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, 1] } };
  var ext = { id: 'ob-3d', type: 'fill-extrusion', source: 'overture', 'source-layer': 'building', minzoom: 15,
    layout: { visibility: map.is3d ? 'visible' : 'none' },
    paint: { 'fill-extrusion-color': P.extrude, 'fill-extrusion-opacity': 0.9,
      'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 15, 0, 15.6, ['coalesce', ['get', 'height'], ['*', ['get', 'num_floors'], 3], 12]],
      'fill-extrusion-base': ['coalesce', ['get', 'min_height'], 0] } };
  if (firstLabel < 0) firstLabel = st.layers.length;
  st.layers.splice(firstLabel, 0, ext);
  st.layers.splice(firstRoad < 0 ? 1 : firstRoad, 0, fill);
}
/** Satellite photo underneath, with only roads and place names from the vector map on top. */
function satelliteStyle(raw) {
  var st = JSON.parse(JSON.stringify(raw));
  st.sources.sat = { type: 'raster', tileSize: 512, maxzoom: 20, tiles: ['https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=' + encodeURIComponent(S.maptilerKey || '')] };
  var keep = [];
  st.layers.forEach(function (l) {
    var id = l.id;
    if (l.type === 'background') { keep.push({ id: 'bg', type: 'background', paint: { 'background-color': '#1b2420' } }); keep.push({ id: 'sat', type: 'raster', source: 'sat' }); return; }
    if (l.type === 'symbol' && !/poi|shield|one_way|aerodrome|airport|housenum/.test(id)) {
      if (l.layout && l.layout['text-field'] && JSON.stringify(l.layout['text-field']).indexOf('name') >= 0) l.layout['text-field'] = labelField();
      setPaint(l, 'text-color', '#FFFFFF'); setPaint(l, 'text-halo-color', 'rgba(0,0,0,0.6)'); setPaint(l, 'text-halo-width', 1.4); keep.push(l); return;
    }
    if (l.type === 'line' && /^(road|bridge)_/.test(id) && !/casing|rail|path/.test(id)) {
      setPaint(l, 'line-color', /motorway|trunk/.test(id) ? 'rgba(255,214,140,0.55)' : 'rgba(255,255,255,0.32)'); keep.push(l);
    }
  });
  st.layers = keep;
  return st;
}
function prepareStyle(raw, dark) {
  var st = JSON.parse(JSON.stringify(raw)), label = labelField();
  st.layers.forEach(function (l) {
    if (l.paint) Object.keys(l.paint).forEach(function (k) { if (/color/.test(k)) l.paint[k] = tintValue(l.paint[k], dark); });
    if (/^building/.test(l.id) && l.type === 'fill') {
      l.paint['fill-color'] = dark ? '#232C28' : '#E5E5E0'; l.paint['fill-outline-color'] = dark ? '#2E3833' : '#D3D3CC';
    }
    if (l.layout && l.layout['text-field'] && JSON.stringify(l.layout['text-field']).indexOf('name') >= 0) l.layout['text-field'] = label;
    if (l.type === 'fill-extrusion' || /poi|shield|aerodrome_label|housenum/.test(l.id)) hide(l);
  });
  return st;
}
var styleRaw = {};
function customStyle() {
  var u = (S.tileUrl || DEFAULT_TILE);
  return { version: 8, sources: { r: { type: 'raster', tileSize: 256, tiles: ['a', 'b', 'c'].map(function (s) { return u.replace('{s}', s); }), attribution: '' } },
    layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#ECEFEA' } }, { id: 'r', type: 'raster', source: 'r' }] };
}
function styleName() {
  var n = S.mapStyle;
  if (n === 'satellite' && !S.maptilerKey) return 'liberty';
  return n === 'custom' || MAP_STYLES.indexOf(n) >= 0 ? n : 'liberty';
}
function credit() {
  var n = styleName();
  return n === 'custom' ? '© OpenStreetMap' : n === 'satellite' ? '© MapTiler © OpenStreetMap' : VECTOR_CREDIT;
}
function applyMapStyle() {
  if (!map.gl) return;
  var name = styleName(), key = name + '/' + (isDark ? 'd' : 'l') + '/' + LANG + '/' + (map.is3d ? 3 : 2) + '/' + (name === 'satellite' ? S.maptilerKey : '');
  if (key === map.styleKey) return;
  map.styleKey = key;
  $('gl').style.filter = name === 'custom' && isDark ? 'invert(1) hue-rotate(180deg) brightness(.92) contrast(.9) saturate(.6)' : '';
  if (name === 'custom') { map.gl.setStyle(customStyle()); return; }
  var src = name === 'positron' ? 'positron' : 'liberty';
  function go(raw) {
    if (map.styleKey !== key) return;
    map.gl.setStyle(name === 'satellite' ? satelliteStyle(raw) : name === 'positron' ? prepareStyle(raw, isDark) : libertyStyle(raw, isDark));
  }
  if (styleRaw[src]) { go(styleRaw[src]); return; }
  fetch(OFM + src).then(function (r) { return r.json(); }).then(function (raw) { styleRaw[src] = raw; go(raw); })
    .catch(function () { map.styleKey = ''; setTimeout(applyMapStyle, 5000); });
}
function resetTiles() { map.styleKey = ''; applyMapStyle(); if (kn) { kn.styleKey = ''; knStyle(); } map.dirty = true; }

// --- places and my GPS accuracy are drawn inside the map (so they lie flat on the ground in 3D)
function circlePoly(lat, lon, r) {
  var pts = [], k = r / 111320;
  for (var i = 0; i <= 64; i++) { var a = i / 64 * Math.PI * 2; pts.push([lon + k * Math.sin(a) / Math.cos(rad(lat)), lat + k * Math.cos(a)]); }
  return pts;
}
var groundSig = '';
function groundData() {
  var f = [], c = S.seeded && circle();
  if (c) {
    c.places.forEach(function (p) {
      if (map.draft && map.draft.id === p.id) return;
      f.push({ type: 'Feature', properties: { kind: 'place' }, geometry: { type: 'Polygon', coordinates: [circlePoly(p.lat, p.lon, Math.max(p.radius, R.MIN_MATCH_RADIUS))] } });
    });
    if (map.draft) f.push({ type: 'Feature', properties: { kind: 'draft' }, geometry: { type: 'Polygon', coordinates: [circlePoly(map.draft.lat, map.draft.lon, map.draft.radius)] } });
    var mine = me(c);
    if (mine && S.gps && S.gps.acc > 15) f.push({ type: 'Feature', properties: { kind: 'gps' }, geometry: { type: 'Polygon', coordinates: [circlePoly(mine.lat, mine.lon, S.gps.acc)] } });
  }
  return { type: 'FeatureCollection', features: f };
}
function addGroundLayers() {
  var gl = map.gl; if (!gl || gl.getSource('ground')) return;
  var before; (gl.getStyle().layers || []).some(function (l) { if (l.type === 'symbol' || l.type === 'fill-extrusion') { before = l.id; return true; } return false; });
  var acc = isDark ? '#3BB58F' : '#1F8A6B';
  gl.addSource('ground', { type: 'geojson', data: groundData() });
  gl.addLayer({ id: 'ground-fill', type: 'fill', source: 'ground', paint: { 'fill-color': acc, 'fill-opacity': ['match', ['get', 'kind'], 'draft', 0.2, 'gps', 0.08, 0.1] } }, before);
  gl.addLayer({ id: 'ground-line', type: 'line', source: 'ground', paint: { 'line-color': acc, 'line-opacity': ['match', ['get', 'kind'], 'gps', 0.25, 0.7], 'line-width': ['match', ['get', 'kind'], 'draft', 2.5, 'gps', 1, 1.5] } }, before);
  groundSig = '';
}
function updateGround() {
  var gl = map.gl; if (!gl) return;
  var src = gl.getSource('ground'); if (!src) return;
  var c = S.seeded && circle(), g = S.gps;
  var sig = c ? JSON.stringify([c.id, c.places.map(function (p) { return [p.id, p.lat, p.lon, p.radius]; }), map.draft && [map.draft.lat, map.draft.lon, map.draft.radius], g && [g.lat, g.lon, Math.round(g.acc)]]) : '';
  if (sig === groundSig) return;
  groundSig = sig; src.setData(groundData());
}

// --- 2D / 3D and the compass
function set3d(on) {
  map.is3d = !!on; S.map3d = map.is3d; save();
  var gl = map.gl; if (!gl) return;
  if (map.is3d) { gl.dragRotate.enable(); gl.touchZoomRotate.enableRotation(); }
  else { gl.dragRotate.disable(); gl.touchZoomRotate.disableRotation(); }
  if (gl.getLayer('ob-3d')) gl.setLayoutProperty('ob-3d', 'visibility', map.is3d ? 'visible' : 'none');
  map.styleKey = map.styleKey.replace(/\/[23]\//, '/' + (map.is3d ? 3 : 2) + '/');
  var to = { pitch: map.is3d ? 48 : 0, duration: reduced ? 0 : 700 };
  if (map.is3d && map.zoom < 15.5) to.zoom = 16;
  if (!map.is3d) to.bearing = 0;
  if (to.zoom) map.zoom = to.zoom;
  map.cam = { lat: map.lat, lon: map.lon, zoom: map.zoom };
  gl.easeTo(to);
  update3dButtons();
}
function update3dButtons() {
  var k = map.engine !== 'gl';
  var b = $('fab-3d'); if (b) { b.textContent = map.is3d ? '2D' : '3D'; b.setAttribute('aria-label', map.is3d ? '2D' : '3D'); b.classList.toggle('hidden', k); }
  var cp = $('fab-compass'); if (!cp) return;
  var bearing = map.gl ? map.gl.getBearing() : 0;
  cp.classList.toggle('hidden', k || (!map.is3d && Math.abs(bearing) < 0.5));
  var n = cp.firstChild; if (n) n.style.transform = 'rotate(' + (-bearing) + 'deg)';
}

function initMap() {
  if (!window.maplibregl) { console.warn('MapLibre missing'); return; }
  if (window.pmtiles) maplibregl.addProtocol('pmtiles', new pmtiles.Protocol().tile);
  findOvertureRelease();
  var gl = new maplibregl.Map({
    container: 'gl', style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': isDark ? '#141a18' : '#F2F5F2' } }] },
    center: [map.lon, map.lat], zoom: map.zoom, minZoom: 2, maxZoom: 19, maxPitch: 60, attributionControl: false, pitchWithRotate: false, dragRotate: false,
    localIdeographFontFamily: '"Pretendard", "Noto Sans KR", "Noto Sans CJK KR", "Apple SD Gothic Neo", sans-serif', fadeDuration: 150
  });
  gl.touchZoomRotate.disableRotation(); gl.keyboard.disableRotation();
  // a longer, softer glide after a fling (iOS scroll view feel); default stops short and abrupt
  gl.dragPan.enable({ linearity: 0.18, easing: function (t) { return 1 - Math.pow(1 - t, 3.2); }, deceleration: 1500, maxSpeed: 2200 });
  if (gl.scrollZoom.setWheelZoomRate) gl.scrollZoom.setWheelZoomRate(1 / 300);
  map.gl = gl; map.cam = { lat: map.lat, lon: map.lon, zoom: map.zoom }; map.is3d = false;
  gl.on('style.load', function () { addGroundLayers(); map.dirty = true; });
  gl.on('rotate', update3dButtons);
  gl.on('pitch', function () { map.dirty = true; });
  gl.on('move', function () {
    if (map.engine !== 'gl') return;   // hidden under Kakao: its own resize/padding moves are not the camera
    var c = gl.getCenter(); map.lat = c.lat; map.lon = c.lng; map.zoom = gl.getZoom();
    map.cam = { lat: map.lat, lon: map.lon, zoom: map.zoom };
    map.dirty = false; try { drawMap(); } catch (e) { console.error(e); }   // same frame as the map, so pins don't trail behind
  });
  gl.on('movestart', function (e) { if (e.originalEvent) { map.follow = null; closeCircleMenu(); } });
  gl.on('click', function (e) { onMapTap(e.point.x, e.point.y); });
  attachLongPress($('gl'), function (x, y) { var ll = gl.unproject([x, y]); return { lat: ll.lat, lon: ll.lng }; });
  applyMapStyle();
  if (S.map3d) setTimeout(function () { set3d(true); }, 300); else update3dButtons();
}
/** Code moved the camera (set map.lat/lon/zoom): glide the map there. */
function syncCamera() {
  if (!map.cam) return;
  var c = map.cam;
  if (Math.abs(c.lat - map.lat) < 1e-7 && Math.abs(c.lon - map.lon) < 1e-7 && Math.abs(c.zoom - map.zoom) < 1e-4) return;
  if (map.engine === 'kakao' && kk.map) { kakaoSync(); return; }
  if (map.engine === 'kn') { knMove(map.lat, map.lon, map.zoom, reduced ? 0 : Math.abs(c.zoom - map.zoom) > 1.5 ? 900 : 480); return; }
  if (!map.gl) return;
  var to = { center: [map.lon, map.lat], zoom: map.zoom };
  map.cam = { lat: map.lat, lon: map.lon, zoom: map.zoom };
  var dz = Math.abs(c.zoom - map.zoom);
  if (reduced) map.gl.jumpTo(to);
  else if (dz > 1.5) map.gl.flyTo(Object.assign(to, { duration: 1150, curve: 1.25, easing: function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; } }));
  else map.gl.easeTo(Object.assign(to, { duration: 650, easing: function (t) { return 1 - Math.pow(1 - t, 3); } }));
}

function accentRgb(a) { return isDark ? 'rgba(59,181,143,' + a + ')' : 'rgba(31,138,107,' + a + ')'; }
/** Place marker (icon + name). Its radius circle is drawn inside the map by the ground layers. */
function drawPlace(p, highlight, occupied) {
  if (occupied) return;   // someone is here: their face marks the spot
  var s = toScreen(p.lat, p.lon);
  ctx.beginPath(); ctx.arc(s[0], s[1], highlight ? 15 : 13, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.shadowColor = 'rgba(0,0,0,.18)'; ctx.shadowBlur = 6; ctx.fill(); ctx.shadowBlur = 0;
  ctx.beginPath(); ctx.arc(s[0], s[1], highlight ? 12.5 : 10.5, 0, Math.PI * 2); ctx.fillStyle = accentRgb(1); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(kindOf(p.kind)[2], s[0], s[1] + 1);
  if (map.zoom > 11.5) {
    ctx.font = '700 12.5px Pretendard, sans-serif'; ctx.lineWidth = 3.5; ctx.strokeStyle = isDark ? 'rgba(17,24,22,.9)' : 'rgba(255,255,255,.95)';
    ctx.strokeText(p.name, s[0], s[1] + 25); ctx.fillStyle = isDark ? '#E8EEEB' : '#17212B'; ctx.fillText(p.name, s[0], s[1] + 25);
  }
}
function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
/** A person: face centered on their spot, a soft halo around it and their name under it. */
/** What the bubble next to a pin says: how long they've stayed, or how they're moving. */
function pinStatus(m) {
  var t = now();
  if (!m.sharing) return { icon: 'pause', label: '', value: T('pausedShort') };
  if (m.isMe && !S.gps) return null;
  var kmh = m.isMe ? myKmh() : m.speed * 3.6;
  if (m.mode === 'fly') return { icon: 'plane', label: T('flyingLbl'), value: fmtSpeed(kmh) };
  if (m.mode === 'drive') return { icon: 'car', label: T('drivingLbl'), value: fmtSpeed(kmh) };
  if (m.mode === 'walk') return { icon: 'walk', label: '', value: T(kmh >= 10 ? 'movingLbl' : 'walkingLbl') };
  var from = stayStart(c, m) || m.since;
  return { icon: 'pin', label: T('stayedFor'), value: dur(Math.max(60, t - from)) };
}
var iconImgs = {}, iconGen = 0;
function iconImg(name, color) {
  var k = name + color, im = iconImgs[k];
  if (!im) {
    im = iconImgs[k] = new Image(); im.onload = function () { iconGen++; map.dirty = true; };
    im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="' + color +
      '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (ICONS[name] || '') + '</svg>');
  }
  return im.complete && im.naturalWidth ? im : null;
}
function drawStatus(x, top, st) {
  var two = !!st.label, h = two ? 38 : 26, ink = isDark ? '#E8EEEB' : '#17212B', dim = isDark ? '#94A29C' : '#6B7680';
  ctx.font = '700 12.5px Pretendard, sans-serif'; var w = ctx.measureText(st.value).width;
  if (two) { ctx.font = '500 11px Pretendard, sans-serif'; w = Math.max(w, ctx.measureText(st.label).width); }
  w += 38;
  ctx.save(); roundRect(x, top, w, h, h / 2 > 13 ? 13 : h / 2); ctx.fillStyle = isDark ? '#22302B' : '#fff';
  ctx.shadowColor = 'rgba(0,0,0,.18)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 2; ctx.fill(); ctx.restore();
  var ic = iconImg(st.icon, isDark ? '#3BB58F' : '#1F8A6B'); if (ic) ctx.drawImage(ic, x + 9, top + h / 2 - 8, 16, 16);
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  if (two) {
    ctx.font = '500 11px Pretendard, sans-serif'; ctx.fillStyle = dim; ctx.fillText(st.label, x + 30, top + 12);
    ctx.font = '700 12.5px Pretendard, sans-serif'; ctx.fillStyle = ink; ctx.fillText(st.value, x + 30, top + 26);
  } else { ctx.font = '700 12.5px Pretendard, sans-serif'; ctx.fillStyle = ink; ctx.fillText(st.value, x + 30, top + h / 2 + 0.5); }
  ctx.textAlign = 'center';
}
/** A person: a photo pin (face in a white bubble pointing at their spot), their name above it. */
var PIN = { r: 27, rSel: 31, gap: 13 };
function pinCenter(y, selected) { var r = selected ? PIN.rSel : PIN.r; return y - r - 3.5 - PIN.gap; }
function drawAvatar(x, y, m, selected) {
  var r = selected ? PIN.rSel : PIN.r, cy = pinCenter(y, selected), R = r + 3.5;
  var dd = disp[m.id];
  if (!knNoBeam && m.mode !== 'stay' && dd && dd.shd != null) {
    var a0 = (dd.shd - 90) * Math.PI / 180, len = selected ? 92 : 80, gr = ctx.createRadialGradient(x, y, 4, x, y, len);
    gr.addColorStop(0, isDark ? 'rgba(59,181,143,.55)' : 'rgba(31,138,107,.45)'); gr.addColorStop(1, 'rgba(31,138,107,0)');
    ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, len, a0 - 0.42, a0 + 0.42); ctx.closePath(); ctx.fillStyle = gr; ctx.fill();
  }
  // the spot itself
  ctx.beginPath(); ctx.arc(x, y, selected ? 16 : 13, 0, Math.PI * 2); ctx.fillStyle = accentRgb(selected ? 0.22 : 0.15); ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, 5.5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, 3.8, 0, Math.PI * 2); ctx.fillStyle = accentRgb(1); ctx.fill();
  // white bubble with a point
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.28)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 3;
  ctx.beginPath(); ctx.arc(x, cy, R, Math.PI * 0.62, Math.PI * 2.38);
  ctx.lineTo(x, y - 6); ctx.closePath(); ctx.fillStyle = '#fff'; ctx.fill(); ctx.restore();
  // face
  ctx.beginPath(); ctx.arc(x, cy, r, 0, Math.PI * 2); ctx.fillStyle = m.color; ctx.fill();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  var pic = photoImg(m);
  if (pic) { ctx.save(); ctx.beginPath(); ctx.arc(x, cy, r, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(pic, x - r, cy - r, r * 2, r * 2); ctx.restore(); }
  else { ctx.fillStyle = '#fff'; ctx.font = '700 ' + Math.round(r * 0.85) + 'px Pretendard, sans-serif'; ctx.fillText(initial(m), x, cy + 1); }
  if (selected) { ctx.beginPath(); ctx.arc(x, cy, R + 1.5, 0, Math.PI * 2); ctx.lineWidth = 2.5; ctx.strokeStyle = accentRgb(1); ctx.stroke(); }
  var st = pinStatus(m); if (st) drawStatus(x + R * 0.55, cy - R - 10, st);
  return [x, cy];
}
function drawTrail(m) {
  var segs = trailSegs(m); if (!segs.length) return;
  ctx.beginPath();
  segs.forEach(function (sg) { sg.forEach(function (h, i) { var s = toScreen(h[0], h[1]); if (i) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]); }); });
  ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.strokeStyle = m.color; ctx.globalAlpha = 0.75; ctx.stroke(); ctx.globalAlpha = 1;
}
var hitAvatars = [];
function spread(c, m) {
  if (m.mode !== 'stay' || !m.atPlace) return 0;
  var group = c.members.filter(function (x) { return x.mode === 'stay' && x.atPlace === m.atPlace; });
  var k = group.indexOf(m); return (k - (group.length - 1) / 2) * 70;
}
/** Where to draw someone right now: glides from the last fix to the new one over about the time between fixes,
 *  so a moving car slides instead of hopping once a second. Long jumps (app reopened, new fix far away) snap. */
var disp = {}, gliding = false;
function dispPos(m) {
  var d = disp[m.id], tNow = performance.now();
  if (!d) d = disp[m.id] = { lat: m.shownLat, lon: m.shownLon, toLat: m.shownLat, toLon: m.shownLon, fLat: m.shownLat, fLon: m.shownLon, t0: 0, dur: 1, last: tNow };
  if (d.toLat !== m.shownLat || d.toLon !== m.shownLon) {
    var far = dist(d.lat, d.lon, m.shownLat, m.shownLon) > 2000 || reduced;
    d.fLat = far ? m.shownLat : d.lat; d.fLon = far ? m.shownLon : d.lon;
    d.toLat = m.shownLat; d.toLon = m.shownLon;
    d.dur = clamp(tNow - d.last, 300, 1600); d.t0 = tNow; d.last = tNow;
    if (!far && dist(d.fLat, d.fLon, d.toLat, d.toLon) > 3) {
      var dy = d.toLat - d.fLat, dx = (d.toLon - d.fLon) * Math.cos(rad(d.toLat)), hd = Math.atan2(dx, dy) * 180 / Math.PI;
      d.hd = d.hd == null ? hd : d.hd + ((((hd - d.hd) % 360) + 540) % 360 - 180);   // turn the short way round
    }
  }
  var k = clamp((tNow - d.t0) / d.dur, 0, 1);
  d.lat = d.fLat + (d.toLat - d.fLat) * k; d.lon = d.fLon + (d.toLon - d.fLon) * k;
  if (k < 1) gliding = true;
  d.shd = d.hd == null ? null : (d.shd == null ? d.hd : d.shd + (d.hd - d.shd) * 0.12);   // beam turns smoothly
  if (d.shd != null && Math.abs(d.hd - d.shd) > 0.5) gliding = true;
  return [d.lat, d.lon];
}
/** Following someone: once the camera has arrived, it rides along with their gliding pin every frame. */
function followStep() {
  if (map.engine === 'kn') { knFollow(); return; }
  if (!map.follow || !S.seeded) return;
  var fm = memberById(circle(), map.follow); if (!fm) return;
  var p = dispPos(fm);
  var busy = map.engine === 'kn' ? kn.moving || Date.now() < kn.busyUntil : map.engine === 'kakao' ? Date.now() < (kk.easeUntil || 0) : map.gl && map.gl.isEasing && map.gl.isEasing();
  if (busy) return;
  var mpp = 78271.51696 * Math.cos(rad(p[0])) / Math.pow(2, map.zoom), off = dist(map.lat, map.lon, p[0], p[1]) / mpp;
  if (off < 0.3) return;
  if (off > 160) { map.lat = p[0]; map.lon = p[1]; return; }   // far away: glide the camera over (syncCamera)
  if (map.engine === 'kn') { knMove(p[0], p[1], map.zoom, 0); return; }
  map.lat = p[0]; map.lon = p[1]; map.cam = { lat: p[0], lon: p[1], zoom: map.zoom };
  if (map.engine === 'kakao' && kk.map) kk.map.setCenter(new kakao.maps.LatLng(p[0], p[1]));
  else if (map.gl) map.gl.jumpTo({ center: [p[1], p[0]] });
}
function drawCredit() {
  ctx.font = '9.5px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
  var at = credit(), tw = ctx.measureText(at).width, by = map.H - sheet.h;
  ctx.fillStyle = isDark ? 'rgba(17,24,22,.6)' : 'rgba(255,255,255,.7)'; ctx.fillRect(4, by - 17, tw + 8, 14);
  ctx.fillStyle = isDark ? '#94A29C' : '#667'; ctx.fillText(at, 8, by - 5);
}
function drawMap() {
  if (!map.W) return;
  ctx.setTransform(map.dpr, 0, 0, map.dpr, 0, 0);
  ctx.clearRect(0, 0, map.W, map.H);
  if (!S.seeded) return;
  if (map.engine === 'kakao' && kk.map) { kakaoOverlays(); return; }   // Kakao draws its own people/places
  if (map.engine === 'kn') { knSync(); if (kn.prov === 'globe') drawCredit(); return; }   // so does the native map (MapLibre's credit is ours to show)
  updateGround();
  var c = circle();
  c.places.forEach(function (p) { if (!(map.draft && map.draft.id === p.id)) drawPlace(p, false, c.members.some(function (m) { return m.atPlace === p.id; })); });
  if (map.draft) drawPlace({ lat: map.draft.lat, lon: map.draft.lon, radius: map.draft.radius, name: map.draft.name || T('newPlace'), kind: map.draft.kind }, true);
  var sel = ui.selected && memberById(c, ui.selected);
  if (sel && map.trail) drawTrail(sel);
  hitAvatars = [];
  c.members.slice().sort(function (a, b) { return (a.id === ui.selected) - (b.id === ui.selected); }).forEach(function (m) {
    var dp = dispPos(m), s = toScreen(dp[0], dp[1]), h = drawAvatar(s[0] + spread(c, m), s[1], m, m.id === ui.selected);
    hitAvatars.push({ id: m.id, x: h[0], y: h[1] });
  });
  if (map.spot) drawSpot();
  drawCredit();
}
function loop() {
  if (map.engine === 'kn') knFrame();
  gliding = false; followStep(); syncCamera();
  if (gliding) map.dirty = true;
  if (map.dirty) { map.dirty = false; gliding = false; try { drawMap(); } catch (e) { console.error(e); } if (gliding) map.dirty = true; }
  requestAnimationFrame(loop);
}
function fitAll() {
  var c = circle(); if (!c) return;
  var pts = c.members.map(function (m) { return [m.shownLat, m.shownLon]; }).concat(c.places.map(function (p) { return [p.lat, p.lon]; }));
  if (!pts.length) return;
  var la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
  pts.forEach(function (p) { la0 = Math.min(la0, p[0]); la1 = Math.max(la1, p[0]); lo0 = Math.min(lo0, p[1]); lo1 = Math.max(lo1, p[1]); });
  map.lon = (lo0 + lo1) / 2; map.follow = null;
  var h = Math.max(1, map.H - sheet.h - 220), w = Math.max(1, map.W - 140);
  var zx = Math.log2(w / ((lon2x(lo1) - lon2x(lo0)) * 512 + 1e-9)), zy = Math.log2(h / ((lat2y(la0) - lat2y(la1)) * 512 + 1e-9));
  map.zoom = clamp(Math.min(zx, zy), 3, 14.5);
  var midY = (lat2y(la0) + lat2y(la1)) / 2, shiftPx = 0;   // both maps already centre on the visible part
  map.lat = y2lat(midY + shiftPx / ws(map.zoom)); map.dirty = true;
}
function onMapTap(x, y) {
  if (!S.seeded || ui.adding || Date.now() - lpAt < 700) return;
  closeCircleMenu();
  var best = null, bd = 38;
  hitAvatars.forEach(function (h) { var d = Math.hypot(h.x - x, h.y - y); if (d < bd) { bd = d; best = h.id; } });
  if (best) { selectMember(best); return; }
  var c = circle();
  for (var i = 0; i < c.places.length; i++) { var s = toScreen(c.places[i].lat, c.places[i].lon); if (Math.hypot(s[0] - x, s[1] - y) < 20) { openPlaceForm(c.places[i]); return; } }
}
function openLayers() {
  var cur = map.engine === 'kakao' ? (S.mapStyle === 'satellite' ? 'satellite' : 'liberty') : styleName();
  var opts = [['liberty', 'styleLiberty', 'linear-gradient(135deg,#F4F4F1 0 40%,#FFFFFF 40% 50%,#D7ECC9 50% 75%,#C2E0F5 75%)'], ['positron', 'stylePositron', 'linear-gradient(135deg,#F4F6F4 0 45%,#FFFFFF 45% 55%,#E1E8E4 55%)'],
    ['satellite', 'styleSatellite', 'linear-gradient(135deg,#3E5B3A 0 35%,#6B7F55 35% 55%,#2F4A5C 55% 75%,#8A8F7A 75%)']];
  if (map.engine === 'kakao') opts = [opts[0], opts[2]];   // Kakao: road map or Skyview hybrid
  openModal('<h2>' + esc(T('mapStyle')) + '</h2><div class="style-grid">' + opts.map(function (o) {
    return '<button class="style-opt ' + (o[0] === cur ? 'on' : '') + '" data-act="set-style" data-val="' + o[0] + '"><span class="sw" style="background:' + o[2] + '"></span><span>' + esc(T(o[1])) + '</span></button>';
  }).join('') + '</div><button class="btn wide text" data-act="close-modal">' + esc(T('close')) + '</button>');
}

// ------------------------------------------------------------------ Kakao Map (in Korea, when online)
// Inside Korea the map is Kakao's (every building, Korean detail, Skyview). Abroad, offline, or without
// a key it is MapLibre. map.lat/lon/zoom stay the one camera (in MapLibre zoom units) for both.
// South Korea's land and sea (Jeju, Ulleungdo, Dokdo, the western islands) as a rough outline: the
// plain 33-38.9 N / 124.5-131.9 E box also took in Tsushima, Fukuoka and Kitakyushu, where Kakao has no map.
var KOREA = [[124.5, 38.9], [131.9, 38.9], [131.9, 36.8], [129.6, 35.0], [129.0, 34.65], [127.5, 33.9], [127.0, 33.0],
  [126.0, 33.0], [125.0, 33.8], [124.5, 34.0]];
var kk = { map: null, loading: false, ready: false, failedAt: 0, avatars: {}, places: [], circles: [], trail: null, placeSig: '', circleSig: '', trailSig: '', lastCheck: 0 };
map.engine = 'gl';
map.forceGl = false;   // set by screens that must use MapLibre (e.g. a future flight view)
function kakaoKey() { return (S.kakaoKey || (window.CIRCLING_CONFIG && CIRCLING_CONFIG.KAKAO_JS_KEY) || '').trim(); }
function inKorea(lat, lon) {
  var inside = false;
  for (var i = 0, j = KOREA.length - 1; i < KOREA.length; j = i++) {
    var xi = KOREA[i][0], yi = KOREA[i][1], xj = KOREA[j][0], yj = KOREA[j][1];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** Kakao level (1 = closest … 14) ↔ MapLibre zoom: both described by meters per screen pixel. */
function levelFromZoom(z, lat) { var mpp = 78271.51696 * Math.cos(rad(lat)) / Math.pow(2, z); return clamp(Math.round(3 + Math.log2(mpp)), 1, 14); }
function zoomFromLevel(l, lat) { return Math.log2(78271.51696 * Math.cos(rad(lat)) / Math.pow(2, l - 3)); }
function loadKakao() {
  var key = kakaoKey();
  if (!key || kk.loading || kk.ready || !online || Date.now() - kk.failedAt < 60000) return;
  kk.loading = true;
  var sc = document.createElement('script');
  sc.src = 'https://dapi.kakao.com/v2/maps/sdk.js?appkey=' + encodeURIComponent(key) + '&libraries=services&autoload=false';
  sc.onload = function () {
    try { kakao.maps.load(initKakao); } catch (e) { kk.loading = false; kk.failedAt = Date.now(); }
  };
  sc.onerror = function () { kk.loading = false; kk.failedAt = Date.now(); sc.remove(); };
  document.head.appendChild(sc);
}
function initKakao() {
  var el = $('kmap');
  kk.map = new kakao.maps.Map(el, { center: new kakao.maps.LatLng(map.lat, map.lon), level: levelFromZoom(map.zoom, map.lat) });
  kk.map.setMapTypeId(S.mapStyle === 'satellite' ? kakao.maps.MapTypeId.HYBRID : kakao.maps.MapTypeId.ROADMAP);
  function read() {
    if (map.engine !== 'kakao') return;
    var c = kk.map.getCenter(); map.lat = c.getLat(); map.lon = c.getLng(); map.zoom = zoomFromLevel(kk.map.getLevel(), map.lat);
    map.cam = { lat: map.lat, lon: map.lon, zoom: map.zoom };
  }
  kakao.maps.event.addListener(kk.map, 'center_changed', read);
  kakao.maps.event.addListener(kk.map, 'zoom_changed', read);
  kakao.maps.event.addListener(kk.map, 'dragstart', function () { map.follow = null; closeCircleMenu(); });
  kakao.maps.event.addListener(kk.map, 'click', function () { closeCircleMenu(); });
  kakao.maps.event.addListener(kk.map, 'idle', checkEngine);
  attachLongPress($('kmap'), function (x, y) { var c = kk.map.getProjection().coordsFromContainerPoint(new kakao.maps.Point(x, y)); return { lat: c.getLat(), lon: c.getLng() }; });
  kk.ready = true; kk.loading = false;
  layoutKakao(); checkEngine();
}
// ------------------------------------------------------------------ native Kakao map (Android, under the page)
/** The app draws its page with a transparent background over Kakao's native map. Touches outside the page's
 *  boxes (sheet, tab bar, buttons, pins) go straight to the map, so dragging and pinching are native. */
var kn = { avail: false, ready: false, lat: 37.5665, lon: 126.978, zoom: 15, kz: null, cx: 0, cy: 0, busyUntil: 0, moving: false, err: 0, hitSig: '', pad: -1, type: '' };
kn.prov = ''; kn.kakao = false; kn.globe = false; kn.styleKey = '';
try {
  kn.avail = !!(window.Android && Android.nativeMapAvailable && Android.nativeMapAvailable());
  kn.kakao = kn.avail && (Android.nativeKakaoAvailable ? !!Android.nativeKakaoAvailable() : true);
  kn.globe = kn.avail && !!(Android.nativeGlobeAvailable && Android.nativeGlobeAvailable());
} catch (e) { }
/** Which native map fits this spot: Kakao inside Korea, MapLibre (globe) everywhere else; '' = none. */
function knProvFor(lat, lon) { return inKorea(lat, lon) ? (kn.kakao ? 'kakao' : '') : (kn.globe ? 'globe' : ''); }
function wantNative() { return kn.avail && S.nativeMap !== false && online && !map.forceGl && Date.now() - kn.err > 120000 && !!knProvFor(map.lat, map.lon); }
/** Kakao takes whole levels (offset kz from the web zoom); MapLibre takes the zoom itself. */
function knLevel(z) { return kn.prov === 'globe' ? clamp(z, 1, 20) : clamp(Math.round(z - (kn.kz == null ? -1 : kn.kz)), 6, 21); }
function knShow() {
  var p = knProvFor(map.lat, map.lon) || 'kakao';
  if (p !== kn.prov) {
    if (kn.prov) knClear();   // the map we leave keeps nothing of ours
    kn.prov = p; kn.kz = p === 'globe' ? 0 : null; kn.ready = false; kn.type = ''; kn.track = '';
  }
  kn.cx = window.innerWidth / 2; kn.pad = -1; layoutKakao();
  try { Android.nativeMapShow(map.lat, map.lon, knLevel(map.zoom), p); } catch (e) { }
  knType(); knMove(map.lat, map.lon, map.zoom, 0); kn.hitSig = ''; knFrame();
}
function knHide() {
  try { Android.nativeMapHide(); } catch (e) { }
  canvas.classList.remove('kn-hide'); kn.moving = false;
}
/** Takes our pins, circles and route off the native map in use (before handing over to the other one). */
function knClear() {
  if (!kn.ready) return;
  var ops = Object.keys(kp.pins).map(function (id) { return { op: 'del', id: id }; });
  ops.push({ op: 'circles', list: [] }, { op: 'trail', color: '', segs: [] }, { op: 'track', id: '' });
  knOps(ops); kp = { pins: {}, circles: '', trail: '' };
}
function knType() {
  if (kn.prov === 'globe') { knStyle(); return; }
  var t = S.mapStyle === 'satellite' ? 'hybrid' : 'basic'; if (t !== kn.type) { kn.type = t; try { Android.nativeMapType(t); } catch (e) { } }
}
/** MapLibre Native gets the very style the web map uses (pastel colours, labels in the app's language), flat. */
function knStyle() {
  if (kn.prov !== 'globe' || !window.Android || !Android.nativeGlobeStyle) return;
  var name = styleName(), key = name + '/' + (isDark ? 'd' : 'l') + '/' + LANG + '/' + (name === 'satellite' ? S.maptilerKey : '') + '/' + (name === 'custom' ? S.tileUrl : '');
  if (key === kn.styleKey) return;
  kn.styleKey = key;
  function send(build) {
    if (kn.styleKey !== key) return;
    var was3d = map.is3d; map.is3d = false;
    try { Android.nativeGlobeStyle(JSON.stringify(build())); } catch (e) { } finally { map.is3d = was3d; }
  }
  if (name === 'custom') { send(customStyle); return; }
  var src = name === 'positron' ? 'positron' : 'liberty';
  function go(raw) { send(function () { return name === 'satellite' ? satelliteStyle(raw) : name === 'positron' ? prepareStyle(raw, isDark) : libertyStyle(raw, isDark); }); }
  if (styleRaw[src]) { go(styleRaw[src]); return; }
  fetch(OFM + src).then(function (r) { return r.json(); }).then(function (raw) { styleRaw[src] = raw; go(raw); })
    .catch(function () { if (kn.styleKey === key) kn.styleKey = ''; setTimeout(knStyle, 5000); });
}
function knMove(lat, lon, zoom, ms) {
  var L = knLevel(zoom);
  kn.lat = lat; kn.lon = lon; kn.zoom = L + (kn.kz == null ? -1 : kn.kz);
  map.lat = lat; map.lon = lon; map.zoom = kn.zoom; map.cam = { lat: lat, lon: lon, zoom: map.zoom }; map.dirty = true;
  if (ms > 0) kn.busyUntil = Date.now() + ms + 150;
  try { Android.nativeMapMove(lat, lon, L, ms | 0); } catch (e) { }
}
function knPadding(visH) {
  if (map.engine !== 'kn') return;
  var bottom = Math.max(0, window.innerHeight - visH);
  kn.cy = visH / 2; kn.cx = window.innerWidth / 2;
  if (Math.abs(bottom - kn.pad) < 2) return;
  kn.pad = bottom; map.dirty = true;
  try { Android.nativeMapPadding(0, bottom); } catch (e) { }
}
/** Which parts of the screen the page keeps for itself: its UI boxes, plus the pins (so a tap on a face selects it). */
function knFrame() {
  if (kn.moving === false && canvas.classList.contains('kn-hide') && Date.now() > kn.busyUntil + 400) canvas.classList.remove('kn-hide');
  var full = ui.tab !== 'location' || !$('page').classList.contains('hidden') || !$('modal').classList.contains('hidden') || !$('circle-menu').classList.contains('hidden');
  var rs = [];
  if (!full) {
    document.querySelectorAll('[data-native-hit]').forEach(function (el) {
      if (el.classList.contains('hidden')) return;
      var r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return;
      rs.push([Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]);
    });
  }
  var sig = (full ? 'F' : '') + JSON.stringify(rs);
  if (sig === kn.hitSig) return;
  kn.hitSig = sig;
  try { Android.setHitAreas(JSON.stringify(rs), full); } catch (e) { }
}
App.onNativeReady = function () { kn.ready = true; kp = { pins: {}, circles: '', trail: '' }; kn.track = ''; knType(); map.dirty = true; };
App.onNativeError = function (msg) {
  console.warn('native map', msg); kn.err = Date.now(); kn.ready = false;
  if (map.engine === 'kn') switchEngine(wantKakao() ? 'kakao' : 'gl');
  toast(T('nativeMapFail'));
};
App.onNativeMoveStart = function (user) {
  if (!user || map.engine !== 'kn') return;
  kn.moving = true; map.follow = null; closeCircleMenu();
};
App.onNativeMoveEnd = function (lat, lon, level, mpp, cx, cy, user) {
  if (map.engine !== 'kn') return;
  kn.lat = lat; kn.lon = lon;
  if (mpp > 0) { kn.zoom = Math.log2(78271.51696 * Math.cos(rad(lat)) / mpp); kn.kz = kn.zoom - level; }
  else kn.zoom = level + (kn.kz == null ? -1 : kn.kz);
  if (cx > 0) kn.cx = cx; if (cy > 0) kn.cy = cy;
  if (user || Date.now() > kn.busyUntil - 150) {
    map.lat = lat; map.lon = lon; map.zoom = kn.zoom; map.cam = { lat: lat, lon: lon, zoom: map.zoom };
  }
  if (user) { kn.moving = false; kn.busyUntil = 0; }
  map.dirty = true;
  if (user || Date.now() - kk.lastCheck > 1500) checkEngine();   // dragged across the border: hand over to the other map at once
};
App.onNativePin = function (id) {
  if (map.engine !== 'kn' || id.charAt(0) !== 'm') return;
  var m = circle().members.filter(function (x) { return 'm' + x.id === id; })[0];
  if (m) { N.haptic('tap'); selectMember(m.id); }
};
App.onNativeTap = function (x, y) { if (map.engine === 'kn') onMapTap(x, y); };
App.onNativeLongPress = function (lat, lon) {
  if (map.engine !== 'kn' || ui.adding) return;
  lpAt = Date.now(); N.haptic('longpress'); openSpot(lat, lon);
};
// a tap on a pin lands on the page (its box is kept), not on the map
$('app').addEventListener('click', function (e) { if (map.engine === 'kn' && (e.target.id === 'app' || e.target.id === 'map')) onMapTap(e.clientX, e.clientY); });

// --- people, places and the route inside the native map: the page draws each picture, the map moves it
var knAt = null, knNoBeam = false, kp = { pins: {}, circles: '', trail: '' };
var knCv = document.createElement('canvas'), knCx = knCv.getContext('2d');
function knOps(ops) { if (ops.length) try { Android.nativeMapSync(JSON.stringify(ops)); } catch (e) { } }
/** Draws with the usual canvas code into a spare canvas, trims the empty edges, returns PNG + anchor (0..1). */
function knRender(W, H, ax, ay, draw) {
  var d = Math.min(3, window.devicePixelRatio || 1), saved = ctx;
  knCv.width = Math.ceil(W * d); knCv.height = Math.ceil(H * d);
  knCx.setTransform(d, 0, 0, d, 0, 0); knCx.clearRect(0, 0, W, H);
  ctx = knCx; knAt = [ax, ay]; knNoBeam = true;
  try { draw(ax, ay); } finally { ctx = saved; knAt = null; knNoBeam = false; }
  var w = knCv.width, h = knCv.height, px = knCx.getImageData(0, 0, w, h).data, x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 6) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - 2); y0 = Math.max(0, y0 - 2); x1 = Math.min(w - 1, x1 + 2); y1 = Math.min(h - 1, y1 + 2);
  var cw = x1 - x0 + 1, ch = y1 - y0 + 1, out = document.createElement('canvas');
  out.width = cw; out.height = ch; out.getContext('2d').drawImage(knCv, x0, y0, cw, ch, 0, 0, cw, ch);
  return { png: out.toDataURL('image/png'), ax: (ax * d - x0) / cw, ay: (ay * d - y0) / ch };
}
function knSync() {
  if (!kn.ready || !S.seeded) return;
  var c = circle(), ops = [], seen = {};
  function pinImg(id, key, W, H, ax, ay, lat, lon, rank, layer, draw) {
    var p = kp.pins[id] || (kp.pins[id] = {}); seen[id] = 1;
    if (p.key === key) return p;
    var r = knRender(W, H, ax, ay, draw);
    if (!r) return p;
    p.key = key;
    ops.push({ op: 'img', id: id, png: r.png, ax: +r.ax.toFixed(4), ay: +r.ay.toFixed(4), rank: rank, layer: layer, lat: lat, lon: lon });
    return p;
  }
  function pinPos(p, id, lat, lon, ms) {
    if (p.lat === lat && p.lon === lon) return;
    ops.push({ op: 'pos', id: id, lat: lat, lon: lon, ms: p.lat == null ? 0 : ms });
    p.lat = lat; p.lon = lon;
  }
  // places: radius circles + markers
  var circ = [];
  c.places.forEach(function (pl) {
    if (map.draft && map.draft.id === pl.id) return;
    circ.push({ lat: pl.lat, lon: pl.lon, r: Math.max(pl.radius, R.MIN_MATCH_RADIUS) });
    var occ = c.members.some(function (m) { return m.atPlace === pl.id; });
    if (occ) return;
    var id = 'p' + pl.id, key = [pl.name, pl.kind, map.zoom > 11.5, isDark].join('|');
    pinPos(pinImg(id, key, 240, 64, 120, 20, pl.lat, pl.lon, 1, 'places', function () { drawPlace(pl, false, false); }), id, pl.lat, pl.lon, 0);
  });
  if (map.draft) {
    circ.push({ lat: map.draft.lat, lon: map.draft.lon, r: map.draft.radius, draft: true });
    var dr = map.draft, dk = ['draft', dr.name, dr.kind, isDark].join('|');
    pinPos(pinImg('draft', dk, 240, 64, 120, 20, dr.lat, dr.lon, 2, 'places', function () { drawPlace({ lat: dr.lat, lon: dr.lon, radius: dr.radius, name: dr.name || T('newPlace'), kind: dr.kind }, true); }), 'draft', dr.lat, dr.lon, 0);
  }
  var cs = JSON.stringify(circ);
  if (cs !== kp.circles) { kp.circles = cs; ops.push({ op: 'circles', list: circ }); }
  // people
  c.members.forEach(function (m) {
    var id = 'm' + m.id, sel = m.id === ui.selected, sp = spread(c, m), st = pinStatus(m), ph = photoOf(m);
    dispPos(m); var d = disp[m.id];   // glide state: target, duration, heading
    var key = [sel, sp, st ? st.icon + st.label + st.value : '', iconGen, ph ? ph.length + ph.slice(-24) + !!photoImg(m) : initial(m), m.color, m.sharing, isDark].join('|');
    var W = 330 + Math.abs(sp) * 2;
    var p = pinImg(id, key, W, 178, W / 2, 160, d.toLat, d.toLon, sel ? 1000 : 500 + (m.isMe ? 1 : 0), 'people', function (x, y) { drawAvatar(x + sp, y, m, sel); });
    var far = p.lat != null && dist(p.lat, p.lon, d.toLat, d.toLon) > 2000;
    pinPos(p, id, d.toLat, d.toLon, far || reduced ? 0 : Math.round(d.dur));
    var acc = m.isMe && S.gps && S.gps.acc > 15 ? Math.round(S.gps.acc) : 0;
    if (Math.abs((p.acc || 0) - acc) > 3 || (!!p.acc !== !!acc)) { p.acc = acc; ops.push({ op: 'acc', id: id, r: acc }); }
    var showHd = m.mode !== 'stay' && d.hd != null;
    if (showHd !== !!p.hdOn || (showHd && Math.abs((p.hd || 0) - d.hd) > 2)) { p.hdOn = showHd; p.hd = d.hd; ops.push({ op: 'hd', id: id, show: showHd, deg: +(d.hd || 0).toFixed(1) }); }
  });
  // the selected person's route
  var sel = ui.selected && memberById(c, ui.selected), ts = '';
  if (sel && map.trail && sel.history && sel.history.length) ts = sel.id + ':' + sel.history.length + ':' + sel.shownLat + ',' + sel.shownLon + ':' + new Date().getDate();
  if (ts !== kp.trail) {
    kp.trail = ts;
    ops.push({ op: 'trail', color: sel ? sel.color : '', segs: ts ? trailSegs(sel) : [] });
  }
  // "this spot" (long press)
  if (map.spot) {
    var sp0 = map.spot;
    pinPos(pinImg('spot', 'spot', 60, 60, 30, 52, sp0.lat, sp0.lon, 2000, 'people', function () { drawSpot(); }), 'spot', sp0.lat, sp0.lon, 0);
  }
  Object.keys(kp.pins).forEach(function (id) { if (!seen[id]) { ops.push({ op: 'del', id: id }); delete kp.pins[id]; } });
  knOps(ops);
}
/** Following someone: the native map's camera rides along with their pin (after any fly-in has landed). */
function knFollow() {
  var want = map.follow ? 'm' + map.follow : '';
  if (kn.track && kn.track !== want) { knOps([{ op: 'track', id: '' }]); kn.track = ''; }
  if (!want || kn.track === want || !kn.ready || !kp.pins[want]) return;
  if (kn.moving || Date.now() < kn.busyUntil || !map.cam || Math.abs(map.cam.lat - map.lat) > 1e-7 || Math.abs(map.cam.lon - map.lon) > 1e-7) return;
  knOps([{ op: 'track', id: want }]); kn.track = want;
}

function wantKakao() { return kk.ready && online && !map.forceGl && inKorea(map.lat, map.lon); }
function checkEngine() {
  kk.lastCheck = Date.now();
  if (!kk.ready) loadKakao();
  var want = wantNative() ? 'kn' : wantKakao() ? 'kakao' : 'gl';
  if (want !== map.engine) switchEngine(want);
  else if (want === 'kn' && knProvFor(map.lat, map.lon) !== kn.prov) { kn.moving = false; kn.busyUntil = 0; knShow(); map.dirty = true; }
}
function switchEngine(to) {
  // the camera to hand over: resizing the other map fires its own "moved" with its old centre, which must not win
  var was = map.engine, lat = map.lat, lon = map.lon, zoom = map.zoom; map.engine = to;
  var k = to === 'kakao', n = to === 'kn';
  $('kmap').classList.toggle('off', !k); $('gl').classList.toggle('off', k || n);
  document.documentElement.classList.toggle('kn', n);
  if (was === 'kn' && !n) knHide();
  if (n) knShow();
  else if (k) {
    kk.map.relayout();
    kk.map.setLevel(levelFromZoom(zoom, lat));
    kk.map.setCenter(new kakao.maps.LatLng(lat, lon));
    applyKakaoType();
    kk.placeSig = kk.circleSig = kk.trailSig = '';
  } else if (map.gl) {
    map.gl.resize(); map.gl.jumpTo({ center: [lon, lat], zoom: zoom });
  }
  if (!n) { map.lat = lat; map.lon = lon; map.zoom = zoom; }
  map.cam = { lat: map.lat, lon: map.lon, zoom: map.zoom };
  update3dButtons(); map.dirty = true;
}
function applyKakaoType() {
  if (map.engine === 'kn') knType(); if (kk.map) kk.map.setMapTypeId(S.mapStyle === 'satellite' ? kakao.maps.MapTypeId.HYBRID : kakao.maps.MapTypeId.ROADMAP); }
/** Kakao's copyright must stay visible, so its map ends where the sheet begins (re-laid out when the sheet settles). */
function layoutKakao() {
  var el = $('kmap'); if (!el) return;
  var visH = Math.max(200, window.innerHeight - NAV_H - sheet.h + 18);
  el.style.height = visH + 'px';
  if (kk.map) kk.map.relayout();
  knPadding(visH);
  // MapLibre spans the whole screen: pad it so its centre is the middle of the part you can see
  if (map.gl) { var gh = map.gl.getContainer().clientHeight; map.gl.setPadding({ top: 0, left: 0, right: 0, bottom: Math.max(0, gh - visH) }); }
}
function kakaoSync() {
  var to = new kakao.maps.LatLng(map.lat, map.lon), lv = levelFromZoom(map.zoom, map.lat);
  if (lv !== kk.map.getLevel()) kk.map.setLevel(lv, { anchor: to, animate: !reduced });
  if (reduced) kk.map.setCenter(to); else { kk.map.panTo(to); kk.easeUntil = Date.now() + 700; }
  map.cam = { lat: map.lat, lon: map.lon, zoom: map.zoom };
}

// people, places, circles and the trail as Kakao objects (they move with the map natively)
function avatarHtml(m, selected, dx) {
  var p = photoOf(m), st = pinStatus(m);
  return '<div class="k-av' + (selected ? ' sel' : '') + '" style="--c:' + m.color + ';transform:translateX(' + dx + 'px)">' +
    '<div class="bubble">' + (p ? '<div class="face" style="background-image:url(' + p + ')"></div>' : '<div class="face">' + esc(initial(m)) + '</div>') +
    (st ? '<div class="st' + (st.label ? ' two' : '') + '">' + icon(st.icon) + '<div>' + (st.label ? '<small>' + esc(st.label) + '</small>' : '') + '<b>' + esc(st.value) + '</b></div></div>' : '') +
    '</div><div class="tip"></div><div class="dot"><i class="beam"></i></div></div>';
}
function kakaoOverlays() {
  var c = circle(), seen = {};
  // people
  c.members.forEach(function (m) {
    var sel = m.id === ui.selected, o = kk.avatars[m.id], stx = pinStatus(m), ph = photoOf(m);
    var key = [sel, spread(c, m), stx ? stx.icon + stx.value : '', ph ? ph.length + ph.slice(-24) : initial(m), m.color, m.sharing].join('|');
    if (o && o.node) { var bm = o.node.querySelector('.beam'), dh = disp[m.id]; if (bm) { var on = m.mode !== 'stay' && dh && dh.shd != null; bm.style.opacity = on ? 1 : 0; if (on) bm.style.transform = 'rotate(' + dh.shd + 'deg)'; } }
    if (o && o.key === key) { var dq = dispPos(m); if (o.at[0] !== dq[0] || o.at[1] !== dq[1]) { o.at = dq; o.ov.setPosition(new kakao.maps.LatLng(dq[0], dq[1])); } seen[m.id] = 1; return; }
    var html = avatarHtml(m, sel, spread(c, m));
    if (o && o.node) {
      var tmp = document.createElement('div'); tmp.innerHTML = html; var nn = tmp.firstChild;
      o.node.className = nn.className; o.node.setAttribute('style', nn.getAttribute('style')); o.node.innerHTML = nn.innerHTML;
      o.html = html; o.key = key; if (o.ov.setZIndex) o.ov.setZIndex(sel ? 30 : 20);
    }
    seen[m.id] = 1;
    if (!o || o.html !== html) {
      if (o) o.ov.setMap(null);
      var el = document.createElement('div'); el.innerHTML = html; var node = el.firstChild;
      node.addEventListener('click', function (e) { e.stopPropagation(); selectMember(m.id); });
      o = kk.avatars[m.id] = { html: html, key: key, node: node, ov: new kakao.maps.CustomOverlay({ content: node, xAnchor: 0.5, yAnchor: 1, zIndex: sel ? 30 : 20, clickable: true }), at: null };
      o.ov.setMap(kk.map);
    }
    var dp = dispPos(m);
    if (!o.at || o.at[0] !== dp[0] || o.at[1] !== dp[1]) { o.at = dp; o.ov.setPosition(new kakao.maps.LatLng(dp[0], dp[1])); }
  });
  Object.keys(kk.avatars).forEach(function (id) { if (!seen[id]) { kk.avatars[id].ov.setMap(null); delete kk.avatars[id]; } });
  // place markers
  var occ = function (p) { return c.members.some(function (m) { return m.atPlace === p.id; }); };
  var list = c.places.filter(function (p) { return !(map.draft && map.draft.id === p.id); }).map(function (p) { return { id: p.id, lat: p.lat, lon: p.lon, name: p.name, kind: p.kind, hide: occ(p) }; });
  if (map.draft) list.push({ id: 'draft', lat: map.draft.lat, lon: map.draft.lon, name: map.draft.name || T('newPlace'), kind: map.draft.kind, hide: false });
  var ps = JSON.stringify(list);
  if (ps !== kk.placeSig) {
    kk.placeSig = ps; kk.places.forEach(function (o) { o.setMap(null); }); kk.places = [];
    list.forEach(function (p) {
      if (p.hide) return;
      var el = document.createElement('div'); el.className = 'k-place' + (p.id === 'draft' ? ' draft' : '');
      el.innerHTML = '<div class="ic">' + kindOf(p.kind)[2] + '</div><div class="nm">' + esc(p.name) + '</div>';
      if (p.id !== 'draft') el.addEventListener('click', function (e) { e.stopPropagation(); var pl = placeById(circle(), p.id); if (pl) openPlaceForm(pl); });
      var ov = new kakao.maps.CustomOverlay({ content: el, position: new kakao.maps.LatLng(p.lat, p.lon), xAnchor: 0.5, yAnchor: 0.22, zIndex: 10, clickable: true });
      ov.setMap(kk.map); kk.places.push(ov);
    });
  }
  // place radius + my GPS accuracy (sage green: places 10 %/70 %, GPS 8 %/25 %)
  var g = S.gps, mine = me(c), acc = isDark ? '#3BB58F' : '#1F8A6B';
  var rings = list.map(function (p) { var pl = p.id === 'draft' ? map.draft : placeById(c, p.id); return [p.lat, p.lon, Math.max(pl.radius, R.MIN_MATCH_RADIUS), p.id === 'draft' ? 'draft' : 'place']; });
  if (mine && g && g.acc > 15) rings.push([mine.lat, mine.lon, g.acc, 'gps']);
  var cs = JSON.stringify(rings);
  if (cs !== kk.circleSig) {
    kk.circleSig = cs; kk.circles.forEach(function (o) { o.setMap(null); }); kk.circles = [];
    rings.forEach(function (r) {
      var gps = r[3] === 'gps', draft = r[3] === 'draft';
      var ci = new kakao.maps.Circle({ center: new kakao.maps.LatLng(r[0], r[1]), radius: r[2], strokeWeight: draft ? 2.5 : gps ? 1 : 1.5, strokeColor: acc,
        strokeOpacity: gps ? 0.25 : 0.7, strokeStyle: 'solid', fillColor: acc, fillOpacity: gps ? 0.08 : draft ? 0.2 : 0.1, zIndex: 1 });
      ci.setMap(kk.map); kk.circles.push(ci);
    });
  }
  // trail of the selected person
  var sel = ui.selected && memberById(c, ui.selected);
  var ts = sel && map.trail ? sel.id + ':' + sel.history.length + ':' + sel.shownLat + ',' + sel.shownLon + ':' + new Date().getDate() : '';
  if (ts !== kk.trailSig) {
    kk.trailSig = ts; if (kk.trail) { kk.trail.forEach(function (l) { l.setMap(null); }); kk.trail = null; }
    if (ts) kk.trail = trailSegs(sel).map(function (sg) {
      var l = new kakao.maps.Polyline({ path: sg.map(function (p) { return new kakao.maps.LatLng(p[0], p[1]); }), strokeWeight: 4, strokeColor: sel.color, strokeOpacity: 0.75, strokeStyle: 'solid', zIndex: 5 });
      l.setMap(kk.map); return l;
    });
  }
}
// ------------------------------------------------------------------ long-press a spot: road view, nearby shops and their reviews
var lpAt = 0, spotOv = null, spotSeq = 0;
/** Press and hold ~0.55 s without moving: open "this spot". toLL turns a point in the element into lat/lon. */
function attachLongPress(el, toLL) {
  var timer = 0, start = null, downs = 0;
  function cancel() { clearTimeout(timer); timer = 0; start = null; }
  el.addEventListener('pointerdown', function (e) {
    downs++;
    if (downs > 1 || !e.isPrimary || (e.target.closest && e.target.closest('.k-av,.k-place,.k-spot'))) { cancel(); return; }
    var r = el.getBoundingClientRect(); start = [e.clientX, e.clientY, e.clientX - r.left, e.clientY - r.top];
    timer = setTimeout(function () {
      if (!start || ui.adding) return;
      timer = 0; lpAt = Date.now(); N.haptic('longpress');
      var ll = toLL(start[2], start[3]); start = null;
      if (ll) openSpot(ll.lat, ll.lon);
    }, 550);
  });
  el.addEventListener('pointermove', function (e) { if (start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 10) cancel(); });
  function up() { downs = Math.max(0, downs - 1); cancel(); }
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('pointerleave', function () { downs = 0; cancel(); });
  el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
}
function kakaoOn() { return map.engine === 'kakao' && kk.ready && window.kakao && kakao.maps; }
function showSpotMarker(lat, lon) {
  map.spot = { lat: lat, lon: lon }; map.dirty = true;
  if (kakaoOn()) {
    var el = document.createElement('div'); el.className = 'k-spot';
    spotOv = new kakao.maps.CustomOverlay({ content: el, position: new kakao.maps.LatLng(lat, lon), xAnchor: 0.5, yAnchor: 1, zIndex: 40 });
    spotOv.setMap(kk.map);
  }
}
function clearSpot() {
  if (spotOv) { spotOv.setMap(null); spotOv = null; }
  if (map.spot) { map.spot = null; map.dirty = true; }
}
function drawSpot() {
  var s = toScreen(map.spot.lat, map.spot.lon), x = s[0], y = s[1];
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.3)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 2;
  ctx.beginPath(); ctx.arc(x, y - 26, 13, Math.PI * 0.7, Math.PI * 2.3); ctx.lineTo(x, y); ctx.closePath(); ctx.fillStyle = '#E5484D'; ctx.fill(); ctx.restore();
  ctx.beginPath(); ctx.arc(x, y - 26, 5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
}
function openSpot(lat, lon) {
  clearSpot(); showSpotMarker(lat, lon);
  // Korea: Kakao road view, address and nearby places (the Kakao web SDK is loaded under either Kakao map); abroad: Google
  var korea = kk.ready && !!(window.kakao && kakao.maps && kakao.maps.services) && inKorea(lat, lon), id = ++spotSeq;
  var btn = function (act, ic, label) { return '<button class="spot-btn" data-act="' + act + '">' + icon(ic) + '<span>' + esc(label) + '</span></button>'; };
  ui.spot = { lat: lat, lon: lon, korea: korea, name: '' };
  openModal('<div class="spot-head"><div class="muted">' + esc(T('spotTitle')) + '</div><h2 id="spot-addr">' + esc(addrOf(lat, lon)) + '</h2></div>' +
    '<div class="spot-actions">' + btn('spot-view', 'pano', T(korea ? 'roadview' : 'streetView')) + btn('spot-place', 'spotplus', T('addAsPlace')) + btn('spot-go', 'nav', T('directions')) + '</div>' +
    '<div class="section-title">' + esc(T('nearbyReviews')) + '</div>' +
    (korea ? '<div class="spot-list" id="spot-list"><div class="muted">' + esc(T('searching')) + '</div></div>'
      : '<button class="btn wide" data-act="spot-google">' + icon('star') + ' ' + esc(T('reviewsGoogle')) + '</button>') +
    '<button class="btn wide text" data-act="close-modal" style="margin-top:6px">' + esc(T('close')) + '</button>');
  if (!korea) return;
  var pos = new kakao.maps.LatLng(lat, lon), sv = kakao.maps.services;
  new sv.Geocoder().coord2Address(lon, lat, function (res, status) {
    if (id !== spotSeq || status !== sv.Status.OK || !res[0]) return;
    var a = res[0].road_address ? res[0].road_address.address_name : res[0].address.address_name, el = $('spot-addr');
    if (el && a) { el.textContent = a; ui.spot.name = a; }
  });
  var cats = ['FD6', 'CE7', 'CS2', 'MT1', 'HP8', 'PM9', 'AT4', 'BK9'], left = cats.length, found = {}, places = new sv.Places();
  cats.forEach(function (code) {
    places.categorySearch(code, function (res, status) {
      if (status === sv.Status.OK) res.forEach(function (p) { found[p.id] = p; });
      if (--left === 0 && id === spotSeq) showNearby(found);
    }, { location: pos, radius: 120, sort: sv.SortBy.DISTANCE });
  });
}
function showNearby(found) {
  var el = $('spot-list'); if (!el) return;
  var list = Object.keys(found).map(function (k) { return found[k]; }).sort(function (a, b) { return a.distance - b.distance; }).slice(0, 12);
  if (!list.length) { el.innerHTML = '<div class="muted">' + esc(T('nothingNear')) + '</div>'; return; }
  el.innerHTML = list.map(function (p) {
    var cat = (p.category_name || '').split('>').pop().trim();
    return '<button class="spot-row" data-act="spot-review" data-val="' + esc(p.place_url) + '"><div class="grow"><div class="name">' + esc(p.place_name) + '</div>' +
      '<div class="sub">' + esc(cat) + ' · ' + esc(fmtDist(+p.distance)) + '</div></div><span class="rv-link">' + icon('star') + esc(T('review')) + '</span></button>';
  }).join('');
}
/** Road view with a small map on top: where you stand, which way you look, blue lines where road view exists. Tap the map to jump there. */
function openRoadview(lat, lon) {
  var box = document.createElement('div'); box.id = 'rv';
  box.innerHTML = '<div id="rv-map"></div><div id="rv-view"></div>' +
    '<div class="rv-bar"><span>' + esc(T('roadview')) + '</span><button class="fab" id="rv-close" aria-label="' + esc(T('close')) + '">✕</button></div>';
  document.body.appendChild(box);
  $('rv-close').addEventListener('click', function () { box.remove(); });
  var M = kakao.maps, pos = new M.LatLng(lat, lon), client = new M.RoadviewClient();
  var mini = new M.Map($('rv-map'), { center: pos, level: 3 });
  if (mini.addOverlayMapTypeId && M.MapTypeId.ROADVIEW) mini.addOverlayMapTypeId(M.MapTypeId.ROADVIEW);
  var walker = document.createElement('div'); walker.className = 'rv-walker'; walker.innerHTML = '<div class="cone"></div><div class="me"></div>';
  var wOv = new M.CustomOverlay({ content: walker, position: pos, xAnchor: 0.5, yAnchor: 0.5, zIndex: 5 });
  wOv.setMap(mini);
  var rv = new M.Roadview($('rv-view'));
  function follow() { var p = rv.getPosition && rv.getPosition(); if (!p) return; wOv.setPosition(p); mini.setCenter(p); }
  function turn() { var v = rv.getViewpoint && rv.getViewpoint(); if (v) walker.firstChild.style.transform = 'rotate(' + v.pan + 'deg)'; }
  M.event.addListener(rv, 'init', function () { follow(); turn(); });
  M.event.addListener(rv, 'position_changed', follow);
  M.event.addListener(rv, 'viewpoint_changed', turn);
  M.event.addListener(mini, 'click', function (e) {
    client.getNearestPanoId(e.latLng, 50, function (id) { if (id) rv.setPanoId(id, e.latLng); else toast(T('noRoadview')); });
  });
  client.getNearestPanoId(pos, 80, function (pano) {
    if (!pano) { box.remove(); toast(T('noRoadview')); return; }
    rv.setPanoId(pano, pos);
  });
  setTimeout(function () { mini.relayout(); mini.setCenter(pos); }, 50);
}
function spotAction(act, val) {
  var s = ui.spot; if (!s) return;
  if (act === 'spot-view') {
    if (s.korea) { closeModal(); openRoadview(s.lat, s.lon); }
    else N.openUrl('https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=' + s.lat + ',' + s.lon);
  } else if (act === 'spot-place') { closeModal(); openPlaceForm(null, s.lat, s.lon); }
  else if (act === 'spot-go') {
    N.openUrl(s.korea ? 'https://map.kakao.com/link/to/' + encodeURIComponent(s.name || T('spotTitle')) + ',' + s.lat + ',' + s.lon
      : 'https://www.google.com/maps/dir/?api=1&destination=' + s.lat + ',' + s.lon);
  } else if (act === 'spot-google') N.openUrl('https://www.google.com/maps/search/?api=1&query=' + s.lat + ',' + s.lon);
  else if (act === 'spot-review' && val) N.openUrl(val);
}

// ------------------------------------------------------------------ bottom sheet: follows the finger, settles with a spring
var ui = { tab: 'location', sheetTab: 'people', selected: null, pages: [], sheet: 1, adding: false, modal: null, inboxSeg: 'chat', tripFilter: 0 };
var NAV_H = 64, SHEET_STOPS = [0.2, 0.44, 0.86];
var sheetEl = $('sheet'), sheet = { h: 0, v: 0, raf: 0 };
function sheetStops() { var full = window.innerHeight - NAV_H; return SHEET_STOPS.map(function (s, i) { return Math.round(i === 0 ? Math.max(150, full * s) : full * s); }); }
function setSheetH(h) {
  sheet.h = h;
  var H = sheetStops()[2] + 48;                     // tallest stop + room for the spring to overshoot (hidden behind the tab bar)
  if (sheet.H !== H) { sheet.H = H; sheetEl.style.height = H + 'px'; }
  sheetEl.style.transform = 'translate3d(0,' + (H - h).toFixed(1) + 'px,0)';
  document.documentElement.style.setProperty('--sheet-lift', h.toFixed(1) + 'px');
  map.dirty = true;
}
/** The sheet came to rest: things that need real layout (scroll room, crosshair, map padding) catch up once. */
function sheetSettled() {
  document.documentElement.style.setProperty('--sheet-h', Math.round(sheet.h) + 'px');
  var sb = $('sheet-body'); if (sb) sb.style.paddingBottom = Math.round(20 + sheet.H - sheet.h) + 'px';
  layoutKakao();
}
function animateSheetTo(idx, v0) {
  ui.sheet = idx; var target = sheetStops()[idx];
  cancelAnimationFrame(sheet.raf); sheet.raf = 0;
  if (reduced || !sheet.h) { setSheetH(target); sheetSettled(); return; }
  sheet.v = v0 || 0;
  var last = performance.now(), k = 420, c = 2 * Math.sqrt(k) * 0.88;
  function step(tm) {
    var dt = Math.min(0.032, (tm - last) / 1000); last = tm;
    var a = -k * (sheet.h - target) - c * sheet.v; sheet.v += a * dt; setSheetH(sheet.h + sheet.v * dt);
    if (Math.abs(sheet.v) < 6 && Math.abs(sheet.h - target) < 0.6) { setSheetH(target); sheet.raf = 0; sheetSettled(); return; }
    sheet.raf = requestAnimationFrame(step);
  }
  sheet.raf = requestAnimationFrame(step);
}
function applySheet() { animateSheetTo(ui.sheet); }
(function () {
  var grab = $('sheet-grab'), drag = null, suppressClick = false;
  grab.addEventListener('pointerdown', function (e) {
    cancelAnimationFrame(sheet.raf); sheet.raf = 0;
    drag = { y: e.clientY, h: sheet.h, moved: false, samples: [[performance.now(), e.clientY]], id: e.pointerId };
  });
  grab.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var d = drag.y - e.clientY;
    if (!drag.moved && Math.abs(d) > 6) { drag.moved = true; try { grab.setPointerCapture(e.pointerId); } catch (er) { } }
    if (!drag.moved) return;
    var stops = sheetStops(), h = drag.h + d, lo = stops[0], hi = stops[2];
    if (h > hi) h = hi + (h - hi) * 0.25; else if (h < lo) h = lo - (lo - h) * 0.25;
    setSheetH(h);
    drag.samples.push([performance.now(), e.clientY]); if (drag.samples.length > 6) drag.samples.shift();
  });
  function up(e) {
    if (!drag) return;
    var dr = drag; drag = null;
    if (!dr.moved) { if (e.target === grab || e.target.classList.contains('grip')) animateSheetTo((ui.sheet + 1) % 3); else if (sheet.raf === 0 && sheet.h !== sheetStops()[ui.sheet]) applySheet(); return; }
    suppressClick = true; setTimeout(function () { suppressClick = false; }, 0);
    var s = dr.samples, a = s[0], b = s[s.length - 1], dt = Math.max(1, b[0] - a[0]);
    var v = -(b[1] - a[1]) / dt * 1000;
    var projected = sheet.h + v * 0.18, stops = sheetStops(), best = 0;
    stops.forEach(function (st, i) { if (Math.abs(st - projected) < Math.abs(stops[best] - projected)) best = i; });
    animateSheetTo(best, v);
  }
  grab.addEventListener('pointerup', up); grab.addEventListener('pointercancel', up);
  grab.addEventListener('click', function (e) { if (suppressClick) { e.stopPropagation(); e.preventDefault(); } }, true);
})();
function selectMember(id) {
  ui.selected = id; map.follow = id; map.followAt = null; ui.sheetTab = 'people';
  if (ui.sheet === 0) animateSheetTo(1);
  var m = memberById(circle(), id); if (m) { var dp0 = dispPos(m); map.lat = dp0[0]; map.lon = dp0[1]; if (map.zoom < 14) map.zoom = 16; }
  renderSheet(); map.dirty = true;
}

// ------------------------------------------------------------------ sheet content
function batteryHtml(m) {
  if (m.battery == null || m.battery < 0) return '<span class="bat">' + esc(T('battUnknown')) + '</span>';
  var b = batteryBucket(m.battery, m.charging), cls = { chg: 'b-chg', low: 'b-low', med: 'b-med', high: '' }[b];
  return '<span class="bat ' + cls + '"><i><b style="width:' + Math.round(clamp(m.battery, 0, 100) / 100 * 17) + 'px"></b></i>' + Math.round(m.battery) + '%' + (m.charging ? ' ⚡' : '') + '</span>';
}
function statusText(c, m) {
  var t = now();
  if (!m.sharing) return T('pausedShare');
  if (batteryDead(m.battery, m.lastSeen, t)) return T('batteryDead', { w: whereLabel(c, m), t: clock(m.lastSeen) });
  if (m.isMe && !S.gps) return T('gpsSearching');
  var kmh = m.isMe ? myKmh() : m.speed * 3.6;
  if (m.mode === 'fly') return T('flyingNow');
  if (m.mode === 'drive' && kmh >= R.DRIVE_KMH) return T('drivingNow', { s: fmtSpeed(kmh) });
  if (m.mode !== 'stay') return T('movingNear', { w: whereLabel(c, m) });
  return T('sinceT', { w: whereLabel(c, m), t: clock(stayStart(c, m) || m.since) });
}
function avHtml(m, cls) {
  var drv = m.mode === 'drive' ? '<span class="drv">' + icon('car') + '</span>' : '';
  var p = photoOf(m);
  if (p) return '<div class="av photo ' + (cls || '') + '" style="background:' + m.color + ' url(' + p + ') center/cover">' + drv + '</div>';
  return '<div class="av ' + (cls || '') + '" style="background:' + m.color + '">' + esc(initial(m)) + drv + '</div>';
}
function renderSheet() {
  var body = $('sheet-body');
  document.querySelectorAll('#sheet-tabs button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-st') === ui.sheetTab); });
  if (!S.seeded) { body.innerHTML = '<div class="empty">' + esc(T('sheetLocating')) + '<br><br><button class="btn" data-act="use-fallback">' + esc(T('useFallback')) + '</button></div>'; return; }
  var c = circle(), h = '';
  $('circle-name').textContent = c.name;
  if (ui.sheetTab === 'people') {
    var sel = ui.selected && memberById(c, ui.selected);
    if (sel) h = memberDetailHtml(c, sel);
    else {
      c.members.forEach(function (m) {
        h += '<button class="row" data-act="select" data-id="' + m.id + '">' + avHtml(m) + '<div class="grow"><div class="name">' + esc(dispName(m)) + '</div><div class="sub">' +
          esc(statusText(c, m)) + '</div></div>' + batteryHtml(m) + '</button>';
      });
      h += '<button class="btn wide" data-act="invite">' + icon('userplus', 'sm') + esc(T('inviteFamily')) + '</button>';
    }
  } else {
    h += '<button class="btn primary wide" data-act="add-place" style="margin-top:0">' + icon('plus', 'sm') + esc(T('addPlace')) + '</button>';
    if (!c.places.length) h += '<div class="empty">' + esc(T('noPlaces')) + '</div>';
    c.places.forEach(function (p) {
      var here = c.members.filter(function (m) { return m.atPlace === p.id; }).map(dispName);
      var al = p.arrive && p.leave ? T('alArriveLeave') : p.arrive ? T('alArrive') : p.leave ? T('alLeave') : T('alOff');
      h += '<button class="row" data-act="edit-place" data-id="' + p.id + '"><div class="av sm soft">' + kindOf(p.kind)[2] + '</div><div class="grow"><div class="name">' + esc(p.name) +
        '</div><div class="sub">' + esc(T('radiusN', { d: fmtDist(p.radius) })) + ' · ' + esc(al) + '</div>' +
        (here.length ? '<div class="sub" style="color:var(--accent);font-weight:600">' + esc(T('hereNow', { who: here.join(', ') })) + '</div>' : '') + '</div></button>';
    });
  }
  if (body.__h === h) return;
  var y = body.scrollTop; body.innerHTML = h; body.__h = h; body.scrollTop = y;
}
function memberDetailHtml(c, m) {
  var t = now(), h = '<button class="btn sm text" data-act="deselect" style="padding-left:2px">' + icon('back', 'sm') + esc(T('allPeople')) + '</button>';
  h += '<div class="row" style="padding-top:4px">' + avHtml(m, 'lg') + '<div class="grow"><div class="name" style="font-size:20px">' + esc(dispName(m)) + '</div>' + batteryHtml(m) + '</div></div>';
  h += '<div class="status-card"><div class="t">' + esc(statusText(c, m)) + '</div><div class="muted">' + (m.isMe && S.gps && S.gps.acc > 0 ? esc(T('accuracy', { n: Math.round(S.gps.acc) })) + ' · ' : '') +
    esc(T('lastUpdate', { t: clock(m.lastSeen) })) + '</div></div>';
  h += '<div class="btn-row"><button class="btn sm" data-act="center" data-id="' + m.id + '">' + icon('locate', 'sm') + esc(T('showOnMap')) + '</button>';
  h += '<button class="btn sm" data-act="trail">' + icon('route', 'sm') + esc(map.trail ? T('hideTrail') : T('showTrail')) + '</button>';
  if (!m.isMe) h += '<button class="btn sm" data-act="navigate" data-id="' + m.id + '">' + icon('nav', 'sm') + esc(T('directions')) + '</button>';
  h += '</div><div class="section-title">' + esc(T('todayLog')) + '</div>';
  var d0 = new Date(); d0.setHours(0, 0, 0, 0);
  var today = d0.getTime() / 1000, items = [];
  timeline(c, m).forEach(function (x) {
    if ((x.end == null ? t : x.end) < today) return;   // only what touches today
    if (x.kind === 'stay') items.push({ t: x.start, cls: '', a: x.label, b: x.end != null ? clock(x.start) + ' – ' + clock(x.end) + ' · ' + dur(x.end - x.start) : T('sinceNow', { t: clock(x.start), d: dur(t - x.start) }) });
    else if (x.live) items.push({ t: x.start, cls: 'drive', a: x.from + ' →', b: T('tripLive') + ' · ' + fmtDist(x.dist) });
    else items.push({ t: x.start, cls: x.car ? 'drive' : '', a: x.from + ' → ' + x.to, b: clock(x.start) + ' · ' + T(x.car ? 'carLbl' : 'walkLbl') + ' · ' + fmtDist(x.dist) + ' · ' + dur(x.end - x.start) });
  });
  items.reverse();
  h += '<div class="timeline">' + (items.length ? items.slice(0, 40).map(function (i) { return '<div class="tl-item ' + i.cls + '"><div class="a">' + esc(i.a) + '</div><div class="muted">' + esc(i.b) + '</div></div>'; }).join('') : '<div class="muted">' + esc(T('noRecords')) + '</div>') + '</div>';
  return h;
}

// ------------------------------------------------------------------ pages (tabs and pushed screens)
var lastPageKey = '';
function openPage(name, arg) { ui.pages.push({ name: name, arg: arg }); renderPage(); }
function closePage() { ui.pages.pop(); renderPage(); }
function currentPage() {
  if (ui.pages.length) return ui.pages[ui.pages.length - 1];
  if (ui.tab !== 'location') return { name: ui.tab, root: true };
  return null;
}
var TITLES = { trips: 'tabTrips', inbox: 'tabInbox', settings: 'tabSettings', trip: 'tripDetail', loc: 'locationAndTrips', notif: 'notifications', map: 'map', lang: 'langUnits', display: 'display', privacy: 'privacy', about: 'about' };
function renderPage() {
  var p = currentPage(), el = $('page');
  document.querySelectorAll('#bottomnav button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === ui.tab); });
  if (!p || !S.seeded) { el.classList.add('hidden'); el.innerHTML = ''; lastPageKey = ''; map.dirty = true; return; }
  var key = ui.tab + '/' + ui.pages.length + '/' + p.name;
  el.classList.remove('hidden');
  if (key !== lastPageKey) {
    el.classList.remove('enter', 'fade'); void el.offsetWidth;
    var pushed = lastPageKey && ui.pages.length && lastPageKey.split('/')[0] === ui.tab && Number(lastPageKey.split('/')[1]) < ui.pages.length;
    el.classList.add(pushed ? 'enter' : 'fade');
    lastPageKey = key;
  }
  var head = '<div class="page-head ' + (p.root ? '' : 'sub-head') + '">' + (p.root ? '' : '<button class="icon-btn" data-act="back">' + icon('back') + '</button>') +
    '<h1>' + esc(T(TITLES[p.name] || p.name)) + '</h1>' + pageHeadExtra(p) + '</div>';
  if (p.name === 'inbox') {
    var c = circle();
    var seg = '<div class="seg inbox-seg"><button data-act="inbox-seg" data-v="chat" class="' + (ui.inboxSeg === 'chat' ? 'on' : '') + '">' + esc(T('chat')) + (c.chatUnread ? '<span class="badge">' + c.chatUnread + '</span>' : '') +
      '</button><button data-act="inbox-seg" data-v="alerts" class="' + (ui.inboxSeg === 'alerts' ? 'on' : '') + '">' + esc(T('alerts')) + (c.unread && ui.inboxSeg !== 'alerts' ? '<span class="badge">' + c.unread + '</span>' : '') + '</button></div>';
    if (ui.inboxSeg === 'chat') {
      el.innerHTML = head + seg + '<div class="page-body" id="chat-body"></div><div class="chat-input"><input id="chat-text" placeholder="' + esc(T('msgPh')) + '" maxlength="500" enterkeyhint="send"><button class="btn primary" data-act="send-chat">' + esc(T('send')) + '</button></div>';
      c.chatUnread = 0; renderChat(); updateBadges(); return;
    }
    c.unread = 0; updateBadges();
    el.innerHTML = head + seg + '<div class="page-body" id="page-body">' + alertsHtml(c) + '</div>';
    return;
  }
  el.innerHTML = head + '<div class="page-body" id="page-body">' + pageBody(p) + '</div>';
  afterPage(p);
}
function pageHeadExtra(p) {
  if (p.name === 'inbox' && ui.inboxSeg === 'alerts') return '<button class="head-text-btn" data-act="clear-alerts">' + esc(T('clearAll')) + '</button>';
  return '';
}
function liveRefreshPage() {
  var p = currentPage(); if (!p) return;
  var ae = document.activeElement; if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')) return;
  if (p.name === 'inbox') { if (ui.inboxSeg === 'chat') renderChat(); else { var b0 = $('page-body'); if (b0) { b0.innerHTML = alertsHtml(circle()); } } return; }
  if (p.name === 'trips') { var body = $('page-body'); if (!body) return; var y = body.scrollTop; body.innerHTML = pageBody(p); body.scrollTop = y; afterPage(p); }
}
function menuItem(ic, label, act, val, extra) {
  return '<button class="menu-item" data-act="' + act + '"' + (extra || '') + '>' + icon(ic) + '<span>' + esc(label) + '</span>' + (val != null ? '<span class="val">' + esc(val) + '</span>' : '<span class="val"></span>') +
    '<span class="chev">' + icon('chev') + '</span></button>';
}
function switchHtml(attr, on) { return '<label class="switch"><input type="checkbox" ' + attr + (on ? ' checked' : '') + '><span></span></label>'; }
function toggleRow(label, sub, attr, on) {
  return '<div class="toggle"><div><div>' + esc(label) + '</div>' + (sub ? '<div class="muted">' + esc(sub) + '</div>' : '') + '</div>' + switchHtml(attr, on) + '</div>';
}
function optList(key, options, current) {
  return '<div class="menu">' + options.map(function (o) {
    return '<button class="opt" data-act="set-opt" data-key="' + key + '" data-val="' + esc(o[0]) + '"><span>' + esc(o[1]) + '</span>' + (String(o[0]) === String(current) ? '<span class="check">' + icon('check') + '</span>' : '') + '</button>';
  }).join('') + '</div>';
}
var LANG_NAMES = { auto: null, ko: '한국어', en: 'English', ja: '日本語' };
function langLabel() { return S.lang === 'auto' ? T('langAuto') : LANG_NAMES[S.lang]; }
function unitsLabel() { return S.units === 'auto' ? T('unitsAuto', { u: autoUnits() }) : S.units; }
function themeLabel() { return S.theme === 'dark' ? T('themeDark') : S.theme === 'light' ? T('themeLight') : T('themeAuto'); }
function speedOptions() {
  if (units() === 'mi') return [50, 55, 60, 65, 70, 75, 80].map(function (v) { return [Math.round(v * 1.609344 * 10) / 10, v + ' mph']; });
  return [80, 90, 100, 110, 120, 130].map(function (v) { return [v, v + ' km/h']; });
}
function pageBody(p) {
  var c = circle(), t = now(), h = '';
  switch (p.name) {
    case 'trips': {
      var chips = '<div class="filter-chips"><button data-act="trip-filter" data-id="0" class="' + (!ui.tripFilter ? 'on' : '') + '">' + esc(T('allFilter')) + '</button>';
      c.members.forEach(function (m) { chips += '<button data-act="trip-filter" data-id="' + m.id + '" class="' + (ui.tripFilter === m.id ? 'on' : '') + '"><i style="background:' + m.color + '"></i>' + esc(dispName(m)) + '</button>'; });
      h += chips + '</div>';
      var list = [];
      c.members.forEach(function (m) {
        if (ui.tripFilter && ui.tripFilter !== m.id) return;
        m.trips.forEach(function (tr, i) { list.push({ m: m, i: i, tr: tr }); });
        histMoves(c, m).forEach(function (tr) { list.push({ m: m, i: -2, tr: tr }); });
        if (m.isMe && S.myTrip) list.push({ m: m, i: -1, tr: S.myTrip });
      });
      list.sort(function (a, b) { return b.tr.start - a.tr.start; });
      if (!list.length) { h += '<div class="empty">' + icon('car') + '<br>' + esc(T('tripsEmpty')) + '</div>'; break; }
      var lastDay = '';
      list.forEach(function (x) {
        var day = dayLabel(x.tr.start);
        if (day !== lastDay) { h += '<div class="section-title">' + esc(day) + '</div>'; lastDay = day; }
        var live = x.i === -1, hm = x.i === -2, end = live ? t : x.tr.end, key = hm ? ' data-h="' + x.tr.start + '"' : '';
        var kind = hm ? (x.tr.car ? T('carLbl') : T('walkLbl')) : T('carLbl');
        h += '<button class="trip-card" ' + (live ? '' : 'data-act="trip" data-m="' + x.m.id + '" data-i="' + x.i + '"' + key) + '><canvas class="thumb" data-m="' + x.m.id + '" data-i="' + x.i + '"' + key + '></canvas>' +
          '<div class="grow"><div class="name">' + esc(x.i >= 0 ? tripEnds(c, x.tr).from : x.tr.from) + ' → ' + esc(live ? '…' : x.i >= 0 ? tripEnds(c, x.tr).to : x.tr.to) + '</div><div class="sub">' + esc(fmt('time').format(new Date(x.tr.start * 1000))) + ' · ' + esc(kind) + ' · ' + fmtDist(x.tr.dist) + ' · ' + esc(dur(end - x.tr.start)) + '</div>' +
          (live ? '<div style="margin-top:6px"><span class="chip">' + esc(T('tripLive')) + '</span></div>' : '') + '</div>' + avHtml(x.m, 'sm') + '</button>';
      });
      break;
    }
    case 'trip': {
      var m = memberById(c, p.arg.m), tr = m && (p.arg.h != null ? moveAt(c, m, p.arg.h) : m.trips[p.arg.i]);
      if (!tr) return '<div class="empty">' + esc(T('tripNotFound')) + '</div>';
      var te = p.arg.h != null ? tr : tripEnds(c, tr);
      h += '<div class="card"><div class="name" style="font-size:18px">' + esc(te.from) + ' → ' + esc(te.to) + '</div><div class="muted">' + esc(clock(tr.start)) + ' – ' + esc(clock(tr.end)) + '</div>' +
        '<canvas class="big" id="trip-canvas"></canvas><div class="stat-grid"><div class="stat"><b>' + fmtDist(tr.dist) + '</b><span>' + esc(T('distance')) + '</span></div><div class="stat"><b>' +
        esc(dur(tr.end - tr.start)) + '</b><span>' + esc(T('duration')) + '</span></div><div class="stat"><b>' + fmtSpeed(tr.top) + '</b><span>' + esc(T('topSpeed')) + '</span></div></div></div>';
      break;
    }
    case 'settings': {
      var mine = me(c);
      h += '<div class="menu"><button class="menu-item profile" data-act="edit-profile">' + (mine ? avHtml(mine) : '') + '<div class="grow"><div class="name">' + esc(S.meName || T('me')) + '</div><div class="sub">' +
        esc(T('membersN', { c: c.name, n: c.members.length })) + '</div></div><span class="chev">' + icon('chev') + '</span></button></div>';
      h += '<div class="section-title">' + esc(T('secCircle')) + '</div><div class="menu">' + menuItem('userplus', T('inviteFamily'), 'invite') + menuItem('pencil', T('renameCircle'), 'rename-circle') + menuItem('pin', T('managePlaces'), 'manage-places') + '</div>';
      h += '<div class="section-title">' + esc(T('secMine')) + '</div><div class="menu">' +
        '<div class="menu-item">' + icon('nav') + '<span>' + esc(T('locationSharing')) + '</span>' + switchHtml('data-set="sharing"', S.sharing) + '</div>' +
        menuItem('car', T('locationAndTrips'), 'sub', null, ' data-page="loc"') + menuItem('bell', T('notifications'), 'sub', null, ' data-page="notif"') + menuItem('map', T('map'), 'sub', null, ' data-page="map"') +
        menuItem('globe', T('langUnits'), 'sub', (S.lang === 'auto' ? LANG_NAMES[LANG] : LANG_NAMES[S.lang]) + ' · ' + units(), ' data-page="lang"') +
        menuItem('sun', T('display'), 'sub', themeLabel(), ' data-page="display"') + menuItem('lock', T('privacy'), 'sub', null, ' data-page="privacy"') + '</div>';
      h += '<div class="section-title">' + esc(T('secInfo')) + '</div><div class="menu">' + menuItem('shield', T('phoneSos'), 'phone-sos') + menuItem('info', T('about'), 'sub', (upd.info && upd.info.newer ? T('updBadge') + ' · ' : '') + (upd.ver || VERSION), ' data-page="about"') + '</div>';
      break;
    }
    case 'loc': {
      var bs = N.bgState(), bon = S.bgTrack !== false;
      if (bs) {
        h += '<div class="card">' + toggleRow(T('bgTrack'), S.sharing ? '' : T('bgSharingOff'), 'data-set="bgTrack"', bon);
        if (bon && S.sharing && !bs.always) h += '<button class="btn sm" data-act="bg-always" style="margin-top:8px">' + esc(T('bgAlwaysBtn')) + '</button>';
        h += '</div>';
      }
      h += '<div class="card">' + toggleRow(T('driveDetect'), '', 'data-set="driveDetect"', S.driveDetect) + '</div>';
      h += '<div class="btn-row"><button class="btn" data-act="perm">' + esc(T('permBtn')) + '</button><button class="btn" data-act="app-settings">' + esc(T('appSettingsBtn')) + '</button></div>';
      break;
    }
    case 'notif':
      h += '<div class="card">' + toggleRow(T('notifArrive'), '', 'data-notif="arrive"', S.notif.arrive) + toggleRow(T('notifLeave'), '', 'data-notif="leave"', S.notif.leave) +
        toggleRow(T('notifBattery'), '', 'data-notif="battery"', S.notif.battery) + toggleRow(T('notifChat'), '', 'data-notif="chat"', S.notif.chat) +
        toggleRow(T('notifSpeed'), '', 'data-notif="speed"', S.notif.speed) + toggleRow(T('notifBrake'), '', 'data-notif="brake"', S.notif.brake) + '</div>';
      if (S.notif.speed) {
        var cur = speedLimitKmh(), opts = speedOptions(), best = opts[0][0];
        opts.forEach(function (o) { if (Math.abs(o[0] - cur) < Math.abs(best - cur)) best = o[0]; });
        h += '<div class="section-title">' + esc(T('speedLimit')) + '</div>' + optList('speedLimit', opts, best);
      }
      break;
    case 'map': {
      var info = N.tileInfo();
      h += '<div class="section-title">' + esc(T('savedMap')) + '</div><div class="card">';
      if (info) {
        var pct = Math.min(100, info.bytes / info.max * 100);
        h += '<div style="font-weight:700">' + esc(T('savedMapUse', { a: fmtBytes(info.bytes), b: fmtBytes(info.max) })) + '</div>' +
          '<div style="height:6px;border-radius:3px;background:var(--face);margin:10px 0"><div style="height:6px;border-radius:3px;background:var(--accent);width:' + pct.toFixed(1) + '%"></div></div>' +
          '<div class="muted">' + esc(T('savedMapHint')) + '</div><button class="btn wide" data-act="clear-tiles">' + esc(T('clearSavedMap')) + '</button>';
      } else h += '<div class="muted">' + esc(T('savedMapHint')) + '<br>' + esc(T('savedMapApp')) + '</div>';
      h += '</div><div class="section-title">' + esc(T('mapStyle')) + '</div>' + optList('mapStyle', [['liberty', T('styleLiberty')], ['positron', T('stylePositron')], ['satellite', T('styleSatellite')], ['custom', T('styleCustom')]], styleName());
      if (kn.avail) h += '<div class="card">' + toggleRow(T('nativeMap'), '', 'data-set="nativeMap"', S.nativeMap) + '</div>';
      h += '<div class="section-title">' + esc(T('kakaoKey')) + '</div><div class="card"><div class="field" style="margin-top:0"><input type="text" id="kk-key" value="' + esc(S.kakaoKey || '') + '" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="' + esc(kakaoKey() ? T('kakaoBuiltIn') : 'JavaScript key') + '"></div>' +
        '<div class="btn-row" style="margin-top:10px"><button class="btn primary" data-act="kk-save">' + esc(T('save')) + '</button></div></div>';
      h += '<div class="section-title">' + esc(T('maptilerKey')) + '</div><div class="card"><div class="field" style="margin-top:0"><input type="text" id="mt-key" value="' + esc(S.maptilerKey || '') + '" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="API key"></div>' +
        '<div class="muted">' + esc(T('maptilerHint')) + '</div><div class="btn-row" style="margin-top:10px"><button class="btn primary" data-act="mt-save">' + esc(T('save')) + '</button></div></div>';
      if (S.mapStyle !== 'custom') break;
      h += '<div class="section-title">' + esc(T('tileServer')) + '</div><div class="card"><div class="field" style="margin-top:0"><input type="text" id="tile-url" value="' + esc(S.tileUrl) + '" autocapitalize="off" spellcheck="false"></div>' +
        '<div class="muted">' + esc(T('tileHint')) + ' · ' + esc(T('styleCustomHint')) + '</div><div class="btn-row" style="margin-top:10px"><button class="btn" data-act="tile-reset">' + esc(T('tileReset')) + '</button><button class="btn primary" data-act="tile-save">' + esc(T('save')) + '</button></div></div>';
      break;
    }
    case 'lang':
      h += '<div class="section-title">' + esc(T('language')) + '</div>' + optList('lang', [['auto', T('langAuto')], ['ko', '한국어'], ['en', 'English'], ['ja', '日本語']], S.lang);
      h += '<div class="section-title">' + esc(T('units')) + '</div>' + optList('units', [['auto', T('unitsAuto', { u: autoUnits() })], ['km', T('km')], ['mi', T('mi')]], S.units);
      break;
    case 'display':
      h += '<div class="section-title">' + esc(T('theme')) + '</div>' + optList('theme', [['auto', T('themeAuto')], ['light', T('themeLight')], ['dark', T('themeDark')]], S.theme);
      break;
    case 'privacy':
      h += '<div class="section-title">' + esc(T('retention')) + '</div>' + optList('retention', [[1, T('days', { n: 1 })], [7, T('days', { n: 7 })], [30, T('days', { n: 30 })]], S.retention);
      h += '<button class="btn wide danger-text" data-act="reset" style="margin-top:12px">' + esc(T('resetData')) + '</button>';
      break;
    case 'about':
      if (hasNative) h += updCardHtml();
      h += '<div class="card muted" style="font-size:14.5px">' + T('aboutText', { v: upd.ver || VERSION }) + '</div>';
      break;
  }
  return h;
}
function alertsHtml(c) {
  var ev = c.events.slice().reverse().slice(0, 300);
  if (!ev.length) return '<div class="empty">' + esc(T('alertsEmpty')) + '</div>';
  var h = '', lastDay = '';
  ev.forEach(function (e) {
    var day = dayLabel(e.t); if (day !== lastDay) { h += '<div class="section-title">' + esc(day) + '</div>'; lastDay = day; }
    var m = e.member != null ? memberById(c, e.member) : null;
    h += '<div class="ev"><div class="bar" style="background:' + (KIND_COLOR[e.kind] || '#8A9690') + '"></div>' + (m ? avHtml(m, 'sm') : '<div class="av sm soft">' + icon('bell', 'sm') + '</div>') +
      '<div class="txt">' + esc(e.text) + '</div><div class="time">' + esc(fmt('time').format(new Date(e.t * 1000))) + '</div></div>';
  });
  return h;
}
function drawRoute(cv, path, color) {
  if (!cv || !path || path.length < 2) return;
  var w = cv.clientWidth, hh = cv.clientHeight, dpr = window.devicePixelRatio || 1; if (!w || !hh) return;
  cv.width = w * dpr; cv.height = hh * dpr;
  var g = cv.getContext('2d'); g.scale(dpr, dpr);
  var la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
  path.forEach(function (q) { la0 = Math.min(la0, q[0]); la1 = Math.max(la1, q[0]); lo0 = Math.min(lo0, q[1]); lo1 = Math.max(lo1, q[1]); });
  var pad = Math.max(8, w * 0.12), k = Math.cos(rad((la0 + la1) / 2));
  var sx = (w - pad * 2) / Math.max(1e-6, (lo1 - lo0) * k), sy = (hh - pad * 2) / Math.max(1e-6, la1 - la0), s = Math.min(sx, sy);
  var ox = (w - (lo1 - lo0) * k * s) / 2, oy = (hh - (la1 - la0) * s) / 2;
  function P(q) { return [ox + (q[1] - lo0) * k * s, hh - oy - (q[0] - la0) * s]; }
  g.beginPath(); path.forEach(function (q, i) { var pt = P(q); if (i) g.lineTo(pt[0], pt[1]); else g.moveTo(pt[0], pt[1]); });
  g.strokeStyle = color; g.lineWidth = w > 100 ? 4 : 3; g.lineJoin = 'round'; g.lineCap = 'round'; g.stroke();
  var a = P(path[0]), b = P(path[path.length - 1]), r = w > 100 ? 6 : 3.5;
  g.fillStyle = '#1F8A6B'; g.beginPath(); g.arc(a[0], a[1], r, 0, 7); g.fill(); g.fillStyle = '#D9483B'; g.beginPath(); g.arc(b[0], b[1], r, 0, 7); g.fill();
}
function afterPage(p) {
  var c = circle(), accent = isDark ? '#3BB58F' : '#1F8A6B';
  if (p.name === 'trips') document.querySelectorAll('canvas.thumb').forEach(function (cv) {
    var m = memberById(c, Number(cv.getAttribute('data-m'))), i = Number(cv.getAttribute('data-i')), hk = cv.getAttribute('data-h');
    var tr = m && (hk ? moveAt(c, m, Number(hk)) : i < 0 ? S.myTrip : m.trips[i]); if (tr) drawRoute(cv, tr.path, accent);
  });
  if (p.name === 'trip') { var m = memberById(c, p.arg.m), tr = m && (p.arg.h != null ? moveAt(c, m, p.arg.h) : m.trips[p.arg.i]); if (tr) drawRoute($('trip-canvas'), tr.path, accent); }
}
function renderChat() {
  var c = circle(), body = $('chat-body'); if (!body) return;
  var atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40, h = '<div class="chat-list">';
  c.messages.forEach(function (msg) {
    var m = memberById(c, msg.from), mine = m && m.isMe;
    h += '<div class="msg ' + (mine ? 'me' : '') + '">' + (mine ? '' : '<div class="who">' + esc(m ? dispName(m) : '?') + '</div>') + esc(msg.text) + '<div class="t">' + esc(clock(msg.t)) + '</div></div>';
  });
  body.innerHTML = c.messages.length ? h + '</div>' : '<div class="empty">' + esc(T('chatEmpty')) + '</div>';
  if (atBottom || !body.dataset.init) { body.scrollTop = body.scrollHeight; body.dataset.init = '1'; }
}
function sendChat() {
  var inp = $('chat-text'); if (!inp) return; var text = inp.value.trim(); if (!text) return;
  var c = circle(), mine = me(c); if (!mine) return;
  c.messages.push({ t: now(), from: mine.id, text: text }); if (c.messages.length > 1000) c.messages.shift();
  inp.value = ''; renderChat(); var b = $('chat-body'); if (b) b.scrollTop = b.scrollHeight; save();
}

// ------------------------------------------------------------------ modals
var modalT = 0;
function openModal(html) { var m = $('modal'); clearTimeout(modalT); m.classList.remove('closing'); m.innerHTML = '<div class="modal-card"><div class="grip"></div>' + html + '</div>'; m.classList.remove('hidden'); ui.modal = true; }
function closeModal() {
  clearSpot(); ui.spot = null; ui.modal = null;
  var md = $('modal');
  if (!md.classList.contains('hidden') && !md.classList.contains('closing') && !reduced) {
    md.classList.add('closing'); clearTimeout(modalT);
    modalT = setTimeout(function () { md.classList.add('hidden'); md.classList.remove('closing'); md.innerHTML = ''; }, 180);
  } else if (!md.classList.contains('closing')) { md.classList.add('hidden'); md.innerHTML = ''; } if (map.draft) { map.draft = null; draft = null; map.dirty = true; } }
var draft = null;
function openPlaceForm(p, lat, lon) {
  draft = p ? { id: p.id, name: p.name, kind: p.kind, lat: p.lat, lon: p.lon, radius: p.radius, arrive: p.arrive, leave: p.leave }
    : { id: null, name: '', kind: 'other', lat: lat, lon: lon, radius: R.DEFAULT_PLACE_RADIUS, arrive: true, leave: true };
  map.draft = draft; map.follow = null;
  openModal('<h2>' + esc(p ? T('editPlace') : T('newPlace')) + '</h2>' +
    '<div class="field"><label>' + esc(T('name')) + '</label><input type="text" id="pl-name" value="' + esc(draft.name) + '" placeholder="' + esc(T('placeEx')) + '" maxlength="30"></div>' +
    '<div class="field"><label>' + esc(T('kind')) + '</label><div class="kinds">' + KINDS.map(function (k) { return '<button data-kind="' + k[0] + '" class="' + (k[0] === draft.kind ? 'on' : '') + '">' + k[2] + ' ' + esc(T(k[1])) + '</button>'; }).join('') + '</div></div>' +
    '<div class="field"><label>' + esc(T('radius')) + ' <b id="pl-rad-label">' + fmtDist(draft.radius) + '</b></label><input type="range" id="pl-rad" min="0" max="1000" value="' + radToSlider(draft.radius) + '">' +
    '<div class="range-ends"><span>' + fmtDist(R.RADIUS_MIN) + '</span><span>' + fmtDist(R.RADIUS_MAX) + '</span></div></div>' +
    toggleRow(T('notifyArrive'), '', 'id="pl-arrive"', draft.arrive) + toggleRow(T('notifyLeave'), '', 'id="pl-leave"', draft.leave) +
    '<button class="btn primary wide" data-act="save-place">' + esc(T('save')) + '</button>' +
    (p ? '<button class="btn wide danger-text" data-act="delete-place" data-id="' + p.id + '">' + esc(T('deletePlace')) + '</button>' : '') +
    '<button class="btn wide text" data-act="close-modal">' + esc(T('cancel')) + '</button>');
  animateSheetTo(0);
  var lift = Math.min(window.innerHeight * 0.3, 260);
  map.lon = draft.lon; map.lat = y2lat(lat2y(draft.lat) + lift / ws(map.zoom)); map.dirty = true;
}
function radToSlider(r) { return Math.round(Math.log(r / R.RADIUS_MIN) / Math.log(R.RADIUS_MAX / R.RADIUS_MIN) * 1000); }
function sliderToRad(v) { return R.RADIUS_MIN * Math.pow(R.RADIUS_MAX / R.RADIUS_MIN, v / 1000); }
function savePlace() {
  N.haptic('success');
  var c = circle(), name = ($('pl-name').value || '').trim() || T(kindOf(draft.kind)[1]);
  draft.arrive = $('pl-arrive').checked; draft.leave = $('pl-leave').checked;
  if (draft.id) {
    var p = placeById(c, draft.id);
    if (p) { p.name = name; p.radius = draft.radius; p.lat = draft.lat; p.lon = draft.lon; p.kind = draft.kind; p.arrive = draft.arrive; p.leave = draft.leave; }
  } else {
    c.places.push(newPlace(name, draft.kind, draft.lat, draft.lon, draft.radius, draft.arrive, draft.leave));
    c.events.push({ t: now(), kind: 'place', member: null, text: T('evPlace', { p: name }) });
  }
  closeModal(); ui.sheetTab = 'places'; animateSheetTo(1); renderSheet(); save();
}
function startAddPlace() {
  ui.adding = true; animateSheetTo(0); $('crosshair').classList.remove('hidden');
  var bar = document.createElement('div'); bar.id = 'add-bar'; bar.className = 'card'; bar.setAttribute('data-native-hit', 'true');
  bar.style.cssText = 'position:absolute;left:12px;right:12px;top:12px;z-index:22;display:flex;gap:8px;align-items:center;box-shadow:var(--shadow-lg);animation:drop .42s var(--ease)';
  bar.innerHTML = '<div class="grow"><b>' + esc(T('pickSpotTitle')) + '</b><div class="muted">' + esc(T('pickSpotSub')) + '</div></div><button class="btn sm" data-act="add-here-me">' + esc(T('myLoc')) + '</button><button class="btn sm primary" data-act="add-here">' + esc(T('here')) + '</button><button class="icon-btn" data-act="add-cancel">' + icon('close') + '</button>';
  $('app').appendChild(bar);
}
function stopAddPlace() { ui.adding = false; $('crosshair').classList.add('hidden'); var b = $('add-bar'); if (b) b.remove(); }
function textModal(title, label, value, act, extra) {
  openModal('<h2>' + esc(title) + '</h2><div class="field"><label>' + esc(label) + '</label><input type="text" id="tm-text" value="' + esc(value || '') + '" maxlength="30"></div>' + (extra || '') +
    '<button class="btn primary wide" data-act="' + act + '">' + esc(T('ok')) + '</button><button class="btn wide text" data-act="close-modal">' + esc(T('cancel')) + '</button>');
  setTimeout(function () { var i = $('tm-text'); if (i) i.focus(); }, 350);
}
function openInvite() {
  var c = circle();
  openModal('<h2>' + esc(T('inviteFamily')) + '</h2><div class="status-card"><div class="muted">' + esc(T('inviteCode')) + '</div><div style="font-size:26px;font-weight:800;letter-spacing:.08em">' + esc(c.code) + '</div></div>' +
    '<div class="muted">' + esc(T('inviteHint')) + '</div><button class="btn wide" data-act="close-modal">' + esc(T('close')) + '</button>');
}
function openCircleMenu() {
  if (!S.seeded) return;
  var h = '';
  S.circles.forEach(function (c, i) { h += '<button class="cm-item ' + (i === S.active ? 'on' : '') + '" data-act="switch-circle" data-i="' + i + '">' + (i === S.active ? icon('check', 'sm') : '<span style="width:18px"></span>') + esc(c.name) + '<span class="cnt">' + c.members.length + '</span></button>'; });
  h += '<div class="cm-sep"></div><button class="cm-item" data-act="new-circle">' + icon('plus', 'sm') + esc(T('newCircle')) + '</button><button class="cm-item" data-act="join-circle">' + icon('userplus', 'sm') + esc(T('joinCircle')) + '</button>' +
    (S.circles.length > 1 ? '<button class="cm-item" style="color:var(--danger)" data-act="leave-circle">' + icon('close', 'sm') + esc(T('leaveCircle')) + '</button>' : '');
  var el = $('circle-menu'); el.innerHTML = h; el.classList.remove('hidden');
}
function closeCircleMenu() { $('circle-menu').classList.add('hidden'); }

// ------------------------------------------------------------------ check-in
function checkIn() {
  if (!S.seeded) return;
  var c = circle(), m = me(c); if (!m) return;
  var ok = S.sharing && S.gps && now() - S.gps.time < 60;
  pushEvent(c, 'checkin', m.id, T('evCheckin', { who: who(m), p: ok ? whereLabel(c, m) : T('noLoc') }), true);
  N.haptic('success'); toast(T('checkinSent')); save();
}

// ------------------------------------------------------------------ actions
function goTab(tab) {
  ui.tab = tab; ui.pages = []; closeCircleMenu(); stopAddPlace(); closeModal();
  renderPage(); if (tab === 'location') { renderSheet(); map.dirty = true; }
}
// a light tick on tabs, map buttons and segmented controls (capture: before any handler stops the click)
document.addEventListener('click', function (e) {
  if (e.target.closest && e.target.closest('#bottomnav button, .fab, .seg button, #sheet-tabs button, .spot-btn, #map-actions button, .kinds button, .style-opt')) N.haptic('tap');
}, true);
document.addEventListener('click', function (e) {
  var kb = e.target.closest('[data-kind]'); if (kb && draft) { draft.kind = kb.getAttribute('data-kind'); document.querySelectorAll('[data-kind]').forEach(function (b) { b.classList.toggle('on', b === kb); }); map.dirty = true; return; }
  var st = e.target.closest('#sheet-tabs button'); if (st) { ui.sheetTab = st.getAttribute('data-st'); ui.selected = null; map.follow = null; renderSheet(); map.dirty = true; return; }
  var nb = e.target.closest('#bottomnav button'); if (nb) { goTab(nb.getAttribute('data-tab')); return; }
  var a = e.target.closest('[data-act]'); if (!a) { if (!e.target.closest('#circle-menu') && !e.target.closest('#circle-pill')) closeCircleMenu(); return; }
  var act = a.getAttribute('data-act'), id = Number(a.getAttribute('data-id')), c = S.seeded ? circle() : null;
  if (!c && act !== 'use-fallback') return;
  switch (act) {
    case 'select': selectMember(id); break;
    case 'deselect': ui.selected = null; map.follow = null; renderSheet(); map.dirty = true; break;
    case 'center': { var m = memberById(c, id); if (m) { map.lat = m.shownLat; map.lon = m.shownLon; map.follow = id; map.zoom = Math.max(map.zoom, 15); map.dirty = true; } break; }
    case 'trail': map.trail = !map.trail; renderSheet(); map.dirty = true; break;
    case 'navigate': { var m2 = memberById(c, id); if (m2) N.openMap(m2.shownLat, m2.shownLon, dispName(m2)); break; }
    case 'invite': closeCircleMenu(); openInvite(); break;
    case 'add-place': startAddPlace(); break;
    case 'add-here': { stopAddPlace(); var ll = { lat: map.lat, lon: map.lon }; openPlaceForm(null, ll.lat, ll.lon); break; }
    case 'add-here-me': { stopAddPlace(); var o = S.gps || S.origin; openPlaceForm(null, o.lat, o.lon); break; }
    case 'add-cancel': stopAddPlace(); animateSheetTo(1); break;
    case 'edit-place': { var p = placeById(c, id); if (p) openPlaceForm(p); break; }
    case 'save-place': savePlace(); break;
    case 'delete-place': if (confirm(T('deletePlaceConfirm'))) { c.places = c.places.filter(function (x) { return x.id !== id; }); c.members.forEach(function (mm) { if (mm.atPlace === id) mm.atPlace = null; }); closeModal(); animateSheetTo(1); renderSheet(); save(); } break;
    case 'close-modal': closeModal(); if (!ui.sheet) animateSheetTo(1); break;
    case 'switch-circle': S.active = Number(a.getAttribute('data-i')); ui.selected = null; map.follow = null; closeCircleMenu(); renderAll(); fitAll(); save(); break;
    case 'new-circle': closeCircleMenu(); textModal(T('newCircle'), T('circleName'), '', 'save-circle'); break;
    case 'save-circle': { var cn = ($('tm-text').value || '').trim(); closeModal(); if (cn) { makeCircle(cn); S.active = S.circles.length - 1; ui.selected = null; save(); renderAll(); fitAll(); } break; }
    case 'join-circle': closeCircleMenu(); toast(T('joinNotYet')); break;
    case 'rename-circle': closeCircleMenu(); textModal(T('renameCircle'), T('newName'), c.name, 'save-rename'); break;
    case 'save-rename': { var rn = ($('tm-text').value || '').trim(); if (rn) c.name = rn; closeModal(); renderAll(); save(); break; }
    case 'leave-circle': closeCircleMenu(); if (confirm(T('leaveConfirm', { c: c.name }))) { S.circles.splice(S.active, 1); S.active = 0; renderAll(); fitAll(); save(); } break;
    case 'manage-places': goTab('location'); ui.sheetTab = 'places'; ui.selected = null; animateSheetTo(1); renderSheet(); break;
    case 'edit-profile': {
      var mm = me(circle());
      openModal('<div class="profile-pick">' + (mm ? avHtml(mm, 'lg') : '') + '<h2>' + esc(S.meName || T('me')) + '</h2></div>' +
        '<button class="btn wide" data-act="edit-name">' + esc(T('changeName')) + '</button>' +
        '<button class="btn wide" data-act="pick-photo" style="margin-top:8px">' + esc(T(S.mePhoto ? 'changePhoto' : 'addPhoto')) + '</button>' +
        (S.mePhoto ? '<button class="btn wide" data-act="adjust-photo" style="margin-top:8px">' + esc(T('adjustPhoto')) + '</button>' : '') +
        (S.mePhoto ? '<button class="btn wide text danger" data-act="del-photo" style="margin-top:8px">' + esc(T('removePhoto')) + '</button>' : '') +
        '<button class="btn wide text" data-act="close-modal" style="margin-top:4px">' + esc(T('close')) + '</button>');
      break;
    }
    case 'pick-photo': { var fi = $('photo-input'); fi.value = ''; fi.click(); break; }
    case 'crop-save': saveCrop(); break;
    case 'adjust-photo': { var ai = new Image(); ai.onload = function () { openCrop(ai, '', S.mePhotoSrc ? S.mePhotoFit : null); }; ai.src = S.mePhotoSrc || S.mePhoto; break; }
    case 'del-photo': S.mePhotoSrc = ''; S.mePhotoFit = null; S.mePhoto = ''; save(); closeModal(); renderAll(); map.dirty = true; break;
    case 'edit-name': textModal(T('myName'), T('name'), S.meName, 'save-name'); break;
    case 'save-name': { var nn = ($('tm-text').value || '').trim(); S.meName = nn; closeModal(); save(); renderAll(); break; }
    case 'back': closePage(); break;
    case 'sub': openPage(a.getAttribute('data-page')); break;
    case 'trip': { var ti = Number(a.getAttribute('data-i')), th = a.getAttribute('data-h'); if (th) openPage('trip', { m: Number(a.getAttribute('data-m')), h: Number(th) }); else if (ti >= 0) openPage('trip', { m: Number(a.getAttribute('data-m')), i: ti }); break; }
    case 'trip-filter': ui.tripFilter = id || 0; renderPage(); break;
    case 'inbox-seg': ui.inboxSeg = a.getAttribute('data-v'); lastPageKey = 'inbox-seg'; renderPage(); break;
    case 'checkin': checkIn(); break;
    case 'bg-always': N.bgAskAlways(); break;
    case 'send-chat': sendChat(); break;
    case 'clear-alerts': c.events = []; c.unread = 0; updateBadges(); renderPage(); save(); break;
    case 'perm': N.requestLocation(); break;
    case 'app-settings': N.appSettings(); break;
    case 'phone-sos': N.safety(); break;
    case 'clear-tiles': N.clearTiles(); toast(T('clearedMap')); setTimeout(renderPage, 600); break;
    case 'tile-save': { var u = ($('tile-url').value || '').trim(); if (!/^https:\/\/.+\{z\}.*\{x\}.*\{y\}/.test(u)) { toast(T('tileBad')); break; } S.tileUrl = u; S.mapStyle = 'custom'; resetTiles(); save(); toast(T('saved')); map.dirty = true; break; }
    case 'tile-reset': S.tileUrl = DEFAULT_TILE; S.mapStyle = 'bright'; resetTiles(); save(); renderPage(); map.dirty = true; break;
    case 'spot-view': case 'spot-place': case 'spot-go': case 'spot-google': case 'spot-review': spotAction(act, a.getAttribute('data-val')); break;
    case 'set-style': {
      var sv = a.getAttribute('data-val'); closeModal();
      if (sv === 'satellite' && !S.maptilerKey && map.engine !== 'kakao') { toast(T('needKey')); goTab('settings'); openPage('map'); break; }
      S.mapStyle = sv; save(); resetTiles(); applyKakaoType(); break;
    }
    case 'upd-check': upd.check(true); toast(T('updChecking')); break;
    case 'upd-install': upd.install(); break;
    case 'upd-save': { S.updateUrl = ($('upd-url').value || '').trim(); save(); toast(T('saved')); upd.check(true); break; }
    case 'kk-save': { S.kakaoKey = ($('kk-key').value || '').trim(); save(); kk.failedAt = 0; toast(T('saved')); if (!kk.ready) checkEngine(); else toast(T('kakaoRestart')); renderPage(); break; }
    case 'mt-save': { S.maptilerKey = ($('mt-key').value || '').trim(); if (S.maptilerKey) S.mapStyle = 'satellite'; save(); resetTiles(); toast(T('saved')); renderPage(); break; }
    case 'set-opt': {
      var key = a.getAttribute('data-key'), val = a.getAttribute('data-val');
      if (key === 'retention' || key === 'speedLimit') val = Number(val);
      S[key] = val; save();
      if (key === 'lang') { resolveLang(); applyStatic(); renderAll(); resetTiles(); break; }
      if (key === 'theme') applyTheme();
      if (key === 'mapStyle') { if (val === 'satellite' && !S.maptilerKey) { S.mapStyle = 'liberty'; toast(T('needKey')); } resetTiles(); }
      if (key === 'retention') prune(now());
      renderPage(); if (key === 'units') renderSheet();
      break;
    }
    case 'reset': if (confirm(T('resetConfirm'))) { localStorage.removeItem(KEY); location.reload(); } break;
    case 'use-fallback': if (!S.seeded) { var f = fallbackSpot(); seed(f.lat, f.lon, true); map.lat = f.lat; map.lon = f.lon; renderAll(); fitAll(); } break;
  }
});
document.addEventListener('change', function (e) {
  var t = e.target;
  if (t.type === 'checkbox') N.haptic(t.checked ? 'alertOn' : 'alertOff');
  if (t.getAttribute('data-set')) {
    var k = t.getAttribute('data-set'); S[k] = t.checked;
    if (k === 'driveDetect' && !t.checked && S.myTrip) endMyTrip(now());
    if (k === 'nativeMap') checkEngine();
    if (k === 'sharing' || k === 'bgTrack') { syncBg(); var cpg = currentPage(); if (cpg && cpg.name === 'loc') renderPage(); }
    syncMe(now()); save(); updateChips(); renderSheet(); map.dirty = true;
  }
  if (t.getAttribute('data-notif')) { S.notif[t.getAttribute('data-notif')] = t.checked; save(); if (t.getAttribute('data-notif') === 'speed') renderPage(); }
});
document.addEventListener('input', function (e) {
  if (e.target.id === 'pl-rad' && draft) { draft.radius = Math.round(sliderToRad(Number(e.target.value)) * 10) / 10; $('pl-rad-label').textContent = fmtDist(draft.radius); map.dirty = true; }
  if (e.target.id === 'pl-name' && draft) { draft.name = e.target.value; map.dirty = true; }
});
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'chat-text') sendChat();
  if (e.target.id === 'tm-text') { var b = document.querySelector('.modal-card .btn.primary'); if (b) b.click(); }
});
$('circle-pill').addEventListener('click', function () { if ($('circle-menu').classList.contains('hidden')) openCircleMenu(); else closeCircleMenu(); });
$('btn-checkin').addEventListener('click', checkIn);
$('gps-chip').addEventListener('click', function () { N.requestLocation(); });
$('fab-locate').addEventListener('click', function () {
  var o = S.gps || S.origin; if (!o) { N.requestLocation(); return; }
  var s = toScreen(o.lat, o.lon), cy = (map.H - sheet.h) / 2;
  if (Math.hypot(s[0] - map.W / 2, s[1] - map.H / 2) < 30 || Math.hypot(s[0] - map.W / 2, s[1] - cy) < 30) { fitAll(); return; }   // already on me: show everyone
  map.lat = o.lat; map.lon = o.lon; map.zoom = Math.max(map.zoom, 15); map.follow = null; map.dirty = true;
});
$('fab-layers').addEventListener('click', openLayers);
$('fab-3d').addEventListener('click', function () { set3d(!map.is3d); });
$('fab-compass').addEventListener('click', function () { if (map.gl) map.gl.easeTo({ bearing: 0, duration: reduced ? 0 : 500 }); });
$('modal').addEventListener('click', function (e) { if (e.target.id === 'modal') { closeModal(); if (!ui.sheet) animateSheetTo(1); } });

App.back = function () {
  if (ui.modal) { closeModal(); if (!ui.sheet) animateSheetTo(1); return true; }
  if (!$('circle-menu').classList.contains('hidden')) { closeCircleMenu(); return true; }
  if (ui.adding) { stopAddPlace(); animateSheetTo(1); return true; }
  if (ui.pages.length) { closePage(); return true; }
  if (ui.tab !== 'location') { goTab('location'); return true; }
  if (ui.selected) { ui.selected = null; map.follow = null; renderSheet(); map.dirty = true; return true; }
  return false;
};

// ------------------------------------------------------------------ render all
function applyStatic() {
  document.querySelectorAll('[data-t]').forEach(function (el) { el.textContent = T(el.getAttribute('data-t')); });
  document.querySelectorAll('[data-icon]').forEach(function (el) { el.innerHTML = icon(el.getAttribute('data-icon')); });
  $('fab-locate').innerHTML = icon('locate'); $('fab-locate').setAttribute('aria-label', T('locate'));
  $('fab-layers').innerHTML = icon('layers'); $('fab-layers').setAttribute('aria-label', T('mapStyle'));
  $('fab-compass').innerHTML = '<span class="needle"><i></i><b>' + esc(T('north')) + '</b></span>'; $('fab-compass').setAttribute('aria-label', T('compass'));
  $('btn-checkin').innerHTML = icon('check', 'sm') + esc(T('checkin'));
  document.querySelector('#sheet-tabs [data-st="people"]').textContent = T('people');
  document.querySelector('#sheet-tabs [data-st="places"]').textContent = T('places');
  document.querySelector('#circle-pill .caret').innerHTML = icon('down');
  document.title = T('appName');
}
function refreshUi() {
  updateBadges();
  var ae = document.activeElement, typing = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT');
  if (!typing && ui.tab === 'location' && !ui.pages.length && !ui.modal) renderSheet();
  liveRefreshPage(); updateChips();
}
// ------------------------------------------------------------------ updates from the home server
/** The home server keeps the newest APK in Home Assistant's www folder; the app checks it (every 30 min at most,
 *  on start and when reopened) and installs with Android's own installer. Works on the home network. */
var upd = { info: null, err: '', pct: -1, last: 0, ver: '', code: 0, pill: false };
(function () { if (!hasNative) return; var v = call(function () { return Android.appVersion(); }); if (v) { var p = String(v).split('|'); upd.ver = p[0]; upd.code = +p[1] || 0; } })();
upd.base = function () { var u = (S.updateUrl || '').trim(); if (u && !/\/$/.test(u)) u += '/'; return u; };
upd.check = function (force) {
  if (!hasNative || !upd.base()) return;
  if (!force && Date.now() - upd.last < 30 * 60000) return;
  upd.last = Date.now(); upd.err = '';
  call(function () { Android.checkUpdate(upd.base()); });
};
upd.install = function () {
  if (!hasNative) return;
  upd.pct = 0; upd.err = ''; updPill(); liveRefreshPage();
  call(function () { Android.installUpdate(upd.base()); });
};
function updPill() {
  var el = $('update-pill'), show = !!(upd.info && upd.info.newer);
  if (!el) return;
  el.classList.toggle('hidden', !show);
  if (!show) return;
  el.innerHTML = icon('download', 'sm') + '<span>' + esc(upd.pct >= 0 ? T('updDownloading', { p: upd.pct }) : T('updAvailable', { v: upd.info.versionName || '' })) + '</span>';
}
App.onUpdateInfo = function (j, why) {
  if (!j) { upd.err = why || 'offline'; liveRefreshPage(); return; }
  upd.info = j; upd.err = ''; updPill(); liveRefreshPage();
};
App.onUpdateProgress = function (p) { upd.pct = p; updPill(); liveRefreshPage(); };
App.onUpdateFail = function (why) {
  upd.pct = -1; updPill();
  upd.err = why;
  if (why !== 'latest' && why !== 'cancelled') N.haptic('error');
  toast(why === 'permission' ? T('updPermission') : why === 'latest' ? T('updLatest') : why === 'cancelled' ? T('updCancelled') : T('updFailed'));
  liveRefreshPage();
};
function updCardHtml() {
  var h = '<div class="section-title">' + esc(T('updTitle')) + '</div><div class="card">';
  h += '<div style="font-weight:700">' + esc(T('updInstalled', { v: upd.ver || VERSION })) + '</div>';
  var st = upd.pct >= 0 ? T('updDownloading', { p: upd.pct }) : upd.info && upd.info.newer ? T('updAvailable', { v: upd.info.versionName || '' }) : upd.info ? T('updLatest') : upd.err ? T('updNoServer') : T('updChecking');
  h += '<div class="muted" style="margin-top:4px">' + esc(st) + '</div>';
  if (upd.pct >= 0) h += '<div style="height:6px;border-radius:3px;background:var(--face);margin:10px 0"><div style="height:6px;border-radius:3px;background:var(--accent);width:' + upd.pct + '%"></div></div>';
  h += '<div class="btn-row" style="margin-top:10px">' + (upd.info && upd.info.newer && upd.pct < 0 ? '<button class="btn primary" data-act="upd-install">' + esc(T('updInstall')) + '</button>' : '') +
    '<button class="btn" data-act="upd-check">' + esc(T('updCheck')) + '</button></div>';
  h += '<div class="field"><input type="text" id="upd-url" value="' + esc(S.updateUrl || '') + '" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="http://…/local/circling/"></div>' +
    '<div class="btn-row" style="margin-top:8px"><button class="btn" data-act="upd-save">' + esc(T('save')) + '</button></div></div>';
  return h;
}

function renderAll() { renderSheet(); renderPage(); refreshUi(); map.dirty = true; }

// ------------------------------------------------------------------ start
S = load() || defaults();
var d0 = defaults(); Object.keys(d0).forEach(function (k) { if (S[k] === undefined) S[k] = d0[k]; });
Object.keys(d0.notif).forEach(function (k) { if (S.notif[k] === undefined) S.notif[k] = d0.notif[k]; });
S.gps = null; S.myTrip = null;
resolveLang(); applyTheme(); applyStatic();
try { window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function (e) { if (!hasNative) { sys.dark = e.matches; applyTheme(); } }); } catch (e) { }
$('photo-input').addEventListener('change', function (e) { pickPhoto(e.target.files && e.target.files[0]); });
if (!hasNative) { online = navigator.onLine !== false; window.addEventListener('online', function () { App.onNetwork(true); }); window.addEventListener('offline', function () { App.onNetwork(false); }); }
if (S.seeded && S.origin) { map.lat = S.origin.lat; map.lon = S.origin.lon; map.zoom = 13.5; }
else { var fs = fallbackSpot(); map.lat = fs.lat; map.lon = fs.lon; }
window.addEventListener('resize', function () { resize(); setSheetH(sheetStops()[ui.sheet]); sheetSettled(); });
document.addEventListener('visibilitychange', function () { if (document.hidden) save(); else tick(); });
if (S.seeded) S.circles.forEach(function (c) { var mm = me(c); if (mm && mm.history) despike(mm.history); });
if (S.seeded && !S.regated) { S.regated = true; S.circles.forEach(function (c) { var mm = me(c); if (mm && mm.history) regate(mm.history); }); save(); }
if (S.seeded) importBg();
if (S.seeded && !S.tripsFixed) { S.tripsFixed = true; S.circles.forEach(function (c) { c.members.forEach(repairTrips); }); staleTrip(now()); save(); }
if (S.bgTrack == null) S.bgTrack = true;
syncBg();
resize(); setSheetH(sheetStops()[ui.sheet]); sheetSettled(); initMap(); renderAll();
requestAnimationFrame(loop);
setTimeout(function () { upd.check(true); }, 4000);
$('update-pill').addEventListener('click', function () { if (upd.pct < 0) upd.install(); });
if (!hasNative) {
  browserGeo();
  if (navigator.getBattery) navigator.getBattery().then(function (b) {
    function upd() { App.onBattery(b.level * 100, b.charging); }
    upd(); b.addEventListener('levelchange', upd); b.addEventListener('chargingchange', upd);
  }).catch(function () { });
}
setTimeout(function () {
  if (!S.seeded) { var f = fallbackSpot(); seed(f.lat, f.lon, true); map.lat = f.lat; map.lon = f.lon; renderAll(); }
  if (!gotFix) setTimeout(fitAll, 50);
}, hasNative ? 8000 : 1500);
if (S.seeded) setTimeout(fitAll, 60);
setInterval(tick, 1000);
setInterval(save, 5000);

// preview hooks for checking screens in a desktop browser: index.html#demo, #tab=trips, #page=notif
if (!hasNative) setTimeout(function () {
  var hsh = location.hash || '';
  if (/demo/.test(hsh) && S.seeded) {
    var c = circle(), m = me(c), t = now(), o = S.origin;
    if (!c.places.length) { c.places.push(newPlace(LANG === 'ko' ? '우리 집' : 'Home', 'home', o.lat, o.lon, R.DEFAULT_PLACE_RADIUS)); c.places.push(newPlace(LANG === 'ko' ? '회사' : 'Work', 'work', o.lat + 0.02, o.lon + 0.03, 250)); }
    if (!m.trips.length) {
      var path = []; for (var i = 0; i <= 30; i++) path.push([o.lat + 0.02 * i / 30 + Math.sin(i / 4) * 0.002, o.lon + 0.03 * i / 30]);
      m.trips.push({ start: t - 3 * 3600, end: t - 3 * 3600 + 1500, from: c.places[0].name, to: c.places[1].name, dist: 12400, top: 72, path: path });
      m.trips.push({ start: t - 27 * 3600, end: t - 27 * 3600 + 840, from: c.places[1].name, to: c.places[0].name, dist: 5100, top: 55, path: path.slice().reverse() });
    }
    if (!c.events.length) { pushEvent(c, 'arrive', m.id, T('evArrive', { who: who(m), p: c.places[0].name }), true); pushEvent(c, 'checkin', m.id, T('evCheckin', { who: who(m), p: c.places[1].name }), true); }
    save(); renderAll();
  }
  var mt = hsh.match(/tab=(\w+)/), mp = hsh.match(/page=(\w+)/);
  if (mt) goTab(mt[1]);
  if (mp) openPage(mp[1]);
}, 1700);
window.__circling = { S: function () { return S; }, ui: ui, map: map };
})();
