import * as T from "three";
import { avenueCenters, construction, crossStreetCenters, destination } from "./route";

export type Footprint = { x: number; z: number; w: number; d: number; h: number };
type Surface = { x: number; y: number; z: number; w: number; h: number; d: number; yaw: number };

export function texture(width: number, height: number, paint: (g: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext("2d")!);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return map;
}

function seeded(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function facade(index: number, emission = false) {
  const random = seeded(410 + index * 241);
  return texture(256, 512, (g) => {
    const bases = ["#bec9ce", "#bdac93", "#dad0bd", "#a4b5c2"];
    const glassHigh = ["#8aacc4", "#a6b6b9", "#9baaa9", "#7ea8c1"];
    const glassMid = ["#7996a8", "#808f94", "#839397", "#65899f"];
    const glassLow = ["#3f596c", "#555f64", "#596a6d", "#344d63"];
    g.fillStyle = emission ? "#000" : bases[index]!;
    g.fillRect(0, 0, 256, 512);
    const columns = index === 1 ? 6 : 8;
    const floors = [14, 12, 8, 16][index]!;
    const cell = 256 / columns, floor = 512 / floors;
    for (let k = 0; k < floors; k++) {
      for (let j = 0; j < columns; j++) {
        const inset = index === 1 ? 10 : index === 2 ? 6 : 2;
        const x = j * cell + inset;
        const y = k * floor + 4;
        const w = cell - inset * 2;
        const h = floor - (index === 2 ? 13 : 7);
        const lit = random() > .83;
        if (emission && !lit) continue;
        const gradient = g.createLinearGradient(x, y, x + w * .30, y + h);
        gradient.addColorStop(0, emission ? "#ffd19d" : glassHigh[index]!);
        gradient.addColorStop(.38, emission ? "#e8a96c" : glassMid[index]!);
        gradient.addColorStop(1, emission ? "#412f24" : glassLow[index]!);
        g.fillStyle = gradient;
        g.fillRect(x, y, w, h);
        g.fillStyle = emission ? "#f6e4caba" : "#c6dbe494";
        g.fillRect(x + 1, y + 1, w - 2, lit ? 2 : 1);
        if (lit) {
          g.fillStyle = emission ? "#f6d3a45c" : "#bdc9bf33";
          for (let v = 4; v < w - 1; v += 5) g.fillRect(x + v, y + 4, 1, h - 5);
        }
      }
      g.fillStyle = emission ? "#111" : "#56616e65";
      g.fillRect(0, (k + 1) * floor - 1, 256, 1);
    }
  });
}

function groundGlow() {
  return texture(64, 64, (g) => {
    const wash = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    wash.addColorStop(0, "rgba(255,195,129,.49)");
    wash.addColorStop(.35, "rgba(255,218,173,.19)");
    wash.addColorStop(1, "rgba(255,216,173,0)");
    g.fillStyle = wash;
    g.fillRect(0, 0, 64, 64);
  });
}

function aggregate(material: T.MeshStandardMaterial, grain: number, wet: { value: number } = { value: 0 }) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.cityWet = wet;
    shader.vertexShader = "varying vec3 pavingPosition;\n" + shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      vec4 pavingWorld = vec4(position, 1.0);
      #ifdef USE_INSTANCING
        pavingWorld = instanceMatrix * pavingWorld;
      #endif
      pavingPosition = (modelMatrix * pavingWorld).xyz;`,
    );
    shader.fragmentShader = `
      varying vec3 pavingPosition;
      uniform float cityWet;
      float pavingNoise(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.547); }
    ` + shader.fragmentShader.replace("#include <color_fragment>", `
      #include <color_fragment>
      vec2 grit = pavingPosition.xz * 22.0;
      float detail = (pavingNoise(floor(grit)) - .5) *
        (1.0 - smoothstep(.4, 1.65, max(fwidth(grit.x), fwidth(grit.y))));
      float wear = .4 * sin(pavingPosition.x * 1.69 + sin(pavingPosition.z * .21)) +
        .28 * sin(pavingPosition.z * .57 - pavingPosition.x * .3);
      float water = smoothstep(.12, .63, .40 * sin(pavingPosition.x * 1.05 + pavingPosition.z * .24)
        + .37 * sin(pavingPosition.z * .61) + .20 * sin(pavingPosition.x * 2.73 - pavingPosition.z * .74));
      diffuseColor.rgb *= 1.0 + (detail + wear * .47) * ${grain.toFixed(2)};
      diffuseColor.rgb *= 1.0 - cityWet * water * .14;
    `).replace("#include <roughnessmap_fragment>", `
      #include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, .22 + (1.0 - water) * .22, cityWet);
    `);
  };
  material.customProgramCacheKey = () => "roadAggregate-" + grain;
}

export function cityEnvironment(scene: T.Scene, compact: boolean) {
  const random = seeded(3518);
  const footprints: Footprint[] = [];
  const boxes = new T.BoxGeometry(1, 1, 1);
  const planes = new T.PlaneGeometry(1, 1);
  const textures: T.Texture[] = [];
  const batches = new Map<string, { material: T.Material; geometry: T.BufferGeometry; items: Surface[] }>();
  const mat = (color: number, roughness = .78, metalness = .08) =>
    new T.MeshStandardMaterial({ color, roughness, metalness });
  const glow = (color: number, intensity = 1) => new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(intensity) });
  const glowMap = groundGlow();
  textures.push(glowMap);
  const materials: Record<string, T.Material> = {
    ground: mat(0x626461), road: mat(0x505256, .88), driveway: mat(0x55595b, .76), sidewalk: mat(0xa39e94),
    paver: mat(0x858781), curb: mat(0xb3b1a5), stripe: mat(0xc8c9bd), warmStripe: mat(0xd9ad5b),
    concrete: mat(0xc3bbae), dark: mat(0xa6a59e), bronze: mat(0x8d7e70), silver: mat(0xa3abb0, .45, .32),
    glass: mat(0x6d91a3, .28, .36), roof: mat(0x7a7e7e), landscaping: mat(0x566747), tree: mat(0x507543),
    steel: mat(0x5c646a, .47, .36), black: mat(0x292e31), dock: mat(0x777872), laneBollard: mat(0xc57842),
    lamp: glow(0xffe3b4, 1.35), red: glow(0xf97b54, 1.12), dimRed: mat(0x532d2b),
    signal: glow(0x72d6bc, .85), cream: mat(0xd2bea0),
    limestone: mat(0xbaaa91), warmGlass: mat(0x887a66, .29, .21), treeCrown: mat(0x66884c),
    blueSign: mat(0x3f657a, .66), brick: mat(0xa18771), shelter: mat(0x4a5d60),
    lightPool: new T.MeshBasicMaterial({ map: glowMap, transparent: true, depthWrite: false, blending: T.AdditiveBlending }),
  };
  const roadWet = { value: 0 };
  aggregate(materials.road as T.MeshStandardMaterial, .36, roadWet);
  aggregate(materials.driveway as T.MeshStandardMaterial, .29);
  aggregate(materials.sidewalk as T.MeshStandardMaterial, .21);
  const windows: T.MeshStandardMaterial[] = [];
  for (let index = 0; index < 4; index++) {
    const map = facade(index);
    const lights = facade(index, true);
    textures.push(map, lights);
    const glass = new T.MeshStandardMaterial({
      map, emissiveMap: lights, emissive: 0xffd8a6, emissiveIntensity: 0, roughness: .38, metalness: .32,
    });
    windows.push(glass);
    materials["facade" + index] = glass;
  }
  function instance(key: string, item: Surface, geometry: T.BufferGeometry = boxes) {
    let batch = batches.get(key);
    if (!batch) {
      batch = { material: materials[key]!, geometry, items: [] };
      batches.set(key, batch);
    }
    batch.items.push(item);
  }
  const box = (key: string, x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0) =>
    instance(key, { x, y, z, w, h, d, yaw });
  const pane = (key: string, x: number, y: number, z: number, w: number, h: number, yaw = 0) =>
    instance(key, { x, y, z, w, h, d: 1, yaw }, planes);
  const paint = (key: string, x: number, z: number, w: number, d: number) =>
    box(key, x, .014, z, w, .025, d);
  const clearZ = (z: number, width = 11) => crossStreetCenters.every((c) => Math.abs(z - c) > width);
  const clearX = (x: number) => avenueCenters.every((c) => Math.abs(x - c) > 12);

  box("ground", 0, -.48, -85, 1000, .9, 990);
  for (const x of avenueCenters) {
    const width = x === 0 ? 18 : 15.4;
    box("road", x, -.075, -75, width, .15, 520);
    for (let z = -330; z < 194; z += 7) {
      if (clearZ(z)) {
        paint("warmStripe", x - .15, z, .105, x === 0 ? 5 : 2.7);
        paint("warmStripe", x + .15, z, .105, x === 0 ? 5 : 2.7);
        paint("stripe", x - width / 2 + .48, z, .09, 6.65);
        paint("stripe", x + width / 2 - .48, z, .09, 6.65);
        if (x === 0) for (const side of [-1, 1]) paint("stripe", x + side * 5.62, z, .10, 2.4);
      }
      if (!clearZ(z, 12)) continue;
      for (const side of [-1, 1]) {
        if (x === 0 && side === 1 && Math.abs(z - 88) < 8) continue;
        box("curb", x + side * (width / 2 + .16), .077, z, .32, .16, 7.02);
        box("sidewalk", x + side * (width / 2 + 2.15), .069, z, 3.8, .14, 7);
        box("paver", x + side * (width / 2 + 2.15), .142, z + 3.4, 3.55, .012, .05);
      }
    }
  }
  for (const z of crossStreetCenters) {
    box("road", 0, -.075, z, 380, .15, 15.5);
    for (let x = -175; x <= 175; x += 7) if (clearX(x)) {
      paint("warmStripe", x, z, 3.2, .1);
      for (const sign of [-1, 1]) {
        box("sidewalk", x, .065, z + sign * 9.45, 7, .13, 3.3);
        box("curb", x, .08, z + sign * 7.9, 7, .16, .32);
      }
    }
    for (const x of avenueCenters) {
      for (const sign of [-1, 1]) {
        for (let i = -6; i <= 6; i += 1.45) {
          paint("stripe", x + i, z + sign * 9.5, .49, 2.35);
          paint("stripe", x + sign * 10.2, z + i, 2.14, .47);
        }
        paint("stripe", x + sign * 3.9, z + sign * 12, 7.1, .18);
      }
      if (z < 135) signal(x + 11.5, z + 10.5, Math.PI);
    }
  }
  box("driveway", 25, -.045, 88, 37, .09, 11.8);
  box("driveway", 37, -.046, 92, 52, .09, 36);
  for (const x of [31, 35, 39, 43, 47, 51]) paint("stripe", x, 98, .105, 7.3);
  paint("warmStripe", 23, 82.8, 25, .15);

  function building(x: number, z: number, w: number, d: number, h: number, style: number, detailed = true) {
    footprints.push({ x, z, w, d, h: h + 2 });
    const key = style === 1 ? "bronze" : style === 2 ? "concrete" : "silver";
    box("sidewalk", x, .085, z, w + 3.5, .17, d + 3);
    box("dark", x, h / 2, z, w, h, d);
    const face = "facade" + style;
    const bottom = detailed ? 2.8 : .1;
    const centre = (h + bottom) / 2;
    const reach = h - bottom;
    pane(face, x, centre, z + d / 2 + .013, w, reach);
    pane(face, x, centre, z - d / 2 - .013, w, reach, Math.PI);
    pane(face, x + w / 2 + .013, centre, z, d, reach, Math.PI / 2);
    pane(face, x - w / 2 - .013, centre, z, d, reach, -Math.PI / 2);
    box(key, x, h, z, w + .17, .48, d + .17);
    box("roof", x - w * .16, h + .58, z + d * .13, w * .36, 1.2, d * .32);
    if (!detailed) return;
    const galleryHeight = 2.55;
    box("glass", x, galleryHeight / 2 + .2, z, w + .06, galleryHeight, d + .06);
    box("steel", x, 2.72, z, w + .46, .25, d + .46);
    box("cream", x, .22, z + d / 2 + .38, w + .25, .20, .62);
    for (const side of [-1, 1]) {
      for (let offset = -w / 2 + .8; offset < w / 2; offset += 2.85) {
        box(key, x + offset, 1.52, z + side * (d / 2 + .08), .115, 2.73, .15);
      }
      for (let offset = -d / 2 + 1; offset < d / 2; offset += 3.1) {
        box(key, x + side * (w / 2 + .08), 1.52, z + offset, .15, 2.73, .115);
      }
    }
    if (h > 20) {
      for (let y = h / 2 + 1; y < h - 1; y += style === 0 ? 7.8 : 6.6)
        box(key, x, y, z, w + .16, .16, d + .16);
      box("steel", x + w / 2, h / 2 + 1.5, z, .12, h - 3, d + .12);
      if (style === 0 || (style === 3 && h > 31)) {
        const tier = style === 0 ? 3.25 : 6.7;
        const topX = x - w * .13, topZ = z - d * .10;
        const width = w * .69, depth = d * .69;
        box("dark", topX, h + tier / 2, topZ, width, tier, depth);
        pane("facade" + style, topX, h + tier / 2, topZ + depth / 2 + .02, width, tier);
        pane("facade" + style, topX + width / 2 + .02, h + tier / 2, topZ, depth, tier, Math.PI / 2);
        box(key, topX, h + tier, topZ, width + .22, .26, depth + .22);
        box("steel", topX + width * .22, h + tier + 1.4, topZ, .07, 2.8, .07);
        footprints.at(-1)!.h += tier;
      } else if (style === 1) {
        for (let strip = -d / 2 + 1.2; strip < d / 2; strip += 2.8)
          box("limestone", x + Math.sign(x) * -w / 2, h * .5, z + strip, .19, h, .145);
      }
    } else {
      box("bronze", x, 2.98, z + d / 2, w * .83, .24, 1.47);
      box("lamp", x, 2.80, z + d / 2 + .55, w * .75, .054, .088);
    }
  }

  function commercialCorner(x: number, z: number) {
    const sign = texture(256, 64, (g) => {
      g.fillStyle = "#e8dfca";
      g.font = '700 34px "Microsoft YaHei", sans-serif';
      g.textAlign = "center";
      g.fillText("街角商铺", 128, 44);
    });
    textures.push(sign);
    materials.shopSign = new T.MeshBasicMaterial({ map: sign, transparent: true, depthWrite: false });
    building(x, z, 17.1, 18.8, 10.6, 2);
    box("limestone", x, 3.48, z, 17.52, .62, 19.23);
    box("warmGlass", x, 1.72, z, 17.24, 2.89, 18.96);
    box("black", x, 3.32, z + 9.48, 15.91, .24, 1.25);
    box("cream", x, 3.20, z + 10.04, 15.82, .074, .18);
    box("lamp", x, 3.153, z + 10.02, 14.1, .036, .047);
    pane("shopSign", x + 1.2, 4.23, z + 9.438, 4.7, 1.17);
    for (let offset = -7.6; offset < 8; offset += 2.5) {
      box("black", x + offset, 1.64, z + 9.53, .085, 2.86, .11);
      if (Math.abs(offset) > 2.3) box("bronze", x + offset, .68, z + 9.65, 1.03, .105, .79);
    }
    for (let offset = -7.8; offset < 8.8; offset += 3.15) {
      box("black", x + 8.6, 1.65, z + offset, .11, 2.86, .096);
      box("lamp", x + 8.68, 2.71, z + offset - .6, .057, .04, 1.32);
    }
    box("limestone", x + 8.65, .39, z + 1.6, .73, .53, 4.5);
    box("landscaping", x + 8.65, .714, z + 1.6, .58, .27, 4.23);
  }

  function residentialFrontage(x: number, z: number) {
    building(x, z, 13.4, 16.5, 13.8, 1);
    const streetEdge = x - 6.8;
    box("limestone", streetEdge, 3.1, z, .4, .48, 16.7);
    for (const offset of [-5.6, -.3, 5.0]) {
      for (const y of [6.0, 9.1, 12.2]) {
        box("bronze", streetEdge - .64, y, z + offset, 1.5, .16, 2.6);
        box("shelter", streetEdge - 1.34, y + .41, z + offset, .12, .7, 2.48);
      }
      box("cream", streetEdge - .37, 2.8, z + offset, 1.14, .14, 3.21);
      box("brick", streetEdge - .72, .39, z + offset + 1.5, .62, .46, .67);
      box("landscaping", streetEdge - .72, .74, z + offset + 1.5, .48, .34, .51);
    }
  }

  const blockRows = [
    { z: 113, low: 11 }, { z: 70, low: 17 }, { z: 38, low: 11 }, { z: -13, low: 15 },
    { z: -37, low: 24 }, { z: -88, low: 18 }, { z: -111, low: 25 }, { z: -150, low: 19 },
    { z: -181, low: 24 }, { z: -223, low: 17 }, { z: -258, low: 23 },
  ];
  for (const row of blockRows) {
    for (const side of [-1, 1]) {
      // The south-east block is reserved for the open loading yard.
      if (side < 0 || row.z < 70) {
        const h = row.low + random() * (side < 0 ? 17 : 26);
        if (side === -1 && row.z === 38) commercialCorner(-20.7, row.z);
        else if (side === 1 && row.z === 38) residentialFrontage(20.8, row.z);
        else building(side * (18.2 + random() * 2.3), row.z, 11.6 + random() * 3.6, 14 + random() * 3.4, h, Math.floor(random() * 4));
        if (row.z < 95)
          building(side * (38 + random() * 4), row.z + 2.3, 13 + random() * 6, 14 + random() * 6, 11 + random() * 35, Math.floor(random() * 4));
      }
      const outerX = side * (77 + random() * 8);
      building(outerX, row.z + 4, 12 + random() * 8, 15 + random() * 5, 17 + random() * 32, Math.floor(random() * 4), !compact && row.z > -155);
      if (!compact && row.z < 73)
        building(side * (106 + random() * 9), row.z - 4, 14 + random() * 10, 13 + random() * 5, 23 + random() * 41, Math.floor(random() * 4), false);
    }
  }
  function streetSign(key: string, words: string, x: number, y: number, z: number, w: number, h: number, tint: string) {
    const map = texture(384, 106, (g) => {
      g.fillStyle = tint;
      g.fillRect(0, 0, 384, 106);
      g.strokeStyle = "#f1f0df9a";
      g.lineWidth = 3;
      g.strokeRect(5, 5, 374, 96);
      g.fillStyle = "#fffaf0";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = '600 49px "Microsoft YaHei", sans-serif';
      g.fillText(words, 192, 55, 350);
    });
    textures.push(map);
    materials[key] = new T.MeshBasicMaterial({ map, side: T.DoubleSide });
    pane(key, x, y, z, w, h);
  }

  // Neighbourhood delivery shop, shaded bus platform and low roadside fittings.
  const retailX = 19.25, retailZ = -153;
  box("limestone", retailX, 1.79, retailZ + 6.5, 13.8, 3.4, 5.0);
  box("glass", retailX, 1.43, retailZ + 9.04, 12.5, 2.65, .13);
  box("shelter", retailX, 3.05, retailZ + 9.5, 13.9, .23, 1.95);
  box("brick", retailX + 4.15, 1.1, retailZ + 9.24, 1.43, 2.06, .19);
  streetSign("deliverySign", "社区配送站", retailX - .40, 3.56, retailZ + 9.47, 6.2, 1.03, "#45666c");
  for (const x of [retailX - 4.6, retailX - 3.3, retailX - 1.9]) {
    box("brick", x, .28, retailZ + 10.2, .83, .50, .64);
    box("landscaping", x, .56, retailZ + 10.2, .69, .33, .48);
  }

  const busX = -12.2, busZ = 51.5;
  const glassCanopy = new T.MeshStandardMaterial({ color: 0xb0c7cd, transparent: true, opacity: .43, metalness: .18, roughness: .25, side: T.DoubleSide, depthWrite: false });
  materials.busGlass = glassCanopy;
  pane("busGlass", busX - .50, 1.44, busZ, 4.3, 2.15, Math.PI / 2);
  box("shelter", busX, 2.64, busZ, 1.54, .14, 4.57);
  for (const z of [busZ - 2.13, busZ + 2.13])
    box("steel", busX - .50, 1.35, z, .105, 2.70, .10);
  box("bronze", busX - .25, .60, busZ, .60, .13, 2.9);
  box("concrete", busX, .14, busZ, 2, .093, 6.7);
  box("steel", -10.8, 1.28, 46.8, .082, 2.57, .085);
  streetSign("busSign", "公交停靠站", -10.8, 2.42, 46.84, 1.25, .38, "#345f7d");
  box("steel", 10.5, 1.86, -23, .12, 3.73, .12);
  streetSign("waySign", "配送中心 ↑", 10.5, 3.35, -22.93, 2.20, .64, "#386779");
  for (const z of [38.5, 31.5, -24.5]) {
    const x = 7.1;
    box(z > 35 ? "concrete" : z < 0 ? "silver" : "brick", x, .65, z, 1.75, .60, 4.37);
    box("glass", x, 1.07, z - .19, 1.52, .36, 2.16);
    box("silver", x, 1.28, z - .25, 1.31, .12, 1.60);
    for (const side of [-1, 1]) for (const axle of [-1.32, 1.32])
      box("black", x + .83 * side, .26, z + axle, .19, .47, .59);
    paint("stripe", x - 1.26, z, .09, 5.6);
  }
  for (let i = 0; i < (compact ? 38 : 64); i++) {
    const x = (random() - .5) * 470;
    const z = -295 - random() * 220;
    if (Math.abs(x) < 10 && z > -340) continue;
    building(x, z, 13 + random() * 15, 12 + random() * 14, 25 + random() * 91, Math.floor(random() * 4), false);
  }

  // Depot shed, recessed loading doors, canopy, dock lights and bollards.
  box("steel", 41, 3.7, 113.6, 39, 7.4, 19);
  footprints.push({ x: 41, z: 113.6, w: 39, d: 19, h: 8 });
  box("roof", 41, 7.42, 113.6, 40, .4, 19.7);
  box("dark", 41, 5.48, 103.6, 40, .34, 4.3);
  box("cream", 41, .29, 103.1, 39, .58, 2);
  for (let section = 0; section < 7; section++) {
    const x = 25 + section * 5.3;
    box("black", x, 2.07, 104, 3.95, 3.39, .17);
    box("dock", x, 2.21, 103.87, 3.39, 2.83, .061);
    for (let slat = 0; slat < 7; slat++) box("steel", x, 1 + .35 * slat, 103.81, 3.4, .048, .063);
    box("lamp", x, 4.17, 103.28, .85, .083, .14);
    for (const side of [-1, 1]) box("laneBollard", x + side * 2.06, .57, 102.12, .12, 1.14, .12);
  }
  const depotSign = texture(512, 104, (g) => {
    g.fillStyle = "#e3d6be";
    g.font = '700 51px "Microsoft YaHei", sans-serif';
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("城市配送中心", 256, 52);
  });
  textures.push(depotSign);
  materials.depotSign = new T.MeshBasicMaterial({
    map: depotSign, transparent: true, depthWrite: false, side: T.DoubleSide,
  });
  pane("depotSign", 41, 6.44, 104.075, 12.4, 2.52, Math.PI);

  function signal(x: number, z: number, angle: number) {
    box("steel", x, 2.82, z, .13, 5.64, .13);
    box("steel", x - 1.2, 5.45, z, 2.4, .104, .12);
    box("black", x - 2.37, 5.13, z, .42, .86, .34);
    const front = Math.cos(angle) * .19;
    box("dimRed", x - 2.37, 5.40, z + front, .212, .174, .048);
    box("signal", x - 2.37, 4.92, z + front, .212, .174, .048);
  }

  for (const x of avenueCenters) {
    for (let z = -235; z < 148; z += compact ? 29 : 22) {
      if (!clearZ(z, 13)) continue;
      for (const side of [-1, 1]) {
        const edge = x + side * (x === 0 ? 10.2 : 8.85);
        if (x === 0 && side === 1 && Math.abs(z - 88) < 11) continue;
        box("steel", edge, 3.65, z, .105, 7.3, .105);
        box("steel", edge - side * .8, 7.2, z, 1.65, .118, .125);
        box("black", edge - side * 1.62, 7.13, z, .62, .18, .35);
        box("lamp", edge - side * 1.62, 7.03, z, .52, .062, .25);
        if (z > -130) {
          instance("lightPool", { x: edge - side * 2.4, y: .045, z, w: 13, h: 13, d: 1, yaw: 0 }, planes);
        }
      }
    }
  }

  const trees = new T.IcosahedronGeometry(1, 1);
  for (const side of [-1, 1]) for (let z = -193; z < 148; z += 15) {
    if (!clearZ(z, 12.5) || (side === 1 && z > 68 && z < 127)) continue;
    const x = side * 12.0;
    const width = .74 + random() * .56;
    box("bronze", x, .94, z, .16, 1.88, .17);
    instance("tree", { x, y: 2.65, z, w: width, h: 1.37, d: 1.15, yaw: z }, trees);
    if (z > -120) {
      instance("tree", { x: x - .42, y: 2.23, z: z + .43, w: width * .8, h: 1.06, d: .83, yaw: z }, trees);
      instance("treeCrown", { x: x + .57, y: 2.65, z: z - .47, w: width * .82, h: 1.06, d: .85, yaw: -z }, trees);
    }
    box("landscaping", x, .14, z, 1.52, .24, 1.52);
  }

  const [workX, workZ] = construction;
  const warningSign = texture(256, 120, (g) => {
    g.fillStyle = "#16222b";
    g.fillRect(0, 0, 256, 120);
    g.strokeStyle = "#ffbc62";
    g.lineWidth = 8;
    g.strokeRect(5, 5, 246, 110);
    g.fillStyle = "#ffe2a5";
    g.font = '700 51px "Microsoft YaHei", sans-serif';
    g.textAlign = "center";
    g.fillText("前方施工", 128, 80);
  });
  textures.push(warningSign);
  materials.warningSign = new T.MeshBasicMaterial({ map: warningSign });
  box("steel", workX + 3.76, .91, workZ + 8.8, .095, 1.82, .106);
  pane("warningSign", workX + 3.76, 1.87, workZ + 8.85, 1.76, .824);
  for (let i = 0; i < 5; i++) {
    const x = workX - 2.8 + 1.38 * i;
    box("laneBollard", x, .57, workZ, 1.32, .95, .31);
    box("cream", x, .61, workZ + .171, .22, .67, .025, .0);
    box("black", x, .115, workZ, 1.22, .20, .54);
    if (i % 2 === 0) box("red", x, 1.13, workZ, .19, .13, .19);
  }
  for (let z = workZ + 10; z < workZ + 20; z += 2.6)
    box("laneBollard", workX + 2.2 + (z - workZ - 10) * .16, .24, z, .23, .47, .23);
  for (let z = workZ - 14; z < workZ - 4; z += 2.9)
    box("steel", workX + 2.5, .61, z, .17, 1.17, 2.85);
  box("lamp", destination[0] + 5.4, 2.62, destination[1], .16, .08, 1.4);
  box("steel", destination[0] + 5.65, 1.23, destination[1], .12, 2.46, .12);

  const dummy = new T.Object3D();
  for (const [key, batch] of batches) {
    const mesh = new T.InstancedMesh(batch.geometry, batch.material, batch.items.length);
    mesh.name = key;
    for (const [index, shape] of batch.items.entries()) {
      dummy.position.set(shape.x, shape.y, shape.z);
      dummy.rotation.set(key === "lightPool" ? -Math.PI / 2 : 0, shape.yaw, 0);
      dummy.scale.set(shape.w, shape.h, shape.d);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = ["dark", "roof", "tree", "treeCrown", "steel", "concrete", "brick", "shelter"].includes(key);
    mesh.receiveShadow = !["lightPool", "lamp", "red", "signal", "busGlass"].includes(key);
    scene.add(mesh);
  }
  const dry = new T.Color(0x505256), wet = new T.Color(0x313a41);
  const lampDay = new T.Color(0xa29b83), lampNight = new T.Color(0xffdfab).multiplyScalar(1.55);
  return {
    footprints,
    setWeather(water: number, lamps: number) {
      roadWet.value = water;
      const road = materials.road as T.MeshStandardMaterial;
      road.color.copy(dry).lerp(wet, water);
      road.metalness = .03 + water * .28;
      road.envMapIntensity = .56 + water * 1.12;
      for (const window of windows) window.emissiveIntensity = lamps * 1.55;
      (materials.lamp as T.MeshBasicMaterial).color.copy(lampDay).lerp(lampNight, lamps);
      (materials.lightPool as T.MeshBasicMaterial).opacity = lamps * (.73 + .27 * water);
    },
    dispose: () => textures.forEach((map) => map.dispose()),
  };
}
