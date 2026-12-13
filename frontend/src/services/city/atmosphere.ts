import * as T from "three";
import { texture } from "./environment";
import type { CityWeather, Quality } from "./weather";

const clamp = T.MathUtils.clamp;
const mix = T.MathUtils.lerp;
const cloudCover = { clear: .35, cloud: .80, rain: .97, mist: .53 };

export const qualitySettings = {
  low: { density: .83, shadows: 512, rain: 380, clouds: 2 },
  medium: { density: 1, shadows: 1024, rain: 870, clouds: 3 },
  high: { density: 1.30, shadows: 1536, rain: 1540, clouds: 4 },
} satisfies Record<Quality, { density: number; shadows: number; rain: number; clouds: number }>;

function sky() {
  const material = new T.ShaderMaterial({
    side: T.BackSide, depthWrite: false, fog: false,
    uniforms: {
      zenith: { value: new T.Color() }, horizon: { value: new T.Color() },
      cloudLight: { value: new T.Color() }, cloudShade: { value: new T.Color() },
      sunColor: { value: new T.Color() }, sun: { value: new T.Vector3() },
      cover: { value: cloudCover.clear }, clock: { value: 0 },
      octaves: { value: 3 }, solarStrength: { value: 1 },
    },
    vertexShader: `
      varying vec3 vDirection;
      void main() {
        vDirection = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 zenith, horizon, cloudLight, cloudShade, sunColor, sun;
      uniform float cover, clock, octaves, solarStrength;
      varying vec3 vDirection;
      float grid(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float n(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(grid(i), grid(i + vec2(1,0)), f.x), mix(grid(i + vec2(0,1)), grid(i + vec2(1,1)), f.x), f.y);
      }
      float clouds(vec2 p) {
        float value = n(p) * .58 + n(p * 2.08 + 2.2) * .28;
        if (octaves >= 3.0) value += .13 * n(p * 4.2 - 3.8);
        if (octaves >= 4.0) value += .06 * n(p * 8.3 + 2.8);
        return value;
      }
      void main() {
        vec3 ray = normalize(vDirection);
        float y = max(.0, ray.y);
        vec3 colour = mix(horizon, zenith, pow(y, .51));
        float facingSun = max(dot(ray, normalize(sun)), 0.0);
        colour += sunColor * (pow(facingSun, 10.0) * .17 + smoothstep(.99965, .99987, facingSun) * 3.0) * solarStrength;
        vec2 plane = ray.xz * (1.9 / max(.085, ray.y + .13)) + vec2(clock * .019, clock * .005);
        float field = clouds(plane);
        float edge = mix(.69, .30, cover);
        float mass = smoothstep(edge, edge + .19, field) * smoothstep(.015, .19, y);
        float glow = clamp(.70 + .28 * facingSun + (field - clouds(plane - vec2(.27,.16))) * 3.4, .12, 1.0);
        vec3 vapour = mix(cloudShade, cloudLight, glow);
        colour = mix(colour, vapour, mass * mix(.70, .97, cover));
        gl_FragColor = vec4(colour, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const dome = new T.Mesh(new T.SphereGeometry(950, 24, 12), material);
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  return dome;
}

function reflectionMap(renderer: T.WebGLRenderer) {
  const equirect = texture(256, 128, (g) => {
    const sky = g.createLinearGradient(0, 0, 0, 128);
    sky.addColorStop(0, "#679ad4");
    sky.addColorStop(.34, "#91c1e4");
    sky.addColorStop(.48, "#dce8ed");
    sky.addColorStop(.52, "#adb8be");
    sky.addColorStop(.68, "#596370");
    sky.addColorStop(1, "#414849");
    g.fillStyle = sky;
    g.fillRect(0, 0, 256, 128);
    for (const offset of [26, 137, 192]) {
      const glow = g.createRadialGradient(offset, 51, 0, offset, 51, 35);
      glow.addColorStop(0, "#fff5d1ce");
      glow.addColorStop(1, "#fff5d100");
      g.fillStyle = glow;
      g.fillRect(offset - 35, 16, 70, 70);
    }
  });
  equirect.mapping = T.EquirectangularReflectionMapping;
  const pmrem = new T.PMREMGenerator(renderer);
  try { return pmrem.fromEquirectangular(equirect); }
  finally { equirect.dispose(); pmrem.dispose(); }
}

function rainCurtain() {
  const total = qualitySettings.high.rain;
  const seeds = new Float32Array(total * 2 * 4);
  const positions = new Float32Array(total * 2 * 3);
  let seed = 97;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < total; i++) {
    const point = [random(), random(), random()];
    seeds.set([...point, 0], i * 8);
    seeds.set([...point, 1], i * 8 + 4);
  }
  const shape = new T.BufferGeometry();
  shape.setAttribute("position", new T.BufferAttribute(positions, 3));
  shape.setAttribute("drop", new T.BufferAttribute(seeds, 4));
  const material = new T.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: {
      eye: { value: new T.Vector3() }, direction: { value: new T.Vector3() },
      clock: { value: 0 }, opacity: { value: 0 },
      colour: { value: new T.Color(0xcbdce9) },
    },
    vertexShader: `
      attribute vec4 drop;
      uniform vec3 eye, direction;
      uniform float clock;
      varying float fade;
      void main() {
        float farLayer = step(.40, drop.x);
        float span = mix(31.0, 112.0, farLayer);
        float offset = clock * mix(.58, .34, farLayer);
        float x = (fract(drop.x + clock * .028) - .5) * span;
        float z = (drop.z - .5) * span;
        float y = fract(drop.y - offset) * mix(15.0, 31.0, farLayer) - mix(5.8, 13.0, farLayer);
        vec3 p = eye + direction * mix(9.0, 29.0, farLayer) +
          vec3(x - drop.w * .18, y + drop.w * mix(.61, 1.28, farLayer), z + drop.w * .12);
        vec4 view = viewMatrix * vec4(p, 1.0);
        fade = mix(.70, .43, farLayer) * smoothstep(1.1, 3.7, -view.z) * (1.0 - drop.w * .46);
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: `
      uniform float opacity;
      uniform vec3 colour;
      varying float fade;
      void main() {
        gl_FragColor = vec4(colour, opacity * fade);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new T.LineSegments(shape, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 25;
  return mesh;
}

const colors = {
  daySky: new T.Color(0x2975c8), dayHorizon: new T.Color(0xa9d5ef),
  duskSky: new T.Color(0x6377b1), duskHorizon: new T.Color(0xf5b192),
  nightSky: new T.Color(0x101f3c), nightHorizon: new T.Color(0x506888),
  overcast: new T.Color(0x8193a6), mist: new T.Color(0xc1cbd1),
  dayCloud: new T.Color(0xfcf9ed), stormCloud: new T.Color(0x8191a1),
  duskCloud: new T.Color(0xffbeab), nightCloud: new T.Color(0x53678c),
  dayShade: new T.Color(0xa5bcd3), stormShade: new T.Color(0x486071),
  warmSun: new T.Color(0xffb67a), daySun: new T.Color(0xfff3df),
  dayAmbient: new T.Color(0xd5e5fb), nightAmbient: new T.Color(0x7e9acb),
};

export function createAtmosphere(scene: T.Scene, renderer: T.WebGLRenderer) {
  const dome = sky();
  scene.add(dome);
  const rain = rainCurtain();
  scene.add(rain);
  const reflection = reflectionMap(renderer);
  scene.environment = reflection.texture;
  const fog = new T.FogExp2(0xc3dce8, .00135);
  scene.fog = fog;
  const ambient = new T.HemisphereLight(0xd5e5fb, 0xa6967f, 2);
  const sun = new T.DirectionalLight(0xfff3df, 2.55);
  const fill = new T.DirectionalLight(0xb7d0f0, .40);
  fill.position.set(32, 60, -38);
  scene.add(ambient, sun, sun.target, fill);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  sun.castShadow = true;
  sun.shadow.camera.left = -66;
  sun.shadow.camera.right = 66;
  sun.shadow.camera.top = 80;
  sun.shadow.camera.bottom = -80;
  sun.shadow.camera.near = 8;
  sun.shadow.camera.far = 330;
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -.00017;
  sun.shadow.normalBias = .21;
  sun.shadow.radius = 2.1;
  const direction = new T.Vector3();
  const shadowPoint = new T.Vector3();
  let hour = 14, cover = cloudCover.clear, rainfall = 0, humidity = .10, weatherClock = 0;
  let quality: Quality | undefined;
  let previousShadow = "";

  function update(input: CityWeather, dt: number, reduce: boolean, camera: T.Camera, x: number, z: number) {
    const t = reduce ? 1 : 1 - Math.exp(-dt * 5.2);
    const targetRain = input.weather === "rain" ? input.rain : 0;
    hour = (hour + ((input.hour - hour + 36) % 24 - 12) * t + 24) % 24;
    cover = mix(cover, cloudCover[input.weather], t);
    rainfall = mix(rainfall, targetRain, t);
    humidity = mix(humidity, input.weather === "mist" ? mix(.34, 1, input.fog) : input.fog, t);
    if (!reduce) weatherClock += dt;
    const solarAngle = (hour - 5.65) / 12.95 * Math.PI;
    const elevation = Math.sin(solarAngle);
    const day = T.MathUtils.smoothstep(elevation, -.20, .42);
    const dusk = T.MathUtils.smoothstep(elevation, -.18, .06) * (1 - T.MathUtils.smoothstep(elevation, .09, .59));
    const storm = T.MathUtils.smoothstep(cover, .29, .97);
    const skyUniforms = dome.material.uniforms;
    const skyColor = skyUniforms.zenith!.value as T.Color;
    const horizon = skyUniforms.horizon!.value as T.Color;
    const cloudLight = skyUniforms.cloudLight!.value as T.Color;
    const cloudShade = skyUniforms.cloudShade!.value as T.Color;
    const sunlight = skyUniforms.sunColor!.value as T.Color;
    skyColor.copy(colors.nightSky).lerp(colors.daySky, day).lerp(colors.duskSky, dusk * .72)
      .lerp(colors.overcast, storm * day * .67);
    horizon.copy(colors.nightHorizon).lerp(colors.dayHorizon, day).lerp(colors.duskHorizon, dusk * (1 - storm * .55))
      .lerp(colors.overcast, storm * day * .48).lerp(colors.mist, humidity * day * .32);
    cloudLight.copy(colors.nightCloud).lerp(colors.dayCloud, day).lerp(colors.duskCloud, dusk * .6)
      .lerp(colors.stormCloud, storm * day * .82);
    cloudShade.copy(colors.stormShade).lerp(colors.dayShade, day * (1 - storm * .75));
    sunlight.copy(colors.daySun).lerp(colors.warmSun, dusk);
    direction.set(Math.cos(solarAngle), Math.max(.055, elevation), .42).normalize();
    (skyUniforms.sun!.value as T.Vector3).copy(direction);
    skyUniforms.cover!.value = cover;
    skyUniforms.clock!.value = weatherClock;
    skyUniforms.octaves!.value = qualitySettings[input.quality].clouds;
    skyUniforms.solarStrength!.value = day * (1 - storm * .92);
    dome.position.copy(camera.position);
    fog.color.copy(horizon).lerp(colors.mist, humidity * day * .21);
    fog.density = .00085 + humidity * .0045 + rainfall * .00285 + storm * .00068 + (1 - day) * .0009;
    ambient.color.copy(colors.nightAmbient).lerp(colors.dayAmbient, day);
    ambient.intensity = .96 + day * (1.08 + .36 * storm);
    fill.intensity = .32 + day * .22;
    sun.color.copy(sunlight);
    sun.intensity = .06 + day * (2.68 - storm * 2.24) + dusk * .37 * (1 - storm * .87);
    const headlamps = clamp((1 - day) * .91 + rainfall * .73 + humidity * .20, 0, 1);
    scene.environmentIntensity = .39 + day * .52 + rainfall * .24;
    scene.environmentRotation.y = hour / 24 * Math.PI * 2;
    renderer.toneMappingExposure = 1.01 + (1 - day) * .075 + storm * .035;
    if (quality !== input.quality) {
      quality = input.quality;
      const size = qualitySettings[quality].shadows;
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
      sun.shadow.mapSize.set(size, size);
      previousShadow = "";
    }
    shadowPoint.set(Math.round(x / 18) * 18, 0, Math.round(z / 18) * 18 - 9);
    const shadowKey = `${shadowPoint.x}/${shadowPoint.z}/${Math.round(hour * 52)}/${sun.intensity > .32}`;
    sun.target.position.copy(shadowPoint);
    sun.position.copy(shadowPoint).addScaledVector(direction, 148);
    sun.shadow.intensity = day * (1 - storm * .78) * .72;
    sun.castShadow = sun.intensity > .32;
    if (shadowKey !== previousShadow && sun.castShadow) {
      sun.shadow.needsUpdate = true;
      renderer.shadowMap.needsUpdate = true;
    }
    previousShadow = shadowKey;

    rain.visible = rainfall > .014;
    if (rain.visible) {
      rain.geometry.setDrawRange(0, Math.floor(qualitySettings[input.quality].rain * (.15 + rainfall * .85)) * 2);
      const uniform = rain.material.uniforms;
      (uniform.eye!.value as T.Vector3).copy(camera.position);
      camera.getWorldDirection(uniform.direction!.value);
      uniform.clock!.value = weatherClock;
      uniform.opacity!.value = Math.min(.91, rainfall * 1.28);
      (uniform.colour!.value as T.Color).setRGB(.69, .78, .87).multiplyScalar(.76 + day * .27);
    }
    return { daylight: day, headlamps, wet: rainfall, lamps: clamp((1 - day) * .96 + dusk * .21 + rainfall * .41, 0, 1) };
  }

  return {
    update,
    dispose() {
      sun.shadow.dispose();
      reflection.dispose();
    },
  };
}
