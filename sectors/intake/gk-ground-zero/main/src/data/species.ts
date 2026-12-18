// Organisms for the "What happens to…" inspector. Radiation LD50/30 values are approximate
// acute whole-body gamma doses from radiobiology literature; blast/thermal tolerances are
// simplified scaling estimates. Intended for education, not medical use.

export interface Species {
  id: string;
  name: string;
  group: 'Human' | 'Mammal' | 'Bird' | 'Aquatic' | 'Invertebrate' | 'Microbe' | 'Plant';
  massKg: number;
  ld50Gy: number;          // acute radiation LD50 (Gy)
  blastP50: number;        // incident overpressure (psi) for 50% lethality from all blast mechanisms in the open
  burnMult: number;        // multiplier on human burn thresholds (fur, feathers, bark)
  eyes: boolean;
  note: string;
}

export const SPECIES: Species[] = [
  { id: 'human', name: 'Human', group: 'Human', massKg: 70, ld50Gy: 4.5, blastP50: 9, burnMult: 1, eyes: true, note: 'LD50 ≈ 4.5 Gy without treatment; ~6–7 Gy with intensive medical care.' },
  { id: 'child', name: 'Child', group: 'Human', massKg: 25, ld50Gy: 4.0, blastP50: 7.5, burnMult: 0.9, eyes: true, note: 'Children are more sensitive to radiation and are thrown more easily by blast winds.' },
  { id: 'dog', name: 'Dog', group: 'Mammal', massKg: 25, ld50Gy: 2.6, blastP50: 8, burnMult: 1.5, eyes: true, note: 'Dogs are notably radiosensitive (LD50 ≈ 2.6 Gy).' },
  { id: 'cat', name: 'Cat', group: 'Mammal', massKg: 4, ld50Gy: 4.0, blastP50: 7, burnMult: 1.5, eyes: true, note: 'Fur roughly halves skin-burn severity at the edge of the burn zone.' },
  { id: 'cow', name: 'Cow', group: 'Mammal', massKg: 600, ld50Gy: 4.5, blastP50: 12, burnMult: 1.6, eyes: true, note: 'Grazing livestock suffer beta burns and gut damage from swallowing fallout on grass.' },
  { id: 'horse', name: 'Horse', group: 'Mammal', massKg: 500, ld50Gy: 4.5, blastP50: 12, burnMult: 1.6, eyes: true, note: 'Large animals resist being thrown but share human-like radiation sensitivity.' },
  { id: 'pig', name: 'Pig', group: 'Mammal', massKg: 100, ld50Gy: 2.5, blastP50: 10, burnMult: 1.0, eyes: true, note: 'Pig skin burns almost exactly like human skin; used in burn research.' },
  { id: 'deer', name: 'Deer', group: 'Mammal', massKg: 80, ld50Gy: 4.0, blastP50: 9, burnMult: 1.5, eyes: true, note: 'Wildlife returned quickly to the Chernobyl exclusion zone once people left.' },
  { id: 'rat', name: 'Rat', group: 'Mammal', massKg: 0.3, ld50Gy: 7.5, blastP50: 14, burnMult: 1.4, eyes: true, note: 'Burrowing rodents are well shielded from heat and prompt radiation underground.' },
  { id: 'mouse', name: 'Mouse', group: 'Mammal', massKg: 0.03, ld50Gy: 8, blastP50: 15, burnMult: 1.4, eyes: true, note: 'Small mammals tolerate roughly twice the human radiation dose.' },
  { id: 'pigeon', name: 'Pigeon', group: 'Bird', massKg: 0.35, ld50Gy: 8, blastP50: 6, burnMult: 1.8, eyes: true, note: 'Birds in flight are struck by the blast wave and blinded by the flash.' },
  { id: 'chicken', name: 'Chicken', group: 'Bird', massKg: 2, ld50Gy: 7, blastP50: 8, burnMult: 1.8, eyes: true, note: 'Feathers insulate well against the thermal pulse.' },
  { id: 'fish', name: 'Fish (in a river)', group: 'Aquatic', massKg: 1, ld50Gy: 20, blastP50: 60, burnMult: 100, eyes: true, note: 'Water absorbs heat and radiation; even shallow water is a strong shield.' },
  { id: 'cockroach', name: 'Cockroach', group: 'Invertebrate', massKg: 0.001, ld50Gy: 60, blastP50: 300, burnMult: 1.5, eyes: false, note: 'Survives roughly 10–15× the human radiation dose, but not the fireball or fires.' },
  { id: 'fruitfly', name: 'Fruit fly', group: 'Invertebrate', massKg: 1e-6, ld50Gy: 640, blastP50: 500, burnMult: 1.2, eyes: false, note: 'Insects tolerate ~100× more radiation than mammals because adult cells rarely divide.' },
  { id: 'tardigrade', name: 'Tardigrade', group: 'Invertebrate', massKg: 1e-9, ld50Gy: 5000, blastP50: 1e5, burnMult: 6, eyes: false, note: 'Survives 5,000 Gy, 7,500 atm of pressure and the vacuum of space.' },
  { id: 'deinococcus', name: 'Deinococcus radiodurans', group: 'Microbe', massKg: 1e-15, ld50Gy: 15000, blastP50: 1e6, burnMult: 10, eyes: false, note: 'Nicknamed "Conan the Bacterium": rebuilds its shattered DNA.' },
  { id: 'pine', name: 'Pine tree', group: 'Plant', massKg: 500, ld50Gy: 20, blastP50: 4.5, burnMult: 2.5, eyes: false, note: 'Conifers are the most radiosensitive plants: Chernobyl\'s pines died and turned red.' },
  { id: 'oak', name: 'Oak tree', group: 'Plant', massKg: 2000, ld50Gy: 100, blastP50: 4.0, burnMult: 3, eyes: false, note: 'Broadleaf trees are blown down at ~4 psi but resprout from roots.' },
  { id: 'grass', name: 'Grass', group: 'Plant', massKg: 0.01, ld50Gy: 1000, blastP50: 1e4, burnMult: 1, eyes: false, note: 'Grasses regrow from protected roots within weeks — the first green after Hiroshima.' },
];

export interface Shelter { id: string; name: string; promptPF: number; falloutPF: number; thermal: number; collapseP50: number; collapseLethal: number }
export const SHELTERS: Shelter[] = [
  { id: 'open', name: 'Outdoors, in the open', promptPF: 1, falloutPF: 1, thermal: 1, collapseP50: 0, collapseLethal: 0 },
  { id: 'car', name: 'Inside a car', promptPF: 1.3, falloutPF: 1.5, thermal: 0.5, collapseP50: 6, collapseLethal: 0.4 },
  { id: 'house', name: 'Indoors — wood-frame house', promptPF: 1.6, falloutPF: 2.5, thermal: 0.1, collapseP50: 4.5, collapseLethal: 0.45 },
  { id: 'office', name: 'Indoors — concrete building', promptPF: 4, falloutPF: 10, thermal: 0.05, collapseP50: 11, collapseLethal: 0.6 },
  { id: 'basement', name: 'Basement / fallout shelter', promptPF: 20, falloutPF: 40, thermal: 0, collapseP50: 30, collapseLethal: 0.35 },
];
