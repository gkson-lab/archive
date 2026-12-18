# GROUND ZERO · GK Labs

**An on-device weapons-effects simulator.** Drop anything from a hand grenade to the Chicxulub impactor on one of 83 real cities. Watch the shock front level the skyline building by building, follow the fires and fallout for days, then scrub forward ten thousand years while the forest takes the ruins back. Or open the **War Room** and try to defend your country in a global nuclear exchange.

Everything runs locally in the browser on WebGL2: the physics solve, the destruction, the casualty model and the renderer. There is no server and nothing is uploaded. It is built for high-end GPUs and scales down to laptops.

> GROUND ZERO is an educational visualisation built on open-literature physics models (Glasstone & Dolan, Kinney & Graham, OTA 1979, and the peer-reviewed nuclear-winter papers cited below). The numbers are estimates with large uncertainties. Do not use them for planning of any kind.

---

## Features

### Simulator
- **83 major cities.** Austin, New York, Tokyo, Shanghai, Berlin, London, Moscow, Mumbai, São Paulo, Lagos, Hiroshima, Nagasaki and more. Each city has real coastlines, rivers, lakes, roads and urban extent from Natural Earth. Building fields are procedural and shaped by each city's density profile and skyline height, with landmark towers placed where they actually stand.
- **266 weapons in 17 categories.** Current and retired US and Russian/Soviet arsenals; Chinese, British, French, Indian, Pakistani and North Korean warheads; 54 nuclear tests; 21 conventional munitions (from a hand grenade to MOAB); historical accidents (Beirut 2020, Halifax 1917, Texas City, Tianjin…); asteroid impacts (Chelyabinsk to Chicxulub); and 35 reference yields. You can also set a custom yield, fission fraction and burst height.
- **Physics solve at detonation.** Each building gets its own peak overpressure, shock-arrival time, thermal fluence, damage state and failure mode. Failure modes are pancake collapse, toppling (a rigid-body rotation driven by dynamic-pressure impulse), facade stripping, obliteration and vaporisation inside the fireball. Debris and dust are thrown out with the blast wind.
- **Grand collapses.** Buildings fail in sequence as the shock front sweeps outwards at its real speed. Towers topple away from ground zero, then dust skirts and smoke columns rise.
- **Fires that burn on real timescales.** A fire-spread model runs on a 288×288 grid with fuel from building mass and vegetation. Fires ignite from the thermal pulse and from secondary blast ignitions, spread with the wind, merge into a firestorm when enough fuel ignites at once, and burn out over hours to two days. Scattered conventional-bomb fires stay local.
- **Casualties over time.** A lognormal dose-response model for blast, burns, prompt radiation, fire and fallout runs over a day or night population grid with a commuter CBD peak. Deaths and injuries accumulate on the timeline as they would happen: burns over days to weeks, radiation sickness over weeks, cancers over decades.
- **Fate probe.** Click anywhere after detonation to see what happens there to 20 species. They include a **human, child, dog, cat, cow, horse, deer, pigeon and fish**, plus a **cockroach, a tardigrade, *Deinococcus radiodurans*, an oak tree and grass**. Place each one in the open, in a car, in a wood-frame house, in a concrete building or in a basement shelter. The probe reports thermal burns, flash blindness, overpressure, structural collapse, prompt dose, fire arrival and fallout dose, with the time of death.
- **Timeline from 0.01 s to 10,000 years.** Scrub through the fireball, shock, mushroom cloud, firestorm and fallout decay, then decades of reconstruction or abandonment, vegetation succession and ruins sinking into forest.
- **Cinematic camera.** An auto-director frames the fireball and rising cloud. Six camera presets run from street level out to a regional view, with free orbit, zoom and double-click fly-to.
- **Environment controls.** Day or night, visibility, wind speed and direction, humidity, and shelter posture.
- **Audio.** A procedurally synthesised blast that arrives with the correct speed-of-sound delay at the camera.

### War Room
- Play one of nine nuclear powers in one of three scenarios: *Escalating crisis*, *Surprise attack on you* or *You strike first*.
- Your real arsenal: ICBMs, SLBMs and bombers with real ranges and flight times. Target packages are counterforce, leadership or countervalue.
- Missile defence with interceptors and per-shot kill probability. Early warning, **launch on warning**, false alarms that force a decision, and alliance cascades. AI nations follow their real doctrines: massive retaliation, no-first-use, minimum deterrence, or erratic.
- Every detonation is scored against the real population of the struck city. "3D ›" opens any struck city in the full simulator at the delivered yield.
- An after-action report covers deaths by country, detonations, soot lofted to the stratosphere, global cooling and projected famine deaths.

---

## Physics models

| Effect | Model |
|---|---|
| Blast overpressure | Kinney & Graham (1985) free-air curve with height-of-burst Mach-stem enhancement and a surface-burst reflection factor. Arrival time comes from integrating the Rankine–Hugoniot shock speed. Positive-phase duration scales as W^1/3. |
| Short-pulse damage | Damage-equivalent overpressure from the elastic single-degree-of-freedom response to a triangular pulse. Small charges deliver milliseconds of impulse, so the same peak pressure does far less structural and human damage than a nuclear wave. |
| Dynamic pressure, winds | Rankine–Hugoniot relations behind the shock front. |
| Thermal | Point-source fluence with the yield-dependent thermal fraction, atmospheric transmittance from visibility, and burn and ignition thresholds that scale as Y^0.087 (Glasstone & Dolan 1977, ch. 7). |
| Fireball, cloud | Fireball radius 66·Y^0.4 m. Mushroom-cloud top and cap radius come from empirical fits to US test data. The cloud is a CPU particle simulation: toroidal cap circulation, stem entrainment, condensation in humid air, and wind shear and dispersal over hours. |
| Prompt radiation | Neutron and gamma dose versus slant range, scaled by yield and fission fraction, with structural protection factors. |
| Fallout | Eight particle-size classes fall out of the cloud at different times and drift downwind as Gaussian deposits. Each point gets a unit-time reference dose rate and arrival time, then Way–Wigner t^-1.2 decay integrated behind the population's shelter protection factor. |
| Casualties | Lognormal dose-response for blast (median 7.5 psi), burns, radiation (LD50 4.5 Gy) and fire entrapment. Calibrated against Hiroshima and Nagasaki and the OTA (1979) ring model. |
| Fire | Cellular spread over building and vegetation fuel with a wind factor. A mass-fire threshold sets whether fires merge into a firestorm (Hiroshima-like) or burn out locally. |
| Nuclear winter (War Room) | Stratospheric soot per city strike, then global cooling ΔT ≈ −2.6·ln(1 + S/7) °C, then famine deaths fitted to Xia et al. (2022), *Nature Food* 3, 586–596. Soot-yield assumptions follow Toon et al. (2019), *Science Advances* 5, eaay5478. |
| Ecology | Grass, then shrubs, then pioneer trees, then mature forest, timed by biome, with ruins weathering and sinking. |

Key references:
- S. Glasstone & P. J. Dolan, *The Effects of Nuclear Weapons*, 3rd ed. (1977)
- G. F. Kinney & K. J. Graham, *Explosive Shocks in Air*, 2nd ed. (1985)
- US Congress OTA, *The Effects of Nuclear War* (1979)
- L. Xia et al., *Nature Food* (2022)
- O. B. Toon et al., *Science Advances* (2019)

---

## Controls

| Key | Action |
|---|---|
| **D** | Detonate |
| **Space** | Play / pause time |
| **← / →** | Step time ×1.5 |
| **R** | Reset |
| **0** | Auto director camera |
| **1–6** | Camera: overview · skyline · street · top-down · orbit · regional |
| **G** | Toggle damage rings |
| **F** | Toggle fallout plume |
| **L** | Toggle labels |
| **P** | Performance HUD |
| **Esc** | Close dialogs |

Mouse controls:
- Drag to orbit, right-drag to pan, scroll to zoom.
- Before detonating, click to set ground zero.
- After detonating, click to probe a point.
- Double-click to fly to a point.

### URL parameters

| Parameter | Example | Effect |
|---|---|---|
| `city` | `?city=tokyo` | Start in a city |
| `weapon` | `?weapon=gbu-43-b-moab` | Select a weapon by id (a slug of its name) |
| `q` | `?q=ultra` | Quality preset: `low`, `medium`, `high` or `ultra` |
| `detonate` | `?city=london&detonate` | Detonate on load |
| `mode` | `?mode=war` | Open the War Room |

---

## Running locally

### Windows: double-click

Double-click **`start-ground-zero.bat`**. It checks for Node.js 18 or newer and offers to install the LTS version with winget if it's missing. On the first run it installs the dependencies, which takes a minute or two. Then it builds the simulator and opens it in your browser at http://localhost:4173. Keep the window open while you use it, and close it to stop the simulator. `start-ground-zero.bat dev` runs the development server with live reload instead.

### Any platform

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build into dist/
npm run preview    # serve dist/
```

Requirements: a WebGL2 browser (Chrome, Edge, Firefox or Safari 17+). For **High** or **Ultra** quality, use a discrete or recent Apple-silicon GPU. **Low** runs on integrated graphics.

The per-city geographic data in `public/geo/` is already preprocessed. To regenerate it, download the Natural Earth 1:10m GeoJSON files and run:

```bash
NE_DIR=/path/to/natural-earth-geojson npm run geo
```

### Deploying

`.github/workflows/deploy.yml` builds the site and publishes it to GitHub Pages on every push to `main`. To turn it on, open the repository's **Settings → Pages** and set **Source** to **GitHub Actions**. The site is then served at https://gkson-lab.github.io/gk-ground-zero/.

The build is fully static, with relative paths, so it can also be served from any folder or file host. `npm run build:artifact` builds a variant into `dist-artifact/` that links its fonts from jsDelivr instead of bundling the font files.

---

## Project layout

```
src/
  physics/effects.ts   blast, thermal, radiation, fallout, cloud and casualty models
  sim/                 city generation, population grid, solver (damage, fire, casualties), species fate
  render/              three.js engine, sky + height fog, ground, instanced buildings/trees/debris,
                       particles, mushroom cloud, labels, audio
  app/sim.ts           simulator state, timeline, camera director
  ui/                  panels, pickers, timeline, probe
  war/                 War Room: arsenals and doctrines, globe renderer, campaign engine
  data/                cities, weapons, species
scripts/build-geo.mjs  Natural Earth preprocessing
public/geo/            per-city vector data
```

## Credits

- Map data: [Natural Earth](https://www.naturalearthdata.com/) (public domain) and [world-atlas](https://github.com/topojson/world-atlas) (ISC).
- Rendering: [three.js](https://threejs.org/) (MIT).
- Fonts: Chakra Petch, Inter and JetBrains Mono (SIL OFL), via Fontsource.

## License

MIT © GK Labs
