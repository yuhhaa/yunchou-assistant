import * as T from "three";
import { texture } from "./environment";

export function makeVan() {
  const van = new T.Group();
  const paint = new T.MeshPhysicalMaterial({
    color: 0xf0efea, roughness: .33, metalness: .18, clearcoat: .64, clearcoatRoughness: .25,
  });
  const trim = new T.MeshStandardMaterial({ color: 0x222b34, roughness: .65 });
  const glass = new T.MeshPhysicalMaterial({ color: 0x30445a, roughness: .23, metalness: .55, clearcoat: .8 });
  const tyre = new T.MeshStandardMaterial({ color: 0x16191e, roughness: .92 });
  const rim = new T.MeshStandardMaterial({ color: 0x9ba5b0, roughness: .32, metalness: .70 });
  const headlight = new T.MeshBasicMaterial({ color: 0xffedcd });
  const rearLight = new T.MeshBasicMaterial({ color: 0xef5b46 });
  const brakeLight = new T.MeshBasicMaterial({ color: 0xffae83 });
  const reverse = new T.MeshBasicMaterial({ color: 0xb6c5c9 });
  const rubber = new T.MeshStandardMaterial({ color: 0x11181d, roughness: .88 });
  const box = (material: T.Material, x: number, y: number, z: number, w: number, h: number, d: number, parent = van) => {
    const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };

  // Side profile in (longitudinal, height). The bevel catches moving highlights.
  const shape = new T.Shape();
  shape.moveTo(-2.58, .48);
  shape.lineTo(-2.61, 2.05);
  shape.quadraticCurveTo(-2.63, 2.30, -2.37, 2.38);
  shape.lineTo(.75, 2.38);
  shape.quadraticCurveTo(1.12, 2.35, 1.33, 2.13);
  shape.lineTo(1.93, 1.47);
  shape.lineTo(2.33, 1.36);
  shape.quadraticCurveTo(2.67, 1.25, 2.69, 1.02);
  shape.lineTo(2.67, .53);
  shape.lineTo(-2.58, .48);
  const geometry = new T.ExtrudeGeometry(shape, {
    depth: 1.78, bevelEnabled: true, bevelThickness: .075, bevelSize: .087,
    bevelSegments: 3, curveSegments: 8, steps: 1,
  });
  geometry.rotateY(-Math.PI / 2);
  geometry.translate(.89, 0, 0);
  van.add(new T.Mesh(geometry, paint));

  function polygon(vertices: readonly (readonly [number, number, number])[], material: T.Material) {
    const surface = new T.BufferGeometry();
    surface.setAttribute("position", new T.Float32BufferAttribute(vertices.flat(), 3));
    surface.setIndex([0, 1, 2, 0, 2, 3]);
    surface.computeVertexNormals();
    const panel = new T.Mesh(surface, material);
    van.add(panel);
  }
  glass.side = T.DoubleSide;
  polygon([[-.84, 2.15, 1.45], [.84, 2.15, 1.45], [.83, 1.48, 2.11], [-.83, 1.48, 2.11]], glass);
  const livery = texture(512, 160, (g) => {
    g.fillStyle = "#273c52";
    g.font = '700 60px "Microsoft YaHei", sans-serif';
    g.fillText("运筹助手", 103, 88);
    g.fillStyle = "#695f8b";
    g.font = "700 24px sans-serif";
    g.fillText("CITY DELIVERY", 107, 128);
    g.fillRect(18, 47, 48, 7);
    g.fillRect(18, 66, 62, 7);
    g.fillRect(18, 85, 48, 7);
  });
  const decal = new T.MeshBasicMaterial({ map: livery, transparent: true, depthWrite: false });
  const wheels: T.Group[] = [];
  const steering: T.Group[] = [];
  const wheelGeometry = new T.CylinderGeometry(.365, .365, .248, 18);
  wheelGeometry.rotateZ(Math.PI / 2);
  const rimGeometry = new T.CylinderGeometry(.224, .224, .027, 14);
  rimGeometry.rotateZ(Math.PI / 2);
  for (const side of [-1, 1]) {
    const x = side * 1.009;
    polygon([[x, 2.15, .71], [x, 2.11, 1.32], [x, 1.50, 1.89], [x, 1.51, .71]], glass);
    box(trim, side * .97, .55, -.2, .149, .23, 4.44);
    box(rubber, side * 1.115, 1.53, 1.66, .205, .095, .29);
    box(glass, side * 1.218, 1.57, 1.66, .065, .225, .213);
    box(trim, side * 1.002, 1.32, .80, .047, .047, .23);
    box(trim, side * 1.002, 1.29, -.33, .047, .045, .26);
    box(trim, side * 1.0, .96, .56, .034, 1.23, .018);
    box(trim, side * 1.0, .96, -2.18, .035, 1.26, .018);
    box(rubber, side * 1.001, 1.08, -.86, .028, .045, 1.65);
    box(paint, side * .46, 2.449, -.83, .04, .035, 2.67);
    const sideDecal = new T.Mesh(new T.PlaneGeometry(1.75, .55), decal);
    sideDecal.position.set(side * .989, 1.63, -.91);
    sideDecal.rotation.y = side * Math.PI / 2;
    van.add(sideDecal);
    box(headlight, side * .738, 1.15, 2.747, .41, .114, .07);
    box(reverse, side * .69, .77, 2.74, .141, .062, .068);
    box(rearLight, side * .857, 1.45, -2.711, .154, .49, .075);
    box(reverse, side * .856, 1.26, -2.75, .105, .071, .011);
    for (const z of [1.61, -1.64]) {
      const pivot = new T.Group();
      pivot.position.set(side * .952, .37, z);
      van.add(pivot);
      const wheel = new T.Group();
      pivot.add(wheel);
      wheel.add(new T.Mesh(wheelGeometry, tyre));
      const hub = new T.Mesh(rimGeometry, rim);
      hub.position.x = side * .132;
      wheel.add(hub);
      for (let spoke = 0; spoke < 5; spoke++) {
        const angle = Math.PI * 2 * spoke / 5;
        const blade = box(rubber, side * .15, Math.cos(angle) * .125, Math.sin(angle) * .125,
          .019, .116, .034, wheel);
        blade.rotation.x = angle;
      }
      wheels.push(wheel);
      if (z > 0) steering.push(pivot);
    }
  }
  box(trim, 0, .63, 2.68, 1.97, .23, .20);
  box(trim, 0, .58, -2.70, 1.97, .22, .23);
  box(rubber, 0, 1.04, 2.736, .96, .265, .08);
  for (let row = 0; row < 3; row++) box(rim, 0, .959 + row * .073, 2.79, .81, .016, .03);
  box(rubber, 0, 1.38, -2.705, .027, 1.7, .036);
  box(trim, -.125, 1.22, -2.729, .12, .053, .045);
  const brake = box(brakeLight, 0, 2.17, -2.713, .55, .057, .074);
  const plate = texture(256, 56, (g) => {
    g.fillStyle = "#c6dce9";
    g.fillRect(0, 0, 256, 56);
    g.fillStyle = "#344457";
    g.font = "700 32px sans-serif";
    g.textAlign = "center";
    g.fillText("DELIVERY", 128, 39);
  });
  const rearPlate = new T.Mesh(new T.PlaneGeometry(.48, .105), new T.MeshBasicMaterial({ map: plate }));
  rearPlate.position.set(0, .79, -2.827);
  rearPlate.rotation.y = Math.PI;
  van.add(rearPlate);

  const contact = texture(96, 96, (g) => {
    const gradient = g.createRadialGradient(48, 48, 7, 48, 48, 47);
    gradient.addColorStop(0, "rgba(4,10,17,.84)");
    gradient.addColorStop(1, "rgba(4,10,17,0)");
    g.fillStyle = gradient;
    g.fillRect(0, 0, 96, 96);
  });
  const shadow = new T.Mesh(new T.PlaneGeometry(3.3, 6.5), new T.MeshBasicMaterial({
    map: contact, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
  }));
  shadow.position.y = .04;
  shadow.rotation.x = -Math.PI / 2;
  van.add(shadow);

  const clearLens = new T.Color(0xcad7d7), whiteBeam = new T.Color(0xffedcd).multiplyScalar(1.65);
  const redLens = new T.Color(0x9d4737), tailBeam = new T.Color(0xf16b54).multiplyScalar(1.42);
  van.traverse((object) => { if (object instanceof T.Mesh) object.receiveShadow = true; });
  return {
    object: van, wheels, steering,
    setLights(level: number, braking: boolean) {
      brake.visible = braking;
      const brakeGlow = Math.max(level, braking ? .85 : 0);
      headlight.color.copy(clearLens).lerp(whiteBeam, level);
      rearLight.color.copy(redLens).lerp(tailBeam, brakeGlow);
    },
    dispose: () => [livery, plate, contact].forEach((map) => map.dispose()),
  };
}
