// The 3D world: renderer, sky + sun, atmosphere, water, clouds, terrain, airport, aircraft and cameras.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { DEG, RAD, clamp, lerp, smooth, wrap180, mulberry32 } from '../sim/math.js';
import { TerrainMesh } from './terrainMesh.js';
import { AirportGfx, LIGHT_U } from './airportGfx.js';
import { buildAircraft } from './aircraftModel.js';

export const CAMERAS = ['cockpit', 'chase', 'tower', 'wing'];
const srgb = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

function sunVector(latDeg, doy, hour) {
  const dec = 23.44 * DEG * Math.sin(2 * Math.PI * (284 + doy) / 365), ha = (hour - 12) * 15 * DEG, lat = latDeg * DEG;
  const sinEl = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha), el = Math.asin(clamp(sinEl, -1, 1));
  let az = Math.acos(clamp((Math.sin(dec) - Math.sin(el) * Math.sin(lat)) / (Math.cos(el) * Math.cos(lat) + 1e-9), -1, 1));
  if (ha > 0) az = 2 * Math.PI - az;
  return { el, dir: new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)) };
}

const WATER_VS = `varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`;
const WATER_FS = `
  varying vec3 vW; uniform float uTime; uniform vec3 uSun; uniform vec3 uSky; uniform vec3 uDeep; uniform vec3 uCam; uniform vec3 uFogC; uniform float uFogN; uniform float uFogF; uniform float uDay;
  void main(){
    vec2 p=vW.xz; float t=uTime; float dx=0.0, dz=0.0;
    dx+=cos(p.x*0.045+p.y*0.021+t*0.9)*0.05+cos(p.x*0.11-p.y*0.07+t*1.7)*0.032+cos(p.x*0.31+p.y*0.23+t*2.7)*0.016;
    dz+=cos(p.y*0.04-p.x*0.019+t*0.8)*0.05+cos(p.y*0.12+p.x*0.06+t*1.5)*0.032+cos(p.y*0.29-p.x*0.27+t*2.4)*0.016;
    vec3 n=normalize(vec3(-dx,1.0,-dz)); vec3 V=normalize(uCam-vW);
    float fres=pow(1.0-max(dot(n,V),0.0),4.0)*0.92+0.05; vec3 R=reflect(-V,n);
    float spec=pow(max(dot(R,normalize(uSun)),0.0),500.0)*3.0*uDay;
    vec3 col=mix(uDeep,uSky,fres)+spec*vec3(1.0,0.93,0.8);
    float dist=length(vW-uCam); float f=smoothstep(uFogN,uFogF,dist); col=mix(col,uFogC,f);
    float a=clamp(mix(0.62,0.97,fres)+f*0.4,0.0,1.0);
    gl_FragColor=vec4(col,a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

function cloudTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'), r = mulberry32(7);
  for (let i = 0; i < 26; i++) {
    const x = 70 + r() * 116, y = 110 + r() * 60 - Math.abs(x - 128) * 0.25, rad = 28 + r() * 40, gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.6, 'rgba(240,244,250,0.22)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class World {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.exposure = 0.75; this.renderer.toneMappingExposure = this.exposure;
    this.scene = new THREE.Scene(); this.scene.fog = new THREE.Fog(0xaaccee, 1000, 30000);
    this.camera = new THREE.PerspectiveCamera(70, 1, 0.12, 120000);
    this.quality = { pr: Math.min(window.devicePixelRatio || 1, 2), terrainBudget: 2 };
    this.hour = 14; this.doy = Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0)) / 864e5);
    this.camMode = 'cockpit'; this.look = { yaw: 0, pitch: 0 }; this.orbit = { yaw: 0.0, pitch: 0.18, dist: 1 }; this.cYaw = 0; this.time = 0;

    this.sky = new Sky(); this.sky.scale.setScalar(80000); this.scene.add(this.sky);
    Object.assign(this.sky.material.uniforms, {}); const u = this.sky.material.uniforms;
    u.turbidity.value = 4; u.rayleigh.value = 1.6; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.8;
    this.sun = new THREE.DirectionalLight(0xffffff, 8); this.scene.add(this.sun, this.sun.target);
    this.moon = new THREE.DirectionalLight(0x8fa8ff, 0); this.moon.position.set(-0.4, 0.8, 0.3); this.scene.add(this.moon);
    this.hemi = new THREE.HemisphereLight(0x9ec4ff, 0x544c42, 3); this.scene.add(this.hemi);

    // stars
    const sp = new Float32Array(2400 * 3), r = mulberry32(99);
    for (let i = 0; i < 2400; i++) { const a = r() * 2 * Math.PI, b = Math.acos(2 * r() - 1); sp[i * 3] = 60000 * Math.sin(b) * Math.cos(a); sp[i * 3 + 1] = Math.abs(60000 * Math.cos(b)); sp[i * 3 + 2] = 60000 * Math.sin(b) * Math.sin(a); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.8, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    this.stars.frustumCulled = false; this.scene.add(this.stars);

    // water
    this.waterU = { uTime: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uSky: { value: new THREE.Color() }, uDeep: { value: new THREE.Color() }, uCam: { value: new THREE.Vector3() }, uFogC: { value: new THREE.Color() }, uFogN: { value: 1000 }, uFogF: { value: 30000 }, uDay: { value: 1 } };
    const wg = new THREE.PlaneGeometry(240000, 240000); wg.rotateX(-Math.PI / 2);
    this.water = new THREE.Mesh(wg, new THREE.ShaderMaterial({ uniforms: this.waterU, vertexShader: WATER_VS, fragmentShader: WATER_FS, transparent: true, depthWrite: false }));
    this.water.frustumCulled = false; this.water.renderOrder = 1; this.scene.add(this.water);

    // clouds
    this.cloudTex = cloudTexture(); this.clouds = [];
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8 }));
    this.scene.add(this.shadow);
    window.addEventListener('resize', () => this.resize()); this.resize();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setPixelRatio(this.quality.pr); this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    LIGHT_U.uScale.value = this.renderer.domElement.height / (2 * Math.tan(this.camera.fov * DEG / 2));
  }
  setQuality(name) {
    const dpr = window.devicePixelRatio || 1;
    this.quality = { low: { pr: 0.75, terrainBudget: 1 }, medium: { pr: Math.min(dpr, 1.25), terrainBudget: 2 }, high: { pr: Math.min(dpr, 2), terrainBudget: 3 } }[name] || this.quality;
    this.resize();
  }
  setExposure(v) { this.exposure = v; this.renderer.toneMappingExposure = v; }

  setAirport(ap, terrain, defs, wx) {
    if (this.terrainMesh) this.terrainMesh.dispose();
    if (this.airportGfx) this.airportGfx.dispose();
    this.ap = ap; this.terrain = terrain;
    this.terrainMesh = new TerrainMesh(this.scene, terrain, ap);
    this.airportGfx = new AirportGfx(this.scene, ap, terrain, defs);
    this.airportGfx.setCondition(wx.surface);
    this.buildClouds(wx);
    this.terrainMesh.update(0, 0, 8, true);
    this.tower = (ap.buildings || []).find(b => b.type === 'tower');
  }
  buildClouds(wx) {
    for (const c of this.clouds) this.scene.remove(c);
    this.clouds = [];
    const n = Math.floor(wx.cloudCover * 240), r = mulberry32(31);
    for (let i = 0; i < n; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.cloudTex, transparent: true, depthWrite: false, opacity: 0.92 }));
      const a = r() * Math.PI * 2, d = 22000 * Math.sqrt(r()), w = 700 + r() * 1400;
      s.position.set(Math.cos(a) * d, wx.cloudBase + (r() - 0.5) * 160, Math.sin(a) * d); s.scale.set(w, w * 0.5, 1); this.scene.add(s); this.clouds.push(s);
    }
  }
  setAircraft(def) {
    if (this.model) { this.scene.remove(this.model); }
    this.model = buildAircraft(def); this.scene.add(this.model); this.def = def;
  }
  cycleCamera() { this.camMode = CAMERAS[(CAMERAS.indexOf(this.camMode) + 1) % CAMERAS.length]; this.look.yaw = this.look.pitch = 0; return this.camMode; }

  // ---------------------------------------------------------------- per frame
  update(ac, wx, dt, timeScale = 1) {
    this.time += dt; const cam = this.camera, pos = ac.pos;
    this.hour = (this.hour + dt * timeScale / 3600) % 24;
    // atmosphere
    const { el, dir } = sunVector(this.ap.lat, this.doy, this.hour), elDeg = el * RAD;
    const cover = wx.cloudCover, df = smooth(-6, 9, elDeg) * (1 - 0.3 * cover), night = 1 - smooth(-5, 5, elDeg), dusk = smooth(-8, 0, elDeg) * (1 - smooth(4, 14, elDeg));
    this.sky.material.uniforms.sunPosition.value.copy(dir);
    this.sky.position.copy(cam.position);
    this.sun.position.copy(dir).multiplyScalar(1000).add(cam.position); this.sun.target.position.copy(cam.position);
    this.sun.intensity = 8.5 * smooth(-3, 12, elDeg) * (1 - 0.35 * cover);
    this.sun.color.setRGB(1, lerp(0.62, 0.97, smooth(2, 25, elDeg)), lerp(0.4, 0.93, smooth(2, 25, elDeg)));
    this.moon.intensity = 0.55 * night; this.moon.position.set(-0.4, 0.8, 0.3);
    this.hemi.intensity = lerp(0.35, 3.4, df);
    this.hemi.color.setRGB(lerp(0.2, 0.6, df), lerp(0.28, 0.76, df), lerp(0.5, 1, df)); this.hemi.groundColor.setRGB(lerp(0.12, 0.35, df), lerp(0.11, 0.32, df), lerp(0.1, 0.28, df));
    this.stars.position.copy(cam.position); this.stars.material.opacity = Math.pow(night, 2) * (1 - cover * 0.7);
    this.sky.visible = wx.vis > 3500; // in thick fog the sky dome would show through the haze
    const u = this.sky.material.uniforms; u.rayleigh.value = lerp(0.4, 1.8, df) + dusk * 1.5; u.turbidity.value = 3 + cover * 10 + (wx.vis < 5000 ? 10 : 0);
    // fog: colour follows the horizon; distance follows weather visibility
    const day = [0.66, 0.78, 0.93], ds = [0.96, 0.62, 0.42], nt = [0.012, 0.016, 0.034], gr = [0.68, 0.7, 0.73];
    const mix = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));
    let fc = mix(mix(nt, day, df), ds, dusk * 0.55); fc = mix(fc, gr.map(v => v * (0.15 + 0.85 * df)), clamp(cover * 0.5 + (wx.vis < 6000 ? 0.5 : 0), 0, 0.85));
    this.scene.fog.color.setRGB(fc[0], fc[1], fc[2], THREE.SRGBColorSpace);
    this.scene.fog.near = Math.max(30, wx.vis * 0.1); this.scene.fog.far = wx.vis * 1.25; this.renderer.setClearColor(this.scene.fog.color);
    LIGHT_U.uFogN.value = this.scene.fog.near; LIGHT_U.uFogF.value = this.scene.fog.far;
    this.renderer.toneMappingExposure = this.exposure * lerp(1.5, 1, smooth(-6, 4, elDeg));
    // water
    const W = this.waterU; W.uTime.value = this.time; W.uSun.value.copy(dir); W.uCam.value.copy(cam.position);
    W.uSky.value.setRGB(...mix(mix(nt, [0.52, 0.68, 0.88], df), ds, dusk * 0.4), THREE.SRGBColorSpace); W.uDeep.value.setRGB(0.02 * df + 0.004, 0.09 * df + 0.01, 0.15 * df + 0.02, THREE.SRGBColorSpace);
    W.uFogC.value.copy(this.scene.fog.color); W.uFogN.value = this.scene.fog.near; W.uFogF.value = this.scene.fog.far; W.uDay.value = df;
    this.water.position.set(cam.position.x, 0, cam.position.z);
    // clouds drift with the wind and wrap around the camera
    const wv = wx.wind(pos, this.time, 1500), R = 22000;
    for (const c of this.clouds) {
      c.position.x += wv.x * dt * timeScale; c.position.z += wv.z * dt * timeScale;
      if (c.position.x - cam.position.x > R) c.position.x -= 2 * R; else if (c.position.x - cam.position.x < -R) c.position.x += 2 * R;
      if (c.position.z - cam.position.z > R) c.position.z -= 2 * R; else if (c.position.z - cam.position.z < -R) c.position.z += 2 * R;
      const f = 0.2 + 0.8 * df; c.material.color.setRGB(f * (1 - dusk * 0.05), f * (1 - dusk * 0.25), f * (1 - dusk * 0.45));
    }
    // terrain, airport, aircraft
    this.terrainMesh.update(cam.position.x, cam.position.z, this.quality.terrainBudget);
    this.airportGfx.update(ac, wx, night, dt);
    const m = this.model; m.position.set(pos.x, pos.y, pos.z); m.quaternion.set(ac.q.x, ac.q.y, ac.q.z, ac.q.w);
    m.userData.update(ac, dt, night); m.userData.setCockpit(this.camMode === 'cockpit');
    const gh = this.terrain.groundH(pos.x, pos.z), agl = pos.y - gh, span = ac.def.geo.b;
    this.shadow.position.set(pos.x, gh + 0.12, pos.z); this.shadow.scale.set(span * 0.5, 1, span * 0.5);
    this.shadow.rotation.y = -ac.s.hdg * DEG; this.shadow.material.opacity = 0.34 * df * clamp(1 - agl / 300, 0, 1) * (1 - cover * 0.4);
    this.shadow.visible = this.shadow.material.opacity > 0.01;
    this.updateCamera(ac, dt, agl, span);
    this.renderer.render(this.scene, this.camera);
  }

  updateCamera(ac, dt, agl, span) {
    const cam = this.camera, pos = ac.pos, mode = this.camMode;
    let fov = 70, near = 0.12;
    if (mode === 'cockpit') {
      const e = ac.def.geo.eye, ev = ac.q.rot({ x: e[0], y: e[1], z: e[2] });
      cam.position.set(pos.x + ev.x, pos.y + ev.y, pos.z + ev.z);
      const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.look.pitch, this.look.yaw, 0, 'YXZ'));
      cam.quaternion.set(ac.q.x, ac.q.y, ac.q.z, ac.q.w).multiply(look);
    } else if (mode === 'chase' || mode === 'wing') {
      const h = ac.s.hdg * DEG; this.cYaw += wrap180((h - this.cYaw) * RAD) * DEG * (1 - Math.exp(-dt / 0.45));
      const dist = Math.max(16, span * 1.35) * this.orbit.dist, yaw = this.cYaw + this.orbit.yaw + (mode === 'wing' ? Math.PI / 2 : 0), pit = this.orbit.pitch + (mode === 'wing' ? -0.05 : 0);
      const off = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pit), Math.sin(pit), Math.cos(yaw) * Math.cos(pit)).multiplyScalar(dist * (mode === 'wing' ? 0.8 : 1));
      cam.position.set(pos.x + off.x, pos.y + off.y + span * 0.12, pos.z + off.z);
      const gh = this.terrain.groundH(cam.position.x, cam.position.z) + 1.5; if (cam.position.y < gh) cam.position.y = gh;
      cam.lookAt(pos.x, pos.y + span * 0.05, pos.z); fov = 58; near = 0.5;
    } else { // tower
      const t = this.tower || { x: 0, z: 0, h: 30 }, gh = this.terrain.groundH(t.x, t.z), tp = { x: t.x, y: gh + t.h * 1.12 + 2, z: t.z };
      cam.position.set(tp.x, tp.y, tp.z); cam.lookAt(pos.x, pos.y, pos.z);
      const d = Math.hypot(pos.x - tp.x, pos.y - tp.y, pos.z - tp.z); fov = clamp(2 * Math.atan(span * 7 / Math.max(d, 50)) * RAD, 3, 60); near = 1;
    }
    near = Math.max(near, agl > 5000 ? 30 : agl > 1500 ? 10 : agl > 300 ? 2 : near);
    if (Math.abs(cam.fov - fov) > 0.01 || Math.abs(cam.near - near) > 0.01) {
      cam.fov = fov; cam.near = near; cam.updateProjectionMatrix();
      LIGHT_U.uScale.value = this.renderer.domElement.height / (2 * Math.tan(fov * DEG / 2));
    }
  }
}
