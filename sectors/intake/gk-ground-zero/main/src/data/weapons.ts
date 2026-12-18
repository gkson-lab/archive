// Weapon & event database. Yields are open-source figures (FAS, Bulletin of the Atomic
// Scientists, DTRA/DOE test histories, Glasstone & Dolan) — many are estimates.
import type { WeaponKind } from '../physics/effects';

export interface Weapon {
  id: string;
  name: string;
  yieldKt: number;
  kind: WeaponKind;
  country: string;
  year: number | null;
  cat: string;
  burst: 'air' | 'surf' | number;   // default burst: optimal airburst, surface, or height in m
  fission: number;
  erw?: boolean;
  note?: string;
}

type Row = [string, number, string, string, number | null, string, ('air' | 'surf' | number)?, number?, string?];
const K: Record<string, WeaponKind> = { n: 'nuclear', c: 'conventional', t: 'thermobaric', x: 'cosmic' };
const T = 1e-3, KG = 1e-6;

// [name, yield kt, kind, country, year, category, burst, fission, note]
const rows: Row[] = [
  // ---- Historical use
  ['Little Boy — Hiroshima', 15, 'n', 'USA', 1945, 'Historical use', 600, 1, 'Gun-type uranium bomb detonated 580–600 m over Hiroshima on 6 Aug 1945.'],
  ['Fat Man — Nagasaki', 21, 'n', 'USA', 1945, 'Historical use', 503, 1, 'Implosion plutonium bomb detonated 503 m over Nagasaki on 9 Aug 1945.'],

  // ---- United States: current stockpile
  ['W76-1 (Trident II D5)', 90, 'n', 'USA', 2008, 'United States — current', 'air', 0.5, 'Most numerous US warhead; carried by Ohio-class SSBNs.'],
  ['W76-2 low-yield (Trident II)', 8, 'n', 'USA', 2019, 'United States — current', 'air', 1, 'Low-yield SLBM warhead, est. 5–8 kt.'],
  ['W88 (Trident II D5)', 455, 'n', 'USA', 1988, 'United States — current', 'air', 0.5, 'High-yield SLBM warhead.'],
  ['W78 (Minuteman III)', 335, 'n', 'USA', 1979, 'United States — current', 'air', 0.5],
  ['W87-0 (Minuteman III)', 300, 'n', 'USA', 1986, 'United States — current', 'air', 0.5],
  ['W87-0 upgraded', 475, 'n', 'USA', 1986, 'United States — current', 'air', 0.5],
  ['W87-1 (Sentinel ICBM, planned)', 300, 'n', 'USA', 2030, 'United States — current', 'air', 0.5, 'Estimated yield.'],
  ['W80-1 (AGM-86 ALCM) high', 150, 'n', 'USA', 1982, 'United States — current', 'air', 0.5, 'Variable yield 5–150 kt.'],
  ['W80-1 (AGM-86 ALCM) low', 5, 'n', 'USA', 1982, 'United States — current', 'air', 1],
  ['W80-4 (LRSO cruise missile)', 150, 'n', 'USA', 2030, 'United States — current', 'air', 0.5, 'Estimated yield.'],
  ['B61-3 (170 kt setting)', 170, 'n', 'USA', 1979, 'United States — current', 'air', 0.5, 'Dial-a-yield: 0.3 / 1.5 / 60 / 170 kt.'],
  ['B61-3 (60 kt setting)', 60, 'n', 'USA', 1979, 'United States — current', 'air', 1],
  ['B61-4 (50 kt setting)', 50, 'n', 'USA', 1979, 'United States — current', 'air', 1, 'Dial-a-yield: 0.3 / 1.5 / 10 / 50 kt.'],
  ['B61-4 (10 kt setting)', 10, 'n', 'USA', 1979, 'United States — current', 'air', 1],
  ['B61-7', 360, 'n', 'USA', 1985, 'United States — current', 'air', 0.5],
  ['B61-11 earth penetrator', 400, 'n', 'USA', 1997, 'United States — current', 'surf', 0.5, 'Penetrates several metres before detonating: effectively a surface burst.'],
  ['B61-12 (50 kt setting)', 50, 'n', 'USA', 2022, 'United States — current', 'air', 1, 'Guided tail kit; settings 0.3 / 1.5 / 10 / 50 kt.'],
  ['B61-12 (1.5 kt setting)', 1.5, 'n', 'USA', 2022, 'United States — current', 'air', 1],
  ['B61-12 (0.3 kt setting)', 0.3, 'n', 'USA', 2022, 'United States — current', 'air', 1],
  ['B61-13', 360, 'n', 'USA', 2025, 'United States — current', 'air', 0.5, 'Estimated yield, based on B61-7.'],
  ['B83-1 (1.2 Mt)', 1200, 'n', 'USA', 1983, 'United States — current', 'air', 0.5, 'Highest-yield weapon in the current US stockpile.'],

  // ---- United States: retired
  ['Mk-4', 31, 'n', 'USA', 1949, 'United States — retired', 'air', 1],
  ['Mk-5', 120, 'n', 'USA', 1952, 'United States — retired', 'air', 1],
  ['Mk-6', 160, 'n', 'USA', 1951, 'United States — retired', 'air', 1],
  ['Mk-7', 61, 'n', 'USA', 1952, 'United States — retired', 'air', 1],
  ['Mk-8 penetrator', 30, 'n', 'USA', 1952, 'United States — retired', 'surf', 1],
  ['Mk-12', 14, 'n', 'USA', 1954, 'United States — retired', 'air', 1],
  ['Mk-15', 3800, 'n', 'USA', 1955, 'United States — retired', 'air', 0.5],
  ['Mk-17', 15000, 'n', 'USA', 1954, 'United States — retired', 'air', 0.5, 'Heaviest US bomb ever deployed (19 t).'],
  ['Mk-18 "Super Oralloy"', 500, 'n', 'USA', 1953, 'United States — retired', 'air', 1, 'Largest pure-fission weapon deployed.'],
  ['Mk-21', 4000, 'n', 'USA', 1955, 'United States — retired', 'air', 0.5],
  ['Mk-24', 15000, 'n', 'USA', 1954, 'United States — retired', 'air', 0.5],
  ['Mk-27', 2000, 'n', 'USA', 1958, 'United States — retired', 'air', 0.5],
  ['B28 (Mk-28)', 1450, 'n', 'USA', 1958, 'United States — retired', 'air', 0.5],
  ['Mk-36', 10000, 'n', 'USA', 1956, 'United States — retired', 'air', 0.5],
  ['Mk-39', 4000, 'n', 'USA', 1957, 'United States — retired', 'air', 0.5],
  ['B41 (Mk-41)', 25000, 'n', 'USA', 1960, 'United States — retired', 'air', 0.5, 'Highest-yield weapon the US ever fielded.'],
  ['B43', 1000, 'n', 'USA', 1961, 'United States — retired', 'air', 0.5],
  ['B53', 9000, 'n', 'USA', 1962, 'United States — retired', 'air', 0.5, 'Retired in 2011; the last of the multi-megaton bombs.'],
  ['B57 depth bomb', 20, 'n', 'USA', 1963, 'United States — retired', 'surf', 1],
  ['W25 (AIR-2 Genie)', 1.5, 'n', 'USA', 1957, 'United States — retired', 'air', 1, 'Unguided air-to-air nuclear rocket.'],
  ['W31 (Nike Hercules)', 20, 'n', 'USA', 1958, 'United States — retired', 'air', 1],
  ['W33 (8-inch shell)', 40, 'n', 'USA', 1957, 'United States — retired', 'air', 1],
  ['W38 (Atlas / Titan I)', 3750, 'n', 'USA', 1961, 'United States — retired', 'air', 0.5],
  ['W44 (ASROC)', 10, 'n', 'USA', 1961, 'United States — retired', 'surf', 1],
  ['W45 (MADM / Little John)', 15, 'n', 'USA', 1962, 'United States — retired', 'air', 1],
  ['W47 (Polaris A2)', 1200, 'n', 'USA', 1960, 'United States — retired', 'air', 0.5],
  ['W48 (155 mm shell)', 0.072, 'n', 'USA', 1963, 'United States — retired', 'air', 1],
  ['W49 (Thor / Jupiter)', 1440, 'n', 'USA', 1958, 'United States — retired', 'air', 0.5],
  ['W50 (Pershing 1)', 400, 'n', 'USA', 1963, 'United States — retired', 'air', 0.5],
  ['W53 (Titan II)', 9000, 'n', 'USA', 1962, 'United States — retired', 'air', 0.5, 'Largest US ICBM warhead.'],
  ['W54 Davy Crockett (M-388)', 0.02, 'n', 'USA', 1961, 'United States — retired', 'air', 1, 'Recoilless-rifle "atomic bazooka"; 10–20 t.'],
  ['W54 SADM (backpack nuke)', 1, 'n', 'USA', 1964, 'United States — retired', 'surf', 1],
  ['W56 (Minuteman II)', 1200, 'n', 'USA', 1963, 'United States — retired', 'air', 0.5],
  ['W58 (Polaris A3)', 200, 'n', 'USA', 1964, 'United States — retired', 'air', 0.5],
  ['W59 (Minuteman I)', 1000, 'n', 'USA', 1962, 'United States — retired', 'air', 0.5],
  ['W62 (Minuteman III)', 170, 'n', 'USA', 1970, 'United States — retired', 'air', 0.5],
  ['W68 (Poseidon C3)', 40, 'n', 'USA', 1970, 'United States — retired', 'air', 1],
  ['W69 (SRAM)', 200, 'n', 'USA', 1972, 'United States — retired', 'air', 0.5],
  ['W70 (Lance)', 100, 'n', 'USA', 1973, 'United States — retired', 'air', 1],
  ['W70 Mod 3 neutron bomb', 1, 'n', 'USA', 1981, 'United States — retired', 'air', 1, 'Enhanced-radiation weapon: lethal neutron dose far beyond its blast radius.'],
  ['W71 (Spartan ABM)', 5000, 'n', 'USA', 1974, 'United States — retired', 'air', 0.5, 'Exo-atmospheric missile-defence warhead.'],
  ['W66 (Sprint ABM)', 1, 'n', 'USA', 1975, 'United States — retired', 'air', 1, 'Enhanced-radiation ABM warhead.'],
  ['W79 (8-inch neutron shell)', 1.1, 'n', 'USA', 1981, 'United States — retired', 'air', 1, 'Enhanced-radiation artillery shell.'],
  ['W82 (155 mm shell)', 2, 'n', 'USA', 1991, 'United States — retired', 'air', 1],
  ['W84 (BGM-109G GLCM)', 150, 'n', 'USA', 1983, 'United States — retired', 'air', 0.5],
  ['W85 (Pershing II)', 80, 'n', 'USA', 1983, 'United States — retired', 'air', 1],

  // ---- Russia / USSR
  ['RS-28 Sarmat (per warhead)', 750, 'n', 'Russia', 2023, 'Russia — current', 'air', 0.5, 'Estimated; heavy ICBM carrying up to 10 warheads.'],
  ['Avangard hypersonic glide vehicle', 2000, 'n', 'Russia', 2019, 'Russia — current', 'air', 0.5, 'Estimated 0.8–2 Mt.'],
  ['RS-24 Yars (per warhead)', 250, 'n', 'Russia', 2010, 'Russia — current', 'air', 0.5, 'Estimated 150–250 kt, MIRV.'],
  ['RT-2PM2 Topol-M', 800, 'n', 'Russia', 1997, 'Russia — current', 'air', 0.5],
  ['R-30 Bulava (per warhead)', 150, 'n', 'Russia', 2013, 'Russia — current', 'air', 0.5],
  ['R-29RMU2 Layner (per warhead)', 100, 'n', 'Russia', 2014, 'Russia — current', 'air', 0.5],
  ['Kh-102 cruise missile', 250, 'n', 'Russia', 2012, 'Russia — current', 'air', 0.5],
  ['Kh-55 (AS-15) cruise missile', 200, 'n', 'Russia', 1984, 'Russia — current', 'air', 0.5],
  ['Kh-22 (AS-4)', 1000, 'n', 'Russia', 1967, 'Russia — current', 'air', 0.5],
  ['9K720 Iskander-M (nuclear)', 50, 'n', 'Russia', 2006, 'Russia — current', 'air', 1, 'Estimated 5–50 kt.'],
  ['9M729 (SSC-8)', 50, 'n', 'Russia', 2017, 'Russia — current', 'air', 1, 'Estimated.'],
  ['Poseidon (Status-6) torpedo', 2000, 'n', 'Russia', 2027, 'Russia — current', 'surf', 0.5, 'Nuclear-powered torpedo; official claims of up to 100 Mt are widely doubted.'],
  ['53T6 Gazelle ABM (A-135)', 10, 'n', 'Russia', 1995, 'Russia — current', 'air', 1, 'Estimated; defends Moscow.'],
  ['R-36M2 Voevoda (SS-18 Mod 6)', 20000, 'n', 'USSR', 1988, 'USSR — retired', 'air', 0.5, 'Single-warhead variant of the heaviest ICBM ever deployed.'],
  ['R-36M2 Voevoda MIRV (SS-18 Mod 5)', 800, 'n', 'USSR', 1988, 'USSR — retired', 'air', 0.5],
  ['R-36 (SS-9 Mod 2)', 20000, 'n', 'USSR', 1966, 'USSR — retired', 'air', 0.5],
  ['UR-100N (SS-19)', 750, 'n', 'USSR', 1975, 'USSR — retired', 'air', 0.5],
  ['RT-2PM Topol (SS-25)', 800, 'n', 'USSR', 1985, 'USSR — retired', 'air', 0.5],
  ['RSD-10 Pioneer (SS-20)', 150, 'n', 'USSR', 1976, 'USSR — retired', 'air', 0.5],
  ['R-7 Semyorka warhead', 3000, 'n', 'USSR', 1959, 'USSR — retired', 'air', 0.5, 'Warhead of the first ICBM.'],
  ['R-12 Dvina (SS-4)', 2300, 'n', 'USSR', 1959, 'USSR — retired', 'air', 0.5, 'Missile at the heart of the 1962 Cuban Missile Crisis.'],
  ['R-14 Chusovaya (SS-5)', 2300, 'n', 'USSR', 1961, 'USSR — retired', 'air', 0.5],
  ['R-16 (SS-7)', 5000, 'n', 'USSR', 1961, 'USSR — retired', 'air', 0.5],
  ['OTR-21 Tochka', 100, 'n', 'USSR', 1975, 'USSR — retired', 'air', 1],
  ['RDS-4 "Tatyana"', 30, 'n', 'USSR', 1953, 'USSR — retired', 'air', 1, 'First Soviet tactical bomb.'],
  ['RDS-37', 1600, 'n', 'USSR', 1955, 'USSR — retired', 1550, 0.5, 'First Soviet two-stage thermonuclear bomb.'],
  ['AN602 "Tsar Bomba"', 50000, 'n', 'USSR', 1961, 'USSR — retired', 4000, 0.03, 'Largest explosion ever. Detonated at 4 km over Novaya Zemlya, 30 Oct 1961; 97% fusion.'],
  ['AN602 full 100 Mt design', 100000, 'n', 'USSR', 1961, 'USSR — retired', 4000, 0.5, 'Original design with a uranium tamper: double the yield, enormous fallout.'],

  // ---- China
  ['DF-5B (per warhead)', 300, 'n', 'China', 2015, 'China', 'air', 0.5, 'Estimated 150–350 kt.'],
  ['DF-5A', 4000, 'n', 'China', 1986, 'China', 'air', 0.5, 'Single 4–5 Mt warhead.'],
  ['DF-41 (per warhead)', 250, 'n', 'China', 2017, 'China', 'air', 0.5, 'Estimated.'],
  ['DF-31A', 200, 'n', 'China', 2007, 'China', 'air', 0.5, 'Estimated.'],
  ['DF-26', 300, 'n', 'China', 2016, 'China', 'air', 0.5, 'Estimated; dual-capable IRBM.'],
  ['DF-21A', 300, 'n', 'China', 1996, 'China', 'air', 0.5, 'Estimated.'],
  ['JL-3 SLBM', 250, 'n', 'China', 2022, 'China', 'air', 0.5, 'Estimated.'],
  ['JL-2 SLBM', 250, 'n', 'China', 2015, 'China', 'air', 0.5, 'Estimated.'],
  ['DF-4', 3300, 'n', 'China', 1980, 'China', 'air', 0.5],
  ['DF-3A', 3300, 'n', 'China', 1971, 'China', 'air', 0.5],

  // ---- United Kingdom
  ['Holbrook (UK Trident warhead)', 100, 'n', 'UK', 2016, 'United Kingdom', 'air', 0.5, 'Estimated; variable-yield W76-derived design.'],
  ['Chevaline (Polaris)', 40, 'n', 'UK', 1982, 'United Kingdom', 'air', 1],
  ['WE.177B', 450, 'n', 'UK', 1966, 'United Kingdom', 'air', 0.5],
  ['WE.177C', 190, 'n', 'UK', 1966, 'United Kingdom', 'air', 0.5],
  ['WE.177A', 10, 'n', 'UK', 1966, 'United Kingdom', 'air', 1],
  ['Yellow Sun Mk.2 (Red Snow)', 1100, 'n', 'UK', 1961, 'United Kingdom', 'air', 0.5],
  ['Blue Steel', 1100, 'n', 'UK', 1963, 'United Kingdom', 'air', 0.5],
  ['Red Beard', 15, 'n', 'UK', 1961, 'United Kingdom', 'air', 1],
  ['Blue Danube', 10, 'n', 'UK', 1953, 'United Kingdom', 'air', 1, 'First British operational atomic bomb.'],

  // ---- France
  ['TNO (M51 SLBM)', 100, 'n', 'France', 2016, 'France', 'air', 0.5, 'Estimated.'],
  ['TNA (ASMP-A)', 300, 'n', 'France', 2009, 'France', 'air', 0.5],
  ['TN 75 (M45 SLBM)', 110, 'n', 'France', 1996, 'France', 'air', 0.5],
  ['TN 81 (ASMP)', 300, 'n', 'France', 1988, 'France', 'air', 0.5],
  ['TN 61 (S3 IRBM)', 1000, 'n', 'France', 1980, 'France', 'air', 0.5],
  ['TN 70 (M4 SLBM)', 150, 'n', 'France', 1985, 'France', 'air', 0.5],
  ['Hadès', 80, 'n', 'France', 1991, 'France', 'air', 1],
  ['Pluton', 25, 'n', 'France', 1974, 'France', 'air', 1],
  ['AN-52', 25, 'n', 'France', 1973, 'France', 'air', 1],
  ['AN-22', 70, 'n', 'France', 1967, 'France', 'air', 1],

  // ---- India / Pakistan / North Korea / others
  ['Agni-V (est.)', 40, 'n', 'India', 2018, 'India', 'air', 1, 'Estimated; some analysts suggest up to 200 kt.'],
  ['Agni-II (est.)', 40, 'n', 'India', 2004, 'India', 'air', 1],
  ['Prithvi-II (est.)', 12, 'n', 'India', 2003, 'India', 'air', 1],
  ['K-4 SLBM (est.)', 40, 'n', 'India', 2020, 'India', 'air', 1],
  ['Shaheen-III (est.)', 40, 'n', 'Pakistan', 2015, 'Pakistan', 'air', 1],
  ['Ghauri (est.)', 40, 'n', 'Pakistan', 2003, 'Pakistan', 'air', 1],
  ['Babur cruise missile (est.)', 12, 'n', 'Pakistan', 2010, 'Pakistan', 'air', 1],
  ['Nasr tactical (est.)', 2, 'n', 'Pakistan', 2013, 'Pakistan', 'air', 1],
  ['Hwasong-17/18 warhead (est.)', 250, 'n', 'North Korea', 2022, 'North Korea', 'air', 0.5, 'Assumed equal to the 2017 test device.'],
  ['Hwasong-15 (est.)', 150, 'n', 'North Korea', 2017, 'North Korea', 'air', 0.5],
  ['Hwasan-31 tactical (est.)', 10, 'n', 'North Korea', 2023, 'North Korea', 'air', 1],
  ['South African gun-type device (est.)', 10, 'n', 'South Africa', 1982, 'Other', 'air', 1, 'One of six devices dismantled in 1989–91.'],

  // ---- Nuclear tests
  ['Trinity', 25, 'n', 'USA', 1945, 'Nuclear tests', 30, 1, 'First nuclear explosion, New Mexico, 16 Jul 1945 (revised yield ~25 kt).'],
  ['Crossroads Able', 23, 'n', 'USA', 1946, 'Nuclear tests', 158, 1],
  ['Crossroads Baker (underwater)', 23, 'n', 'USA', 1946, 'Nuclear tests', 'surf', 1, 'Shallow underwater burst in Bikini lagoon.'],
  ['Sandstone X-Ray', 37, 'n', 'USA', 1948, 'Nuclear tests', 61, 1],
  ['Greenhouse George', 225, 'n', 'USA', 1951, 'Nuclear tests', 61, 1, 'First thermonuclear burning.'],
  ['Greenhouse Item', 45.5, 'n', 'USA', 1951, 'Nuclear tests', 61, 1, 'First boosted-fission device.'],
  ['Ivy Mike', 10400, 'n', 'USA', 1952, 'Nuclear tests', 'surf', 0.77, 'First full-scale hydrogen bomb; erased the island of Elugelab.'],
  ['Ivy King', 500, 'n', 'USA', 1952, 'Nuclear tests', 450, 1, 'Largest pure-fission test.'],
  ['Upshot–Knothole Grable', 15, 'n', 'USA', 1953, 'Nuclear tests', 160, 1, 'Fired from the M65 "Atomic Annie" cannon.'],
  ['Castle Bravo', 15000, 'n', 'USA', 1954, 'Nuclear tests', 'surf', 0.67, 'Largest US test; 2.5× the predicted yield, contaminating the Marshall Islands.'],
  ['Castle Romeo', 11000, 'n', 'USA', 1954, 'Nuclear tests', 'surf', 0.64],
  ['Castle Yankee', 13500, 'n', 'USA', 1954, 'Nuclear tests', 'surf', 0.52],
  ['Castle Union', 6900, 'n', 'USA', 1954, 'Nuclear tests', 'surf', 0.73],
  ['Redwing Cherokee', 3800, 'n', 'USA', 1956, 'Nuclear tests', 1320, 0.5, 'First US airdropped H-bomb.'],
  ['Redwing Tewa', 5000, 'n', 'USA', 1956, 'Nuclear tests', 'surf', 0.87],
  ['Redwing Zuni', 3500, 'n', 'USA', 1956, 'Nuclear tests', 'surf', 0.15, '"Clean" design: only 15% fission.'],
  ['Plumbbob Hood', 74, 'n', 'USA', 1957, 'Nuclear tests', 460, 1, 'Largest atmospheric test in the continental US.'],
  ['Plumbbob John (Genie)', 1.7, 'n', 'USA', 1957, 'Nuclear tests', 6000, 1, 'Five officers stood beneath the burst to show it was "safe".'],
  ['Hardtack Oak', 8900, 'n', 'USA', 1958, 'Nuclear tests', 'surf', 0.5],
  ['Hardtack Poplar', 9300, 'n', 'USA', 1958, 'Nuclear tests', 'surf', 0.5],
  ['Hardtack Teak (76.8 km altitude)', 3800, 'n', 'USA', 1958, 'Nuclear tests', 76800, 0.5, 'Rocket-borne high-altitude test over Johnston Atoll.'],
  ['Hardtack Orange (43 km altitude)', 3800, 'n', 'USA', 1958, 'Nuclear tests', 43000, 0.5],
  ['Argus I (space)', 1.7, 'n', 'USA', 1958, 'Nuclear tests', 200000, 1],
  ['Dominic Starfish Prime (400 km)', 1400, 'n', 'USA', 1962, 'Nuclear tests', 400000, 0.5, 'EMP knocked out streetlights in Hawaii, 1,445 km away.'],
  ['Dominic Housatonic', 8300, 'n', 'USA', 1962, 'Nuclear tests', 3650, 0.001, 'One of the cleanest weapons ever tested: 99.9% fusion.'],
  ['Dominic Bluegill Triple Prime (48 km)', 410, 'n', 'USA', 1962, 'Nuclear tests', 48000, 0.5],
  ['Dominic Kingfish (97 km)', 410, 'n', 'USA', 1962, 'Nuclear tests', 97000, 0.5],
  ['Dominic Frigate Bird', 600, 'n', 'USA', 1962, 'Nuclear tests', 3500, 0.5, 'Only live test of a US ballistic missile with a nuclear warhead.'],
  ['Storax Sedan (cratering)', 104, 'n', 'USA', 1962, 'Nuclear tests', 'surf', 0.3, 'Plowshare excavation test; crater 390 m wide.'],
  ['RDS-1 "First Lightning"', 22, 'n', 'USSR', 1949, 'Nuclear tests', 30, 1, 'First Soviet nuclear test, Semipalatinsk.'],
  ['RDS-6s "Sloika"', 400, 'n', 'USSR', 1953, 'Nuclear tests', 30, 1],
  ['Totskoye exercise', 40, 'n', 'USSR', 1954, 'Nuclear tests', 350, 1, 'Airburst over a military exercise involving 45,000 troops.'],
  ['Chagan (lake creation)', 140, 'n', 'USSR', 1965, 'Nuclear tests', 'surf', 0.3],
  ['Soviet Test 219', 24200, 'n', 'USSR', 1962, 'Nuclear tests', 3750, 0.5, 'Second-largest test ever.'],
  ['Project K-3 (290 km)', 300, 'n', 'USSR', 1962, 'Nuclear tests', 290000, 0.5, 'High-altitude EMP test over Kazakhstan; fused a 570 km power line.'],
  ['Operation Hurricane', 25, 'n', 'UK', 1952, 'Nuclear tests', 'surf', 1, 'First British test, inside a ship off Western Australia.'],
  ['Orange Herald', 720, 'n', 'UK', 1957, 'Nuclear tests', 2300, 1],
  ['Grapple X', 1800, 'n', 'UK', 1957, 'Nuclear tests', 2250, 0.5],
  ['Grapple Y', 3000, 'n', 'UK', 1958, 'Nuclear tests', 2350, 0.5, 'Largest British test.'],
  ['Gerboise Bleue', 70, 'n', 'France', 1960, 'Nuclear tests', 100, 1, 'First French test, Algerian Sahara.'],
  ['Canopus', 2600, 'n', 'France', 1968, 'Nuclear tests', 520, 0.5, 'First French H-bomb, Fangataufa.'],
  ['Licorne', 914, 'n', 'France', 1970, 'Nuclear tests', 500, 0.5],
  ['596 (China\'s first test)', 22, 'n', 'China', 1964, 'Nuclear tests', 102, 1],
  ['China Test No. 6', 3300, 'n', 'China', 1967, 'Nuclear tests', 2960, 0.5, 'First Chinese H-bomb, 32 months after the first fission test.'],
  ['China 1976 test', 4000, 'n', 'China', 1976, 'Nuclear tests', 'air', 0.5, 'Largest Chinese test.'],
  ['Smiling Buddha (Pokhran-I)', 8, 'n', 'India', 1974, 'Nuclear tests', 'surf', 1],
  ['Shakti I (Pokhran-II)', 45, 'n', 'India', 1998, 'Nuclear tests', 'surf', 0.5, 'Claimed thermonuclear yield; disputed.'],
  ['Chagai-I', 12, 'n', 'Pakistan', 1998, 'Nuclear tests', 'surf', 1, 'Seismic estimate.'],
  ['Chagai-II', 5, 'n', 'Pakistan', 1998, 'Nuclear tests', 'surf', 1],
  ['North Korea 2006 test', 0.7, 'n', 'North Korea', 2006, 'Nuclear tests', 'surf', 1],
  ['North Korea 2009 test', 4, 'n', 'North Korea', 2009, 'Nuclear tests', 'surf', 1],
  ['North Korea 2013 test', 10, 'n', 'North Korea', 2013, 'Nuclear tests', 'surf', 1],
  ['North Korea Sep 2016 test', 17, 'n', 'North Korea', 2016, 'Nuclear tests', 'surf', 1],
  ['North Korea Sep 2017 test', 250, 'n', 'North Korea', 2017, 'Nuclear tests', 'surf', 0.5, 'Claimed thermonuclear; estimates 140–250 kt.'],

  // ---- Conventional weapons
  ['M67 hand grenade', 0.24 * KG, 'c', 'USA', 1968, 'Conventional', 'surf', 0],
  ['AGM-114 Hellfire', 9 * KG, 'c', 'USA', 1984, 'Conventional', 'surf', 0],
  ['155 mm artillery shell', 6.6 * KG, 'c', 'USA', null, 'Conventional', 'surf', 0],
  ['16-inch battleship shell', 70 * KG, 'c', 'USA', 1943, 'Conventional', 'surf', 0, 'Iowa-class high-capacity shell.'],
  ['Mk 81 (250 lb bomb)', 53 * KG, 'c', 'USA', 1950, 'Conventional', 'surf', 0],
  ['Mk 82 (500 lb bomb)', 105 * KG, 'c', 'USA', 1950, 'Conventional', 'surf', 0],
  ['Mk 83 (1,000 lb bomb)', 238 * KG, 'c', 'USA', 1950, 'Conventional', 'surf', 0],
  ['Mk 84 / GBU-31 JDAM (2,000 lb)', 506 * KG, 'c', 'USA', 1950, 'Conventional', 'surf', 0],
  ['GBU-28 bunker buster', 338 * KG, 'c', 'USA', 1991, 'Conventional', 'surf', 0],
  ['GBU-57 Massive Ordnance Penetrator', 2.9 * T, 'c', 'USA', 2011, 'Conventional', 'surf', 0],
  ['Tomahawk (WDU-36/B)', 585 * KG, 'c', 'USA', 1983, 'Conventional', 'surf', 0],
  ['BLU-82 "Daisy Cutter"', 6.4 * T, 'c', 'USA', 1970, 'Conventional', 2, 0],
  ['GBU-43/B MOAB', 11 * T, 'c', 'USA', 2003, 'Conventional', 2, 0, 'Largest conventional bomb used in combat (Afghanistan, 2017).'],
  ['ATBIP "Father of All Bombs"', 44 * T, 'c', 'Russia', 2007, 'Conventional', 5, 0, 'Claimed thermobaric yield.'],
  ['Scud-B HE warhead', 800 * KG, 'c', 'USSR', 1964, 'Conventional', 'surf', 0],
  ['V-1 flying bomb', 850 * KG, 'c', 'Germany', 1944, 'Conventional', 'surf', 0],
  ['V-2 rocket', 910 * KG, 'c', 'Germany', 1944, 'Conventional', 'surf', 0],
  ['4,000 lb "Cookie" blockbuster', 1.4 * T, 'c', 'UK', 1941, 'Conventional', 'surf', 0],
  ['Tallboy earthquake bomb', 3.07 * T, 'c', 'UK', 1944, 'Conventional', 'surf', 0],
  ['Grand Slam earthquake bomb', 5.39 * T, 'c', 'UK', 1945, 'Conventional', 'surf', 0, 'Largest conventional bomb of WWII.'],
  ['Fuel-air explosive (thermobaric)', 1 * T, 't', 'Generic', null, 'Conventional', 5, 0],

  // ---- Accidents & large explosions
  ['Beirut port explosion', 0.8, 'c', 'Lebanon', 2020, 'Accidents & large explosions', 'surf', 0, '~2,750 t of ammonium nitrate; estimates 0.5–1.1 kt.'],
  ['Halifax Explosion', 2.9, 'c', 'Canada', 1917, 'Accidents & large explosions', 'surf', 0, 'Munitions ship SS Mont-Blanc; ~2,000 killed.'],
  ['Texas City disaster', 2.7, 'c', 'USA', 1947, 'Accidents & large explosions', 'surf', 0, 'Ammonium nitrate ship explosion; deadliest US industrial accident.'],
  ['Port Chicago disaster', 1.8, 'c', 'USA', 1944, 'Accidents & large explosions', 'surf', 0],
  ['Oppau explosion', 1.5, 'c', 'Germany', 1921, 'Accidents & large explosions', 'surf', 0],
  ['Tianjin explosions', 0.336, 'c', 'China', 2015, 'Accidents & large explosions', 'surf', 0],
  ['Ufa train disaster', 0.3, 'c', 'USSR', 1989, 'Accidents & large explosions', 'surf', 0],
  ['PEPCON disaster', 0.25, 'c', 'USA', 1988, 'Accidents & large explosions', 'surf', 0],
  ['Flixborough disaster', 0.03, 'c', 'UK', 1974, 'Accidents & large explosions', 'surf', 0],
  ['Heligoland "British Bang"', 3.2, 'c', 'UK', 1947, 'Accidents & large explosions', 'surf', 0, 'Demolition of 6,700 t of surplus ordnance; among the largest non-nuclear blasts.'],
  ['Minor Scale (ANFO test)', 4, 'c', 'USA', 1985, 'Accidents & large explosions', 'surf', 0, 'Largest planned conventional explosion.'],

  // ---- Natural & cosmic
  ['Chelyabinsk meteor', 500, 'x', 'Russia', 2013, 'Natural & cosmic', 29700, 0, '~20 m asteroid; airburst at ~30 km injured ~1,500 people, mostly from glass.'],
  ['Tunguska event', 12000, 'x', 'Russia', 1908, 'Natural & cosmic', 8000, 0, 'Flattened ~80 million trees over 2,150 km² of Siberian forest.'],
  ['140 m asteroid impact', 129000, 'x', 'Space', null, 'Natural & cosmic', 'surf', 0, 'Size threshold for "potentially hazardous" asteroids.'],
  ['Apophis-size impact (370 m)', 1150000, 'x', 'Space', null, 'Natural & cosmic', 'surf', 0, 'Hypothetical: Apophis will miss Earth in 2029.'],
  ['Bennu-size impact (490 m)', 1400000, 'x', 'Space', null, 'Natural & cosmic', 'surf', 0, 'Hypothetical; ~1-in-2,700 chance of impact by 2300.'],
  ['1 km asteroid impact', 6.5e7, 'x', 'Space', null, 'Natural & cosmic', 'surf', 0, 'Global-catastrophe class.'],
  ['Chicxulub impactor (10 km)', 1e11, 'x', 'Space', -66e6, 'Natural & cosmic', 'surf', 0, 'Ended the age of dinosaurs 66 million years ago.'],

  // ---- Reference yields
  ['1 kg TNT', 1 * KG, 'c', 'Reference', null, 'Reference yields', 'surf', 0],
  ['100 kg TNT', 100 * KG, 'c', 'Reference', null, 'Reference yields', 'surf', 0],
  ['1 ton TNT', 1 * T, 'c', 'Reference', null, 'Reference yields', 'surf', 0],
  ['10 tons TNT', 10 * T, 'c', 'Reference', null, 'Reference yields', 'surf', 0],
  ['100 tons TNT', 100 * T, 'c', 'Reference', null, 'Reference yields', 'surf', 0],
  ['1 kiloton nuclear', 1, 'n', 'Reference', null, 'Reference yields', 'air', 1],
  ['10 kiloton nuclear', 10, 'n', 'Reference', null, 'Reference yields', 'air', 1],
  ['100 kiloton nuclear', 100, 'n', 'Reference', null, 'Reference yields', 'air', 0.5],
  ['1 megaton nuclear', 1000, 'n', 'Reference', null, 'Reference yields', 'air', 0.5],
  ['10 megaton nuclear', 10000, 'n', 'Reference', null, 'Reference yields', 'air', 0.5],
  ['100 megaton nuclear', 100000, 'n', 'Reference', null, 'Reference yields', 'air', 0.5],
  ['1 gigaton (hypothetical)', 1e6, 'n', 'Reference', null, 'Reference yields', 'air', 0.5, 'Edward Teller once proposed "Gnomon" (1 Gt) and "Sundial" (10 Gt) designs; neither was built.'],
];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Generated "dial" entries so there is always a weapon near any yield of interest.
const dial: Row[] = [];
for (const kt of [0.01, 0.05, 0.1, 0.5, 2, 5, 20, 50, 200, 250, 300, 500, 750, 2000, 3000, 5000, 20000, 50000]) {
  dial.push([`${kt >= 1000 ? kt / 1000 + ' Mt' : kt + ' kt'} generic nuclear`, kt, 'n', 'Reference', null, 'Reference yields', 'air', kt > 100 ? 0.5 : 1]);
}
for (const t of [5, 25, 50, 250, 500]) dial.push([`${t} tons TNT`, t * T, 'c', 'Reference', null, 'Reference yields', 'surf', 0]);

export const WEAPONS: Weapon[] = [...rows, ...dial].map((r) => {
  const [name, y, k, country, year, cat, burst = 'air', fission, note] = r;
  return {
    id: slug(name), name, yieldKt: y, kind: K[k], country, year, cat, burst,
    fission: fission ?? (K[k] === 'nuclear' ? (y > 100 ? 0.5 : 1) : 0),
    erw: /neutron|enhanced-radiation|ERW/i.test(name + ' ' + (note || '')),
    note,
  };
});

export const CATEGORIES = [...new Set(WEAPONS.map((w) => w.cat))];
export const weaponById = (id: string) => WEAPONS.find((w) => w.id === id);
