import * as T from "three";
import { cityEnvironment, type Footprint } from "./environment";
import { createAtmosphere, qualitySettings } from "./atmosphere";
import type { CityWeather, Quality } from "./weather";
import { makeVan } from "./vehicle";
import {
  bypass, chapterAt, construction, depot, destination, makePath, original, outbound,
  pointAt, poseAt, sampleDelivery, type CameraMode, type DrivePath, type Point,
} from "./route";

export type RouteView = "both" | "original" | "bypass";
export type Focus = "vehicle" | "work" | "station" | "depot";
export type CameraInput = { yaw: number; pitch: number; distance: number; panX: number; panZ: number; look: number; focus: Focus };
export type Frame = {
  time: number;
  dt: number;
  mode: CameraMode;
  camera: CameraInput;
  routes: RouteView;
  reduce: boolean;
  opening: boolean;
  weather: CityWeather;
};
const vector = (point: Point, y = 0) => new T.Vector3(point[0], y, point[1]);
const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp = T.MathUtils.clamp;

function guide(path: DrivePath, tint: number, dashed = false) {
  const count = Math.ceil(path.length / 1.7);
  const coordinates: number[] = [];
  for (let i = 0; i < count; i++) {
    const [x, z] = pointAt(path, path.length * i / count);
    const [nx, nz] = pointAt(path, path.length * (i + 1) / count);
    const leg = Math.hypot(nx - x, nz - z);
    const width = .23;
    const dx = (nz - z) / leg * width, dz = (x - nx) / leg * width;
    const finish = dashed && i % 3 === 2 ? .24 : 1;
    const endX = x + (nx - x) * finish, endZ = z + (nz - z) * finish;
    coordinates.push(x - dx, .046, z - dz, x + dx, .046, z + dz, endX - dx, .046, endZ - dz,
      x + dx, .046, z + dz, endX + dx, .046, endZ + dz, endX - dx, .046, endZ - dz);
  }
  const shape = new T.BufferGeometry();
  shape.setAttribute("position", new T.Float32BufferAttribute(coordinates, 3));
  const mesh = new T.Mesh(shape, new T.MeshBasicMaterial({
    color: tint, transparent: true, depthWrite: false, side: T.DoubleSide,
  }));
  const countVertices = coordinates.length / 3;
  return {
    mesh,
    show(opacity: number, progress = 1) {
      mesh.visible = opacity > .015;
      mesh.material.opacity = opacity;
      mesh.geometry.setDrawRange(0, Math.max(0, Math.floor(countVertices * progress / 6) * 6));
    },
  };
}

function cityPin(scene: T.Scene, kind: Focus, point: Point, color: number) {
  const unit = new T.Group();
  unit.position.copy(vector(point, .06));
  const ring = new T.Mesh(new T.RingGeometry(1.0, 1.29, 24), new T.MeshBasicMaterial({
    color, side: T.DoubleSide, transparent: true, opacity: .84, depthWrite: false,
  }));
  ring.rotation.x = -Math.PI / 2;
  unit.add(ring);
  const pick = new T.Mesh(new T.SphereGeometry(2.3, 8, 5), new T.MeshBasicMaterial({
    transparent: true, opacity: 0, depthWrite: false,
  }));
  pick.position.y = 1.0;
  pick.userData.focus = kind;
  unit.add(pick);
  scene.add(unit);
  return { unit, pick };
}

function extraTraffic(scene: T.Scene, low: boolean) {
  const geometry = new T.BoxGeometry(1, 1, 1);
  const paint = new T.MeshStandardMaterial({ color: 0x8394a9, roughness: .54, metalness: .21 });
  const upper = new T.MeshStandardMaterial({ color: 0x2e3e53, roughness: .28, metalness: .3 });
  const tail = new T.MeshBasicMaterial({ color: 0xf07565 });
  const tyres = new T.MeshStandardMaterial({ color: 0x21252d, roughness: .8 });
  const units = [
    { from: [60 - 2.75, 112], to: [60 - 2.75, -245], seed: 48, speed: 7.5 },
    { from: [-60 - 2.75, -210], to: [-60 - 2.75, 145], seed: 35, speed: 8.2 },
    { from: [-132, 14.75], to: [143, 14.75], seed: 109, speed: 8.7 },
    { from: [-2.75, -205], to: [-2.75, 161], seed: 135, speed: 8.1 },
    { from: [-2.75, -240], to: [-2.75, 160], seed: 181, speed: 7.1 },
  ] as const;
  const cars = units.slice(0, low ? 3 : units.length).map((configuration) => {
    const object = new T.Group();
    const part = (material: T.Material, x: number, y: number, z: number, w: number, h: number, d: number) => {
      const mesh = new T.Mesh(geometry, material);
      mesh.scale.set(w, h, d);
      mesh.position.set(x, y, z);
      object.add(mesh);
    };
    part(paint, 0, .56, 0, 1.62, .47, 3.85);
    part(upper, 0, .96, -.14, 1.45, .35, 1.97);
    part(paint, 0, 1.18, -.2, 1.25, .10, 1.50);
    for (const side of [-1, 1]) {
      part(tail, side * .59, .64, -1.96, .25, .086, .041);
      for (const z of [-1.08, 1.13]) part(tyres, side * .822, .23, z, .18, .40, .49);
    }
    scene.add(object);
    return { ...configuration, object, path: makePath([configuration.from, configuration.to]) };
  });
  return (time: number) => {
    for (const car of cars) {
      const pose = poseAt(car.path, (time * car.speed + car.seed) % car.path.length);
      car.object.position.set(pose.x, .015, pose.z);
      car.object.rotation.y = pose.heading;
    }
  };
}

export function createDeliveryRenderer(host: HTMLElement, onLost: () => void, initialQuality: Quality) {
  let quality = initialQuality;
  const low = quality === "low";
  const renderer = new T.WebGLRenderer({ antialias: !low, powerPreference: "high-performance" });
  const canvas = renderer.domElement;
  canvas.className = "city-drive-canvas";
  canvas.setAttribute("aria-hidden", "true");
  let density = Math.min(devicePixelRatio || 1, qualitySettings[quality].density);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  host.appendChild(canvas);
  const scene = new T.Scene();
  let disposeAssets = () => {};
  const release = () => {
    disposeAssets();
    const geometry = new Set<T.BufferGeometry>();
    const materials = new Set<T.Material>();
    scene.traverse((object) => {
      if (!(object instanceof T.Mesh || object instanceof T.LineSegments)) return;
      geometry.add(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : [object.material])
        materials.add(material);
      if (object instanceof T.InstancedMesh) object.dispose();
    });
    geometry.forEach((mesh) => mesh.dispose());
    materials.forEach((material) => material.dispose());
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  };

  try {
    const atmosphere = createAtmosphere(scene, renderer);
    disposeAssets = atmosphere.dispose;
    const environment = cityEnvironment(scene, low);
    disposeAssets = () => { atmosphere.dispose(); environment.dispose(); };
    const van = makeVan();
    disposeAssets = () => { atmosphere.dispose(); environment.dispose(); van.dispose(); };
    scene.add(van.object);
    const lamps = new T.Group();
    const headlights: T.SpotLight[] = [];
    for (const side of [-1, 1]) {
      const lamp = new T.SpotLight(0xffe0b3, 94, 29, .32, .73, 1.55);
      lamp.position.set(side * .65, 1.12, 2.8);
      lamp.target.position.set(side * 1.45, .02, 17);
      lamps.add(lamp, lamp.target);
      headlights.push(lamp);
    }
    scene.add(lamps);
    const animateTraffic = extraTraffic(scene, low);
    const run = guide(outbound, 0x68b4ff);
    const current = guide(original, 0xf2a077, true);
    const detour = guide(bypass, 0x73c9ff);
    const guideDay = new T.Color(0x1684d3), guideNight = new T.Color(0x83ccff);
    scene.add(run.mesh, current.mesh, detour.mesh);
    const pins = [
      cityPin(scene, "work", construction, 0xff9b72),
      cityPin(scene, "station", destination, 0xa7d3ff),
      cityPin(scene, "depot", depot, 0xb5abdc),
    ];
    const camera = new T.PerspectiveCamera(52, 1, .12, 1120);
    const eye = new T.Vector3(), target = new T.Vector3(), filteredTarget = new T.Vector3();
    const oldEye = new T.Vector3(), oldTarget = new T.Vector3();
    const pointer = new T.Vector2(), ray = new T.Raycaster();
    let lastMode: CameraMode | undefined;
    let flight = 1.0;
    let lastMetres = 0;
    let runningMetres = 0;
    let slowFrames = 0;
    let dimensions: { width: number; height: number } | undefined;
    const resize = () => {
      const box = host.getBoundingClientRect();
      if (!box.width || !box.height) return;
      dimensions = { width: box.width, height: box.height };
      camera.aspect = box.width / box.height;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(density, 2176 / box.width, 1360 / box.height));
      renderer.setSize(box.width, box.height, false);
    };
    const outsideBuildings = (position: T.Vector3, footprints: Footprint[]) => {
      for (const footprint of footprints)
        if (Math.abs(position.x - footprint.x) < footprint.w / 2 + 1.15 &&
            Math.abs(position.z - footprint.z) < footprint.d / 2 + 1.15 &&
            position.y < footprint.h + 2) position.y = footprint.h + 2;
    };

    function draw(frame: Frame) {
      if (!dimensions) resize();
      if (!dimensions) return renderer.info.render;
      const { time, mode, camera: input, dt, reduce, opening, weather } = frame;
      if (quality !== weather.quality) {
        quality = weather.quality;
        density = Math.min(devicePixelRatio || 1, qualitySettings[quality].density);
        slowFrames = 0;
        resize();
      }
      slowFrames = !reduce && time > 5 && dt > .038 ? slowFrames + 1 : Math.max(0, slowFrames - 2);
      if (slowFrames >= 30 && density > .72) {
        density = Math.max(.72, density * .87);
        slowFrames = 0;
        resize();
      }
      const phase = chapterAt(time);
      const pose = sampleDelivery(time);
      const speed = dt > .001 ? Math.min(28, Math.abs(pose.metres - lastMetres) / dt) : 0;
      runningMetres = pose.metres;
      lastMetres = pose.metres;
      const directionX = Math.sin(pose.heading), directionZ = Math.cos(pose.heading);
      van.object.position.set(pose.x, .025, pose.z);
      van.object.rotation.y = pose.heading;
      lamps.position.copy(van.object.position);
      lamps.rotation.y = pose.heading;
      for (const wheel of van.wheels) wheel.rotation.x = runningMetres / .365;
      const steer = Math.atan2(Math.sin(pose.steering), Math.cos(pose.steering));
      for (const pivot of van.steering) pivot.rotation.y = clamp(steer * 1.3, -.48, .48);
      const braking = phase === 2 || phase === 3 || phase === 4 || (time > 9 && time < 13.85);
      animateTraffic(time);
      run.show(phase > 3 ? .2 : mode === "overview" ? .69 : .54);
      const showComparison = phase === 4;
      current.show(showComparison && frame.routes !== "bypass" ? .90 : 0);
      detour.show(
        phase >= 5 ? .78 : showComparison && frame.routes !== "original" ? .90 : 0,
        phase >= 5 || reduce ? 1 : clamp((time - 31) / 3.2, .08, 1),
      );
      if (phase === 2) current.show(.35, .27);
      for (const pin of pins) pin.unit.visible = mode === "overview" || pin === pins[1];

      if (mode === "overview") {
        let at: Point = [18, -82];
        if (input.focus === "vehicle") at = [pose.x, pose.z - 8];
        else if (input.focus === "depot") at = depot;
        else if (input.focus === "work") at = construction;
        else if (input.focus === "station") at = destination;
        target.set(at[0] + input.panX, .8, at[1] + input.panZ);
        const radius = Math.cos(input.pitch) * input.distance;
        eye.set(target.x + Math.sin(input.yaw) * radius, Math.sin(input.pitch) * input.distance + 16,
          target.z + Math.cos(input.yaw) * radius);
      } else {
        const lateral = mode === "chase" ? 2.45 + input.look * .68 : input.look * .17;
        const lead = mode === "cab" ? 2.38 : -10.35;
        const height = mode === "cab" ? 2.07 : 3.9;
        const lookAhead = mode === "cab" ? 16 : 7;
        eye.set(pose.x + directionX * lead + directionZ * lateral, height,
          pose.z + directionZ * lead - directionX * lateral);
        target.set(pose.x + directionX * lookAhead + directionZ * input.look * 1.6,
          mode === "cab" ? 2.27 : .66, pose.z + directionZ * lookAhead - directionX * input.look * 1.6);
        if (opening && time < 5.9 && !reduce) {
          const descend = smooth(clamp(time / 5.9, 0, 1));
          eye.set(T.MathUtils.lerp(83, eye.x, descend), T.MathUtils.lerp(63, eye.y, descend),
            T.MathUtils.lerp(146, eye.z, descend));
          target.set(T.MathUtils.lerp(12, target.x, descend), T.MathUtils.lerp(17, target.y, descend),
            T.MathUtils.lerp(23, target.z, descend));
        }
      }
      if (lastMode !== mode) {
        oldEye.copy(camera.position);
        oldTarget.copy(filteredTarget);
        flight = lastMode && !reduce ? 0 : 1;
        lastMode = mode;
        if (camera.position.lengthSq() === 0) {
          camera.position.copy(eye);
          filteredTarget.copy(target);
        }
      }
      if (reduce) {
        flight = 1;
        camera.position.copy(eye);
        filteredTarget.copy(target);
      } else if (flight < 1) {
        const high = Math.max(eye.y, oldEye.y) > 18;
        flight = Math.min(1, flight + dt / (high ? 1.4 : .52));
        const ratio = smooth(flight);
        camera.position.copy(oldEye).lerp(eye, ratio);
        if (high) camera.position.y += Math.sin(Math.PI * flight) * 18;
        filteredTarget.copy(oldTarget).lerp(target, ratio);
      } else {
        const damping = 1 - Math.exp(-dt * (mode === "overview" ? 8.5 : 13.0));
        camera.position.lerp(eye, damping);
        filteredTarget.lerp(target, damping);
      }
      outsideBuildings(camera.position, environment.footprints);
      van.object.visible = mode !== "cab" || flight < .62;
      const portraitFraming = clamp((1 - camera.aspect) * 27, 0, 14);
      const fov = (mode === "overview" ? 48 : mode === "cab" ? 63 : 52 + speed * .06) + portraitFraming;
      camera.fov = reduce ? fov : T.MathUtils.lerp(camera.fov, fov, 1 - Math.exp(-dt * 9));
      camera.updateProjectionMatrix();
      camera.lookAt(filteredTarget);
      const light = atmosphere.update(weather, dt, reduce, camera, pose.x, pose.z);
      environment.setWeather(light.wet, light.lamps);
      for (const headlight of headlights) headlight.intensity = light.headlamps * 148;
      van.setLights(light.headlamps, braking);
      run.mesh.material.color.copy(guideNight).lerp(guideDay, light.daylight);
      detour.mesh.material.color.copy(run.mesh.material.color);
      renderer.render(scene, camera);
      return renderer.info.render;
    }

    const lost = (event: Event) => { event.preventDefault(); onLost(); };
    canvas.addEventListener("webglcontextlost", lost);
    resize();
    return {
      draw, resize,
      pick(x: number, y: number): Focus | undefined {
        const bounds = canvas.getBoundingClientRect();
        pointer.set((x - bounds.x) / bounds.width * 2 - 1, -(y - bounds.y) / bounds.height * 2 + 1);
        ray.setFromCamera(pointer, camera);
        const first = ray.intersectObjects([...pins.map((pin) => pin.pick), van.object], true)[0];
        return first && (first.object.userData.focus || "vehicle") as Focus;
      },
      dispose() {
        canvas.removeEventListener("webglcontextlost", lost);
        release();
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}
