// War Room data: nuclear-armed states, their deployed arsenals (open-source estimates,
// FAS Status of World Nuclear Forces ~2025), launch areas, strategic targets and defences.
export type SysKind = 'icbm' | 'slbm' | 'irbm' | 'bomber' | 'cruise';
export interface WSystem { name: string; kind: SysKind; warheads: number; yieldKt: number; mirv: number; site: number[] }
export interface Defense { name: string; lat: number; lon: number; interceptors: number; pk: number; phase: 'mid' | 'term'; rangeKm: number }
export interface Faction {
  id: string; name: string; short: string; iso: number[]; a3: string[]; color: string; bloc: string;
  capital: [number, number]; doctrine: 'low' | 'nfu' | 'massive' | 'erratic'; launchOnWarning: boolean;
  systems: WSystem[]; defenses: Defense[]; sites: { name: string; lat: number; lon: number; kind: 'silo' | 'sub' | 'air' | 'mobile' | 'c2' }[];
}

export const FACTIONS: Faction[] = [
  {
    id: 'usa', name: 'United States', short: 'USA', iso: [840], a3: ['USA'], color: '#3b82f6', bloc: 'nato', capital: [38.9, -77.04], doctrine: 'massive', launchOnWarning: true,
    systems: [
      { name: 'Minuteman III (W87)', kind: 'icbm', warheads: 400, yieldKt: 300, mirv: 1, site: [0, 1, 2] },
      { name: 'Trident II D5 (W76-1)', kind: 'slbm', warheads: 700, yieldKt: 90, mirv: 4, site: [3, 4] },
      { name: 'Trident II D5 (W88)', kind: 'slbm', warheads: 270, yieldKt: 455, mirv: 4, site: [3, 4] },
      { name: 'B-2 / B-52 (B83, AGM-86)', kind: 'bomber', warheads: 300, yieldKt: 150, mirv: 1, site: [5, 6] },
    ],
    defenses: [
      { name: 'GMD — Fort Greely', lat: 63.95, lon: -145.73, interceptors: 40, pk: 0.5, phase: 'mid', rangeKm: 6000 },
      { name: 'GMD — Vandenberg', lat: 34.73, lon: -120.57, interceptors: 4, pk: 0.5, phase: 'mid', rangeKm: 5000 },
      { name: 'Aegis BMD (SM-3)', lat: 36.9, lon: -76.3, interceptors: 48, pk: 0.55, phase: 'mid', rangeKm: 2500 },
      { name: 'THAAD batteries', lat: 39.0, lon: -98.0, interceptors: 64, pk: 0.6, phase: 'term', rangeKm: 1200 },
    ],
    sites: [
      { name: 'Minot AFB (ICBM)', lat: 48.42, lon: -101.36, kind: 'silo' }, { name: 'Malmstrom AFB (ICBM)', lat: 47.51, lon: -111.19, kind: 'silo' },
      { name: 'F.E. Warren AFB (ICBM)', lat: 41.13, lon: -104.87, kind: 'silo' }, { name: 'SSBN patrol — Pacific', lat: 38, lon: -150, kind: 'sub' },
      { name: 'SSBN patrol — Atlantic', lat: 42, lon: -45, kind: 'sub' }, { name: 'Whiteman AFB (B-2)', lat: 38.73, lon: -93.55, kind: 'air' },
      { name: 'Barksdale AFB (B-52)', lat: 32.5, lon: -93.66, kind: 'air' }, { name: 'Naval Base Kitsap (SSBN)', lat: 47.73, lon: -122.72, kind: 'sub' },
      { name: 'Kings Bay (SSBN)', lat: 30.8, lon: -81.52, kind: 'sub' }, { name: 'NORAD / Cheyenne Mountain', lat: 38.74, lon: -104.85, kind: 'c2' },
    ],
  },
  {
    id: 'rus', name: 'Russia', short: 'RUS', iso: [643], a3: ['RUS'], color: '#ef4444', bloc: 'rus', capital: [55.75, 37.62], doctrine: 'massive', launchOnWarning: true,
    systems: [
      { name: 'RS-24 Yars', kind: 'icbm', warheads: 600, yieldKt: 150, mirv: 4, site: [0, 1, 2, 3, 4] },
      { name: 'R-36M2 / RS-28 Sarmat', kind: 'icbm', warheads: 290, yieldKt: 750, mirv: 10, site: [5, 6] },
      { name: 'Bulava (Borei SSBN)', kind: 'slbm', warheads: 576, yieldKt: 150, mirv: 6, site: [7, 8] },
      { name: 'Tu-160 / Tu-95MS (Kh-102)', kind: 'bomber', warheads: 200, yieldKt: 250, mirv: 1, site: [9, 10] },
    ],
    defenses: [
      { name: 'A-135 / A-235 — Moscow', lat: 55.75, lon: 37.62, interceptors: 68, pk: 0.55, phase: 'term', rangeKm: 400 },
      { name: 'S-500 Prometheus', lat: 59.9, lon: 30.3, interceptors: 40, pk: 0.45, phase: 'term', rangeKm: 600 },
    ],
    sites: [
      { name: 'Kozelsk (ICBM)', lat: 54.03, lon: 35.77, kind: 'silo' }, { name: 'Tatishchevo (ICBM)', lat: 51.67, lon: 45.57, kind: 'silo' },
      { name: 'Teykovo (mobile ICBM)', lat: 56.86, lon: 40.53, kind: 'mobile' }, { name: 'Yoshkar-Ola (mobile ICBM)', lat: 56.63, lon: 47.89, kind: 'mobile' },
      { name: 'Novosibirsk (mobile ICBM)', lat: 55.33, lon: 83.0, kind: 'mobile' }, { name: 'Dombarovsky (ICBM)', lat: 51.08, lon: 59.84, kind: 'silo' },
      { name: 'Uzhur (ICBM)', lat: 55.32, lon: 89.82, kind: 'silo' }, { name: 'Gadzhiyevo (SSBN)', lat: 69.25, lon: 33.33, kind: 'sub' },
      { name: 'Vilyuchinsk (SSBN)', lat: 52.93, lon: 158.4, kind: 'sub' }, { name: 'Engels (bombers)', lat: 51.48, lon: 46.2, kind: 'air' },
      { name: 'Ukrainka (bombers)', lat: 51.17, lon: 128.45, kind: 'air' }, { name: 'Kosvinsky Kamen (C2)', lat: 59.52, lon: 59.06, kind: 'c2' },
    ],
  },
  {
    id: 'chn', name: 'China', short: 'CHN', iso: [156], a3: ['CHN'], color: '#f59e0b', bloc: 'chn', capital: [39.9, 116.4], doctrine: 'nfu', launchOnWarning: false,
    systems: [
      { name: 'DF-41', kind: 'icbm', warheads: 180, yieldKt: 250, mirv: 3, site: [0, 1, 2] },
      { name: 'DF-5B', kind: 'icbm', warheads: 60, yieldKt: 3000, mirv: 5, site: [3] },
      { name: 'DF-31AG', kind: 'icbm', warheads: 90, yieldKt: 250, mirv: 1, site: [3, 4] },
      { name: 'JL-3 (Type 094 SSBN)', kind: 'slbm', warheads: 72, yieldKt: 250, mirv: 3, site: [5] },
      { name: 'DF-26 (IRBM)', kind: 'irbm', warheads: 100, yieldKt: 200, mirv: 1, site: [4] },
    ],
    defenses: [{ name: 'HQ-19 midcourse', lat: 39.9, lon: 116.4, interceptors: 24, pk: 0.4, phase: 'mid', rangeKm: 1500 }],
    sites: [
      { name: 'Yumen silo field', lat: 40.15, lon: 96.6, kind: 'silo' }, { name: 'Hami silo field', lat: 42.2, lon: 92.2, kind: 'silo' },
      { name: 'Hanggin Banner silo field', lat: 40.0, lon: 108.2, kind: 'silo' }, { name: 'Luoning (DF-5)', lat: 34.4, lon: 111.6, kind: 'silo' },
      { name: 'Delingha (mobile)', lat: 37.37, lon: 97.37, kind: 'mobile' }, { name: 'Yulin Naval Base (SSBN)', lat: 18.22, lon: 109.55, kind: 'sub' },
    ],
  },
  {
    id: 'gbr', name: 'United Kingdom', short: 'UK', iso: [826], a3: ['GBR'], color: '#60a5fa', bloc: 'nato', capital: [51.5, -0.12], doctrine: 'low', launchOnWarning: false,
    systems: [{ name: 'Trident II D5 (Holbrook)', kind: 'slbm', warheads: 120, yieldKt: 100, mirv: 4, site: [0] }],
    defenses: [],
    sites: [{ name: 'SSBN patrol — N. Atlantic', lat: 62, lon: -18, kind: 'sub' }, { name: 'HMNB Clyde (Faslane)', lat: 56.07, lon: -4.82, kind: 'sub' }],
  },
  {
    id: 'fra', name: 'France', short: 'FRA', iso: [250], a3: ['FRA'], color: '#93c5fd', bloc: 'nato', capital: [48.86, 2.35], doctrine: 'low', launchOnWarning: false,
    systems: [
      { name: 'M51 (TN 75 / TNO)', kind: 'slbm', warheads: 240, yieldKt: 100, mirv: 4, site: [0] },
      { name: 'ASMPA-R (Rafale)', kind: 'cruise', warheads: 40, yieldKt: 300, mirv: 1, site: [1] },
    ],
    defenses: [],
    sites: [{ name: 'SSBN patrol — Bay of Biscay', lat: 45, lon: -14, kind: 'sub' }, { name: 'Saint-Dizier (Rafale)', lat: 48.64, lon: 4.9, kind: 'air' }, { name: 'Île Longue (SSBN)', lat: 48.3, lon: -4.5, kind: 'sub' }],
  },
  {
    id: 'ind', name: 'India', short: 'IND', iso: [356], a3: ['IND'], color: '#22c55e', bloc: 'ind', capital: [28.61, 77.21], doctrine: 'nfu', launchOnWarning: false,
    systems: [
      { name: 'Agni-V / Agni-P', kind: 'irbm', warheads: 110, yieldKt: 40, mirv: 1, site: [0] },
      { name: 'K-4 (Arihant SSBN)', kind: 'slbm', warheads: 24, yieldKt: 40, mirv: 1, site: [1] },
      { name: 'Mirage 2000H / Rafale', kind: 'bomber', warheads: 48, yieldKt: 15, mirv: 1, site: [2] },
    ],
    defenses: [{ name: 'PDV / AAD — Delhi', lat: 28.6, lon: 77.2, interceptors: 24, pk: 0.5, phase: 'term', rangeKm: 400 }],
    sites: [{ name: 'Strategic Forces Command (central)', lat: 22.8, lon: 79.2, kind: 'mobile' }, { name: 'SSBN — Bay of Bengal', lat: 15, lon: 86, kind: 'sub' }, { name: 'Gwalior AFS', lat: 26.29, lon: 78.23, kind: 'air' }],
  },
  {
    id: 'pak', name: 'Pakistan', short: 'PAK', iso: [586], a3: ['PAK'], color: '#14b8a6', bloc: 'pak', capital: [33.69, 73.05], doctrine: 'low', launchOnWarning: true,
    systems: [
      { name: 'Shaheen-III / Ghauri', kind: 'irbm', warheads: 126, yieldKt: 30, mirv: 1, site: [0, 1] },
      { name: 'Babur cruise missile', kind: 'cruise', warheads: 44, yieldKt: 12, mirv: 1, site: [1] },
    ],
    defenses: [],
    sites: [{ name: 'Khuzdar garrison', lat: 27.8, lon: 66.6, kind: 'mobile' }, { name: 'Sargodha', lat: 32.05, lon: 72.66, kind: 'mobile' }],
  },
  {
    id: 'prk', name: 'North Korea', short: 'DPRK', iso: [408], a3: ['PRK'], color: '#a855f7', bloc: 'prk', capital: [39.02, 125.75], doctrine: 'erratic', launchOnWarning: true,
    systems: [
      { name: 'Hwasong-17 / -18', kind: 'icbm', warheads: 20, yieldKt: 250, mirv: 1, site: [0] },
      { name: 'Hwasong-12 / KN-23', kind: 'irbm', warheads: 30, yieldKt: 20, mirv: 1, site: [0, 1] },
    ],
    defenses: [],
    sites: [{ name: 'Sangnam-ni (mobile)', lat: 40.6, lon: 128.4, kind: 'mobile' }, { name: 'Sino-ri missile base', lat: 39.8, lon: 125.0, kind: 'mobile' }],
  },
  {
    id: 'isr', name: 'Israel', short: 'ISR', iso: [376], a3: ['ISR'], color: '#38bdf8', bloc: 'isr', capital: [31.77, 35.21], doctrine: 'low', launchOnWarning: false,
    systems: [{ name: 'Jericho III', kind: 'irbm', warheads: 50, yieldKt: 400, mirv: 1, site: [0] }, { name: 'F-15I / submarine cruise', kind: 'cruise', warheads: 40, yieldKt: 20, mirv: 1, site: [1] }],
    defenses: [{ name: 'Arrow 2 / Arrow 3', lat: 31.5, lon: 34.8, interceptors: 120, pk: 0.75, phase: 'mid', rangeKm: 2400 }],
    sites: [{ name: 'Sdot Micha (Jericho)', lat: 31.73, lon: 34.92, kind: 'silo' }, { name: 'Tel Nof AB', lat: 31.84, lon: 34.82, kind: 'air' }],
  },
];

// Which blocs fight together by default.
export const ALLIES: Record<string, string[]> = { nato: ['nato'], rus: ['rus'], chn: ['chn'], ind: ['ind'], pak: ['pak'], prk: ['prk'], isr: ['isr'] };
// Plausible adversaries for AI targeting.
export const RIVALS: Record<string, string[]> = {
  usa: ['rus', 'chn', 'prk'], gbr: ['rus'], fra: ['rus'], rus: ['usa', 'gbr', 'fra'], chn: ['usa'], ind: ['pak', 'chn'], pak: ['ind'], prk: ['usa'], isr: [],
};

export const FLIGHT_S: Record<SysKind, number> = { icbm: 1800, slbm: 900, irbm: 720, bomber: 5 * 3600, cruise: 2 * 3600 };
export const APOGEE_KM: Record<SysKind, number> = { icbm: 1200, slbm: 800, irbm: 600, bomber: 11, cruise: 0.1 };
export const WORLD_POP = 8.1e9;
