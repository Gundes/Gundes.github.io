'use strict';
const $ = q => document.querySelector(q);
const eur = n => new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' }).format(Number.isFinite(+n) ? +n : 0);
const num = x => Number(String(x ?? 0).replace(',', '.')) || 0;
const escapeHtml = x => String(x ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

// URL da Aplicação Web (Web App) do Google Apps Script ligado ao teu Google Sheets.
const FEEDBACK_ENDPOINT = 'https://script.google.com/macros/s/AKfycbztO71UD4M4ZaJQVVjgeghpePB4st7YhgPQFNW8xILJR9X2Yb8kC_CZZGgXMDvpKKBHMA/exec';

const APP_VERSION = '11.4.0';

const SHIFT_OPTIONS = [
  { value: '0', label: 'Turno Normal' },
  { value: '1', label: '1° Turno' },
  { value: '2', label: '2° Turno' },
  { value: '3', label: '3° Turno' },
  { value: '4', label: '4° Turno' },
  { value: '5', label: '5° Turno' }
];
const VALID_SHIFTS = [0, 1, 2, 3, 4, 5];
const shiftLabel = v => (+v === 0 ? 'Turno Normal' : `${+v}° Turno`);
const shiftDivisor = v => (+v <= 2 ? 40 : (+v === 3 || +v === 4) ? 37.5 : 33);
const MEAL_ALLOWANCE_PER_DAY = 8.5;
const MEAL_EXEMPT_PER_DAY = 6.15;
const MEAL_TAXABLE_PER_DAY = Math.round((MEAL_ALLOWANCE_PER_DAY - MEAL_EXEMPT_PER_DAY) * 100) / 100; // 2,35 €
const MEAL_DAY_OPTIONS = [
  { value: '1', label: '1 dia' },
  { value: '2', label: '2 dias' },
  { value: '3', label: '3 dias' },
  { value: '4', label: '4 dias' },
  { value: 'all', label: 'Todos os dias' }
];

const DEFAULT_RULES = { schedules: [], tax: [[[0, 0, 0, 0, 0, 0, 0, 0]], [[0, 0, 0, 0, 0, 0, 0, 0]]], holidays: {} };

let state;
try { state = JSON.parse(localStorage.getItem('meusalario_v1') || '{}'); } catch { state = {}; }
if (!state || typeof state !== 'object') state = {};

state.settings = {
  base: '1000',
  seniority: '0',
  shift: '1',
  mealAllowance: 'false',
  mealAllowanceDays: 'all',
  marital: '0',
  depend: '0',
  youth: 'false',
  youthYear: '1',
  snowEffect: 'true',
  ...(state.settings && typeof state.settings === 'object' ? state.settings : {})
};
if (!VALID_SHIFTS.includes(+state.settings.shift)) {
  state.settings.shift = '1';
}
if (!['1', '2', '3', '4', 'all'].includes(String(state.settings.mealAllowanceDays))) {
  state.settings.mealAllowanceDays = 'all';
}
if (!['true', 'false'].includes(String(state.settings.snowEffect))) {
  state.settings.snowEffect = 'true';
}
state.days = (state.days && typeof state.days === 'object') ? state.days : {};
state.suggestions = (state.suggestions && typeof state.suggestions === 'object') ? state.suggestions : {};
if (!state.settings.interfaceTheme) state.settings.interfaceTheme = state.settings.darkMode === 'true' ? 'dark' : 'modern';
state.bankUsage = Array.isArray(state.bankUsage) ? state.bankUsage : [];
state.bankManual = Array.isArray(state.bankManual) ? state.bankManual : [];
state.vacationAllowance = (state.vacationAllowance && typeof state.vacationAllowance === 'object') ? state.vacationAllowance : {};
state.appFeedback = Array.isArray(state.appFeedback) ? state.appFeedback : [];

let calendarAnnual = false, multiSelect = false, selectedDays = new Set();
let prevExtraOpen = false;
let compareShiftA = state.settings.shift;
let compareShiftB = state.settings.shift === '3' ? '1' : '3';
let compareDetailsOpen = false;
let aiChatOpen = false;
let santaIntroPlayed = false;
let copyToastTimer = null;
const AI_SESSION_KEY = 'meusalario_ai_chat_v1';
const INITIAL_AI_FOLLOW_UPS = ['Resumo do mês', 'Rendimento anual', 'Julho vs agosto', 'Feriados do mês'];
const INITIAL_AI_MESSAGES = [
  {
    role: 'bot',
    text: 'Olá! Sou o assistente do Meu Salário. Pergunta por qualquer mês, rendimento anual, compara dois períodos ou simula metas.'
  }
];
let aiFollowUps = [...INITIAL_AI_FOLLOW_UPS];
let aiMessages = INITIAL_AI_MESSAGES.map(m => ({ ...m }));

function loadAiSession() {
  try {
    const raw = sessionStorage.getItem(AI_SESSION_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.messages) && parsed.messages.length) {
      aiMessages = parsed.messages.filter(m => m && (m.role === 'user' || m.role === 'bot') && typeof m.text === 'string');
    }
    if (Array.isArray(parsed?.followUps) && parsed.followUps.length) {
      aiFollowUps = parsed.followUps.filter(x => typeof x === 'string').slice(0, 6);
    }
  } catch {}
}

function saveAiSession() {
  try {
    sessionStorage.setItem(AI_SESSION_KEY, JSON.stringify({
      messages: aiMessages.slice(-40),
      followUps: aiFollowUps.slice(0, 6)
    }));
  } catch {}
}

loadAiSession();

function resetAiChat() {
  aiFollowUps = [...INITIAL_AI_FOLLOW_UPS];
  aiMessages = INITIAL_AI_MESSAGES.map(m => ({ ...m }));
  try { sessionStorage.removeItem(AI_SESSION_KEY); } catch {}
  renderAiAssistant();
}

if (state.settings.senior !== undefined && state.settings.seniority === '0') {
  state.settings.seniority = String(num(state.settings.senior) / 42.81);
}

let rules = DEFAULT_RULES, tab = 'home', month = new Date(), annualMode = 'elapsed';
month.setDate(1);

const save = () => {
  try { localStorage.setItem('meusalario_v1', JSON.stringify(state)); } catch {}
};

// Passagem única do Pai Natal no trenó animado (SVG) apenas a meio do ecrã (2x) ao entrar na aplicação.
function playHeaderSantaIntro() {
  if (santaIntroPlayed) return;
  santaIntroPlayed = true;

  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion) return;

  if (!document.getElementById('ms-santa-style')) {
    const st = document.createElement('style');
    st.id = 'ms-santa-style';
    st.textContent = `
      @keyframes msSantaMidScreenFly {
        0% {
          transform: translate3d(-240px, 10px, 0) scale(2);
          opacity: 0;
        }
        10% {
          opacity: 1;
        }
        25% {
          transform: translate3d(calc(25vw - 50px), -8px, 0) scale(2);
        }
        50% {
          transform: translate3d(calc(50vw - 78px), 9px, 0) scale(2);
          opacity: 1;
        }
        75% {
          transform: translate3d(calc(75vw - 105px), -8px, 0) scale(2);
        }
        90% {
          opacity: 1;
        }
        100% {
          transform: translate3d(calc(100vw + 90px), 6px, 0) scale(2);
          opacity: 0;
        }
      }
      @keyframes msReindeerLegA {
        0%, 100% { transform: rotate(-18deg); }
        50% { transform: rotate(22deg); }
      }
      @keyframes msReindeerLegB {
        0%, 100% { transform: rotate(20deg); }
        50% { transform: rotate(-18deg); }
      }
      @keyframes msSleighBob {
        0%, 100% { transform: translateY(0px) rotate(-1deg); }
        50% { transform: translateY(-2.5px) rotate(1.2deg); }
      }
      @keyframes msSparkleTwinkle {
        0%, 100% { opacity: 0.25; transform: scale(0.75); }
        50% { opacity: 1; transform: scale(1.25); }
      }
      .ms-reindeer-leg-a {
        transform-box: fill-box;
        transform-origin: top center;
        animation: msReindeerLegA 0.34s ease-in-out infinite;
      }
      .ms-reindeer-leg-b {
        transform-box: fill-box;
        transform-origin: top center;
        animation: msReindeerLegB 0.34s ease-in-out infinite;
      }
      .ms-sleigh-bob {
        transform-box: fill-box;
        transform-origin: center;
        animation: msSleighBob 0.7s ease-in-out infinite;
      }
      .ms-sparkle {
        transform-box: fill-box;
        transform-origin: center;
        animation: msSparkleTwinkle 0.65s ease-in-out infinite;
      }
    `;
    document.head.appendChild(st);
  }

  const midSleigh = document.createElement('div');
  midSleigh.setAttribute('aria-hidden', 'true');
  midSleigh.style.cssText = `
    position:fixed;
    top:50%;
    left:0;
    margin-top:-20px;
    width:156px;
    height:40px;
    pointer-events:none;
    user-select:none;
    z-index:995;
    filter:drop-shadow(0 6px 14px rgba(0,0,0,.35));
    animation:msSantaMidScreenFly 4.2s cubic-bezier(.22,.61,.36,1) 1 forwards;
  `;

  midSleigh.innerHTML = `
    <svg viewBox="0 0 160 44" width="156" height="40" fill="none" xmlns="http://www.w3.org/2000/svg">
      <!-- Estrelinhas de rasto -->
      <circle class="ms-sparkle" cx="10" cy="14" r="2" fill="#ffe066"/>
      <circle class="ms-sparkle" cx="22" cy="27" r="1.6" fill="#ffffff" style="animation-delay:.2s"/>
      <circle class="ms-sparkle" cx="33" cy="11" r="1.8" fill="#ffd43b" style="animation-delay:.4s"/>

      <g class="ms-sleigh-bob">
        <!-- Trenó -->
        <path d="M40 33H88C93.5 33 97 29.5 98 25" stroke="#ffd43b" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M50 33V29M82 33V29" stroke="#ffd43b" stroke-width="2" stroke-linecap="round"/>
        <path d="M43 19H87C87 25.5 82 29.5 75 29.5H52C46.5 29.5 43 25.2 43 19Z" fill="#d92638"/>
        <path d="M43 19C41.5 16.5 41.5 14 43 12.5" stroke="#ffd43b" stroke-width="2.2" stroke-linecap="round"/>

        <!-- Saco de presentes -->
        <path d="M51 19C49.5 14.5 52.5 11 57 11C61.5 11 64.5 14.5 63 19H51Z" fill="#c89b3c"/>

        <!-- Pai Natal -->
        <circle cx="71" cy="12" r="4.6" fill="#ffd8b8"/>
        <path d="M67.2 13.2C67.2 16.4 69 18.2 71 18.2C73 18.2 74.8 16.4 74.8 13.2H67.2Z" fill="#ffffff"/>
        <path d="M66.2 10.5C67.5 6.3 73.8 5.8 77.2 9.5L74.5 10.6C72.2 8.7 69.2 8.9 66.2 10.5Z" fill="#d92638"/>
        <circle cx="77.8" cy="9.8" r="2" fill="#ffffff"/>
        <path d="M65.5 19.5H76.5L75.2 25.5H66.8L65.5 19.5Z" fill="#d92638"/>
        <path d="M74.5 20.5L82 17.5" stroke="#d92638" stroke-width="2.6" stroke-linecap="round"/>
        <circle cx="82.6" cy="17.2" r="1.8" fill="#ffffff"/>

        <!-- Corda até à rena -->
        <path d="M83 17.2L115 16.5" stroke="#ffe8a3" stroke-width="1.3" stroke-dasharray="2.5 1.5"/>

        <!-- Rena -->
        <g class="ms-reindeer-leg-b">
          <path d="M119 24L116 33" stroke="#7c4724" stroke-width="2.3" stroke-linecap="round"/>
          <path d="M129 24L132 33" stroke="#7c4724" stroke-width="2.3" stroke-linecap="round"/>
        </g>
        <g class="ms-reindeer-leg-a">
          <path d="M121 24L123 33" stroke="#9a5b32" stroke-width="2.4" stroke-linecap="round"/>
          <path d="M131 24L129 33" stroke="#9a5b32" stroke-width="2.4" stroke-linecap="round"/>
        </g>
        <ellipse cx="125" cy="20.5" rx="8.5" ry="4.6" fill="#9a5b32"/>
        <path d="M116.8 19.2L113.5 17.5" stroke="#9a5b32" stroke-width="2.4" stroke-linecap="round"/>
        <circle cx="134.5" cy="15.5" r="4.2" fill="#9a5b32"/>
        <!-- Nariz vermelho da rena -->
        <circle cx="138.8" cy="15.8" r="1.7" fill="#ff3b30"/>
        <!-- Chifres -->
        <path d="M133.5 11.8L131.5 7.5M132.4 9.5L130 9.2M135.5 11.8L137.5 7.2M136.4 9.4L139 9" stroke="#f3d59b" stroke-width="1.5" stroke-linecap="round"/>
      </g>
    </svg>
  `;

  const cleanupMid = () => {
    midSleigh.remove();
  };

  midSleigh.addEventListener('animationend', cleanupMid, { once: true });
  setTimeout(cleanupMid, 4600);
  document.body.appendChild(midSleigh);
}

// Efeito de neve leve sobre o ecrã, sem bloquear interações.
let snowTimer = null;

function stopSnow() {
  if (snowTimer) {
    clearInterval(snowTimer);
    snowTimer = null;
  }
  const layer = document.getElementById('ms-snow-layer');
  if (layer) layer.remove();
}

function spawnFlake(layer) {
  const flake = document.createElement('span');
  const size = 4 + Math.random() * 6;
  const startLeft = Math.random() * 100;
  const drift = (Math.random() - 0.5) * 90;
  const duration = 6.5 + Math.random() * 6.5;
  const opacity = 0.45 + Math.random() * 0.45;

  flake.textContent = '❄';
  flake.style.cssText = `
    position:absolute;
    top:-24px;
    left:${startLeft.toFixed(2)}%;
    font-size:${size.toFixed(1)}px;
    line-height:1;
    color:#ffffff;
    opacity:${opacity.toFixed(2)};
    text-shadow:0 1px 4px rgba(15,35,65,.35);
    pointer-events:none;
    user-select:none;
    will-change:transform,opacity;
    animation:msSnowFall ${duration.toFixed(2)}s linear forwards;
    --ms-drift:${drift.toFixed(1)}px;
  `;

  flake.addEventListener('animationend', () => flake.remove(), { once: true });
  layer.appendChild(flake);
}

function syncSnowEffect() {
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const enabled = state.settings.snowEffect === 'true' && !reducedMotion;
  if (!enabled) {
    stopSnow();
    return;
  }

  let styleEl = document.getElementById('ms-snow-style');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'ms-snow-style';
    styleEl.textContent = `
      @keyframes msSnowFall {
        0% {
          transform: translate3d(0, 0, 0) rotate(0deg);
        }
        50% {
          transform: translate3d(calc(var(--ms-drift, 20px) * 0.6), 50vh, 0) rotate(180deg);
        }
        100% {
          transform: translate3d(var(--ms-drift, 20px), 105vh, 0) rotate(360deg);
        }
      }
    `;
    document.head.appendChild(styleEl);
  }

  let layer = document.getElementById('ms-snow-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'ms-snow-layer';
    layer.setAttribute('aria-hidden', 'true');
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:990;overflow:hidden';
    document.body.appendChild(layer);
    for (let i = 0; i < 14; i++) {
      setTimeout(() => {
        if (document.getElementById('ms-snow-layer')) spawnFlake(layer);
      }, i * 260);
    }
  }

  if (!snowTimer) {
    snowTimer = setInterval(() => {
      const currentLayer = document.getElementById('ms-snow-layer');
      if (!currentLayer || currentLayer.childElementCount > 45) return;
      spawnFlake(currentLayer);
    }, 550);
  }
}

const key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const mk = (y, m) => `${y}-${String(m).padStart(2, '0')}`;
const weekday = d => (d.getDay() + 6) % 7 + 1;

function rest(d) {
  const s = +state.settings.shift, w = weekday(d);
  if (s === 0 || s === 3) return w === 6 || w === 7; // Turno Normal e 3° Turno: folga sábado e domingo
  return s === 5 ? (w === 2 || w === 3) : s === 4 ? (w === 4 || w === 5) : (w === 6 || w === 7);
}

// Calendário específico da fábrica: a Segunda-feira de Páscoa substitui a Sexta-feira Santa.
function easterSunday(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k + 7) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const monthIdx = Math.floor((h + l - 7 * m + 114) / 31) - 1, day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, monthIdx, day);
}

function factoryHolidays(source) {
  const holidays = { ...(source || {}) };
  const years = new Set(Object.keys(holidays).map(k => Number(k.slice(0, 4))).filter(Number.isInteger));
  for (let y = 2024; y <= 2040; y++) years.add(y);
  for (const year of years) {
    if (year < 1900 || year > 2100) continue;
    const easter = easterSunday(year), friday = new Date(easter), monday = new Date(easter);
    friday.setDate(easter.getDate() - 2);
    monday.setDate(easter.getDate() + 1);
    delete holidays[key(friday)];
    holidays[key(monday)] = 'Segunda-feira de Páscoa';
  }
  return holidays;
}

function schedule(d) {
  const s = +state.settings.shift, w = weekday(d);
  if (s === 0) {
    if (w >= 1 && w <= 5) {
      return { shift: 0, weekday: w, start: 8, end: 17.5, breakHours: 1.5, night: 0 };
    }
    return null;
  }
  if (s === 3) {
    if (w >= 1 && w <= 4) {
      return { shift: 3, weekday: w, start: 23, end: 30, breakHours: 0, night: 7 };
    }
    if (w === 5) {
      return { shift: 3, weekday: w, start: 23, end: 32.5, breakHours: 0, night: 8 };
    }
    return null;
  }
  return Array.isArray(rules?.schedules) ? rules.schedules.find(x => x.shift === s && x.weekday === w) : null;
}

function shiftJourneyWindow(d) {
  const s = +state.settings.shift, w = weekday(d);
  if (rules?.holidays?.[key(d)]) return null;
  const sh = schedule(d);
  if (s === 5) {
    if (w === 4 || w === 5) return { start: 23, end: 30, breakHours: 0 };
    if (w === 6 || w === 7) return { start: 19.5, end: 30, breakHours: 0 };
    return null;
  }
  if (s === 4) {
    if (rest(d)) return null;
    if (sh && sh.end > sh.start) return { start: sh.start, end: sh.end, breakHours: sh.breakHours || 0 };
    if (w === 6 || w === 7) return { start: 19.5, end: 30, breakHours: 0 };
    if (w >= 1 && w <= 3) return { start: 23, end: 30, breakHours: 0 };
    return null;
  }
  if (s === 3) {
    if (rest(d)) return null;
    if (sh && sh.end > sh.start) return { start: sh.start, end: sh.end, breakHours: sh.breakHours || 0 };
    if (w >= 1 && w <= 4) return { start: 23, end: 30, breakHours: 0 };
    if (w === 5) return { start: 23, end: 32.5, breakHours: 0 };
    return null;
  }
  if (rest(d) || !sh || sh.end <= sh.start) return null;
  return { start: sh.start, end: sh.end, breakHours: sh.breakHours || 0 };
}

function absenceOverlapInWindow(entryOriginDate, entry, winStart, winEnd) {
  if (!entry || entry.status !== 'Falta' || rules?.holidays?.[key(entryOriginDate)]) return 0;
  if (entry.absenceScope === 'Horas') {
    let a = hval(entry.absenceStart), dur = num(entry.absenceDuration);
    if (!Number.isFinite(a) || dur <= 0) return 0;
    const sh0 = schedule(entryOriginDate);
    if (sh0 && sh0.start >= 19 && a < 12) a += 24;
    return Math.max(0, Math.min(winEnd, a + dur) - Math.max(winStart, a));
  }
  if (entry.absenceFullMode === 'Jornada de trabalho') {
    const jw = shiftJourneyWindow(entryOriginDate);
    if (!jw || jw.end <= jw.start) return 0;
    const overlap = Math.max(0, Math.min(winEnd, jw.end) - Math.max(winStart, jw.start));
    if (overlap <= 0) return 0;
    const totalLen = Math.max(0.25, jw.end - jw.start);
    const breakDed = (jw.breakHours || 0) * (overlap / totalLen);
    return Math.max(0, overlap - breakDed);
  }
  const sh = schedule(entryOriginDate);
  if (!sh || sh.end <= sh.start) return 0;
  const overlap = Math.max(0, Math.min(winEnd, sh.end) - Math.max(winStart, sh.start));
  if (overlap <= 0) return 0;
  let ded = 0;
  if (sh.end > 24 && sh.shift !== 3) {
    ded += Math.max(0, Math.min(Math.min(winEnd, sh.end), 24.5) - Math.max(Math.max(winStart, sh.start), 24));
  }
  if (sh.breakHours) {
    const daySpan = Math.max(0.25, Math.min(24, sh.end) - Math.max(0, sh.start));
    const inDayOverlap = Math.max(0, Math.min(Math.min(winEnd, 24), sh.end) - Math.max(Math.max(winStart, 0), sh.start));
    if (daySpan > 0 && inDayOverlap > 0) ded += (sh.breakHours * (inDayOverlap / daySpan));
  }
  return Math.max(0, overlap - ded);
}

const clock = h => `${String(Math.floor(h) % 24).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;

function hval(v) {
  if (!/^\d\d:\d\d$/.test(v || '')) return NaN;
  const [h, m] = v.split(':').map(Number);
  return h < 24 && m < 60 ? h + m / 60 : NaN;
}

const night = t => {
  const h = ((t % 24) + 24) % 24;
  return h >= 22 || h < 7;
};

function nightSegments(start, duration, breakStart, breakEnd) {
  let n = 0;
  for (let t = 0; t < duration - 1e-8; t += 0.25) {
    const size = Math.min(0.25, duration - t), mid = t + size / 2;
    if (mid >= breakStart && mid < breakEnd) continue;
    if (night(start + mid)) n += size;
  }
  return n;
}

function dayEntries(k) {
  const old = state.days[k];
  if (!old) return [];
  if (Array.isArray(old)) return old;
  if (Array.isArray(old.entries)) return old.entries;
  return old.status && old.status !== 'Normal' ? [old] : [];
}

function baseEntry(k) {
  return dayEntries(k).find(e => ['Falta', 'Férias', 'FHD', 'Falta com retribuição'].includes(e.status)) || { status: 'Normal' };
}

function supplements(k) {
  return dayEntries(k).filter(e => e.status === 'Trabalho suplementar');
}

function paidAbsenceWindow(d, e) {
  const sh = schedule(d);
  if (!sh || rest(d) || e.status !== 'Falta com retribuição') return null;
  if (e.absenceScope !== 'Horas') return [sh.start, sh.end];
  let start = hval(e.absenceStart), duration = num(e.absenceDuration);
  if (!Number.isFinite(start) || duration <= 0) return null;
  if (start < sh.start && sh.start >= 19 && start < 12) start += 24;
  return [Math.max(sh.start, start), Math.min(sh.end, start + duration)];
}

function isJourneyAbsence(e){return e?.status==='Falta'&&e.absenceScope!=='Horas'&&e.absenceFullMode==='Jornada de trabalho';}
function jornadaHours(d){
 const w=weekday(d),shift=+state.settings.shift;
 if([0,1,2].includes(shift))return w<=5?8:0;
 if(shift===3)return w<=4?6.5:w===5?9:0;
 if(shift===4)return w<=3?6.5:w>=6?9:0;
 if(shift===5)return w===4||w===5?6.5:w>=6?10:0;
 return 0;
}
function absenceHoursOnDate(d) {
  const prev = new Date(d);
  prev.setDate(prev.getDate() - 1);
  const kCurr = key(d), kPrev = key(prev);
  const eCurr = baseEntry(kCurr), ePrev = baseEntry(kPrev);
  let total = 0;
  if (eCurr.status === 'Falta') {
    total += isJourneyAbsence(eCurr) ? (shiftJourneyWindow(d)?jornadaHours(d):0) : absenceOverlapInWindow(d,eCurr,0,24);
  }
  if (ePrev.status === 'Falta' && !isJourneyAbsence(ePrev)) {
    total += absenceOverlapInWindow(prev, ePrev, 24, 48);
  }
  return Math.round(total * 100) / 100;
}

function mealAllowanceOnDate(d, e) {
  if (state.settings.mealAllowance !== 'true') return { days: 0, pay: 0, exemptPay: 0, taxablePay: 0 };
  const k = key(d), sh = schedule(d);
  if (!sh || rest(d) || rules?.holidays?.[k]) return { days: 0, pay: 0, exemptPay: 0, taxablePay: 0 };
  if (e.status === 'Férias' || e.status === 'Falta') return { days: 0, pay: 0, exemptPay: 0, taxablePay: 0 };
  const scheduled = Math.max(0.25, sh.end - sh.start - (sh.breakHours || 0));
  let missed = 0;
  if (e.status === 'Falta com retribuição') {
    const win = paidAbsenceWindow(d, e);
    if (win) missed += Math.max(0, win[1] - win[0]);
  }
  if (e.status === 'FHD') {
    missed += fhdHours(d);
  }
  const fraction = Math.max(0, Math.min(1, (scheduled - missed) / scheduled));
  const pay = Math.round(fraction * MEAL_ALLOWANCE_PER_DAY * 100) / 100;
  const exemptPay = Math.round(fraction * MEAL_EXEMPT_PER_DAY * 100) / 100;
  const taxablePay = Math.round((pay - exemptPay) * 100) / 100;
  return { days: fraction, pay, exemptPay, taxablePay };
}

function fhdIntervals(d) {
  const sh = schedule(d), entries = dayEntries(key(d)).filter(x => x.status === 'FHD');
  if (!sh || !entries.length) return [];
  const intervals = [];
  for (const e of entries) {
    if (e.fhdStart && e.fhdEnd) {
      let a = hval(e.fhdStart), b = hval(e.fhdEnd);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      if (sh.start >= 19 && a < 12) a += 24;
      if (sh.start >= 19 && b < 12) b += 24;
      if (b <= a) b += 24;
      intervals.push([Math.max(sh.start, a), Math.min(sh.end, b)]);
    } else if (e.arrival) {
      let b = hval(e.arrival);
      if (Number.isFinite(b)) {
        if (sh.start >= 19 && b < 12) b += 24;
        intervals.push([sh.start, Math.min(sh.end, b)]);
      }
    }
  }
  return intervals.filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
}

function fhdHours(d) {
  const intervals = fhdIntervals(d);
  let total = 0, end = -Infinity;
  for (const [a, b] of intervals) {
    total += Math.max(0, b - Math.max(a, end));
    end = Math.max(end, b);
  }
  const sh = schedule(d);
  if (sh && sh.end > 24 && sh.shift !== 3) {
    const pauseStart = 24, pauseEnd = 24.5;
    let overlap = 0;
    for (const [a, b] of intervals) overlap += Math.max(0, Math.min(b, pauseEnd) - Math.max(a, pauseStart));
    total -= Math.min(0.5, overlap);
  }
  return Math.round(Math.max(0, total) * 100) / 100;
}

function fhdBalance() {
  return bankLedger().reduce((n, x) => n + x.hours, 0);
}

function applyDays(status, keys, details = {}) {
  const conflicts = keys.filter(k => dayEntries(k).length);
  if (conflicts.length) {
    return { ok: false, msg: 'Existem registos nos dias ' + conflicts.join(', ') + '. Edita-os individualmente ou limpa-os primeiro.' };
  }
  for (const k of keys) {
    const extraDetails = (status === 'Falta com retribuição' || status === 'Falta') ? details : {};
    const entry = status === 'Trabalho suplementar'
      ? {
          status: 'Trabalho suplementar',
          extraStart: details.extraStart || '23:00',
          duration: details.duration || '4',
          breakPunch: Boolean(details.breakPunch),
          payment: details.payment || 'Receber dinheiro'
        }
      : { status, ...extraDetails };
    state.days[k] = { entries: [entry] };
  }
  save();
  return { ok: true };
}

function regular(d, e, part="all") {
  const sh = schedule(d);
  if (!sh || rest(d)) return 0;
  const begin = sh.start;
  const jw = (e && e.status === 'Falta' && e.absenceFullMode === 'Jornada de trabalho') ? shiftJourneyWindow(d) : null;
  let n = 0;
  for (let t = begin; t < sh.end - 1e-8; t += 0.25) {
    const size = Math.min(0.25, sh.end - t), mid = t + size / 2, actual = new Date(d);
    if((part==="beforeMidnight"&&mid>=24)||(part==="afterMidnight"&&mid<24))continue;
    if (mid >= 24) actual.setDate(actual.getDate() + 1);
    const actualKey = key(actual), dayStatus = baseEntry(actualKey).status;
    const actualEntry=baseEntry(actualKey);
    // A falta por jornada pertence apenas à jornada iniciada no dia marcado.
    // Uma falta por dia civil atua somente nas horas desse dia civil.
    const civilMissing=actualEntry.status==='Falta'&&!isJourneyAbsence(actualEntry);
    if (rules?.holidays?.[actualKey] || civilMissing || !night(mid)) continue;
    if (jw && mid >= jw.start && mid < jw.end) continue;
    const paid = paidAbsenceWindow(d, e);
    if (paid && mid >= paid[0] && mid < paid[1]) continue;
    if (fhdIntervals(d).some(([a, b]) => mid >= a && mid < b)) continue;
    n += size;
  }
  if (sh.end > 24 && sh.shift !== 3) {
    const next = new Date(d);
    next.setDate(next.getDate() + 1);
    const pauseStart = Math.max(begin, 24), pauseEnd = Math.min(sh.end, 24.5);
    if (part !== 'beforeMidnight' && pauseEnd > pauseStart && !rules?.holidays?.[key(next)] && !(baseEntry(key(next)).status === 'Falta' && !isJourneyAbsence(baseEntry(key(next))))) {
      const paid = paidAbsenceWindow(d, e);
      let deducted = 0;
      for (let t = pauseStart; t < pauseEnd - 1e-8; t += 0.25) {
        const size = Math.min(0.25, pauseEnd - t), mid = t + size / 2;
        if (night(mid) && !(jw && mid >= jw.start && mid < jw.end) && !(paid && mid >= paid[0] && mid < paid[1]) && !fhdIntervals(d).some(([a, b]) => mid >= a && mid < b)) deducted += size;
      }
      n -= Math.min(n, deducted);
    }
  }
  return Math.max(0, Math.min(n, sh.night || 0));
}

function civilNightHours(d){
 const prev=new Date(d);prev.setDate(prev.getDate()-1);
 return Math.round((regular(d,baseEntry(key(d)),"beforeMidnight")+regular(prev,baseEntry(key(prev)),"afterMidnight"))*100)/100;
}
function supplement(d, e, rate) {
  if (e.status !== 'Trabalho suplementar') return { pay: 0, bank: 0, night: 0 };
  const start = hval(e.extraStart), duration = num(e.duration);
  if (!Number.isFinite(start) || duration <= 0 || duration > 24) return { pay: 0, bank: 0, night: 0 };
  const onRest = rest(d);
  let breakStart = Infinity, breakEnd = Infinity;
  if (onRest && e.breakPunch === true) {
    breakStart = +state.settings.shift >= 3 ? Math.max(0, duration - 0.5) : Math.max(0, (duration - 0.5) / 2);
    breakEnd = breakStart + 0.5;
  }
  let pay = 0, n = 0, worked = 0;
  for (let t = 0; t < duration - 1e-8; t += 0.25) {
    const size = Math.min(0.25, duration - t), mid = t + size / 2;
    if (mid >= breakStart && mid < breakEnd) continue;
    const elapsed = worked;
    const mult = onRest ? (+state.settings.shift >= 3 ? (elapsed < 1 ? 2.2 : 1.925) : 1.7) : (1.425 + (night(start + mid) ? 0.5 : 0));
    pay += size * mult * rate;
    worked += size;
    if (night(start + mid)) n += size;
  }
  return { pay: e.payment === 'Banco de horas' ? 0 : pay, bank: e.payment === 'Banco de horas' ? worked : 0, night: n };
}

function irsFor(gross) {
  const s=state.settings;
  const singleWithDependents=rules?.tax?.[0];
  const marriedSingleEarner=rules?.tax?.[1];
  if(!Array.isArray(singleWithDependents)||!Array.isArray(marriedSingleEarner))return 0;
  const marriedOne=+s.marital===1;
  const dependents=Math.max(0,Math.floor(num(s.depend)));
  // Fonte: Categoria A, Tabelas I, II e III, Continente 2026.
  // A tabela II usa os mesmos escalões da I; difere na dedução por dependente.
  const table=marriedOne?marriedSingleEarner:singleWithDependents;
  let row=table[0];
  for(const r of table)if(gross>=r[0])row=r;
  let rate=Number(row[2])||0;
  if(dependents>=3&&rate>0)rate=Math.max(0,rate-0.01);
  const deduction=row[3]===1?(Number(row[4])||0)*((Number(row[5])||0)-gross):(Number(row[5])||0);
  const perDependent=marriedOne?42.86:dependents>0&&+s.marital===0?34.29:21.43;
  return Math.round(Math.max(0,gross*rate-deduction-dependents*perDependent)*100)/100;
}

function effectiveTaxRateFor(gross) {
  if (!(gross > 0)) return 0;
  const raw = irsFor(gross);
  const adjusted = taxAfterYouth(raw, gross);
  return Math.max(0, Math.min(1, adjusted / gross));
}

function youthFactor() {
  if (state.settings.youth !== 'true') return 0;
  const year = +state.settings.youthYear;
  return year === 1 ? 1 : year <= 4 ? 0.75 : year <= 7 ? 0.5 : 0.25;
}

function taxAfterYouth(regularTax, gross) {
  if (state.settings.youth !== 'true') return regularTax;
  const fraction = youthFactor();
  const IAS2026 = 537.13, monthlyCap = 55 * IAS2026 / 14;
  return Math.max(0, regularTax * (1 - fraction * Math.min(1, monthlyCap / Math.max(1, gross))));
}

// Antigos salários base associados a meses de calendário (YYYY-MM).
state.previousSalaries = Array.isArray(state.previousSalaries) ? state.previousSalaries : [];

function normalizePreviousSalaries() {
  const seenMonths = new Set();
  const cleaned = [];
  for (const item of state.previousSalaries) {
    if (!item || typeof item !== 'object') continue;
    const baseVal = num(item.base);
    const shiftVal = VALID_SHIFTS.includes(+item.shift) ? +item.shift : 1;
    const senVal = Math.max(0, Math.min(4, Math.floor(num(item.seniority))));
    if (!(baseVal > 0)) continue;
    const rawMonths = Array.isArray(item.months) ? item.months : [];
    const validMonths = [];
    for (const ym of rawMonths) {
      if (typeof ym === 'string' && /^\d{4}-\d{2}$/.test(ym) && !seenMonths.has(ym)) {
        seenMonths.add(ym);
        validMonths.push(ym);
      }
    }
    validMonths.sort();
    if (validMonths.length) {
      const entry = {
        id: item.id || (String(Date.now()) + Math.random().toString(36).slice(2, 6)),
        base: String(baseVal),
        shift: String(shiftVal),
        seniority: String(senVal),
        months: validMonths
      };
      if (item.marital !== undefined && item.marital !== null && item.marital !== '') entry.marital = String(item.marital);
      if (item.depend !== undefined && item.depend !== null && item.depend !== '') entry.depend = String(item.depend);
      cleaned.push(entry);
    }
  }
  state.previousSalaries = cleaned;
}
normalizePreviousSalaries();

function currentSalaryProfile() {
  return {
    base: state.settings.base,
    shift: state.settings.shift,
    seniority: state.settings.seniority,
    marital: state.settings.marital,
    depend: state.settings.depend
  };
}

function previousSalaryForMonth(ym) {
  return state.previousSalaries.find(x => Array.isArray(x.months) && x.months.includes(ym)) || null;
}

function profileForCalendarMonth(ym) {
  const prev = previousSalaryForMonth(ym);
  if (prev) {
    return {
      base: prev.base,
      shift: prev.shift,
      seniority: prev.seniority,
      marital: prev.marital !== undefined ? prev.marital : state.settings.marital,
      depend: prev.depend !== undefined ? prev.depend : state.settings.depend
    };
  }
  return currentSalaryProfile();
}

function profileAt(day) {
  const d = typeof day === 'string' ? new Date(day + 'T12:00:00') : day;
  const ym = mk(d.getFullYear(), d.getMonth() + 1);
  return profileForCalendarMonth(ym);
}

function addPreviousSalary(base, shift, seniority, months, extraOpts = {}) {
  const baseVal = num(base), shiftVal = +shift, senVal = +seniority;
  if (!(baseVal > 0) || !VALID_SHIFTS.includes(shiftVal) || ![0, 1, 2, 3, 4].includes(senVal)) {
    return { ok: false, msg: 'Verifica o valor do salário base e as opções selecionadas.' };
  }
  const list = Array.isArray(months) ? [...new Set(months.filter(m => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m)))].sort() : [];
  if (!list.length) return { ok: false, msg: 'Seleciona pelo menos um mês de calendário.' };
  const conflicts = [];
  for (const ym of list) {
    if (previousSalaryForMonth(ym)) conflicts.push(ym);
  }
  if (conflicts.length) {
    return { ok: false, msg: `Já existe um registo de base antigo para o(s) mês(es): ${conflicts.join(', ')}. Não é permitido criar mais do que um registo por mês.` };
  }
  const rec = {
    id: String(Date.now()) + Math.random().toString(36).slice(2, 6),
    base: String(baseVal),
    shift: String(shiftVal),
    seniority: String(senVal),
    months: list
  };
  if (extraOpts.marital !== undefined && extraOpts.marital !== '') rec.marital = String(extraOpts.marital);
  if (extraOpts.depend !== undefined && extraOpts.depend !== '') rec.depend = String(extraOpts.depend);
  state.previousSalaries.push(rec);
  save();
  return { ok: true };
}

function monthOptionList() {
  const now = new Date();
  const opts = [];
  for (let offset = 0; offset >= -11; offset--) {
    const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const ym = mk(d.getFullYear(), d.getMonth() + 1);
    const label = d.toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });
    const usedBy = previousSalaryForMonth(ym);
    opts.push({ ym, label, used: Boolean(usedBy) });
  }
  return opts;
}

function baseMonth(y, m, forcedShift = null) {
  const original = state.settings;
  try {
    const calMonthKey = `${y}-${String(m).padStart(2, '0')}`;
    const monthly = {
      ...profileForCalendarMonth(calMonthKey),
      ...(forcedShift !== null && VALID_SHIFTS.includes(+forcedShift) ? { shift: String(+forcedShift) } : {})
    };
    state.settings = { ...original, ...monthly };
    const base = num(monthly.base), seniority = num(monthly.seniority) * 42.81;
    let regularHours = 0, nightPay = 0, extra = 0, extraDays = 0, extraNight = 0, bank = 0, absence = 0, absenceHours = 0, scheduledHours = 0, shiftDed = 0, allWorkDays = 0, allWorkPay = 0, allMealExempt = 0, allMealTaxable = 0;
    const prevMonthDate = new Date(y, m - 2, 1);
    let prevHalfNightHours = 0, prevHalfNightPay = 0, currHalfNightHours = 0, currHalfNightPay = 0;
    const d = new Date(y, m - 2, 16), end = new Date(y, m - 1, 15);
    const monthlyShiftPay = +monthly.shift === 0 ? 0 : (base + seniority) * 0.1;
    const premium = +monthly.shift === 4 ? 125 : 0;

    for (; d <= end; d.setDate(d.getDate() + 1)) {
      const p = {
        ...profileAt(d),
        ...(forcedShift !== null && VALID_SHIFTS.includes(+forcedShift) ? { shift: String(+forcedShift) } : {})
      };
      state.settings = { ...original, ...p };
      const div = shiftDivisor(p.shift);
      const rate = (num(p.base) + num(p.seniority) * 42.81) * 12 / (div * 52);
      const k = key(d), e = baseEntry(k), sh = schedule(d), nh = regular(d, e);
      const dayNightPay = nh * rate * 0.5;
      regularHours += nh;
      nightPay += dayNightPay;
      if (d.getFullYear() === prevMonthDate.getFullYear() && d.getMonth() === prevMonthDate.getMonth()) {
        prevHalfNightHours += nh;
        prevHalfNightPay += dayNightPay;
      } else {
        currHalfNightHours += nh;
        currHalfNightPay += dayNightPay;
      }
      const meal = mealAllowanceOnDate(d, e);
      allWorkDays += meal.days;
      allWorkPay += meal.pay;
      allMealExempt += meal.exemptPay;
      allMealTaxable += meal.taxablePay;
      const prev = new Date(d);
      prev.setDate(prev.getDate() - 1);
      const prior = schedule(prev);
      const todayScheduled = sh ? Math.max(0, Math.min(24, sh.end) - Math.max(0, sh.start) - (sh.breakHours || 0)) : 0;
      const yesterdayAfterMidnight = prior ? Math.max(0, Math.min(48, prior.end) - Math.max(24, prior.start)) : 0;
      const breakHours = prior && prior.end > 24 && prior.shift !== 3 ? Math.min(0.5, yesterdayAfterMidnight) : 0;
      if (!rules?.holidays?.[k]) scheduledHours += todayScheduled + yesterdayAfterMidnight - breakHours;
      const missing = absenceHoursOnDate(d);
      if (missing > 0) {
        absenceHours += missing;
        absence += missing * rate;
      }
      const daySupplements = supplements(k);
      if (daySupplements.length) extraDays += 1;
      for (const entry of daySupplements) {
        const x = supplement(d, entry, rate);
        extra += x.pay;
        extraNight += x.night;
        bank += x.bank;
      }
    }
    state.settings = { ...original, ...monthly };
    const mealEnabled = original.mealAllowance === 'true';
    const mealDayMode = original.mealAllowanceDays || 'all';
    const fixedMealDays = ['1', '2', '3', '4'].includes(mealDayMode) ? Number(mealDayMode) : null;
    const mealDays = mealEnabled ? (fixedMealDays !== null ? fixedMealDays : allWorkDays) : 0;
    const mealPay = mealEnabled ? Math.round((fixedMealDays !== null ? fixedMealDays * MEAL_ALLOWANCE_PER_DAY : allWorkPay) * 100) / 100 : 0;
    const mealExemptPay = mealEnabled ? Math.round((fixedMealDays !== null ? fixedMealDays * MEAL_EXEMPT_PER_DAY : allMealExempt) * 100) / 100 : 0;
    const mealTaxablePay = mealEnabled ? Math.round((mealPay - mealExemptPay) * 100) / 100 : 0;
    shiftDed = Math.round(absence * 0.10 * 100) / 100;
    const suggestions = Math.max(0, Math.min(5, num(state.suggestions[mk(y, m)]))), suggestionPay = suggestions * 30;
    const gross = Math.max(0, base + seniority + monthlyShiftPay + premium + mealPay + nightPay + extra + suggestionPay - absence - shiftDed);
    return {
      base,
      seniority,
      shiftPay: monthlyShiftPay,
      premium,
      mealDays,
      mealPay,
      mealExemptPay,
      mealTaxablePay,
      regularHours,
      extraNight,
      nightPay,
      prevHalfNightHours,
      prevHalfNightPay,
      currHalfNightHours,
      currHalfNightPay,
      extra,
      extraDays,
      bank,
      absenceHours,
      absence,
      shiftDed,
      suggestions,
      suggestionPay,
      gross
    };
  } finally {
    state.settings = original;
  }
}

function calc(y = month.getFullYear(), m = month.getMonth() + 1, forcedShift = null) {
  const original = state.settings;
  const calMonthKey = `${y}-${String(m).padStart(2, '0')}`;
  const monthly = {
    ...profileForCalendarMonth(calMonthKey),
    ...(forcedShift !== null && VALID_SHIFTS.includes(+forcedShift) ? { shift: String(+forcedShift) } : {})
  };
  state.settings = { ...original, ...monthly };
  try {
    const c = baseMonth(y, m, forcedShift);
    let subsidy = 0;
    if (m === 7 || m === 11) {
      let total = 0;
      for (let i = 1; i <= 3; i++) {
        const d = new Date(y, m - 1 - i, 1);
        total += baseMonth(d.getFullYear(), d.getMonth() + 1, forcedShift).gross;
      }
      subsidy = total / 3;
    }
    const gross = c.gross + subsidy;
    const ss = Math.round(gross * 0.11 * 100) / 100;

    // Separa o IRS das horas noturnas entre a metade do mês anterior (16-fim) e a metade do mês atual (1-15).
    const prevDate = new Date(y, m - 2, 1);
    const prevY = prevDate.getFullYear(), prevM = prevDate.getMonth() + 1;
    const prevBase = baseMonth(prevY, prevM, forcedShift);
    const prevMonthlyProfile = {
      ...profileForCalendarMonth(`${prevY}-${String(prevM).padStart(2, '0')}`),
      ...(forcedShift !== null && VALID_SHIFTS.includes(+forcedShift) ? { shift: String(+forcedShift) } : {})
    };

    state.settings = { ...original, ...prevMonthlyProfile };
    const prevRate = effectiveTaxRateFor(prevBase.gross);

    state.settings = { ...original, ...monthly };
    const currGrossWithoutPrevNight = Math.max(0, c.gross - c.prevHalfNightPay);
    const currRate = effectiveTaxRateFor(currGrossWithoutPrevNight);

    const prevNightIrs = Math.round(c.prevHalfNightPay * prevRate * 100) / 100;
    const currNightIrs = Math.round(c.currHalfNightPay * currRate * 100) / 100;
    const nightIrs = Math.round((prevNightIrs + currNightIrs) * 100) / 100;

    // Subsídio de alimentação: apenas os 2,35 €/dia (mealTaxablePay) entram na base sujeita a IRS; os 6,15 €/dia (mealExemptPay) são isentos.
    const nonNightGross = Math.max(0, c.gross - c.nightPay - c.mealExemptPay);
    const baseNonNightIrs = taxAfterYouth(irsFor(nonNightGross), nonNightGross);
    const subsidyIrs = subsidy > 0 ? taxAfterYouth(irsFor(subsidy), subsidy) : 0;
    const irs = Math.round((baseNonNightIrs + nightIrs + subsidyIrs) * 100) / 100;

    return {
      ...c,
      subsidy,
      gross,
      ss,
      irs,
      prevNightIrs,
      currNightIrs,
      prevNightRatePct: Math.round(prevRate * 1000) / 10,
      currNightRatePct: Math.round(currRate * 1000) / 10,
      net: gross - ss - irs
    };
  } finally {
    state.settings = original;
  }
}

const row = (a, b) => `<div class="row"><span>${a}</span><strong>${b}</strong></div>`;
const monthBar = () => `<div class="month"><button data-move="-1">‹</button><b>${month.toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' })}</b><button data-move="1">›</button></div>`;

// Obtém o logótipo real utilizado pela aplicação no DOM (ou recurso local logo.png/logo.svg), com fallback seguro.
function appLogoMarkup(sizePx = 24, extraStyle = '') {
  const header = document.querySelector('header');
  const existingImg = header?.querySelector('img') || document.querySelector('#appLogo img, .logo img, [data-logo] img');
  if (existingImg && existingImg.getAttribute('src')) {
    return `<img src="${escapeHtml(existingImg.getAttribute('src'))}" alt="Logótipo Meu Salário" style="width:${sizePx}px;height:${sizePx}px;object-fit:contain;border-radius:6px;flex-shrink:0;${extraStyle}">`;
  }
  const existingSvg = header?.querySelector('svg') || document.querySelector('#appLogo svg, .logo svg, [data-logo] svg');
  if (existingSvg) {
    const clone = existingSvg.cloneNode(true);
    clone.setAttribute('width', String(sizePx));
    clone.setAttribute('height', String(sizePx));
    clone.style.cssText = `width:${sizePx}px;height:${sizePx}px;flex-shrink:0;${extraStyle}`;
    return `<span style="display:inline-flex;align-items:center;justify-content:center;width:${sizePx}px;height:${sizePx}px;flex-shrink:0">${clone.outerHTML}</span>`;
  }
  return `<img src="logo.png" alt="Logótipo Meu Salário" onerror="this.onerror=null;this.replaceWith(Object.assign(document.createElement('span'),{textContent:'💶',style:'font-size:${sizePx}px;line-height:1'}))" style="width:${sizePx}px;height:${sizePx}px;object-fit:contain;border-radius:6px;flex-shrink:0;${extraStyle}">`;
}

// Mini popup temporário na parte inferior com o logótipo da app e aviso "Link copiado".
function showLinkCopiedToast() {
  if (!document.getElementById('ms-copy-toast-style')) {
    const st = document.createElement('style');
    st.id = 'ms-copy-toast-style';
    st.textContent = `
      @keyframes msCopyToastIn {
        0% { transform: translate(-50%, 18px); opacity: 0; }
        100% { transform: translate(-50%, 0); opacity: 1; }
      }
      @keyframes msCopyToastOut {
        0% { transform: translate(-50%, 0); opacity: 1; }
        100% { transform: translate(-50%, 14px); opacity: 0; }
      }
    `;
    document.head.appendChild(st);
  }

  if (copyToastTimer) {
    clearTimeout(copyToastTimer);
    copyToastTimer = null;
  }

  let toast = document.getElementById('ms-copy-link-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'ms-copy-link-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }

  toast.style.cssText = `
    position:fixed;
    left:50%;
    bottom:22px;
    transform:translate(-50%, 0);
    z-index:1200;
    display:inline-flex;
    align-items:center;
    gap:10px;
    padding:10px 16px;
    border-radius:999px;
    background:var(--card,#172536);
    color:var(--ink,#e8f0fb);
    border:1px solid var(--line,#30445b);
    box-shadow:0 10px 28px rgba(0,0,0,.28);
    font-size:13.5px;
    font-weight:700;
    pointer-events:none;
    user-select:none;
    white-space:nowrap;
    animation:msCopyToastIn 0.22s ease-out forwards;
  `;
  toast.innerHTML = `${appLogoMarkup(22)}<span>Link copiado</span>`;

  copyToastTimer = setTimeout(() => {
    const el = document.getElementById('ms-copy-link-toast');
    if (!el) return;
    el.style.animation = 'msCopyToastOut 0.25s ease-in forwards';
    setTimeout(() => el.remove(), 260);
  }, 2200);
}

// Menu de navegação aberto ao clicar no logótipo em cima à esquerda / centro
const APP_PAGES = new Set(['raise','home', 'calendar', 'salary', 'compare', 'bank', 'vacations', 'simulator', 'annual', 'feedback', 'settings', 'about', 'share', 'install']);
function goPage(next) {
  if (!APP_PAGES.has(next)) return;
  if (tab !== next) {
    tab = next;
    history.pushState({ msPage: next }, '', '#' + next);
  }
  render();
  window.scrollTo(0, 0);
}
window.addEventListener('popstate', e => {
  tab = APP_PAGES.has(e.state?.msPage) ? e.state.msPage : 'home';
  document.getElementById('ms-logo-menu')?.remove();
  render();
});
if (!history.state?.msPage) history.replaceState({ msPage: 'home' }, '', '#home');
const APP_LINK = 'https://gundes.github.io';

async function copyLink() {
  let copied = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(APP_LINK);
      copied = true;
    }
  } catch {}
  if (!copied) {
    try {
      const ta = document.createElement('textarea');
      ta.value = APP_LINK;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.appendChild(ta);
      ta.select();
      copied = document.execCommand('copy');
      ta.remove();
    } catch {}
  }
  if (!copied) {
    prompt('Copia o link:', APP_LINK);
  }
  showLinkCopiedToast();
}

async function shareNative() {
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Meu Salário', url: APP_LINK });
    } catch (e) {
      if (e.name !== 'AbortError') console.warn(e);
    }
  } else {
    await copyLink();
  }
}

const FIRST_VISIT_INSTALL_KEY = 'ms_first_visit_install_shown';
let deferredInstallPrompt = null;

function isAppStandalone() {
  return Boolean(window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true);
}

function wasFirstVisitInstallShown() {
  try {
    return localStorage.getItem(FIRST_VISIT_INSTALL_KEY) === '1';
  } catch {
    return false;
  }
}

function markFirstVisitInstallShown() {
  try {
    localStorage.setItem(FIRST_VISIT_INSTALL_KEY, '1');
  } catch {}
}

async function runInstallPrompt() {
  if (!deferredInstallPrompt) {
    alert('Usa o menu do navegador para adicionar a aplicação ao ecrã principal.');
    return false;
  }
  const promptEvt = deferredInstallPrompt;
  deferredInstallPrompt = null;
  await promptEvt.prompt();
  try {
    await promptEvt.userChoice;
  } catch {}
  return true;
}

function openFirstVisitInstallPopup() {
  if (isAppStandalone() || wasFirstVisitInstallShown() || document.getElementById('ms-install')) return;
  markFirstVisitInstallShown();
  const box = document.createElement('div');
  box.id = 'ms-install';
  box.className = 'modal';
  box.innerHTML = '<div class="sheet"><h2>Instalar Meu Salário?</h2><button id="ms-install-yes" class="primary">Instalar</button><button id="ms-install-no" class="secondary">Agora não</button></div>';
  document.body.appendChild(box);
  box.querySelector('#ms-install-no').onclick = () => box.remove();
  box.querySelector('#ms-install-yes').onclick = async () => {
    box.remove();
    await runInstallPrompt();
  };
}

function installView() {
  const standalone = isAppStandalone();
  return `<h1>Instalar aplicação</h1><div class="card"><h2>📲 Meu Salário no telemóvel</h2>${standalone ? '<p>A aplicação já está instalada neste dispositivo.</p>' : `<p>Instala a aplicação para aceder diretamente pelo ecrã principal.</p><button type="button" id="installPageButton" class="primary">Instalar aplicação</button><h3>iPhone / iPad</h3><p>No Safari, toca em Partilhar e escolhe <b>Adicionar ao ecrã principal</b>.</p><h3>Android</h3><p>No Chrome, abre o menu ⋮ e escolhe <b>Instalar aplicação</b> ou <b>Adicionar ao ecrã principal</b>.</p>`}</div>`;
}

function shareView() {
  const message = encodeURIComponent('Experimenta o Meu Salário: ' + APP_LINK);
  const tile = (icon, title, subtitle, id, href) => href
    ? `<a href="${href}" target="_blank" rel="noopener noreferrer" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center;min-height:108px;padding:13px 7px;border:1px solid var(--line,#dce5ee);border-radius:16px;background:var(--card,#fff);color:var(--ink,#243448);text-decoration:none"><span style="font-size:29px">${icon}</span><strong>${title}</strong><small style="opacity:.7">${subtitle}</small></a>`
    : `<button type="button" id="${id}" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-height:108px;padding:13px 7px;border:1px solid var(--line,#dce5ee);border-radius:16px;background:var(--card,#fff);color:var(--ink,#243448);cursor:pointer"><span style="font-size:29px">${icon}</span><strong>${title}</strong><small style="opacity:.7">${subtitle}</small></button>`;
  return `<h1>Partilhar aplicação</h1><div class="card" style="text-align:center"><div style="font-size:40px">🔗</div><h2>Partilha o Meu Salário</h2><p class="muted">Escolhe como queres enviar a aplicação.</p><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:18px 0 6px">
  ${tile('💬', 'WhatsApp', 'Enviar mensagem', null, 'https://wa.me/?text=' + message)}
  ${tile('✉️', 'SMS', 'Mensagem de texto', null, 'sms:?body=' + message)}
  ${tile('📋', 'Copiar link', 'Guardar endereço', 'copyLink')}
  ${tile('📲', 'Mais opções', 'Partilha do telemóvel', 'shareNative')}
  </div></div>`;
}

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (!isAppStandalone() && !wasFirstVisitInstallShown()) {
    setTimeout(() => {
      if (deferredInstallPrompt) openFirstVisitInstallPopup();
    }, 1000);
  }
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  document.getElementById('ms-install')?.remove();
});

function openMainMenu() {
  const existing = document.getElementById('ms-logo-menu');
  if (existing) {
    existing.remove();
    return;
  }

  const menuItems = [
    ['home', '🏠', 'Início'],
    ['calendar', '📅', 'Calendário'],
    ['salary', '💶', 'Salário'],
    ['compare', '⚖️', 'Comparar turnos'],
    ['bank', '🏦', 'Banco de horas'],
    ['vacations', '🏖️', 'Férias'],
    ['simulator', '⏱️', 'Simulador de suplementar'], ['raise','💶','Simulador de aumento salarial'],
    ['annual', '📊', 'Rendimento anual'],
    ['feedback', '💡', 'Sugestões para a app'],
    ['settings', '⚙️', 'Definições'],
    ['about', 'ℹ️', 'Acerca da aplicação'],
    ['share', '📤', 'Partilhar aplicação'], ['install', '📲', 'Instalar aplicação']
  ];

  const overlay = document.createElement('div');
  overlay.id = 'ms-logo-menu';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(10,20,35,.48);z-index:1100;display:flex;justify-content:flex-start;backdrop-filter:blur(2px)';
  overlay.innerHTML = `
    <div role="dialog" aria-modal="true" aria-label="Menu principal" style="width:min(300px,84vw);height:100%;background:var(--card,#fff);color:var(--ink,#1a3149);display:flex;flex-direction:column;box-shadow:6px 0 28px rgba(0,0,0,.22);overflow-y:auto">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:18px 16px;background:var(--primary,#123d70);color:#fff">
        <div style="display:flex;align-items:center;gap:10px">
          ${appLogoMarkup(26)}
          <div>
            <strong style="display:block;font-size:16px">Meu Salário</strong>
            <small style="opacity:.82;font-size:11px">Menu de navegação</small>
          </div>
        </div>
        <button type="button" id="closeLogoMenu" aria-label="Fechar menu" style="border:0;background:rgba(255,255,255,.15);color:#fff;width:32px;height:32px;border-radius:10px;font-size:16px;cursor:pointer">✕</button>
      </div>
      <div style="padding:10px;display:flex;flex-direction:column;gap:4px">
        ${menuItems.map(([id, icon, label]) => {
          const active = tab === id;
          return `<button type="button" data-menu-tab="${id}" style="display:flex;align-items:center;gap:12px;width:100%;text-align:left;padding:12px 14px;border:0;border-radius:12px;font-size:14px;font-weight:${active ? '700' : '600'};cursor:pointer;background:${active ? 'var(--primary,#123d70)' : 'transparent'};color:${active ? '#fff' : 'var(--ink,#1a3149)'}">
            <span style="font-size:18px;width:24px;text-align:center">${icon}</span>
            <span>${label}</span>
          </button>`;
        }).join('')}
      </div>
    </div>`;

  document.body.appendChild(overlay);
  overlay.onclick = ev => { if (ev.target === overlay) overlay.remove(); };
  const closeBtn = overlay.querySelector('#closeLogoMenu');
  if (closeBtn) closeBtn.onclick = () => overlay.remove();

  overlay.querySelectorAll('[data-menu-tab]').forEach(btn => {
    btn.onclick = () => {
      overlay.remove();
      goPage(btn.dataset.menuTab);
    };
  });
}

function bindHeaderLogoMenu() {
  const h = document.querySelector('header');
  if (!h) return;
  h.style.cssText += ';display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:10px';

  let menu = h.querySelector('#ms-visible-menu');
  if (!menu) {
    menu = document.createElement('button');
    menu.id = 'ms-visible-menu';
    menu.type = 'button';
    h.prepend(menu);
  }
  menu.textContent = '☰ Menu';
  menu.setAttribute('aria-label', 'Abrir menu principal');
  menu.style.cssText = 'grid-column:1;justify-self:start;flex-shrink:0;padding:10px 14px;border:1px solid #ffffff55;border-radius:11px;background:#ffffff22;color:white;font-size:15px;font-weight:700;cursor:pointer';
  menu.onclick = openMainMenu;

  let logoWrap = h.querySelector('#ms-header-logo');
  if (!logoWrap) {
    logoWrap = document.createElement('div');
    logoWrap.id = 'ms-header-logo';
    h.appendChild(logoWrap);
  }
  logoWrap.style.cssText = 'grid-column:2;justify-self:center;display:flex;align-items:center;justify-content:center;cursor:pointer';
  logoWrap.innerHTML = appLogoMarkup(30);
  logoWrap.onclick = openMainMenu;

  let credit = h.querySelector('#ms-header-credit');
  if (!credit) {
    credit = document.createElement('span');
    credit.id = 'ms-header-credit';
    h.appendChild(credit);
  }
  credit.textContent = 'Powered by Helder';
  credit.style.cssText = 'grid-column:3;justify-self:end;display:block;text-align:right;color:white;font-size:12px;font-weight:600';

  for (const el of [...h.children]) {
    if (el !== menu && el !== logoWrap && el !== credit) el.style.display = 'none';
  }
}

function nightHoursByHalf(y = month.getFullYear(), m = month.getMonth() + 1) {
  const original = state.settings, prev = new Date(y, m - 2, 1);
  let first = 0, second = 0;
  try {
    for (let d = new Date(y, m - 2, 16), last = new Date(y, m - 1, 15); d <= last; d.setDate(d.getDate() + 1)) {
      state.settings = { ...original, ...profileAt(d) };
      const div = shiftDivisor(state.settings.shift);
      const rate = (num(state.settings.base) + num(state.settings.seniority) * 42.81) * 12 / (div * 52);
      let h = regular(d, baseEntry(key(d)));
      for (const e of supplements(key(d))) h += supplement(d, e, rate).night;
      if (d.getFullYear() === prev.getFullYear() && d.getMonth() === prev.getMonth()) first += h;
      else second += h;
    }
  } finally {
    state.settings = original;
  }
  return { first, second, total: first + second };
}

function home() {
  const c = calc();
  const vac = vacationStats(month.getFullYear());
  const bankSaldo = fhdBalance();
  const badges = [];
  if (month.getMonth() === 6) badges.push('Inclui Subsídio de férias');
  if (month.getMonth() === 10) badges.push('Inclui Subsídio de Natal');
  const activeBase = num(profileForCalendarMonth(mk(month.getFullYear(), month.getMonth() + 1)).base);
  const showBasePrompt = Math.abs(activeBase - 1000) < 1e-6;

  return `${monthBar()}
  <div class="card hero" data-tab="salary" role="button" tabindex="0" title="Ver detalhes do salário" style="cursor:pointer">
    <div class="muted">SALÁRIO LÍQUIDO</div>
    <div class="big">${eur(c.net)}</div>
    ${row('Bruto', eur(c.gross))}
    ${row('Descontos', eur(c.ss + c.irs))}
    ${badges.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">${badges.map(b => `<span style="background:rgba(255,255,255,.18);color:#fff;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:600">${escapeHtml(b)}</span>`).join('')}</div>` : ''}
  </div>
  ${showBasePrompt ? `<button type="button" class="secondary" data-tab="settings" style="width:100%;margin:8px 0 10px;padding:11px 14px;font-weight:700;border-radius:12px">Clique aqui para alterar o seu base!</button>` : ''}
  <div class="grid">
    <div class="card">
      <span class="muted">🌙 Noturnas totais</span>
      <div class="metric">${(c.regularHours + c.extraNight).toFixed(2)} h</div>
      ${(() => {
        const n = nightHoursByHalf(), p = new Date(month.getFullYear(), month.getMonth(), 0);
        return `<div style="margin-top:9px;font-size:12px;line-height:1.7"><div>16–${String(p.getDate()).padStart(2, '0')}/${String(p.getMonth() + 1).padStart(2, '0')}: <b>${n.first.toFixed(2)} h</b></div><div>01–15/${String(month.getMonth() + 1).padStart(2, '0')}: <b>${n.second.toFixed(2)} h</b></div></div>`;
      })()}
    </div>
    <div class="card">
      <span class="muted">⏱ Suplementar</span>
      <div class="metric">${eur(c.extra)}</div>
    </div>
  </div>
  <div class="card">
    <b>Período de cálculo</b>
    <p>16 do mês anterior a 15 deste mês</p>
    ${state.settings.mealAllowance === 'true' && (c.mealPay > 0 || c.mealDays > 0) ? row('Subsídio alimentação (' + c.mealDays.toFixed(2).replace(/\.00$/, '') + ' d)', eur(c.mealPay)) : ''}
    ${row('Saldo banco de horas', bankSaldo.toFixed(2) + ' h')}
    ${row('Férias disponíveis (' + month.getFullYear() + ')', vac.left + ' dias')}
    ${c.suggestionPay > 0 ? row('Sugestões', eur(c.suggestionPay)) : ''}
    ${row('Regime / Turno', shiftLabel(state.settings.shift))}
  </div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px">
    <button class="primary" data-tab="calendar" style="margin:0">📅 Calendário</button>
    <button class="secondary ms-modern-blue-btn" data-tab="simulator" style="margin:0;font-weight:700">⏱️ Simular extra</button>
  </div>`;
}

function fmtSignedEur(val) {
  if (Math.abs(val) < 0.005) return '0,00 €';
  return (val > 0 ? '+' : '-') + eur(Math.abs(val));
}

function compareShiftsView() {
  const y = month.getFullYear(), m = month.getMonth() + 1;
  const sA = VALID_SHIFTS.includes(+compareShiftA) ? String(+compareShiftA) : state.settings.shift;
  const sB = VALID_SHIFTS.includes(+compareShiftB) ? String(+compareShiftB) : (sA === '3' ? '1' : '3');
  compareShiftA = sA;
  compareShiftB = sB;

  const a = calc(y, m, sA);
  const b = calc(y, m, sB);
  const netDiff = b.net - a.net;
  const grossDiff = b.gross - a.gross;
  const nightDiff = b.nightPay - a.nightPay;
  const shiftPayDiff = (b.shiftPay + b.premium) - (a.shiftPay + a.premium);
  const taxDiff = (b.ss + b.irs) - (a.ss + a.irs);

  const optsHtml = selectedVal => SHIFT_OPTIONS
    .map(o => `<option value="${o.value}" ${String(selectedVal) === o.value ? 'selected' : ''}>${o.label}</option>`)
    .join('');

  const detailRows = [
    ['Turno / Divisor', `${shiftLabel(sA)} (${shiftDivisor(sA)}h)`, `${shiftLabel(sB)} (${shiftDivisor(sB)}h)`, '—'],
    ['Salário base + Diut.', eur(a.base + a.seniority), eur(b.base + b.seniority), fmtSignedEur((b.base + b.seniority) - (a.base + a.seniority))],
    ['Subs. turno + Prémio', eur(a.shiftPay + a.premium), eur(b.shiftPay + b.premium), fmtSignedEur(shiftPayDiff)],
    ['Horas noturnas', `${(a.regularHours + a.extraNight).toFixed(2)} h`, `${(b.regularHours + b.extraNight).toFixed(2)} h`, `${((b.regularHours + b.extraNight) - (a.regularHours + a.extraNight) >= 0 ? '+' : '')}${((b.regularHours + b.extraNight) - (a.regularHours + a.extraNight)).toFixed(2)} h`],
    ['Valor noturnas', eur(a.nightPay), eur(b.nightPay), fmtSignedEur(nightDiff)],
    ['Trabalho suplementar', eur(a.extra), eur(b.extra), fmtSignedEur(b.extra - a.extra)],
    ['Subsídio alimentação', eur(a.mealPay), eur(b.mealPay), fmtSignedEur(b.mealPay - a.mealPay)],
    ['Subsídio (Férias/Natal)', eur(a.subsidy), eur(b.subsidy), fmtSignedEur(b.subsidy - a.subsidy)],
    ['Faltas + Aj. turno', `-${eur(a.absence + a.shiftDed)}`, `-${eur(b.absence + b.shiftDed)}`, fmtSignedEur((a.absence + a.shiftDed) - (b.absence + b.shiftDed))],
    ['Total Bruto', eur(a.gross), eur(b.gross), fmtSignedEur(grossDiff)],
    ['Segurança Social (11%)', eur(a.ss), eur(b.ss), fmtSignedEur(b.ss - a.ss)],
    ['Retenção IRS', eur(a.irs), eur(b.irs), fmtSignedEur(b.irs - a.irs)],
    ['Total Descontos', eur(a.ss + a.irs), eur(b.ss + b.irs), fmtSignedEur(taxDiff)],
    ['Salário Líquido', eur(a.net), eur(b.net), fmtSignedEur(netDiff)]
  ];

  return `${monthBar()}<h1>Comparar turnos</h1>
  <div class="card">
    <p class="muted" style="margin-top:0">Mantém o teu salário, configurações e ocorrências deste mês, comparando apenas os dois turnos escolhidos.</p>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <div>
        <label for="compareShiftA">Turno A (base)</label>
        <select id="compareShiftA">${optsHtml(sA)}</select>
      </div>
      <div>
        <label for="compareShiftB">Turno B (comparar)</label>
        <select id="compareShiftB">${optsHtml(sB)}</select>
      </div>
    </div>
  </div>
  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <div>
        <div class="muted" style="font-size:12px">DIFERENÇA LÍQUIDA (${shiftLabel(sB)} vs ${shiftLabel(sA)})</div>
        <div style="font-size:26px;font-weight:800;color:${netDiff >= 0 ? '#0f6b4e' : '#a52720'}">${fmtSignedEur(netDiff)}</div>
      </div>
      <div style="text-align:right;font-size:13px;line-height:1.6">
        <div><b>${shiftLabel(sA)}:</b> ${eur(a.net)}</div>
        <div><b>${shiftLabel(sB)}:</b> ${eur(b.net)}</div>
      </div>
    </div>
    <div style="margin-top:12px;border-top:1px solid var(--line);padding-top:8px">
      ${row('Diferença no bruto', fmtSignedEur(grossDiff))}
      ${row('Diferença subs. turno / prémio', fmtSignedEur(shiftPayDiff))}
      ${row('Diferença horas noturnas', `${((b.regularHours + b.extraNight) - (a.regularHours + a.extraNight) >= 0 ? '+' : '')}${((b.regularHours + b.extraNight) - (a.regularHours + a.extraNight)).toFixed(2)} h (${fmtSignedEur(nightDiff)})`)}
      ${row('Diferença nos descontos', fmtSignedEur(taxDiff))}
    </div>
    <button type="button" id="toggleCompareDetails" class="secondary" style="width:100%;margin-top:12px;font-weight:700">${compareDetailsOpen ? '− Ocultar mais detalhes' : '+ Mais detalhes'}</button>
  </div>
  ${compareDetailsOpen ? `<div class="card">
    <h2>Comparação detalhada</h2>
    <div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;font-size:12.5px">
        <thead>
          <tr style="border-bottom:2px solid var(--line);text-align:left">
            <th style="padding:8px 4px">Rubrica</th>
            <th style="padding:8px 4px;text-align:right">${escapeHtml(shiftLabel(sA))}</th>
            <th style="padding:8px 4px;text-align:right">${escapeHtml(shiftLabel(sB))}</th>
            <th style="padding:8px 4px;text-align:right">Dif.</th>
          </tr>
        </thead>
        <tbody>
          ${detailRows.map(([label, vA, vB, diff]) => `<tr style="border-bottom:1px solid var(--line)">
            <td style="padding:8px 4px"><b>${escapeHtml(label)}</b></td>
            <td style="padding:8px 4px;text-align:right;white-space:nowrap">${escapeHtml(vA)}</td>
            <td style="padding:8px 4px;text-align:right;white-space:nowrap">${escapeHtml(vB)}</td>
            <td style="padding:8px 4px;text-align:right;white-space:nowrap;font-weight:700">${escapeHtml(diff)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
  </div>` : ''}`;
}

function dailyDetails() {
  const y = month.getFullYear(), m = month.getMonth() + 1, s = state.settings, div = shiftDivisor(s.shift);
  const rate = (num(s.base) + num(s.seniority) * 42.81) * 12 / (div * 52), rows = [];
  const d = new Date(y, m - 2, 16), end = new Date(y, m - 1, 15);
  for (; d <= end; d.setDate(d.getDate() + 1)) {
    const k = key(d), entry = baseEntry(k), nh = civilNightHours(d), meal = mealAllowanceOnDate(d, entry);
    let extra = 0, extraNight = 0, bank = 0;
    for (const e of supplements(k)) {
      const x = supplement(d, e, rate);
      extra += x.pay;
      extraNight += x.night;
      bank += x.bank;
    }
    const absence = absenceHoursOnDate(d);
    const paid = entry.status === 'Falta com retribuição';
    if (nh || extra || extraNight || bank || absence || paid || meal.pay || entry.status === 'FHD' || entry.status === 'Férias') {
      const label = d.toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' });
      const lines = [
        `Noturnas regulares: ${nh.toFixed(2)} h (${eur(nh * rate * 0.5)})`,
        `Noturnas suplementares: ${extraNight.toFixed(2)} h`,
        `Suplementar pago: ${eur(extra)}`,
        `Banco de horas: ${bank.toFixed(2)} h`
      ];
      if (meal.pay) lines.push(`Subsídio de alimentação: ${eur(meal.pay)} (${meal.days.toFixed(2).replace(/\.00$/, '')} dia · isento ${eur(meal.exemptPay)} / sujeito IRS ${eur(meal.taxablePay)})`);
      if (absence) lines.push(`Falta: ${absence.toFixed(2)} h (−${eur(absence * rate)} de base)`);
      if (paid) lines.push('Falta com retribuição: mantém base, sem suplemento noturno nas horas de ausência');
      if (entry.status === 'FHD') lines.push('FHD: ' + (entry.fhdStart && entry.fhdEnd ? `${entry.fhdStart}–${entry.fhdEnd}` : 'entrada ' + (entry.arrival || '?')));
      if (entry.status === 'Férias') lines.push('Férias: dia completo');
      rows.push(`<details style="border-bottom:1px solid #dde5ee;padding:10px 0"><summary style="cursor:pointer;font-weight:650">${label} · ${nh.toFixed(2)} h noturnas · ${eur(extra)} extras</summary><div style="padding:10px 0;line-height:1.8;font-size:13px">${lines.join('<br>')}</div></details>`);
    }
  }
  return `<div class="card"><h2>Detalhe diário dos cálculos</h2><p>Jornadas de 16 do mês anterior a 15 deste mês. Toca num dia para ver os valores.</p><p>Valor hora: ${eur(rate)} · Suplemento noturno: 50%</p>${rows.join('') || '<p>Sem ocorrências ou horas noturnas neste período.</p>'}</div>`;
}

function salary() {
  const y = month.getFullYear(), m = month.getMonth() + 1;
  const c = calc(y, m);
  const prevRef = new Date(y, m - 2, 1);
  const prevEnd = new Date(y, m - 1, 0).getDate();
  const mmCurr = String(m).padStart(2, '0');
  const mmPrev = String(prevRef.getMonth() + 1).padStart(2, '0');
  const hasMeal = state.settings.mealAllowance === 'true' && (c.mealPay > 0 || c.mealDays > 0);

  return `${monthBar()}<h1>Detalhes do vencimento</h1>
  <div class="card">
    ${row('Salário base', eur(c.base))}
    ${c.seniority > 0 ? row('Diuturnidades', eur(c.seniority)) : ''}
    ${row('Subsídio de turno', +state.settings.shift === 0 ? 'Não aplicável (0,00 €)' : eur(c.shiftPay))}
    ${hasMeal ? row('Subsídio de alimentação (' + c.mealDays.toFixed(2).replace(/\.00$/, '') + ' d)', eur(c.mealPay)) : ''}
    ${hasMeal ? row('↳ Isento IRS (6,15 €/d) / Sujeito IRS (2,35 €/d)', `${eur(c.mealExemptPay)} / ${eur(c.mealTaxablePay)}`) : ''}
    ${row('Noturnas regulares (' + c.regularHours.toFixed(2) + ' h)', eur(c.nightPay))}
    ${row(`Noturnas 16–${prevEnd}/${mmPrev} (${c.prevHalfNightHours.toFixed(2)} h)`, eur(c.prevHalfNightPay))}
    ${row(`Noturnas 01–15/${mmCurr} (${c.currHalfNightHours.toFixed(2)} h)`, eur(c.currHalfNightPay))}
    ${c.extraNight > 0 ? row('Noturnas suplementares', c.extraNight.toFixed(2) + ' h') : ''}
    ${c.premium > 0 ? row('Prémio 4.º turno', eur(c.premium)) : ''}
    ${c.extra > 0 ? row('Trabalho suplementar pago', eur(c.extra)) : ''}
    ${c.suggestionPay > 0 ? row('Sugestões de melhoria', eur(c.suggestionPay)) : ''}
    ${(c.absenceHours > 0 || c.absence > 0) ? row('Faltas (' + c.absenceHours.toFixed(2) + ' h)', '-' + eur(c.absence)) : ''}
    ${c.shiftDed > 0 ? row('Ajuste subsídio de turno', '-' + eur(c.shiftDed)) : ''}
    ${c.subsidy ? row('Subsídio ' + (month.getMonth() === 6 ? 'de férias' : 'de Natal'), eur(c.subsidy)) : ''}
    ${row('Bruto', eur(c.gross))}
  </div>
  <div class="card">
    ${row('Segurança Social', eur(c.ss))}
    ${row(`IRS noturnas 16–${prevEnd}/${mmPrev} (~${c.prevNightRatePct}%)`, eur(c.prevNightIrs))}
    ${row(`IRS noturnas 01–15/${mmCurr} (~${c.currNightRatePct}%)`, eur(c.currNightIrs))}
    ${row('IRS total', eur(c.irs))}
    ${row('Líquido', eur(c.net))}
    ${row('Banco de horas no período', c.bank.toFixed(2) + ' h')}
  </div>
  <div style="margin-bottom:10px">
    <button type="button" class="secondary ms-modern-blue-btn" data-tab="annual" style="width:100%;margin:0;font-weight:700">📊 Rendimento anual</button>
  </div>
  ${dailyDetails()}`;
}

function simulatorView() {
  const s = state.settings, div = shiftDivisor(s.shift);
  const rate = (num(s.base) + num(s.seniority) * 42.81) * 12 / (div * 52);
  return `${monthBar()}<h1>Simulador de trabalho suplementar</h1>
  <div class="card">
    <p>Testa horas extras em dia útil ou folga sem alterar o calendário nem o salário guardado.</p>
    ${row('Regime atual', shiftLabel(s.shift))}
    ${row('Valor hora base', eur(rate))}
    <label>Dia do trabalho suplementar</label>
    <input id="simDate" type="date" value="${key(new Date(month.getFullYear(), month.getMonth(), 1))}">
    <label>Hora de entrada</label>
    <input id="simStart" type="time" value="23:00">
    <label>Duração total de presença (horas)</label>
    <input id="simDuration" type="text" inputmode="decimal" value="7">
    <label class="check"><input id="simPause" type="checkbox"> Descontar 30 minutos de pausa (em dia de folga)</label>
    <label>Destino</label>
    <select id="simPayment">
      <option>Receber dinheiro</option>
      <option>Banco de horas</option>
    </select>
    <button id="simulate" class="primary" type="button">Calcular simulação</button>
    <div id="simResult" aria-live="polite" style="margin-top:12px"></div>
  </div>`;
}

function vacationStats(y) {
  const allowance = Math.max(0, Math.min(365, num(state.vacationAllowance[y] ?? 22)));
  const days = Object.keys(state.days).filter(k => k.startsWith(y + '-') && dayEntries(k).some(e => e.status === 'Férias')).length;
  return { allowance, days, left: allowance - days };
}

function vacationsView() {
  const y = month.getFullYear();
  const stats = vacationStats(y);
  const vacDates = Object.keys(state.days)
    .filter(k => k.startsWith(y + '-') && dayEntries(k).some(e => e.status === 'Férias'))
    .sort();

  return `${monthBar()}<h1>Gestão de férias · ${y}</h1>
  <div class="card">
    ${row('Direito anual', stats.allowance + ' dias')}
    ${row('Dias marcados', stats.days + ' dias')}
    ${row('Dias disponíveis', stats.left + ' dias')}
    <label>Dias de férias atribuídos em ${y}</label>
    <select id="vacationAllowance">
      ${Array.from({ length: 41 }, (_, i) => `<option value="${i}" ${stats.allowance === i ? 'selected' : ''}>${i} dias</option>`).join('')}
    </select>
  </div>
  <div class="card">
    <h2>Dias marcados em ${y}</h2>
    ${vacDates.length
      ? vacDates.map(k => {
          const d = new Date(k + 'T12:00:00');
          return `<div class="row"><span>${d.toLocaleDateString('pt-PT', { weekday: 'short', day: '2-digit', month: 'long' })}</span><button type="button" data-day="${k}" class="secondary" style="padding:6px 10px;font-size:12px">Ver dia</button></div>`;
        }).join('')
      : '<p>Ainda não tens dias de férias marcados neste ano. Podes marcá-los diretamente no Calendário.</p>'}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px">
      <button type="button" class="primary" data-tab="calendar" style="margin:0">📅 Calendário</button>
      <button type="button" class="secondary ms-modern-blue-btn" data-tab="bank" style="margin:0;font-weight:700">🏦 Banco de horas</button>
    </div>
  </div>`;
}

function bankLedger() {
  const rows = [];
  for (const k of Object.keys(state.days)) {
    for (const e of supplements(k)) {
      if (e.payment !== 'Banco de horas') continue;
      const d = new Date(k + 'T12:00:00'), p = profileAt(d), div = shiftDivisor(p.shift);
      const rate = (num(p.base) + num(p.seniority) * 42.81) * 12 / (div * 52);
      const previous = state.settings;
      state.settings = p;
      try {
        const x = supplement(d, e, rate);
        if (x.bank > 0) rows.push({ date: k, hours: x.bank, label: 'Trabalho suplementar' });
      } finally {
        state.settings = previous;
      }
    }
  }
  for (const k of Object.keys(state.days)) {
    if (dayEntries(k).some(e => e.status === 'FHD')) {
      const hours = fhdHours(new Date(k + 'T12:00:00'));
      if (hours > 0) rows.push({ date: k, hours: -hours, label: 'FHD' });
    }
  }
  for (const x of state.bankUsage) rows.push({ date: x.date, hours: -num(x.hours), label: x.note || 'FHD' });
  for (const x of state.bankManual) rows.push({ date: x.date, hours: num(x.hours), label: x.note || 'Adição manual' });
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return rows;
}

function bankView() {
  const entries = bankLedger();
  const earned = entries.reduce((n, x) => n + Math.max(0, x.hours), 0);
  const used = entries.reduce((n, x) => n + Math.max(0, -x.hours), 0);
  return `<h1>Banco de horas</h1>
  <div class="card">
    ${row('Horas acumuladas', earned.toFixed(2) + ' h')}
    ${row('Saídas por FHD', used.toFixed(2) + ' h')}
    ${row('Saldo atual', (earned - used).toFixed(2) + ' h')}
  </div>
  <div class="card">
    <h3>Adicionar horas manualmente</h3>
    <p>Usa para registar saldo inicial ou entradas manuais. As saídas são descontadas quando marcas FHD no calendário.</p>
    <form id="bankManualForm">
      <label>Data</label>
      <input type="date" name="date" required>
      <label>Horas a adicionar</label>
      <input name="hours" type="number" min="0.25" max="999" step="0.25" required>
      <label>Observação</label>
      <input name="note" maxlength="120" placeholder="Ex.: Saldo inicial">
      <button class="primary" type="submit">+ Adicionar horas</button>
    </form>
  </div>
  <div class="card">
    <h3>Histórico de movimentos</h3>
    ${entries.slice().reverse().map(x => `<div class="row"><span>${x.date} · ${escapeHtml(x.label)}</span><b>${x.hours > 0 ? '+' : ''}${x.hours.toFixed(2)} h</b></div>`).join('') || '<p>Sem movimentos registados.</p>'}
    <h3 style="margin-top:14px">Adições manuais</h3>
    ${state.bankManual.map((x, i) => `<div class="row"><span>${x.date} · +${num(x.hours).toFixed(2)} h · ${escapeHtml(x.note || 'Adição manual')}</span><button type="button" data-remove-manual="${i}" class="ms-danger-btn">Eliminar</button></div>`).join('') || '<p>Sem adições manuais.</p>'}
  </div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px">
    <button type="button" class="secondary ms-modern-blue-btn" data-tab="calendar" style="margin:0;font-weight:700">📅 Calendário</button>
    <button type="button" class="secondary ms-modern-blue-btn" data-tab="vacations" style="margin:0;font-weight:700">🏖️ Gestão de férias</button>
  </div>`;
}

function feedbackView() {
  const listHtml = state.appFeedback.length
    ? state.appFeedback.slice().reverse().map(item => `
      <div class="row" style="flex-direction:column;align-items:flex-start;gap:4px">
        <div style="display:flex;justify-content:space-between;width:100%">
          <b>${escapeHtml(item.category)} · ${escapeHtml(item.area)}</b>
          <small class="muted">${escapeHtml(item.date)}</small>
        </div>
        <span style="font-size:13px">${escapeHtml(item.message)}</span>
      </div>`).join('')
    : '<p>Ainda não enviaste nenhuma sugestão.</p>';

  return `<h1>Sugestões para a app</h1>
  <div class="card">
    <p>Tens uma ideia para melhorar o <b>Meu Salário</b> ou encontraste algo a afinar? Envia a tua sugestão de forma totalmente anónima — não pedimos nem associamos qualquer contacto pessoal.</p>
    <form id="appFeedbackForm">
      <label>Tipo de sugestão</label>
      <select name="category">
        <option>Nova funcionalidade</option>
        <option>Melhoria de cálculo</option>
        <option>Design / Menus</option>
        <option>Correção de erro</option>
        <option>Outro</option>
      </select>
      <label>Área da aplicação</label>
      <select name="area">
        <option>Geral</option>
        <option>Turnos / Horários</option>
        <option>Salário / Descontos</option>
        <option>Calendário</option>
        <option>Banco de horas</option>
        <option>Férias</option>
        <option>Simulador</option>
      </select>
      <label>A tua sugestão</label>
      <textarea name="message" rows="4" maxlength="800" required placeholder="Descreve a tua ideia ou melhoria..." style="width:100%;border-radius:10px;padding:10px;resize:vertical"></textarea>
      <button class="primary" type="submit">Enviar sugestão anónima</button>
    </form>
    <div id="feedbackStatus" aria-live="polite" style="margin-top:10px"></div>
  </div>
  <div class="card">
    <h2>As tuas sugestões enviadas</h2>
    ${listHtml}
  </div>`;
}

function dayTileStyle(k) {
  const entries = dayEntries(k);
  const partialAbsence = entries.some(e => (e.status === 'Falta com retribuição' || e.status === 'Falta') && e.absenceScope === 'Horas');
  const extra = entries.filter(e => e.status === 'Trabalho suplementar');
  const extraHours = extra.reduce((n, e) => n + Math.max(0, num(e.duration) - (e.breakPunch === true ? 0.5 : 0)), 0);
  const partialExtra = extraHours > 0 && extraHours < 3;
  if (!partialAbsence && !partialExtra) return '';
  const left = partialAbsence ? '#ffabab' : '#e3e7eb';
  const right = partialExtra ? '#a8ceff' : '#e3e7eb';
  return `background:linear-gradient(135deg,${left} 0%,${left} 49.5%,${right} 50.5%,${right} 100%)!important;color:#16304a!important;`;
}

function dayTileClass(d, k) {
  const e = baseEntry(k), extra = supplements(k);
  if (e.status === 'Férias') return 'vacation';
  if (e.status === 'Falta' || e.status === 'Falta com retribuição') return 'absent';
  if (extra.length) return 'extra';
  return rules?.holidays?.[k] ? 'holiday' : rest(d) ? 'rest' : 'work';
}

function annualCalendar(y) {
  let result = '<div class="card"><h2>Calendário anual · ' + y + '</h2><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px">';
  for (let m = 0; m < 12; m++) {
    const first = new Date(y, m, 1), offset = weekday(first) - 1, count = new Date(y, m + 1, 0).getDate();
    let days = '';
    for (let i = 0; i < offset; i++) days += '<span></span>';
    for (let n = 1; n <= count; n++) {
      const d = new Date(y, m, n), k = key(d), cls = dayTileClass(d, k);
      days += `<button type="button" class="day ${cls}" data-day="${k}" style="min-height:27px;font-size:11px;padding:0;${dayTileStyle(k)}${selectedDays.has(k) ? 'outline:3px solid #0a76d3;outline-offset:-2px;' : ''}">${n}</button>`;
    }
    result += `<div style="min-width:0"><b>${first.toLocaleDateString('pt-PT', { month: 'long' })}</b><div class="days" style="gap:2px">${days}</div></div>`;
  }
  return result + '</div></div>';
}

function calendar() {
  const y = month.getFullYear(), m = month.getMonth(), offset = weekday(new Date(y, m, 1)) - 1, count = new Date(y, m + 1, 0).getDate();
  let cells = '';
  for (let i = 0; i < offset; i++) cells += '<span class="day blank"></span>';
  for (let n = 1; n <= count; n++) {
    const d = new Date(y, m, n), k = key(d), cls = dayTileClass(d, k);
    cells += `<button type="button" class="day ${cls}" data-day="${k}" style="${dayTileStyle(k)}${selectedDays.has(k) ? 'outline:3px solid #0a76d3;outline-offset:-2px;' : ''}">${n}</button>`;
  }
  const countSuggestions = Math.max(0, Math.min(5, num(state.suggestions[mk(y, m + 1)])));
  return `${monthBar()}<h1>Calendário</h1>
  <div class="card">
    <label class="check"><input type="checkbox" id="multiMode" ${multiSelect ? 'checked' : ''}> Selecionar vários dias</label>
    ${multiSelect ? `<p>${selectedDays.size} dia(s) selecionado(s)</p>
      <select id="multiStatus">
        <option>Férias</option>
        <option>Falta</option>
        <option>Falta com retribuição</option>
        <option>Trabalho suplementar</option>
      </select>
      <div id="multiAbsenceBox" style="display:none">
        <label>Período da falta</label>
        <select id="multiAbsenceScope">
          <option value="Dia completo">Dia completo</option>
          <option value="Horas">Horas</option>
        </select>
        <div id="multiAbsenceFullModeWrap">
          <label>Tipo de dia completo</label>
          <select id="multiAbsenceFullMode">
            <option value="Dia civil">Dia civil</option>
            <option value="Jornada de trabalho">Jornada de trabalho</option>
          </select>
        </div>
        <div id="multiAbsenceHoursWrap" style="display:none">
          <label>Hora de início da falta</label>
          <input id="multiAbsenceStart" type="time">
          <label>Duração da falta (horas)</label>
          <input id="multiAbsenceDuration" inputmode="decimal" value="1">
        </div>
      </div>
      <div id="multiPaidFields" style="display:none">
        <label>Período da falta</label>
        <select id="multiPaidScope">
          <option>Dia completo</option>
          <option>Horas</option>
        </select>
        <div id="multiPaidHours" style="display:none">
          <label>Hora de início da falta</label>
          <input id="multiPaidStart" type="time">
          <label>Duração da falta (horas)</label>
          <input id="multiPaidDuration" inputmode="decimal" value="1">
        </div>
      </div>
      <div id="multiExtraFields" style="display:none">
        <label>Hora de início</label>
        <input id="multiExtraStart" type="time" value="23:00">
        <label>Duração total de presença (horas)</label>
        <input id="multiExtraDuration" inputmode="decimal" value="4">
        <label class="check"><input id="multiExtraPause" type="checkbox"> Descontar 30 minutos de pausa</label>
        <label>Destino</label>
        <select id="multiExtraPayment">
          <option>Receber dinheiro</option>
          <option>Banco de horas</option>
        </select>
      </div>
      <button type="button" class="primary" id="multiApply">Aplicar aos dias selecionados</button>
      <button type="button" class="secondary" id="multiClear">Limpar seleção</button>` : ''}
  </div>
  <div class="toggle">
    <button type="button" id="calendarMonthly" class="${!calendarAnnual ? 'active' : ''}">Mensal</button>
    <button type="button" id="calendarYearly" class="${calendarAnnual ? 'active' : ''}">Anual</button>
  </div>
  ${calendarAnnual ? annualCalendar(y) : `
    <p class="muted">Seleciona um dia para registar a ocorrência.</p>
    <div class="card">
      <div class="week">${['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(x => `<span>${x}</span>`).join('')}</div>
      <div class="days">${cells}</div>
    </div>
    <div class="legend">${[['#e3e7eb', 'Trabalho'], ['#ffc988', 'Folga'], ['#fff09c', 'Feriado'], ['#ffabab', 'Falta'], ['#b9ebc7', 'Férias'], ['#a8ceff', 'Suplementar']].map(([c, t]) => `<span><i class="dot" style="background:${c}"></i>${t}</span>`).join('')}</div>
    <div class="card">
      <h2>⭐ Sugestões de melhoria implementadas (prémio)</h2>
      <div class="step">
        <button id="minus" aria-label="Retirar sugestão">−</button>
        <b id="suggestCount">${countSuggestions} / 5</b>
        <button id="plus" aria-label="Adicionar sugestão">+</button>
      </div>
      <div class="stars">${'★'.repeat(countSuggestions)}${'☆'.repeat(5 - countSuggestions)}</div>
      ${row('Prémio do mês', eur(countSuggestions * 30))}
    </div>`}
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0">
    <button type="button" class="secondary ms-modern-blue-btn" data-tab="vacations" style="margin:0;font-weight:700">🏖️ Gestão de férias</button>
    <button type="button" class="secondary ms-modern-blue-btn" data-tab="bank" style="margin:0;font-weight:700">🏦 Banco de horas</button>
  </div>
  <button id="resetMonth" type="button" class="ms-danger-btn" style="width:100%;padding:14px;border-radius:12px;margin:10px 0">Repor mês</button>`;
}

function annual() {
  const y = month.getFullYear(), max = annualMode === 'elapsed' ? month.getMonth() + 1 : 12;
  let gross = 0, net = 0, irs = 0, ss = 0;
  const rows = [];
  for (let m = 1; m <= max; m++) {
    const c = calc(y, m);
    gross += c.gross;
    net += c.net;
    irs += c.irs;
    ss += c.ss;
    rows.push(row(new Date(y, m - 1, 1).toLocaleDateString('pt-PT', { month: 'long' }), eur(c.net)));
  }
  if (annualMode === 'elapsed') rows.reverse();
  const details = rows.join('');
  return `${monthBar()}<h1>Rendimento anual</h1>
  <div class="toggle">
    <button data-mode="elapsed" class="${annualMode === 'elapsed' ? 'active' : ''}">Meses decorridos</button>
    <button data-mode="all" class="${annualMode === 'all' ? 'active' : ''}">Ano completo</button>
  </div>
  <div class="card">
    ${row('Bruto anual', eur(gross))}
    ${row('IRS anual', eur(irs))}
    ${row('Segurança Social', eur(ss))}
    ${row('Líquido anual', eur(net))}
  </div>
  <div class="card"><h2>Detalhe mensal</h2>${details || '<p>Sem meses decorridos.</p>'}</div>
  <p class="muted">Ano completo: projeção dos 12 meses com os registos atuais. Não é um extrato de pagamentos efetivos.</p>`;
}

function settings() {
  const s = state.settings;
  const options = (from, to, val) => Array.from({ length: to - from + 1 }, (_, i) => {
    const x = from + i;
    return `<option value="${x}" ${+val === x ? 'selected' : ''}>${x}</option>`;
  }).join('');
  const shiftOpts = val => SHIFT_OPTIONS.map(o => `<option value="${o.value}" ${String(val) === o.value ? 'selected' : ''}>${o.label}</option>`).join('');
  const mealDayOpts = val => MEAL_DAY_OPTIONS.map(o => `<option value="${o.value}" ${String(val) === o.value ? 'selected' : ''}>${o.label}</option>`).join('');
  const maritalOpts = val => ['Não casado', 'Casado (1 titular)', 'Casado (2 titulares)'].map((x, i) => `<option value="${i}" ${+val === i ? 'selected' : ''}>${x}</option>`).join('');

  const monthChoices = monthOptionList().map(item => {
    const disabledAttr = item.used ? 'disabled' : '';
    const suffix = item.used ? ' (já ocupado)' : '';
    return `<label class="check" style="margin:6px 0;opacity:${item.used ? '.5' : '1'}"><input type="checkbox" name="prevMonths" value="${escapeHtml(item.ym)}" ${disabledAttr}><span>${escapeHtml(item.label)}${escapeHtml(suffix)}</span></label>`;
  }).join('');

  const prevListHtml = (state.previousSalaries || []).length
    ? state.previousSalaries.map((x, i) => {
        const extras = [];
        if (+x.seniority !== +s.seniority) extras.push(`${escapeHtml(x.seniority)} diut.`);
        if (+x.shift !== +s.shift) extras.push(escapeHtml(shiftLabel(x.shift)));
        if (x.marital !== undefined && +x.marital !== +s.marital) extras.push('est. civil');
        if (x.depend !== undefined && +x.depend !== +s.depend) extras.push(`${escapeHtml(x.depend)} dep.`);
        const extraTxt = extras.length ? ` · <small class="muted">${extras.join(' · ')}</small>` : '';
        return `<div class="row" style="gap:10px;align-items:center"><span><b>${eur(num(x.base))}</b>${extraTxt}<br><small class="muted">Meses: ${escapeHtml((x.months || []).join(', '))}</small></span><button type="button" data-delete-prev="${i}" class="ms-danger-btn">Eliminar</button></div>`;
      }).join('')
    : '<p>Sem salários base antigos registados. Os meses sem registo usam o salário base atual.</p>';

  return `<h1>Definições</h1>
  <form id="settingsForm">
    <div class="card">
      <label>Salário base atual (€)</label>
      <input name="base" inputmode="decimal" value="${s.base}">
      <label>Número de diuturnidades (42,81 € cada)</label>
      <select name="seniority">${options(0, 4, s.seniority)}</select>
      <label>Turno</label>
      <select name="shift">${shiftOpts(s.shift)}</select>
      <label>Recebe subsídio de alimentação?</label>
      <select name="mealAllowance" id="mealAllowance">
        <option value="false" ${s.mealAllowance !== 'true' ? 'selected' : ''}>Não</option>
        <option value="true" ${s.mealAllowance === 'true' ? 'selected' : ''}>Sim</option>
      </select>
      <div id="mealDaysWrap" class="${s.mealAllowance === 'true' ? '' : 'hidden'}">
        <label>Quantos dias vai receber subsídio de alimentação?</label>
        <select name="mealAllowanceDays" id="mealAllowanceDays">${mealDayOpts(s.mealAllowanceDays)}</select>
      </div>
      <label>Situação fiscal</label>
      <select name="marital">${maritalOpts(s.marital)}</select>
      <label>Dependentes</label>
      <select name="depend">${options(0, 5, s.depend)}</select>
      <label>IRS Jovem</label>
      <select name="youth" id="youth">
        <option value="false" ${s.youth !== 'true' ? 'selected' : ''}>Não</option>
        <option value="true" ${s.youth === 'true' ? 'selected' : ''}>Sim</option>
      </select>
      <div id="youthFields">
        <label>Ano de IRS Jovem</label>
        <select name="youthYear">${options(1, 10, s.youthYear)}</select>
      </div>
    </div>
    <p>IRS Jovem: simulação de retenção, sujeita a elegibilidade e limite anual de isenção. Não equivale à liquidação final.</p>
    <button class="primary" type="submit" style="margin-bottom:14px">Guardar definições</button>
    <div class="card">
      <h2>Aparência</h2>
      <label for="interfaceTheme">Paleta de cores</label>
      <select name="interfaceTheme" id="interfaceTheme">
        <option value="modern" ${(!s.interfaceTheme || s.interfaceTheme === 'modern') ? 'selected' : ''}>Modern Finance</option>
        <option value="dark" ${s.interfaceTheme === 'dark' ? 'selected' : ''}>Dark Premium</option>
        <option value="emerald" ${s.interfaceTheme === 'emerald' ? 'selected' : ''}>Emerald Mint</option>
        <option value="ocean" ${s.interfaceTheme === 'ocean' ? 'selected' : ''}>Ocean Breeze</option>
        <option value="sunset" ${s.interfaceTheme === 'sunset' ? 'selected' : ''}>Sunset Amber</option>
        <option value="oled" ${s.interfaceTheme === 'oled' ? 'selected' : ''}>Midnight OLED</option>
      </select>
      <label class="check" style="margin-top:12px">
        <input type="checkbox" name="snowEffect" value="true" ${s.snowEffect === 'true' ? 'checked' : ''}>
        <span>❄️ Efeito de neve no ecrã</span>
      </label>
    </div>
  </form>
  <div class="card">
    <h2>Histórico salarial</h2>
    <div id="prevSalaryList">${prevListHtml}</div>
    <form id="prevSalaryForm" style="margin-top:12px">
      <label>Salário base antigo (€)</label>
      <input name="base" inputmode="decimal" value="${s.base}" required>
      <label>Meses</label>
      <div style="max-height:210px;overflow:auto;border:1px solid #c5d4e2;border-radius:10px;padding:8px 10px">${monthChoices}</div>
      <div style="margin:12px 0">
        <button type="button" id="togglePrevExtra" class="secondary" style="width:100%;font-weight:700">${prevExtraOpen ? '− Ocultar mais opções' : '+ Mais opções'}</button>
      </div>
      <div id="prevExtraPanel" class="${prevExtraOpen ? '' : 'hidden'}" style="border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:12px">
        <label>Diuturnidades</label>
        <select name="seniority">${options(0, 4, s.seniority)}</select>
        <label>Turno</label>
        <select name="shift">${shiftOpts(s.shift)}</select>
        <label>Dependentes</label>
        <select name="depend">${options(0, 5, s.depend)}</select>
        <label>Estado civil</label>
        <select name="marital">${maritalOpts(s.marital)}</select>
      </div>
      <button class="primary" type="submit">Adicionar base antigo</button>
    </form>
  </div>
  <div class="card">
    <h2>Cópia de segurança</h2>
    <button id="export" class="secondary">Exportar registos (JSON)</button>
    <label>Importar registos</label>
    <input id="import" type="file" accept=".json,application/json">
  </div>
  <div class="card">
    <button type="button" id="resetAll" class="ms-danger-btn" style="width:100%;padding:14px;border-radius:12px">Repor aplicação</button>
  </div>`;
}

function periodOccurrences(y, m) {
  const faltas = [], fhd = [], ferias = [], extras = [];
  let fhdHoursTotal = 0;
  for (let d = new Date(y, m - 2, 16), end = new Date(y, m - 1, 15); d <= end; d.setDate(d.getDate() + 1)) {
    const k = key(d);
    const label = d.toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' });
    const entry = baseEntry(k);
    if (entry.status === 'Falta') {
      const modeLabel = entry.absenceScope === 'Horas'
        ? `${num(entry.absenceDuration)}h`
        : (entry.absenceFullMode === 'Jornada de trabalho' ? 'Jornada de trabalho' : 'Dia civil');
      faltas.push(`${label} (Falta · ${modeLabel})`);
    } else if (entry.status === 'Falta com retribuição') {
      faltas.push(`${label} (${entry.status})`);
    }
    if (entry.status === 'FHD') faltas.push(`${label} (FHD)`);
    if (entry.status === 'Férias') ferias.push(label);
    const sups = supplements(k);
    if (sups.length) {
      const hrs = sups.reduce((acc, x) => acc + num(x.duration), 0);
      extras.push(`${label} (${hrs}h)`);
    }
    if (dayEntries(k).some(e => e.status === 'FHD')) {
      const fh = fhdHours(d);
      fhdHoursTotal += fh;
      fhd.push(`${label} (${fh.toFixed(2)}h)`);
    }
  }
  return { faltas, fhd, fhdHours: Math.round(fhdHoursTotal * 100) / 100, ferias, extras };
}

function periodHolidays(y, m) {
  const list = [];
  const weekdayShort = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const original = state.settings;
  try {
    for (let d = new Date(y, m - 2, 16), end = new Date(y, m - 1, 15); d <= end; d.setDate(d.getDate() + 1)) {
      const k = key(d);
      if (!rules?.holidays?.[k]) continue;
      state.settings = { ...original, ...profileAt(d) };
      const isWorkDay = !rest(d) && Boolean(schedule(d));
      list.push({
        shortLabel: `${weekdayShort[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`,
        isWorkDay
      });
    }
  } finally {
    state.settings = original;
  }
  return list;
}

const MONTH_NAME_TOKENS = [
  ['janeiro', 1],
  ['fevereiro', 2],
  ['marco', 3],
  ['abril', 4],
  ['maio', 5],
  ['junho', 6],
  ['julho', 7],
  ['agosto', 8],
  ['setembro', 9],
  ['outubro', 10],
  ['novembro', 11],
  ['dezembro', 12]
];

function extractMentionedMonths(normalizedQuestion) {
  const q = normalizedQuestion;
  const baseRef = new Date(month.getFullYear(), month.getMonth(), 1);
  const matches = [];

  const relPatterns = [
    { re: /\b(mes passado|mes anterior|ultimo mes)\b/g, offset: -1 },
    { re: /\b(proximo mes|mes seguinte|mes que vem)\b/g, offset: 1 },
    { re: /\b(este mes|mes atual|neste mes)\b/g, offset: 0 }
  ];
  for (const { re, offset } of relPatterns) {
    let m;
    while ((m = re.exec(q)) !== null) {
      const d = new Date(baseRef.getFullYear(), baseRef.getMonth() + offset, 1);
      matches.push({ idx: m.index, y: d.getFullYear(), m: d.getMonth() + 1, explicit: true });
    }
  }

  for (const [name, mIdx] of MONTH_NAME_TOKENS) {
    const re = new RegExp(`\\b${name}(?:\\s+(?:de\\s+)?(20\\d{2}))?\\b`, 'g');
    let m;
    while ((m = re.exec(q)) !== null) {
      const y = m[1] ? Number(m[1]) : baseRef.getFullYear();
      matches.push({ idx: m.index, y, m: mIdx, explicit: true });
    }
  }

  matches.sort((a, b) => a.idx - b.idx);
  const unique = [];
  for (const item of matches) {
    if (!unique.some(u => u.y === item.y && u.m === item.m)) {
      unique.push({ y: item.y, m: item.m, explicit: true });
    }
  }
  return unique;
}

function aiActionButtonsHtml({ targetTab = null, tabLabel = '', targetMonth = null } = {}) {
  const allowed = ['salary', 'calendar', 'simulator', 'bank', 'vacations', 'annual', 'compare', 'settings'];
  const btns = [];
  if (targetMonth && targetMonth.explicit) {
    const mName = new Date(targetMonth.y, targetMonth.m - 1, 1).toLocaleDateString('pt-PT', { month: 'short', year: 'numeric' });
    btns.push(`<button type="button" data-ai-set-month="${targetMonth.y}-${String(targetMonth.m).padStart(2, '0')}" style="border:1px solid var(--primary,#123d70);border-radius:10px;padding:5px 10px;background:var(--card,#fff);color:var(--primary,#123d70);font-size:11.5px;font-weight:700;cursor:pointer">📅 Mudar para ${escapeHtml(mName)}</button>`);
  }
  if (targetTab && allowed.includes(targetTab)) {
    btns.push(`<button type="button" data-ai-nav="${targetTab}" style="border:0;border-radius:10px;padding:6px 11px;background:var(--primary,#123d70);color:#fff;font-size:11.5px;font-weight:700;cursor:pointer">${escapeHtml(tabLabel)}</button>`);
  }
  return btns.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">${btns.join('')}</div>` : '';
}

function fmtSignedHours(val) {
  if (Math.abs(val) < 0.005) return '0,00 h';
  return `${val > 0 ? '+' : ''}${val.toFixed(2).replace('.', ',')} h`;
}

// Regras de simulação de faltas na IA exclusivamente para 3.º, 4.º e 5.º turno (sem pausas; +30m refeição na hora de saída).
const SHIFT_ABSENCE_DAYS = {
  3: [
    { dayKey: 'segunda', label: 'Segunda', hours: 6.5, window: '23:00–06:00' },
    { dayKey: 'terca', label: 'Terça', hours: 6.5, window: '23:00–06:00' },
    { dayKey: 'quarta', label: 'Quarta', hours: 6.5, window: '23:00–06:00' },
    { dayKey: 'quinta', label: 'Quinta', hours: 6.5, window: '23:00–06:00' },
    { dayKey: 'sexta', label: 'Sexta', hours: 8.0, window: '23:00–08:30' }
  ],
  4: [
    { dayKey: 'sabado', label: 'Sábado', hours: 9.0, endTime: '09:30' },
    { dayKey: 'domingo', label: 'Domingo', hours: 9.0, endTime: '09:30' },
    { dayKey: 'segunda', label: 'Segunda', hours: 6.5, endTime: '06:00' },
    { dayKey: 'terca', label: 'Terça', hours: 6.5, endTime: '06:00' },
    { dayKey: 'quarta', label: 'Quarta', hours: 6.5, endTime: '06:00' }
  ],
  5: [
    { dayKey: 'quinta', label: 'Quinta', hours: 6.5, window: '23:00–06:00' },
    { dayKey: 'sexta', label: 'Sexta', hours: 6.5, window: '23:00–06:00' },
    { dayKey: 'sabado', label: 'Sábado', hours: 10.0, window: '19:30–06:00' },
    { dayKey: 'domingo', label: 'Domingo', hours: 10.0, window: '19:30–06:00' }
  ]
};

function detectShiftAbsenceDay(normalizedQ, shiftNum) {
  const options = SHIFT_ABSENCE_DAYS[shiftNum] || [];
  for (const opt of options) {
    const token = opt.dayKey === 'terca' ? /\bter(?:ca|ça)\b/ : new RegExp(`\\b${opt.dayKey}\\b`);
    if (token.test(normalizedQ)) return opt;
  }
  return null;
}

function isShiftAbsenceFollowUp(normalizedQ, shiftNum) {
  if (![3, 4, 5].includes(shiftNum)) return false;
  if (detectShiftAbsenceDay(normalizedQ, shiftNum)) return true;
  const prevBot = [...aiMessages].reverse().find(m => m.role === 'bot')?.text || '';
  const prevNorm = prevBot.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return prevNorm.includes('em que dia vai faltar') && /\b(segunda|terca|terça|quarta|quinta|sexta|sabado|sábado|domingo)\b/.test(normalizedQ);
}

function formatShiftAbsenceResult({ daysCount, dayOpt, shiftNum, monthLabel, rate, s, c, y, m, topAlert, target }) {
  const hoursPerDay = dayOpt.hours;
  const missedHours = Math.round(daysCount * hoursPerDay * 100) / 100;
  const lostBase = Math.round(missedHours * rate * 100) / 100;
  const monthlyShiftPay = shiftNum === 0 ? 0 : (num(s.base) + num(s.seniority) * 42.81) * 0.1;

  const workDaysInPeriod = (() => {
    let count = 0;
    for (let dIter = new Date(y, m - 2, 16), endIter = new Date(y, m - 1, 15); dIter <= endIter; dIter.setDate(dIter.getDate() + 1)) {
      if (!rest(dIter) && !rules?.holidays?.[key(dIter)] && schedule(dIter)) count += 1;
    }
    return count;
  })();
  const defaultHoursPerDay = Math.round((shiftDivisor(shiftNum) / 5) * 100) / 100;
  const periodHours = workDaysInPeriod * defaultHoursPerDay;
  const lostShift = periodHours > 0 ? Math.round((monthlyShiftPay * missedHours / periodHours) * 100) / 100 : 0;
  const lostMeal = s.mealAllowance === 'true' && s.mealAllowanceDays === 'all' && c.mealPay > 0 ? Math.round(daysCount * MEAL_ALLOWANCE_PER_DAY * 100) / 100 : 0;
  const totalLost = Math.round((lostBase + lostShift + lostMeal) * 100) / 100;

  aiFollowUps = ['Resumo do mês', 'Ocorrências do mês', 'Simular 3h extra', 'Rendimento anual'];
  const scheduleInfo = dayOpt.window ? ` (${dayOpt.window})` : (dayOpt.endTime ? ` (saída ${dayOpt.endTime})` : '');
  return `${topAlert}<b>Faltar ${daysCount} dia(s) (${dayOpt.label}${scheduleInfo} · ${shiftNum}° turno) em ${monthLabel}: -${eur(totalLost)} brutos.</b><br>• Base: -${eur(lostBase)} (${missedHours.toFixed(2)}h × ${eur(rate)})<br>• Desconto subsídio de turno: -${eur(lostShift)}${lostMeal ? `<br>• Alimentação: -${eur(lostMeal)}` : ''}${aiActionButtonsHtml({ targetTab: 'calendar', tabLabel: 'Ir para Calendário', targetMonth: target })}`;
}

// Respostas curtas, diretas e estruturadas em português de Portugal
function answerCalculationQuestion(question) {
  const rawQ = String(question || '').trim();
  const q = rawQ.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const mentioned = extractMentionedMonths(q);
  const target = mentioned[0] || { y: month.getFullYear(), m: month.getMonth() + 1, explicit: false };
  const y = target.y, m = target.m;
  const monthLabel = new Date(y, m - 1, 1).toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });
  const calKey = `${y}-${String(m).padStart(2, '0')}`;
  const activeProfile = profileForCalendarMonth(calKey);
  const s = { ...state.settings, ...activeProfile };
  const c = calc(y, m);
  const div = shiftDivisor(s.shift);
  const rate = (num(s.base) + num(s.seniority) * 42.81) * 12 / (div * 52);
  const bankSaldo = fhdBalance();
  const occ = periodOccurrences(y, m);

  const alerts = [];
  if (bankSaldo < -1e-8) alerts.push(`⚠️ Saldo banco negativo (${bankSaldo.toFixed(2)} h)`);
  if (c.extraDays >= 4) alerts.push(`⚠️ ${c.extraDays} dias com suplementar`);
  const topAlert = alerts.length ? `<b>${alerts.join(' · ')}</b><br>` : '';

  if (
    q.includes('helder') ||
    q.includes('pedro') ||
    q.includes('mario') ||
    q.includes('criador') ||
    q.includes('quem criou') ||
    q.includes('quem fez') ||
    q.includes('equipa') ||
    q.includes('autor') ||
    q.includes('desenvolveu')
  ) {
    aiFollowUps = ['Resumo do mês', 'Rendimento anual', 'Julho vs agosto', 'Feriados do mês'];
    if (q.includes('helder') && !q.includes('pedro') && !q.includes('mario')) {
      return `<b>Hélder</b> é o criador e programador responsável pelo desenvolvimento do <b>Meu Salário</b> (GitHub: <b>Gundes</b>).`;
    }
    if (q.includes('pedro') && !q.includes('helder') && !q.includes('mario')) {
      return `<b>Pedro</b> é o idealizador do <b>Meu Salário</b>, tendo concebido a ideia original da aplicação.`;
    }
    if (q.includes('mario') && !q.includes('helder') && !q.includes('pedro')) {
      return `<b>Mário</b> é o colaborador que prestou apoio importante com informações de regras e horários no desenvolvimento do <b>Meu Salário</b>.`;
    }
    return `<b>Equipa / Créditos do Meu Salário:</b><br>• <b>Pedro</b>: idealizador da aplicação<br>• <b>Hélder (Gundes)</b>: criador e programador<br>• <b>Mário</b>: colaborador com informações de regras e horários`;
  }

  if (
    q.includes('ola') ||
    q.includes('olá') ||
    q.includes('bom dia') ||
    q.includes('boa tarde') ||
    q.includes('boa noite') ||
    q.includes('tudo bem') ||
    q.includes('quem es') ||
    q.includes('ajuda') ||
    q === '?'
  ) {
    aiFollowUps = ['Resumo do mês', 'Rendimento anual', 'Julho vs agosto', 'Feriados do mês'];
    return `${topAlert}Olá! Posso ajudar com cálculos e dados do <b>Meu Salário</b>. Experimenta perguntar:<br>• "Qual o líquido de agosto?" ou "Salário do mês passado"<br>• "Rendimento anual" ou "Comparar julho e agosto"<br>• "Quantas horas noturnas tenho?" ou "Feriados do mês"<br>• "Simular 4h extra na folga" ou "Faltar 1 dia"`;
  }

  // Comparação entre dois meses (ex.: "comparar julho e agosto", "julho vs agosto", "diferença entre junho e julho")
  const isCompareAsk =
    mentioned.length >= 2 ||
    (q.includes('compar') && mentioned.length >= 2) ||
    /\bvs\b/.test(q) ||
    q.includes('diferenca entre');

  if (isCompareAsk && mentioned.length >= 2) {
    const p1 = mentioned[0], p2 = mentioned[1];
    const c1 = calc(p1.y, p1.m), c2 = calc(p2.y, p2.m);
    const n1 = new Date(p1.y, p1.m - 1, 1).toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });
    const n2 = new Date(p2.y, p2.m - 1, 1).toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });
    const diffNet = c2.net - c1.net;
    const diffGross = c2.gross - c1.gross;
    const diffNight = (c2.regularHours + c2.extraNight) - (c1.regularHours + c1.extraNight);
    aiFollowUps = ['Resumo do mês', 'Rendimento anual', 'Ocorrências do mês', 'Saldo do banco de horas'];
    return `${topAlert}<b>Comparação ${n1} vs ${n2}:</b><br>• Líquido: ${eur(c1.net)} → ${eur(c2.net)} (<b>${fmtSignedEur(diffNet)}</b>)<br>• Bruto: ${eur(c1.gross)} → ${eur(c2.gross)} (<b>${fmtSignedEur(diffGross)}</b>)<br>• Noturnas: ${(c1.regularHours + c1.extraNight).toFixed(2)}h → ${(c2.regularHours + c2.extraNight).toFixed(2)}h (<b>${fmtSignedHours(diffNight)}</b>)${aiActionButtonsHtml({ targetTab: 'annual', tabLabel: 'Ver rendimento anual', targetMonth: p2 })}`;
  }

  // Rendimento anual / projeção até ao fim do ano
  if (q.includes('anual') || q.includes('ano inteiro') || q.includes('ano completo') || q.includes('fim do ano') || q.includes('projecao')) {
    const isAllYear = q.includes('completo') || q.includes('inteiro') || q.includes('fim do ano') || q.includes('projecao');
    const maxM = isAllYear ? 12 : Math.max(1, month.getMonth() + 1);
    let sumGross = 0, sumNet = 0, sumIrs = 0, sumSs = 0;
    for (let idx = 1; idx <= maxM; idx++) {
      const cm = calc(y, idx);
      sumGross += cm.gross;
      sumNet += cm.net;
      sumIrs += cm.irs;
      sumSs += cm.ss;
    }
    const modeLabel = isAllYear ? `Ano completo (${y})` : `Meses decorridos até ${new Date(y, maxM - 1, 1).toLocaleDateString('pt-PT', { month: 'long' })} (${y})`;
    aiFollowUps = ['Ano completo', 'Resumo do mês', 'Quanto vou receber no próximo mês?', 'Saldo do banco de horas'];
    return `${topAlert}<b>${modeLabel}:</b><br>• Líquido: <b>${eur(sumNet)}</b><br>• Bruto: ${eur(sumGross)}<br>• Descontos: ${eur(sumIrs + sumSs)} (IRS ${eur(sumIrs)} + SS ${eur(sumSs)})${aiActionButtonsHtml({ targetTab: 'annual', tabLabel: 'Abrir Rendimento anual', targetMonth: { y, m: maxM, explicit: true } })}`;
  }

  // Férias
  if (q.includes('feria')) {
    const vac = vacationStats(y);
    aiFollowUps = ['Resumo do mês', 'Ocorrências do mês', 'Rendimento anual', 'Saldo do banco de horas'];
    return `${topAlert}<b>Férias em ${y}:</b><br>• Disponíveis: <b>${vac.left} dias</b> (${vac.days} marcados de ${vac.allowance} dias)${aiActionButtonsHtml({ targetTab: 'vacations', tabLabel: 'Abrir Gestão de férias', targetMonth: target })}`;
  }

  // Banco de horas / FHD
  if (q.includes('banco') || q.includes('fhd')) {
    const entries = bankLedger();
    const earned = entries.reduce((acc, item) => acc + Math.max(0, item.hours), 0);
    const used = entries.reduce((acc, item) => acc + Math.max(0, -item.hours), 0);
    aiFollowUps = ['Resumo do mês', 'Ocorrências do mês', 'Simular 4h extra', 'Rendimento anual'];
    return `${topAlert}<b>Banco de horas:</b><br>• Saldo atual: <b>${bankSaldo.toFixed(2)} h</b><br>• Acumuladas: ${earned.toFixed(2)} h · Saídas FHD: ${used.toFixed(2)} h${aiActionButtonsHtml({ targetTab: 'bank', tabLabel: 'Abrir Banco de horas', targetMonth: target })}`;
  }

  // Feriados no período do mês
  if (q.includes('feriado')) {
    const hols = periodHolidays(y, m);
    aiFollowUps = ['Resumo do mês', 'Ocorrências do mês', 'Faltar 1 dia', 'Rendimento anual'];
    if (!hols.length) {
      return `${topAlert}<b>Feriados (${monthLabel}, 16 a 15):</b><br>• Nenhum feriado registado neste período.${aiActionButtonsHtml({ targetTab: 'calendar', tabLabel: 'Ver Calendário', targetMonth: target })}`;
    }
    const items = hols.map(h => `${h.shortLabel} (${h.isWorkDay ? 'dia útil' : 'folga/sem turno'})`).join(', ');
    return `${topAlert}<b>Feriados (${monthLabel}, 16 a 15):</b> ${hols.length} dia(s)<br>• ${escapeHtml(items)}${aiActionButtonsHtml({ targetTab: 'calendar', tabLabel: 'Ver Calendário', targetMonth: target })}`;
  }

  // Ocorrências / faltas / trabalho suplementar no período
  if (q.includes('ocorrencia') || q.includes('falta') || q.includes('suplementar') || q.includes('extra')) {
    const extraNumMatch = q.match(/(\d+(?:[.,]\d+)?)\s*h/);
    if (extraNumMatch && (q.includes('simul') || q.includes('se fizer') || q.includes('fizer') || q.includes('extra') || q.includes('suplementar'))) {
      const hrs = Math.max(0.25, Math.min(24, num(extraNumMatch[1])));
      const onRestDay = q.includes('folga') || q.includes('descanso');
      const startClock = q.includes('noite') || q.includes('23') ? '23:00' : '08:00';
      const simDate = new Date(y, m - 1, 1);
      const prev = state.settings;
      state.settings = { ...s, shift: onRestDay ? '1' : s.shift };
      let simRes;
      try {
        simRes = supplement(simDate, {
          status: 'Trabalho suplementar',
          extraStart: startClock,
          duration: String(hrs),
          breakPunch: false,
          payment: 'Receber dinheiro'
        }, rate);
      } finally {
        state.settings = prev;
      }
      aiFollowUps = ['Resumo do mês', 'Simular 4h extra na folga', 'Ocorrências do mês', 'Rendimento anual'];
      return `${topAlert}<b>Simulação ${hrs}h extra (${onRestDay ? 'dia de folga' : 'dia útil'} · ${monthLabel}):</b><br>• Pagamento bruto estimado: <b>${eur(simRes.pay)}</b><br>• Noturnas geradas: ${simRes.night.toFixed(2)} h · Valor hora: ${eur(rate)}${aiActionButtonsHtml({ targetTab: 'simulator', tabLabel: 'Abrir Simulador', targetMonth: target })}`;
    }

    // Simulação de falta ("faltar X dias", "se faltar", "desconto de faltar")
    const shiftNum = +s.shift;
    const isAbsenceSim =
      q.includes('faltar') ||
      q.includes('se faltar') ||
      q.includes('quanto desconto') ||
      q.includes('quanto perco') ||
      isShiftAbsenceFollowUp(q, shiftNum);

    if (isAbsenceSim) {
      const dayMatch = q.match(/(\d+)\s*dia/);
      const daysCount = dayMatch ? Math.max(1, Math.min(31, parseInt(dayMatch[1], 10))) : 1;

      if ([3, 4, 5].includes(shiftNum)) {
        const dayOpt = detectShiftAbsenceDay(q, shiftNum);
        if (!dayOpt) {
          const dayNames = (SHIFT_ABSENCE_DAYS[shiftNum] || []).map(opt => opt.label.toLowerCase()).join(', ');
          aiFollowUps = ['Segunda', 'Terça', 'Quarta', 'Sexta'];
          return `${topAlert}No <b>${shiftNum}° turno</b>, em que dia vai faltar? (${dayNames})`;
        }
        return formatShiftAbsenceResult({ daysCount, dayOpt, shiftNum, monthLabel, rate, s, c, y, m, topAlert, target });
      }

      const hoursPerDay = Math.round((div / 5) * 100) / 100;
      const missedHours = Math.round(daysCount * hoursPerDay * 100) / 100;
      const lostBase = Math.round(missedHours * rate * 100) / 100;
      const monthlyShiftPay = +s.shift === 0 ? 0 : (num(s.base) + num(s.seniority) * 42.81) * 0.1;
      const workDaysInPeriod = (() => {
        let count = 0;
        for (let dIter = new Date(y, m - 2, 16), endIter = new Date(y, m - 1, 15); dIter <= endIter; dIter.setDate(dIter.getDate() + 1)) {
          if (!rest(dIter) && !rules?.holidays?.[key(dIter)] && schedule(dIter)) count += 1;
        }
        return count;
      })();
      const periodHours = workDaysInPeriod * hoursPerDay;
      const lostShift = periodHours > 0 ? Math.round((monthlyShiftPay * missedHours / periodHours) * 100) / 100 : 0;
      const lostMeal = s.mealAllowance === 'true' && s.mealAllowanceDays === 'all' && c.mealPay > 0 ? Math.round(daysCount * MEAL_ALLOWANCE_PER_DAY * 100) / 100 : 0;
      const totalLost = Math.round((lostBase + lostShift + lostMeal) * 100) / 100;
      aiFollowUps = ['Resumo do mês', 'Ocorrências do mês', 'Simular 3h extra', 'Rendimento anual'];
      return `${topAlert}<b>Faltar ${daysCount} dia(s) (${shiftLabel(s.shift)}) em ${monthLabel}: -${eur(totalLost)} brutos.</b><br>• Base: -${eur(lostBase)} (${missedHours.toFixed(2)}h × ${eur(rate)})<br>• Desconto subsídio de turno: -${eur(lostShift)}${lostMeal ? `<br>• Alimentação: -${eur(lostMeal)}` : ''}${aiActionButtonsHtml({ targetTab: 'calendar', tabLabel: 'Ir para Calendário', targetMonth: target })}`;
    }

    aiFollowUps = ['Resumo do mês', 'Feriados do mês', 'Saldo do banco de horas', 'Rendimento anual'];
    return `${topAlert}<b>Ocorrências em ${monthLabel} (16 a 15):</b><br>• Faltas/FHD: ${occ.faltas.length ? escapeHtml(occ.faltas.join(', ')) : 'nenhuma'}<br>• Férias: ${occ.ferias.length ? escapeHtml(occ.ferias.join(', ')) : 'nenhuma'}<br>• Suplementar: ${occ.extras.length ? `${escapeHtml(occ.extras.join(', '))} (${eur(c.extra)})` : 'nenhum'}${aiActionButtonsHtml({ targetTab: 'calendar', tabLabel: 'Abrir Calendário', targetMonth: target })}`;
  }

  // Horas noturnas
  if (q.includes('noturna') || q.includes('noite')) {
    const totalNight = c.regularHours + c.extraNight;
    aiFollowUps = ['Resumo do mês', 'Salário bruto e descontos', 'Ocorrências do mês', 'Rendimento anual'];
    return `${topAlert}<b>Horas noturnas em ${monthLabel}:</b><br>• Total: <b>${totalNight.toFixed(2)} h</b> (regulares ${c.regularHours.toFixed(2)} h + extra ${c.extraNight.toFixed(2)} h)<br>• Valor noturnas regulares: ${eur(c.nightPay)}${aiActionButtonsHtml({ targetTab: 'salary', tabLabel: 'Ver detalhe do salário', targetMonth: target })}`;
  }

  // Descontos (IRS / SS) ou bruto
  if (q.includes('desconto') || q.includes('irs') || q.includes('seguranca social') || q.includes('bruto')) {
    aiFollowUps = ['Resumo do mês', 'Horas noturnas', 'Rendimento anual', 'Ocorrências do mês'];
    return `${topAlert}<b>Bruto e descontos · ${monthLabel}:</b><br>• Bruto: <b>${eur(c.gross)}</b><br>• Descontos totais: <b>${eur(c.ss + c.irs)}</b> (IRS ${eur(c.irs)} + SS ${eur(c.ss)})<br>• Líquido: <b>${eur(c.net)}</b>${aiActionButtonsHtml({ targetTab: 'salary', tabLabel: 'Abrir Detalhes do vencimento', targetMonth: target })}`;
  }

  // Resumo / salário líquido do mês
  const extraBadges = [];
  if (m === 7) extraBadges.push(`Subs. férias ${eur(c.subsidy)}`);
  if (m === 11) extraBadges.push(`Subs. Natal ${eur(c.subsidy)}`);
  if (c.mealPay > 0) extraBadges.push(`Alimentação ${eur(c.mealPay)}`);

  aiFollowUps = ['Rendimento anual', 'Julho vs agosto', 'Ocorrências do mês', 'Feriados do mês'];
  return `${topAlert}<b>Resumo · ${monthLabel} (${shiftLabel(s.shift)}):</b><br>• Líquido: <b>${eur(c.net)}</b><br>• Bruto: ${eur(c.gross)} · Descontos: ${eur(c.ss + c.irs)}<br>• Noturnas: ${(c.regularHours + c.extraNight).toFixed(2)} h · Extra: ${eur(c.extra)}${extraBadges.length ? `<br>• Inclui: ${escapeHtml(extraBadges.join(' · '))}` : ''}${aiActionButtonsHtml({ targetTab: 'salary', tabLabel: 'Ver detalhes', targetMonth: target })}`;
}

function ensureAiAssistantStyles() {
  if (document.getElementById('ms-ai-chat-style')) return;
  const st = document.createElement('style');
  st.id = 'ms-ai-chat-style';
  st.textContent = `
    #ms-ai-fab {
      position: fixed;
      right: 16px;
      bottom: 18px;
      z-index: 1050;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 11px 15px;
      border: 0;
      border-radius: 999px;
      background: var(--primary, #123d70);
      color: #fff;
      font-size: 13.5px;
      font-weight: 700;
      box-shadow: 0 8px 24px rgba(10, 25, 47, 0.28);
      cursor: pointer;
    }
    #ms-ai-panel {
      position: fixed;
      right: 16px;
      bottom: 74px;
      z-index: 1060;
      width: min(360px, calc(100vw - 24px));
      max-height: min(520px, calc(100vh - 96px));
      display: flex;
      flex-direction: column;
      background: var(--card, #fff);
      color: var(--ink, #1a3149);
      border: 1px solid var(--line, #dce5ee);
      border-radius: 16px;
      box-shadow: 0 14px 36px rgba(10, 25, 47, 0.26);
      overflow: hidden;
    }
    #ms-ai-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 12px 14px;
      background: var(--primary, #123d70);
      color: #fff;
      font-weight: 700;
      font-size: 14px;
    }
    #ms-ai-messages {
      padding: 12px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 8px;
      flex: 1;
      font-size: 13px;
      line-height: 1.45;
    }
    .ms-ai-msg {
      padding: 9px 12px;
      border-radius: 12px;
      max-width: 92%;
      word-break: break-word;
    }
    .ms-ai-msg.bot {
      align-self: flex-start;
      background: var(--soft, #eef3f8);
      color: var(--ink, #1a3149);
    }
    .ms-ai-msg.user {
      align-self: flex-end;
      background: var(--primary, #123d70);
      color: #fff;
    }
    #ms-ai-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding: 0 12px 10px;
    }
    .ms-ai-chip {
      border: 1px solid var(--line, #cfd9e3);
      background: var(--card, #fff);
      color: var(--ink, #1a3149);
      border-radius: 999px;
      padding: 5px 10px;
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
    }
    #ms-ai-form {
      display: flex;
      gap: 6px;
      padding: 10px 12px;
      border-top: 1px solid var(--line, #dce5ee);
      background: var(--card, #fff);
    }
    #ms-ai-input {
      flex: 1;
      min-width: 0;
      margin: 0;
      padding: 9px 11px;
      border-radius: 10px;
      border: 1px solid var(--line, #c5d4e2);
      font-size: 13px;
    }
  `;
  document.head.appendChild(st);
}

function renderAiAssistant() {
  ensureAiAssistantStyles();
  let fab = document.getElementById('ms-ai-fab');
  if (!fab) {
    fab = document.createElement('button');
    fab.id = 'ms-ai-fab';
    fab.type = 'button';
    fab.setAttribute('aria-label', 'Abrir assistente de cálculos');
    fab.innerHTML = '<span>🤖</span><span>IA</span>';
    fab.onclick = () => {
      aiChatOpen = !aiChatOpen;
      renderAiAssistant();
      if (aiChatOpen) {
        setTimeout(() => document.getElementById('ms-ai-input')?.focus(), 30);
      }
    };
    document.body.appendChild(fab);
  }

  let panel = document.getElementById('ms-ai-panel');
  if (!aiChatOpen) {
    if (panel) panel.remove();
    return;
  }

  if (!panel) {
    panel = document.createElement('section');
    panel.id = 'ms-ai-panel';
    panel.setAttribute('aria-label', 'Assistente IA do Meu Salário');
    document.body.appendChild(panel);
  }

  panel.innerHTML = `
    <div id="ms-ai-header">
      <span>🤖 Assistente Meu Salário</span>
      <div style="display:flex;align-items:center;gap:6px">
        <button type="button" id="ms-ai-clear" aria-label="Limpar conversa" title="Limpar conversa" style="border:0;background:rgba(255,255,255,.16);color:#fff;border-radius:8px;padding:4px 8px;font-size:11px;font-weight:700;cursor:pointer">Limpar</button>
        <button type="button" id="ms-ai-close" aria-label="Fechar assistente" style="border:0;background:rgba(255,255,255,.16);color:#fff;border-radius:8px;width:28px;height:28px;font-size:14px;cursor:pointer">✕</button>
      </div>
    </div>
    <div id="ms-ai-messages">
      ${aiMessages.map(m => `<div class="ms-ai-msg ${m.role}">${m.role === 'bot' ? m.text : escapeHtml(m.text)}</div>`).join('')}
    </div>
    <div id="ms-ai-chips">
      ${aiFollowUps.map(txt => `<button type="button" class="ms-ai-chip" data-ai-q="${escapeHtml(txt)}">${escapeHtml(txt)}</button>`).join('')}
    </div>
    <form id="ms-ai-form">
      <input id="ms-ai-input" type="text" placeholder="Pergunta sobre salário, noites, extras..." autocomplete="off">
      <button type="submit" class="primary" style="margin:0;padding:0 13px;border-radius:10px;font-size:13px">Enviar</button>
    </form>
  `;

  panel.querySelector('#ms-ai-close').onclick = () => {
    aiChatOpen = false;
    renderAiAssistant();
  };

  panel.querySelector('#ms-ai-clear').onclick = () => {
    resetAiChat();
  };

  panel.querySelectorAll('[data-ai-nav]').forEach(btn => {
    btn.onclick = () => {
      const targetTab = btn.getAttribute('data-ai-nav');
      aiChatOpen = false;
      renderAiAssistant();
      goPage(targetTab);
    };
  });

  panel.querySelectorAll('[data-ai-set-month]').forEach(btn => {
    btn.onclick = () => {
      const ym = btn.getAttribute('data-ai-set-month') || '';
      const [yy, mm] = ym.split('-').map(Number);
      if (yy && mm) {
        month = new Date(yy, mm - 1, 1);
        render();
        const reply = answerCalculationQuestion(`resumo de ${new Date(yy, mm - 1, 1).toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' })}`);
        aiMessages.push({ role: 'bot', text: reply });
        saveAiSession();
        renderAiAssistant();
      }
    };
  });

  panel.querySelectorAll('.ms-ai-chip').forEach(ch => {
    ch.onclick = () => submitAiQuestion(ch.getAttribute('data-ai-q') || '');
  });

  panel.querySelector('#ms-ai-form').onsubmit = ev => {
    ev.preventDefault();
    const inp = panel.querySelector('#ms-ai-input');
    const val = (inp?.value || '').trim();
    if (!val) return;
    inp.value = '';
    submitAiQuestion(val);
  };

  const listEl = panel.querySelector('#ms-ai-messages');
  if (listEl) listEl.scrollTop = listEl.scrollHeight;
}

function submitAiQuestion(text) {
  const clean = String(text || '').trim();
  if (!clean) return;
  aiMessages.push({ role: 'user', text: clean });
  const answer = answerCalculationQuestion(clean);
  aiMessages.push({ role: 'bot', text: answer });
  saveAiSession();
  renderAiAssistant();
}

function applyInterfaceTheme() {
  const validThemes = ['modern', 'dark', 'emerald', 'ocean', 'sunset', 'oled'];
  const requested = state.settings.interfaceTheme || (state.settings.darkMode === 'true' ? 'dark' : 'modern');
  const theme = validThemes.includes(requested) ? requested : 'modern';
  state.settings.interfaceTheme = theme;
  state.settings.darkMode = (theme === 'dark' || theme === 'oled') ? 'true' : 'false';

  const root = document.documentElement;
  root.classList.remove('theme-dark', 'theme-modern', 'theme-emerald', 'theme-ocean', 'theme-sunset', 'theme-oled');
  root.classList.add('theme-' + theme);
  if (theme === 'dark' || theme === 'oled') root.classList.add('theme-dark');
  if (document.body) {
    document.body.classList.remove('theme-dark', 'theme-modern', 'theme-emerald', 'theme-ocean', 'theme-sunset', 'theme-oled');
    document.body.classList.add('theme-' + theme);
    if (theme === 'dark' || theme === 'oled') document.body.classList.add('theme-dark');
  }

  const palettes = {
    modern: {
      bg: '#f2f5f9', card: '#ffffff', ink: '#12263a', muted: '#5a6b7c',
      primary: '#0f4c81', soft: '#e8eff7', line: '#d8e2ec',
      dangerBg: '#fdecec', dangerInk: '#a61b1b', dangerBd: '#f5c2c2'
    },
    dark: {
      bg: '#0f1722', card: '#172232', ink: '#e6edf6', muted: '#94a3b8',
      primary: '#2563eb', soft: '#1e2d42', line: '#29384d',
      dangerBg: '#3a171d', dangerInk: '#fda4af', dangerBd: '#6b2430'
    },
    emerald: {
      bg: '#eff7f4', card: '#ffffff', ink: '#102a24', muted: '#4f6d65',
      primary: '#0f766e', soft: '#e2f1ec', line: '#cde3dc',
      dangerBg: '#fdecec', dangerInk: '#a61b1b', dangerBd: '#f5c2c2'
    },
    ocean: {
      bg: '#eef6fb', card: '#ffffff', ink: '#0f293d', muted: '#4d6b82',
      primary: '#0369a1', soft: '#e0eff8', line: '#c7dfee',
      dangerBg: '#fdecec', dangerInk: '#a61b1b', dangerBd: '#f5c2c2'
    },
    sunset: {
      bg: '#fbf4ee', card: '#ffffff', ink: '#2d1e14', muted: '#755c4b',
      primary: '#c2410c', soft: '#f7ebe2', line: '#ead6c7',
      dangerBg: '#fdecec', dangerInk: '#a61b1b', dangerBd: '#f5c2c2'
    },
    oled: {
      bg: '#05070a', card: '#0d1117', ink: '#f0f6fc', muted: '#8b949e',
      primary: '#1f6feb', soft: '#161b22', line: '#21262d',
      dangerBg: '#331118', dangerInk: '#ffa198', dangerBd: '#6e212a'
    }
  };

  const p = palettes[theme] || palettes.modern;
  for (const [k, v] of [
    ['--bg', p.bg], ['--card', p.card], ['--ink', p.ink], ['--muted', p.muted],
    ['--primary', p.primary], ['--soft', p.soft], ['--line', p.line]
  ]) {
    root.style.setProperty(k, v);
  }

  let st = document.getElementById('ms-theme-overrides');
  if (!st) {
    st = document.createElement('style');
    st.id = 'ms-theme-overrides';
    document.head.appendChild(st);
  }

  const isDark = theme === 'dark' || theme === 'oled';
  st.textContent = `
    body.theme-${theme} {
      background: ${p.bg} !important;
      color: ${p.ink} !important;
    }
    body.theme-${theme} .card,
    body.theme-${theme} .sheet {
      background: ${p.card} !important;
      color: ${p.ink} !important;
      border-color: ${p.line} !important;
    }
    body.theme-${theme} .muted,
    body.theme-${theme} small {
      color: ${p.muted} !important;
    }
    body.theme-${theme} input,
    body.theme-${theme} select,
    body.theme-${theme} textarea {
      background: ${isDark ? '#101824' : '#ffffff'} !important;
      color: ${p.ink} !important;
      border-color: ${p.line} !important;
    }
    body.theme-${theme} button.secondary {
      background: ${p.soft} !important;
      color: ${p.ink} !important;
      border-color: ${p.line} !important;
    }
    body.theme-${theme} button.secondary.ms-modern-blue-btn {
      background: ${isDark ? '#1d4ed8' : '#123d70'} !important;
      color: #ffffff !important;
      border-color: transparent !important;
    }
    body.theme-${theme} .ms-danger-btn {
      background: ${p.dangerBg} !important;
      color: ${p.dangerInk} !important;
      border: 1px solid ${p.dangerBd} !important;
      border-radius: 10px;
      padding: 8px 12px;
      font-weight: 700;
      cursor: pointer;
    }
    body.theme-${theme} .toggle button.active {
      background: ${p.primary} !important;
      color: #ffffff !important;
    }
    body.theme-${theme} .day.work {
      background: ${isDark ? '#243244' : '#e3e7eb'} !important;
      color: ${isDark ? '#e6edf6' : '#16304a'} !important;
    }
    body.theme-${theme} .day.rest {
      background: ${isDark ? '#5c3d16' : '#ffc988'} !important;
      color: ${isDark ? '#fde6c4' : '#3b2306'} !important;
    }
    body.theme-${theme} .day.holiday {
      background: ${isDark ? '#594e16' : '#fff09c'} !important;
      color: ${isDark ? '#fef08a' : '#3d3506'} !important;
    }
    body.theme-${theme} .day.absent {
      background: ${isDark ? '#5e1d24' : '#ffabab'} !important;
      color: ${isDark ? '#fecdd3' : '#470b12'} !important;
    }
    body.theme-${theme} .day.vacation {
      background: ${isDark ? '#194d33' : '#b9ebc7'} !important;
      color: ${isDark ? '#bbf7d0' : '#0b3b1e'} !important;
    }
    body.theme-${theme} .day.extra {
      background: ${isDark ? '#1b3f6e' : '#a8ceff'} !important;
      color: ${isDark ? '#bfdbfe' : '#0b2952'} !important;
    }
  `;
}

function render() {
  applyInterfaceTheme();
  syncSnowEffect();
  const views = { home, calendar, salary, compare: compareShiftsView, bank: bankView, vacations: vacationsView, simulator: simulatorView, annual, feedback: feedbackView, settings, about: aboutView, share: shareView, install: installView, raise: raiseView };
  if (!views[tab]) tab = 'home';
  $('#view').innerHTML = views[tab]();
  bindHeaderLogoMenu();
  renderAiAssistant();

  document.querySelectorAll('[data-move]').forEach(b => b.onclick = () => {
    month.setMonth(month.getMonth() + +b.dataset.move);
    month.setDate(1);
    render();
  });
  document.querySelectorAll('[data-tab]').forEach(el => {
    el.onclick = () => goPage(el.dataset.tab);
    if (el.getAttribute('role') === 'button') {
      el.onkeydown = ev => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          goPage(el.dataset.tab);
        }
      };
    }
  });
  document.querySelectorAll('[data-day]').forEach(b => b.onclick = () => {
    const k = b.dataset.day;
    if (multiSelect) {
      if (selectedDays.has(k)) selectedDays.delete(k);
      else selectedDays.add(k);
      render();
    } else {
      dayModal(k);
    }
  });

  if (tab === 'compare') {
    const selA = $('#compareShiftA');
    const selB = $('#compareShiftB');
    const detBtn = $('#toggleCompareDetails');
    if (selA) selA.onchange = () => { compareShiftA = selA.value; render(); };
    if (selB) selB.onchange = () => { compareShiftB = selB.value; render(); };
    if (detBtn) detBtn.onclick = () => { compareDetailsOpen = !compareDetailsOpen; render(); };
  }

  if (tab === 'calendar') {
    const mm = $('#multiMode');
    if (mm) mm.onchange = () => { multiSelect = mm.checked; if (!multiSelect) selectedDays.clear(); render(); };
    const ms = $('#multiStatus');
    const syncMulti = () => {
      const v = ms?.value;
      const absBox = $('#multiAbsenceBox');
      const absScope = $('#multiAbsenceScope');
      const absFullWrap = $('#multiAbsenceFullModeWrap');
      const absHoursWrap = $('#multiAbsenceHoursWrap');
      const paidBox = $('#multiPaidFields');
      const paidScope = $('#multiPaidScope');
      const paidHours = $('#multiPaidHours');
      const extraBox = $('#multiExtraFields');
      if (absBox) absBox.style.display = v === 'Falta' ? 'block' : 'none';
      if (absFullWrap) absFullWrap.style.display = absScope?.value === 'Dia completo' ? 'block' : 'none';
      if (absHoursWrap) absHoursWrap.style.display = absScope?.value === 'Horas' ? 'block' : 'none';
      if (paidBox) paidBox.style.display = v === 'Falta com retribuição' ? 'block' : 'none';
      if (paidHours) paidHours.style.display = paidScope?.value === 'Horas' ? 'block' : 'none';
      if (extraBox) extraBox.style.display = v === 'Trabalho suplementar' ? 'block' : 'none';
    };
    if (ms) {
      ms.onchange = syncMulti;
      $('#multiAbsenceScope')?.addEventListener('change', syncMulti);
      $('#multiPaidScope')?.addEventListener('change', syncMulti);
      syncMulti();
    }
    const clearBtn = $('#multiClear');
    if (clearBtn) clearBtn.onclick = () => { selectedDays.clear(); render(); };
    const applyBtn = $('#multiApply');
    if (applyBtn) applyBtn.onclick = () => {
      if (!selectedDays.size) { alert('Seleciona pelo menos um dia no calendário.'); return; }
      const status = ms.value;
      const details = status === 'Falta'
        ? {
            absenceScope: $('#multiAbsenceScope')?.value || 'Dia completo',
            absenceFullMode: $('#multiAbsenceFullMode')?.value || 'Dia civil',
            absenceStart: $('#multiAbsenceStart')?.value || '',
            absenceDuration: $('#multiAbsenceDuration')?.value || '1'
          }
        : status === 'Falta com retribuição'
          ? {
              absenceScope: $('#multiPaidScope')?.value || 'Dia completo',
              absenceStart: $('#multiPaidStart')?.value || '',
              absenceDuration: $('#multiPaidDuration')?.value || '1'
            }
          : status === 'Trabalho suplementar'
            ? {
                extraStart: $('#multiExtraStart')?.value || '23:00',
                duration: $('#multiExtraDuration')?.value || '4',
                breakPunch: Boolean($('#multiExtraPause')?.checked),
                payment: $('#multiExtraPayment')?.value || 'Receber dinheiro'
              }
            : {};
      const res = applyDays(status, [...selectedDays].sort(), details);
      if (!res.ok) { alert(res.msg); return; }
      selectedDays.clear();
      render();
    };
    const mBtn = $('#calendarMonthly'), yBtn = $('#calendarYearly');
    if (mBtn) mBtn.onclick = () => { calendarAnnual = false; render(); };
    if (yBtn) yBtn.onclick = () => { calendarAnnual = true; render(); };
    const ym = mk(month.getFullYear(), month.getMonth() + 1);
    const upd = d => {
      state.suggestions[ym] = Math.max(0, Math.min(5, num(state.suggestions[ym]) + d));
      save();
      render();
    };
    if ($('#minus')) $('#minus').onclick = () => upd(-1);
    if ($('#plus')) $('#plus').onclick = () => upd(1);
    $('#resetMonth').onclick = () => {
      if (!confirm('Apagar ocorrências e sugestões deste mês?')) return;
      const prefix = ym + '-';
      for (const k of Object.keys(state.days)) if (k.startsWith(prefix)) delete state.days[k];
      delete state.suggestions[ym];
      save();
      render();
    };
  }

  if (tab === 'vacations') {
    const sel = $('#vacationAllowance');
    if (sel) sel.onchange = () => {
      state.vacationAllowance[month.getFullYear()] = sel.value;
      save();
      render();
    };
  }

  if (tab === 'bank') {
    const form = $('#bankManualForm');
    if (form) form.onsubmit = e => {
      e.preventDefault();
      const fd = new FormData(form);
      const date = String(fd.get('date') || '');
      const hours = num(fd.get('hours'));
      const note = String(fd.get('note') || '').trim();
      if (!date || !(hours > 0)) return;
      state.bankManual.push({ date, hours, note });
      save();
      render();
    };
    document.querySelectorAll('[data-remove-manual]').forEach(btn => btn.onclick = () => {
      state.bankManual.splice(+btn.dataset.removeManual, 1);
      save();
      render();
    });
  }

  if (tab === 'feedback') {
    const form = $('#appFeedbackForm');
    if (form) form.onsubmit = async e => {
      e.preventDefault();
      const fd = new FormData(form);
      const payload = {
        category: String(fd.get('category') || 'Outro'),
        area: String(fd.get('area') || 'Geral'),
        message: String(fd.get('message') || '').trim(),
        appVersion: APP_VERSION,
        date: new Date().toLocaleDateString('pt-PT')
      };
      if (!payload.message) return;

      const submitBtn = form.querySelector('button[type="submit"]');
      const statusEl = $('#feedbackStatus');
      if (submitBtn) submitBtn.disabled = true;
      if (statusEl) statusEl.innerHTML = '<small class="muted">A enviar sugestão...</small>';

      let sentRemote = false;
      if (FEEDBACK_ENDPOINT && FEEDBACK_ENDPOINT.startsWith('https://')) {
        try {
          await fetch(FEEDBACK_ENDPOINT, {
            method: 'POST',
            mode: 'no-cors',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(payload)
          });
          sentRemote = true;
        } catch {}
      }

      state.appFeedback.push(payload);
      save();
      render();
      const nextStatus = $('#feedbackStatus');
      if (nextStatus) {
        nextStatus.innerHTML = sentRemote
          ? '<p style="color:#0f6b4e;font-weight:600">Sugestão enviada com sucesso. Obrigado por ajudar a melhorar a aplicação!</p>'
          : '<p style="color:#0f4c81;font-weight:600">Sugestão guardada localmente neste dispositivo.</p>';
      }
    };
  }

  if (tab === 'simulator') {
    $('#simulate').onclick = () => {
      const dVal = $('#simDate').value || key(new Date(month.getFullYear(), month.getMonth(), 1));
      const d = new Date(dVal + 'T12:00:00');
      const start = $('#simStart').value, duration = $('#simDuration').value, breakPunch = $('#simPause').checked, payment = $('#simPayment').value;
      const p = profileAt(d), div = shiftDivisor(p.shift);
      const rate = (num(p.base) + num(p.seniority) * 42.81) * 12 / (div * 52);
      const previous = state.settings;
      state.settings = p;
      let x;
      try {
        x = supplement(d, { status: 'Trabalho suplementar', extraStart: start, duration, breakPunch, payment }, rate);
      } finally {
        state.settings = previous;
      }
      $('#simResult').innerHTML = `<div class="card">${row('Dia', rest(d) ? 'Descanso semanal / folga' : 'Dia útil')}${row('Pagamento estimado', eur(x.pay))}${row('Banco de horas gerado', x.bank.toFixed(2) + ' h')}${row('Horas noturnas', x.night.toFixed(2) + ' h')}</div>`;
    };
  }

  if (tab === 'annual') {
    document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { annualMode = b.dataset.mode; render(); });
  }

  if (tab === 'settings') {
    const ySel = $('#youth'), yFields = $('#youthFields');
    const syncYouth = () => yFields.style.display = ySel.value === 'true' ? 'block' : 'none';
    ySel.onchange = syncYouth;
    syncYouth();

    const mealSel = $('#mealAllowance'), mealDaysWrap = $('#mealDaysWrap');
    const syncMeal = () => mealDaysWrap.classList.toggle('hidden', mealSel.value !== 'true');
    if (mealSel && mealDaysWrap) {
      mealSel.onchange = syncMeal;
      syncMeal();
    }

    const themeSel = $('#interfaceTheme');
    if (themeSel) themeSel.onchange = () => {
      state.settings.interfaceTheme = themeSel.value;
      state.settings.darkMode = (themeSel.value === 'dark' || themeSel.value === 'oled') ? 'true' : 'false';
      save();
      applyInterfaceTheme();
    };

    const snowChk = $('#settingsForm input[name="snowEffect"]');
    if (snowChk) snowChk.onchange = () => {
      state.settings.snowEffect = snowChk.checked ? 'true' : 'false';
      save();
      syncSnowEffect();
    };

    $('#settingsForm').onsubmit = e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const nextTheme = String(fd.get('interfaceTheme') || state.settings.interfaceTheme || 'modern');
      const nextSnow = fd.get('snowEffect') === 'true' ? 'true' : 'false';
      state.settings = {
        ...state.settings,
        base: String(num(fd.get('base')) || 1000),
        seniority: String(fd.get('seniority') ?? '0'),
        shift: VALID_SHIFTS.includes(+fd.get('shift')) ? String(+fd.get('shift')) : '1',
        mealAllowance: fd.get('mealAllowance') === 'true' ? 'true' : 'false',
        mealAllowanceDays: ['1', '2', '3', '4', 'all'].includes(String(fd.get('mealAllowanceDays'))) ? String(fd.get('mealAllowanceDays')) : 'all',
        marital: String(fd.get('marital') ?? '0'),
        depend: String(fd.get('depend') ?? '0'),
        youth: String(fd.get('youth') ?? 'false'),
        youthYear: String(fd.get('youthYear') ?? '1'),
        interfaceTheme: nextTheme,
        darkMode: (nextTheme === 'dark' || nextTheme === 'oled') ? 'true' : 'false',
        snowEffect: nextSnow
      };
      save();
      render();
      alert('Definições guardadas.');
    };

    const toggleExtraBtn = $('#togglePrevExtra');
    if (toggleExtraBtn) toggleExtraBtn.onclick = () => {
      prevExtraOpen = !prevExtraOpen;
      render();
    };

    const prevForm = $('#prevSalaryForm');
    if (prevForm) prevForm.onsubmit = e => {
      e.preventDefault();
      const fd = new FormData(prevForm);
      const chosenMonths = [...prevForm.querySelectorAll('input[name="prevMonths"]:checked')].map(i => i.value);
      const extraOpts = prevExtraOpen
        ? { marital: String(fd.get('marital') ?? ''), depend: String(fd.get('depend') ?? '') }
        : {};
      const res = addPreviousSalary(
        fd.get('base'),
        prevExtraOpen ? fd.get('shift') : state.settings.shift,
        prevExtraOpen ? fd.get('seniority') : state.settings.seniority,
        chosenMonths,
        extraOpts
      );
      if (!res.ok) {
        alert(res.msg);
        return;
      }
      prevExtraOpen = false;
      render();
    };

    document.querySelectorAll('[data-delete-prev]').forEach(btn => {
      btn.onclick = () => {
        const idx = +btn.dataset.deletePrev;
        if (!Array.isArray(state.previousSalaries) || !state.previousSalaries[idx]) return;
        state.previousSalaries.splice(idx, 1);
        save();
        render();
      };
    });

    $('#export').onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
      a.download = 'meu-salario.json';
      a.click();
    };
    $('#import').onchange = e => {
      const f = e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        try {
          const parsed = JSON.parse(r.result);
          if (!parsed || typeof parsed !== 'object') throw new Error('JSON inválido');
          state = {
            ...parsed,
            settings: { ...state.settings, ...(parsed.settings || {}) },
            days: parsed.days || {},
            suggestions: parsed.suggestions || {},
            previousSalaries: Array.isArray(parsed.previousSalaries) ? parsed.previousSalaries : [],
            bankUsage: Array.isArray(parsed.bankUsage) ? parsed.bankUsage : [],
            bankManual: Array.isArray(parsed.bankManual) ? parsed.bankManual : [],
            vacationAllowance: parsed.vacationAllowance || {},
            appFeedback: Array.isArray(parsed.appFeedback) ? parsed.appFeedback : []
          };
          normalizePreviousSalaries();
          save();
          render();
          alert('Registos importados.');
        } catch {
          alert('Ficheiro JSON inválido.');
        }
      };
      r.readAsText(f);
    };
    $('#resetAll').onclick = () => {
      if (!confirm('Repor toda a aplicação para os valores iniciais?')) return;
      localStorage.removeItem('meusalario_v1');
      location.reload();
    };
  }

  if (tab === 'share') {
    if ($('#copyLink')) $('#copyLink').onclick = copyLink;
    if ($('#shareNative')) $('#shareNative').onclick = shareNative;
  }

  if (tab === 'install' && $('#installPageButton')) {
    $('#installPageButton').onclick = () => runInstallPrompt();
  }
}

function dayModal(k) {
  const d = new Date(k + 'T12:00:00'), entries = dayEntries(k), p = profileAt(d);
  const modal = document.createElement('div');
  modal.className = 'modal';

  const statusOpts = ['Normal', 'Falta', 'Falta com retribuição', 'Férias', 'FHD', 'Trabalho suplementar'];
  const existingHtml = entries.map((e, idx) => {
    const desc = e.status === 'Trabalho suplementar'
      ? `${e.status} · ${e.extraStart || '23:00'} (${e.duration || '4'}h · ${e.payment || 'Receber dinheiro'})`
      : e.status === 'Falta'
        ? `${e.status} · ${e.absenceScope === 'Horas' ? `${e.absenceStart || ''} (${e.absenceDuration || 1}h)` : (e.absenceFullMode || 'Dia civil')}`
        : e.status === 'Falta com retribuição'
          ? `${e.status} · ${e.absenceScope === 'Horas' ? `${e.absenceStart || ''} (${e.absenceDuration || 1}h)` : 'Dia completo'}`
          : e.status === 'FHD'
            ? `${e.status} · ${e.fhdStart && e.fhdEnd ? `${e.fhdStart}–${e.fhdEnd}` : 'entrada ' + (e.arrival || '?')}`
            : e.status;
    return `<div class="row"><span>${escapeHtml(desc)}</span><button type="button" data-del-entry="${idx}" class="ms-danger-btn">Apagar</button></div>`;
  }).join('');

  modal.innerHTML = `<div class="sheet">
    <h2>${d.toLocaleDateString('pt-PT', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}</h2>
    <p class="muted">${rules?.holidays?.[k] ? 'Feriado: ' + escapeHtml(rules.holidays[k]) : rest(d) ? 'Descanso semanal / folga' : 'Dia útil · ' + escapeHtml(shiftLabel(p.shift))}</p>
    ${existingHtml ? `<div style="margin-bottom:10px">${existingHtml}</div>` : ''}
    <label>Registar / adicionar ocorrência</label>
    <select id="dayStatus">
      ${statusOpts.map(s => `<option>${s}</option>`).join('')}
    </select>
    <div id="boxFalta" style="display:none">
      <label>Período da falta</label>
      <select id="absScope"><option value="Dia completo">Dia completo</option><option value="Horas">Horas</option></select>
      <div id="absFullWrap"><label>Tipo de dia completo</label><select id="absFullMode"><option value="Dia civil">Dia civil</option><option value="Jornada de trabalho">Jornada de trabalho</option></select></div>
      <div id="absHoursWrap" style="display:none"><label>Hora de início</label><input id="absStart" type="time"><label>Duração (horas)</label><input id="absDur" inputmode="decimal" value="1"></div>
    </div>
    <div id="boxPaid" style="display:none">
      <label>Período da falta com retribuição</label>
      <select id="paidScope"><option>Dia completo</option><option>Horas</option></select>
      <div id="paidHoursWrap" style="display:none"><label>Hora de início</label><input id="paidStart" type="time"><label>Duração (horas)</label><input id="paidDur" inputmode="decimal" value="1"></div>
    </div>
    <div id="boxFhd" style="display:none">
      <label>Hora início FHD</label><input id="fhdStart" type="time" value="08:00">
      <label>Hora fim FHD</label><input id="fhdEnd" type="time" value="16:00">
    </div>
    <div id="boxExtra" style="display:none">
      <label>Hora de início</label><input id="extraStart" type="time" value="23:00">
      <label>Duração total de presença (horas)</label><input id="extraDur" inputmode="decimal" value="4">
      <label class="check"><input id="extraPause" type="checkbox"> Descontar 30 minutos de pausa</label>
      <label>Destino</label><select id="extraPay"><option>Receber dinheiro</option><option>Banco de horas</option></select>
    </div>
    <button type="button" class="primary" id="saveDay">Guardar</button>
    <button type="button" class="secondary" id="closeDay">Fechar</button>
  </div>`;

  document.body.appendChild(modal);
  const close = () => modal.remove();
  modal.onclick = ev => { if (ev.target === modal) close(); };
  $('#closeDay').onclick = close;

  const syncDayBoxes = () => {
    const st = $('#dayStatus').value;
    $('#boxFalta').style.display = st === 'Falta' ? 'block' : 'none';
    $('#absFullWrap').style.display = $('#absScope').value === 'Dia completo' ? 'block' : 'none';
    $('#absHoursWrap').style.display = $('#absScope').value === 'Horas' ? 'block' : 'none';
    $('#boxPaid').style.display = st === 'Falta com retribuição' ? 'block' : 'none';
    $('#paidHoursWrap').style.display = $('#paidScope').value === 'Horas' ? 'block' : 'none';
    $('#boxFhd').style.display = st === 'FHD' ? 'block' : 'none';
    $('#boxExtra').style.display = st === 'Trabalho suplementar' ? 'block' : 'none';
  };
  $('#dayStatus').onchange = syncDayBoxes;
  $('#absScope').onchange = syncDayBoxes;
  $('#paidScope').onchange = syncDayBoxes;
  syncDayBoxes();

  modal.querySelectorAll('[data-del-entry]').forEach(btn => {
    btn.onclick = () => {
      const nextEntries = dayEntries(k).filter((_, idx) => idx !== +btn.dataset.delEntry);
      if (nextEntries.length) state.days[k] = { entries: nextEntries };
      else delete state.days[k];
      save();
      close();
      render();
    };
  });

  $('#saveDay').onclick = () => {
    const st = $('#dayStatus').value;
    if (st === 'Normal') {
      delete state.days[k];
      save();
      close();
      render();
      return;
    }
    const current = dayEntries(k);
    if (st !== 'Trabalho suplementar' && current.some(e => e.status !== 'Trabalho suplementar')) {
      alert('Já existe uma ocorrência base neste dia. Apaga-a primeiro se quiseres alterar.');
      return;
    }
    let entry = { status: st };
    if (st === 'Falta') {
      entry = {
        status: 'Falta',
        absenceScope: $('#absScope').value,
        absenceFullMode: $('#absFullMode').value,
        absenceStart: $('#absStart').value,
        absenceDuration: $('#absDur').value
      };
    } else if (st === 'Falta com retribuição') {
      entry = {
        status: 'Falta com retribuição',
        absenceScope: $('#paidScope').value,
        absenceStart: $('#paidStart').value,
        absenceDuration: $('#paidDur').value
      };
    } else if (st === 'FHD') {
      entry = {
        status: 'FHD',
        fhdStart: $('#fhdStart').value,
        fhdEnd: $('#fhdEnd').value
      };
    } else if (st === 'Trabalho suplementar') {
      entry = {
        status: 'Trabalho suplementar',
        extraStart: $('#extraStart').value,
        duration: $('#extraDur').value,
        breakPunch: $('#extraPause').checked,
        payment: $('#extraPay').value
      };
    }
    state.days[k] = { entries: [...current, entry] };
    save();
    close();
    render();
  };
}

function aboutView() {
  return `<h1>Acerca da aplicação</h1>
  <div class="card">
    <h2>Meu Salário · v${escapeHtml(APP_VERSION)}</h2>
    <p>Aplicação de simulação e acompanhamento salarial por turnos, horas noturnas, trabalho suplementar, banco de horas e férias.</p>
    ${row('Idealizador', 'Pedro')}
    ${row('Desenvolvimento', 'Hélder (Gundes)')}
    ${row('Apoio e regras de horários', 'Mário')}
  </div>`;
}

function raiseView() {
  const currentBase = num(state.settings.base) || 1000;
  return `${monthBar()}<h1>Simulador de aumento salarial</h1>
  <div class="card">
    <p>Simula um novo salário base e compara o impacto mensal no bruto, descontos e líquido.</p>
    <label>Salário base atual (€)</label>
    <input type="text" readonly value="${currentBase.toFixed(2)}">
    <label>Novo salário base (€)</label>
    <input id="raiseNewBase" type="text" inputmode="decimal" value="${(currentBase + 50).toFixed(2)}">
    <button type="button" id="calcRaise" class="primary">Simular aumento</button>
    <div id="raiseResult" aria-live="polite" style="margin-top:12px"></div>
  </div>`;
}

(async function init() {
  try {
    const res = await fetch('rules.json', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data === 'object') {
        rules = {
          ...DEFAULT_RULES,
          ...data,
          holidays: factoryHolidays(data.holidays)
        };
      }
    }
  } catch {}
  if (!rules.holidays || !Object.keys(rules.holidays).length) {
    rules = { ...rules, holidays: factoryHolidays({}) };
  }
  render();
  playHeaderSantaIntro();
})();
