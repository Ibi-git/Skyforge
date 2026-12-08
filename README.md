# SkyForge — browser flight simulator (Stages 1 & 2)

A 3D flight simulator that runs in the browser, built with **Node.js + Express** (server), **three.js** (graphics) and a
hand-written **6-DOF flight dynamics model** (physics). It deploys to **Render** straight from **GitHub**.

This is the first two stages of a larger plan. What exists today:

| Area | What you get |
|---|---|
| **Aircraft (4)** | Cessna 172S (piston), King Air 350 (twin turboprop), Citation CJ4 (light jet), Boeing 737-800 (airliner) |
| **Airports (6)** | London Heathrow, New York JFK, Sydney (coastal), Innsbruck (alpine valley), Lukla (extreme STOL, 11 % slope), Denver (high altitude) |
| **Flight model** | Lift/drag with stall & post-stall behaviour, ground effect, flaps/spoilers/gear drag, prop torque, P-factor, slipstream over the tail, asymmetric thrust, density altitude, weight & balance with moving CG, wind/gusts/turbulence |
| **Ground physics** | Spring-damper landing gear, tyre friction on asphalt/concrete/grass/gravel/sand/snow/ice, wet/snow/ice runway conditions, brake heat & fade, nose-wheel steering, tail/wing/engine strikes, gear collapse (study-level) |
| **Realism levels** | Arcade (assisted), Sim-Lite, Study-level (structural limits, overspeed, engine overtemp, gear collapse, cold-and-dark start) |
| **Cockpits** | Steam-gauge six-pack + engine cluster (C172); glass PFD + moving-map MFD with terrain radar + engine display (others) |
| **Autopilot** | HDG, NAV (click waypoints on the map), ALT hold, V/S, FLC, autothrottle, **ILS approach with automatic landing** |
| **World** | Procedural terrain from real-ish elevation shapes, sky/sun/stars by latitude & time, water, clouds, fog/visibility, runway markings & lighting, PAPI, approach lights, terminals, towers, parked airliners, cities, trees, windsock |
| **Extras** | 4 cameras, gamepad support, synthesised engine/wind/stall-horn audio, GPWS voice callouts, time compression to 16x, failures menu |

Not built yet (see *Roadmap*): career/airline economy, contracts & missions, accounts/database, random failure engine,
ATC voice, replay/black-box, world-scale airports (OurAirports import), AI traffic, volumetric clouds, modding UI.

## Quick start

```bash
npm install
npm start          # http://localhost:3000
npm test           # flight-model tests + browser-code smoke test
```
Needs Node 18+ and a browser with WebGL (any recent Chrome/Edge/Firefox/Safari).

## Controls (press **H** in-game for the full list)

| Key | Action | Key | Action |
|---|---|---|---|
| ↑ ↓ | elevator (↓ = pull up) | G | landing gear |
| ← → | ailerons | F / V | flaps down / up |
| A / D | rudder + nose-wheel steering | X | speed-brake |
| W / S | throttle (Home/End = full/idle) | , . / | pitch trim (/ centres) |
| Space / B | wheel brakes | P | parking brake |
| R (hold) | reverse thrust (ground) | Z | autopilot on/off |
| C | camera: cockpit / chase / tower / wing | M | map: heading-up / north-up |
| mouse drag | look (cockpit) or orbit | + − | map zoom (click map = add waypoint) |
| L | landing light | Y | systems panel (battery, start, lights) |
| Tab | time compression | Esc | pause menu (weather, failures, options) |

**Your first flight:** pick *Cessna 172S*, *Heathrow*, *On runway*, **FLY**. Hold **W**, steer with **A/D**, ease **↓** at 55 kt, climb at ~75 kt.
Try the **Final approach** start, press **Z**, then **APPR**, and watch the autopilot fly the ILS and land.

## Deploy: GitHub → Render

1. Create a GitHub repository and push this folder:
   ```bash
   git init && git add . && git commit -m "SkyForge stages 1-2"
   git branch -M main
   git remote add origin https://github.com/<you>/skyforge.git
   git push -u origin main
   ```
2. On [render.com](https://render.com): **New → Blueprint**, pick the repo. `render.yaml` configures everything
   (Node web service, `npm install`, `npm start`, health check `/api/health`, auto-deploy on every push).
   Or **New → Web Service** with build `npm install` and start `npm start`.
3. Every `git push` to `main` redeploys. The GitHub Action in `.github/workflows/ci.yml` runs `npm test` on every push/PR.

Note: Render's free tier sleeps when idle (first load after a pause takes ~30–60 s) — check Render's current free-tier terms.
three.js is served by the Node server from `node_modules` (`/vendor/three`), so there is no CDN dependency.

## Project layout

```
server.js                   Express: static files, three.js, /api/health, /api/aircraft, /api/airports
render.yaml                 Render blueprint
public/
  index.html, css/style.css
  data/aircraft.json        ← add/modify aircraft here (aerodynamics, engines, gear, loading, 3D model parameters)
  data/airports.json        ← add/modify airports here (runways, terrain character, buildings, cities)
  js/sim/                   PURE physics, no browser APIs (runs in Node for tests)
    math.js                 vectors, quaternions, noise
    atmosphere.js           ISA, density, altimeter
    weather.js              wind, gusts, turbulence, presets
    terrain.js              height function, runway/taxiway layout, ground surface & friction
    nav.js                  runway ends, ILS geometry, routes
    aircraft.js             the flight dynamics model (forces, moments, engines, gear, damage)
    autopilot.js            autopilot + autothrottle
  js/gfx/                   three.js rendering
    world.js                renderer, sky, sun, fog, water, clouds, cameras
    terrainMesh.js          multi-resolution terrain that follows the camera
    airportGfx.js           runways, lights, PAPI, buildings, cities, trees
    aircraftModel.js        procedural aircraft meshes built from the JSON
  js/ui/                    panel.js (instruments), hud.js (DOM), input.js, audio.js
  js/main.js                game controller and loop
tools/                      headless test scripts (npm test)
```

## How the flight model works (good teaching material)

`public/js/sim/aircraft.js` runs at 120 Hz. Each step it:

1. computes air-relative velocity (ground velocity − wind) in the body frame → angle of attack α, sideslip β, airspeed;
2. evaluates lift/drag coefficients (`coef()`): linear lift until the stall, then a smooth sigmoid blend to a flat-plate model, plus induced drag with a ground-effect factor;
3. adds stability-derivative moments (`Cmα`, `Clp`, `Cnβ` …), control-surface moments scaled by the dynamic pressure at the tail (with propeller slipstream) and prop torque / P-factor;
4. adds engine thrust at each engine's position (so asymmetric thrust and thrust-line pitching moments appear automatically);
5. adds gear forces — a progressive spring-damper per wheel with a friction model for rolling, braking and cornering — and ground-strike "hard points";
6. integrates Newton's and Euler's equations (`F = ma`, `Iω̇ = M − ω×Iω`) and updates the orientation quaternion.

The autopilot (`autopilot.js`) uses the *aircraft's own derivatives* to normalise its gains, so one controller flies a Cessna and a 737.
Try breaking things: move the CG aft in the planner, fail an engine in the pause menu, set a wet runway with a 15 kt crosswind.

**Tests** (`npm test`) check takeoff speeds/distances against real-world figures, ILS auto-landings in gusts, stall warning,
Lukla high-altitude takeoff and crash detection — and run a smoke test of all browser code against stub DOM/WebGL objects.

## Adding an aircraft or airport

Everything is data-driven. Copy an entry in `public/data/aircraft.json` and change the numbers: mass & inertia, wing area/span,
`aero` coefficients, flap table, gear points, engines, and the `model` block (fuselage profile, wing, tail, engines, colours).
Body axes: `x` right, `y` up, `z` aft (nose is −z), origin at the reference CG. For airports, runways are placed with
`cx, cz` (metres east/south of the airport reference point), `hdg` (magnetic heading of end `a`), `len`, `wid`; terrain character is
set by the `terrain` block (`amp`, `scale`, `ridge`, `valley`, `gauss` bumps, `sea` half-planes, `snowLine`).
Run `npm test` after changes — the smoke test loads every aircraft at every airport.

## Honest limitations

* **Visuals are untested on a real screen.** The simulation was verified headlessly (the numbers above), and the rendering code was run against mocks, but
  I could not look at it in a browser. Expect to tune colours/lighting — there is a **Brightness** slider in the pause menu (Esc) for exactly this.
* Aircraft figures are approximate and tuned for believable handling, not certified performance. Don't use for training.
* Airport **runway layouts are simplified** and **ILS frequencies are placeholders** (valid band, not real). Codes, elevations, runway numbers and lengths are real.
  Stage 3 will import real data (OurAirports).
* Terrain is procedural: mountains are plausible, not the real Alps. The world is a local flat-earth around the selected airport (about ±60 km of scenery).
* Magnetic variation is ignored (the world grid is aligned to magnetic north).
* Single player; no multiplayer yet.

## Roadmap

* **Stage 3** — Postgres on Render: accounts, career (XP, licences, checkrides), money, aircraft purchase/lease, hangar upgrades, job board & contracts.
* **Stage 4** — weather (volumetric clouds, rain/snow, wind shear, thunderstorms), failure engine (fires, bird strikes, hydraulics, electrical), ATC, debrief screen.
* **Stage 5** — AI traffic & ground vehicles, black-box replay, floatplanes/water, firefighting & SAR missions, modding UI.

## Ideas for the classroom

* **CS:** read `aircraft.js` and explain one physics effect; replace the autopilot's PI loop with something better; add a new instrument; write a REST endpoint for the Stage 3 logbook; profile `terrainMesh.js`.
* **Business:** the economy is the next stage — students can design it: fuel price, route profitability, lease vs buy, maintenance cost curves. `airports.json` already carries currency and fuel-price fields.
* **Both:** run the headless tests in CI on every pull request; have teams own modules (physics, UI, data, server) and review each other's pull requests.
