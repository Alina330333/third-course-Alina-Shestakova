// Canvas 
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const W = canvas.width;
const H = canvas.height;

// Модель (куб) 
const vertices = [
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
];

const triangles = [
  { v: [0, 3, 2], face: 0 }, { v: [0, 2, 1], face: 0 },
  { v: [4, 5, 6], face: 1 }, { v: [4, 6, 7], face: 1 },
  { v: [0, 1, 5], face: 2 }, { v: [0, 5, 4], face: 2 },
  { v: [3, 7, 6], face: 3 }, { v: [3, 6, 2], face: 3 },
  { v: [0, 4, 7], face: 4 }, { v: [0, 7, 3], face: 4 },
  { v: [1, 2, 6], face: 5 }, { v: [1, 6, 5], face: 5 },
];

// Состояние 
let rotX = -20, rotY = 30, rotZ = 0;
let dist = 6;
let perspective = true;
let shadingMode = 'flat'; // flat | gouraud
let normalMode = 'hard'; // hard | smooth
let ambient = 0.2;
let strength = 0.8;
let lightDir = { x: 0.5, y: 0.5, z: -1 };

let depthBuffer = new Float64Array(W * H);
let imageData = ctx.createImageData(W, H);
let pixels = imageData.data;

// Векторная математика 
function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }; }
function dot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
function cross(a, b) {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}
function normalize(v) {
  const d = Math.hypot(v.x, v.y, v.z);
  return d < 1e-12 ? null : { x: v.x / d, y: v.y / d, z: v.z / d };
}
function faceNormal(a, b, c) {
  return normalize(cross(sub(b, a), sub(c, a)));
}

function lambert(n, l, amb, str) {
  const nn = normalize(n), ll = normalize(l);
  if (!nn || !ll) return amb;
  return Math.max(0, Math.min(1, amb + str * Math.max(0, dot(nn, ll))));
}

function shadeColor(rgb, intensity) {
  return rgb.map(v => Math.round(Math.max(0, Math.min(255, v * intensity))));
}

// Матрицы 
function mat4Mul(a, b) {
  const r = new Array(16).fill(0);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++)
      for (let k = 0; k < 4; k++)
        r[i*4+j] += a[i*4+k] * b[k*4+j];
  return r;
}
function rotXMat(deg) { const c = Math.cos(deg*Math.PI/180), s = Math.sin(deg*Math.PI/180); return [1,0,0,0, 0,c,-s,0, 0,s,c,0, 0,0,0,1]; }
function rotYMat(deg) { const c = Math.cos(deg*Math.PI/180), s = Math.sin(deg*Math.PI/180); return [c,0,s,0, 0,1,0,0, -s,0,c,0, 0,0,0,1]; }
function rotZMat(deg) { const c = Math.cos(deg*Math.PI/180), s = Math.sin(deg*Math.PI/180); return [c,-s,0,0, s,c,0,0, 0,0,1,0, 0,0,0,1]; }
function translateMat(x, y, z) { return [1,0,0,x, 0,1,0,y, 0,0,1,z, 0,0,0,1]; }

function transformPoint(m, p) {
  return [
    m[0]*p[0] + m[1]*p[1] + m[2]*p[2] + m[3],
    m[4]*p[0] + m[5]*p[1] + m[6]*p[2] + m[7],
    m[8]*p[0] + m[9]*p[1] + m[10]*p[2] + m[11]
  ];
}

function getModelMatrix() {
  let m = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
  m = mat4Mul(m, rotZMat(rotZ));
  m = mat4Mul(m, rotYMat(rotY));
  m = mat4Mul(m, rotXMat(rotX));
  return m;
}

const near = 0.1;

function projectPoint(p) {
  let sx, sy;
  if (perspective) {
    if (p[2] <= near) return null;
    const f = 400;
    sx = W / 2 + (f * p[0]) / p[2];
    sy = H / 2 - (f * p[1]) / p[2];
  } else {
    sx = W / 2 + p[0] * 200;
    sy = H / 2 - p[1] * 200;
  }
  return { x: sx, y: sy, z: p[2] };
}

// Отсечение по near 
function cutNear(a, b) {
  const t = (near - a.z) / (b.z - a.z);
  return {
    x: a.x + t * (b.x - a.x),
    y: a.y + t * (b.y - a.y),
    z: near,
    intensity: a.intensity + t * (b.intensity - a.intensity)
  };
}

function clipPolygonNear(poly) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const inA = a.z >= near;
    const inB = b.z >= near;
    if (inA && inB) out.push(b);
    else if (inA && !inB) out.push(cutNear(a, b));
    else if (!inA && inB) out.push(cutNear(a, b), b);
  }
  return out;
}

function triangulateFan(poly) {
  const tris = [];
  for (let i = 1; i + 1 < poly.length; i++) tris.push([poly[0], poly[i], poly[i + 1]]);
  return tris;
}

// Барицентрические координаты 
function edge(a, b, p) {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}
function barycentric(a, b, c, p) {
  const area = edge(a, b, c);
  if (Math.abs(area) < 1e-12) return null;
  return { wa: edge(b, c, p) / area, wb: edge(c, a, p) / area, wc: edge(a, b, p) / area };
}

function depthAt(w, a, b, c) {
  if (!perspective) return w.wa * a.z + w.wb * b.z + w.wc * c.z;
  const invZ = w.wa / a.z + w.wb / b.z + w.wc / c.z;
  return 1 / invZ;
}

function intensityAt(w, a, b, c) {
  if (!perspective) {
    return w.wa * a.intensity + w.wb * b.intensity + w.wc * c.intensity;
  }
  const den = w.wa / a.z + w.wb / b.z + w.wc / c.z;
  if (den <= 0) return null;
  return (w.wa * a.intensity / a.z + w.wb * b.intensity / b.z + w.wc * c.intensity / c.z) / den;
}

// Растеризация 
function rasterTriangle(a, b, c, baseColor, isFlat, flatIntensity) {
  const left = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)));
  const right = Math.min(W - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
  const top = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)));
  const bottom = Math.min(H - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
  const eps = 1e-9;

  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const w = barycentric(a, b, c, { x: x + 0.5, y: y + 0.5 });
      if (!w) return;
      if (w.wa < -eps || w.wb < -eps || w.wc < -eps) continue;

      const z = depthAt(w, a, b, c);
      if (!Number.isFinite(z) || z <= 0) continue;

      const idx = y * W + x;
      if (z < depthBuffer[idx]) {
        let brightness;
        if (isFlat) {
          brightness = flatIntensity;
        } else {
          brightness = intensityAt(w, a, b, c);
          if (brightness === null) continue;
        }
        
        depthBuffer[idx] = z;
        const col = shadeColor(baseColor, brightness);
        const off = idx * 4;
        pixels[off] = col[0];
        pixels[off + 1] = col[1];
        pixels[off + 2] = col[2];
        pixels[off + 3] = 255;
      }
    }
  }
}

// Усреднённые нормали 
function getAveragedNormals() {
  const sums = vertices.map(() => ({ x: 0, y: 0, z: 0 }));
  for (const tri of triangles) {
    const [ia, ib, ic] = tri.v;
    const a = vertices[ia], b = vertices[ib], c = vertices[ic];
    const n = cross(sub(b, a), sub(c, a));
    for (const id of [ia, ib, ic]) {
      sums[id].x += n.x; sums[id].y += n.y; sums[id].z += n.z;
    }
  }
  return sums.map(normalize);
}

// Главный рендер 
function render() {
  pixels.fill(0);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  depthBuffer.fill(Infinity);

  const model = getModelMatrix();
  const view = translateMat(0, 0, dist);
  const globalNormals = getAveragedNormals();
  const baseColor = [150, 150, 150];

  let firstFaceInfo = null;

  for (const tri of triangles) {
    // Трансформация вершин
    const camVerts = tri.v.map(i => {
      const wp = vertices[i];
      const mp = transformPoint(model, wp);
      return transformPoint(view, mp);
    });

    // Нормали
    let intensities = [0, 0, 0];
    if (shadingMode === 'flat') {
      const n = faceNormal(
        { x: camVerts[0][0], y: camVerts[0][1], z: camVerts[0][2] },
        { x: camVerts[1][0], y: camVerts[1][1], z: camVerts[1][2] },
        { x: camVerts[2][0], y: camVerts[2][1], z: camVerts[2][2] }
      );
      if (!n) continue;
      const inten = lambert(n, lightDir, ambient, strength);
      intensities = [inten, inten, inten];
      
      if (!firstFaceInfo) {
        firstFaceInfo = { n, dot: Math.max(0, dot(n, normalize(lightDir))), inten, color: shadeColor(baseColor, inten) };
      }
    } else {
      // Gouraud: нормали в вершинах
      for (let k = 0; k < 3; k++) {
        let n;
        if (normalMode === 'smooth') {
          n = globalNormals[tri.v[k]];
        } else {
          n = faceNormal(
            { x: camVerts[0][0], y: camVerts[0][1], z: camVerts[0][2] },
            { x: camVerts[1][0], y: camVerts[1][1], z: camVerts[1][2] },
            { x: camVerts[2][0], y: camVerts[2][1], z: camVerts[2][2] }
          );
        }
        if (!n) { intensities[k] = ambient; continue; }
        intensities[k] = lambert(n, lightDir, ambient, strength);
      }
      if (!firstFaceInfo && normalMode === 'hard') {
        const n = faceNormal(
          { x: camVerts[0][0], y: camVerts[0][1], z: camVerts[0][2] },
          { x: camVerts[1][0], y: camVerts[1][1], z: camVerts[1][2] },
          { x: camVerts[2][0], y: camVerts[2][1], z: camVerts[2][2] }
        );
        if (n) {
          firstFaceInfo = { n, dot: Math.max(0, dot(n, normalize(lightDir))), inten: intensities[0], color: shadeColor(baseColor, intensities[0]) };
        }
      }
    }

    // Проекция
    const projected = camVerts.map((p, k) => {
      const pt = projectPoint(p);
      if (pt) pt.intensity = intensities[k];
      return pt;
    });

    if (projected.some(p => p === null)) {
      // Отсечение
      const camPoly = camVerts.map((p, k) => ({
        x: p[0], y: p[1], z: p[2], intensity: intensities[k]
      }));
      const clipped = clipPolygonNear(camPoly);
      if (clipped.length < 3) continue;
      
      const clippedProj = clipped.map(p => {
        const pt = projectPoint([p.x, p.y, p.z]);
        if (pt) pt.intensity = p.intensity;
        return pt;
      });
      if (clippedProj.some(p => p === null)) continue;

      const fan = triangulateFan(clippedProj);
      for (const t of fan) {
        const isFlat = shadingMode === 'flat';
        rasterTriangle(t[0], t[1], t[2], baseColor, isFlat, isFlat ? intensities[0] : 0);
      }
      continue;
    }

    const isFlat = shadingMode === 'flat';
    rasterTriangle(projected[0], projected[1], projected[2], baseColor, isFlat, isFlat ? intensities[0] : 0);
  }

  ctx.putImageData(imageData, 0, 0);

  // Обновление информации
  if (firstFaceInfo) {
    document.getElementById('normal-info').textContent = 
      `(${firstFaceInfo.n.x.toFixed(2)}, ${firstFaceInfo.n.y.toFixed(2)}, ${firstFaceInfo.n.z.toFixed(2)})`;
    document.getElementById('dot-info').textContent = firstFaceInfo.dot.toFixed(3);
    document.getElementById('intensity-info').textContent = firstFaceInfo.inten.toFixed(3);
    document.getElementById('rgb-info').textContent = `rgb(${firstFaceInfo.color.join(', ')})`;
  }
}

// UI 
function bindUI() {
  document.querySelectorAll('input[name="shading"]').forEach(el => {
    el.addEventListener('change', e => { shadingMode = e.target.value; render(); });
  });
  document.querySelectorAll('input[name="normals"]').forEach(el => {
    el.addEventListener('change', e => { normalMode = e.target.value; render(); });
  });
  document.querySelectorAll('input[name="proj"]').forEach(el => {
    el.addEventListener('change', e => { perspective = e.target.value === 'persp'; render(); });
  });

  const bind = (id, cb) => document.getElementById(id).addEventListener('input', e => { cb(+e.target.value); render(); });
  bind('ambient', v => ambient = v);
  bind('strength', v => strength = v);
  bind('lx', v => lightDir.x = v);
  bind('ly', v => lightDir.y = v);
  bind('lz', v => lightDir.z = v);
  bind('rotX', v => rotX = v);
  bind('rotY', v => rotY = v);
  bind('rotZ', v => rotZ = v);

  document.getElementById('reset').addEventListener('click', () => {
    rotX = -20; rotY = 30; rotZ = 0; dist = 6;
    ambient = 0.2; strength = 0.8;
    lightDir = { x: 0.5, y: 0.5, z: -1 };
    shadingMode = 'flat'; normalMode = 'hard'; perspective = true;
    
    document.getElementById('ambient').value = ambient;
    document.getElementById('strength').value = strength;
    document.getElementById('lx').value = lightDir.x;
    document.getElementById('ly').value = lightDir.y;
    document.getElementById('lz').value = lightDir.z;
    document.getElementById('rotX').value = rotX;
    document.getElementById('rotY').value = rotY;
    document.getElementById('rotZ').value = rotZ;
    
    document.querySelector('input[name="shading"][value="flat"]').checked = true;
    document.querySelector('input[name="normals"][value="hard"]').checked = true;
    document.querySelector('input[name="proj"][value="persp"]').checked = true;
    
    render();
  });
}

bindUI();
render();
