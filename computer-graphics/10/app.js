const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const W = canvas.width;
const H = canvas.height;

// Икосфера: 12 вершин, 20 граней. Хорошая модель для сглаживания.
const phi = (1 + Math.sqrt(5)) / 2;
const rawVerts = [
  [-1,  phi, 0], [ 1,  phi, 0], [-1, -phi, 0], [ 1, -phi, 0],
  [ 0, -1,  phi], [ 0,  1,  phi], [ 0, -1, -phi], [ 0,  1, -phi],
  [ phi, 0, -1], [ phi, 0,  1], [-phi, 0, -1], [-phi, 0,  1],
];

const vertices = rawVerts.map(v => {
  const len = Math.hypot(v[0], v[1], v[2]);
  return [v[0]/len, v[1]/len, v[2]/len];
});

const triangles = [
  { v: [0, 11, 5] }, { v: [0, 5, 1] }, { v: [0, 1, 7] }, { v: [0, 7, 10] }, { v: [0, 10, 11] },
  { v: [1, 5, 9] }, { v: [5, 11, 4] }, { v: [11, 10, 2] }, { v: [10, 7, 6] }, { v: [7, 1, 8] },
  { v: [3, 9, 4] }, { v: [3, 4, 2] }, { v: [3, 2, 6] }, { v: [3, 6, 8] }, { v: [3, 8, 9] },
  { v: [4, 9, 5] }, { v: [2, 4, 11] }, { v: [6, 2, 10] }, { v: [8, 6, 7] }, { v: [9, 8, 1] },
];

let rotX = -20, rotY = 30, rotZ = 0;
let dist = 4;
let perspective = true;
let shadingMode = 'flat';
let normalMode = 'hard';
let ambient = 0.2;
let strength = 0.8;
let lightDir = { x: 0.5, y: 0.5, z: -1 };

let depthBuffer = new Float64Array(W * H);
let imageData = ctx.createImageData(W, H);
let pixels = imageData.data;

function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }; }
function dot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
function cross(a, b) {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}
function normalize(v) {
  const d = Math.hypot(v.x, v.y, v.z);
  return d < 1e-12 ? { x: 0, y: 0, z: 1 } : { x: v.x / d, y: v.y / d, z: v.z / d };
}

function lambert(n, l, amb, str) {
  if (!n) return amb;
  const nn = normalize(n);
  const ll = normalize(l);
  return Math.max(0, Math.min(1, amb + str * Math.max(0, dot(nn, ll))));
}

function shadeColor(rgb, intensity) {
  return rgb.map(v => Math.round(Math.max(0, Math.min(255, v * intensity))));
}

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
  if (perspective) {
    if (p[2] <= near) return null;
    const f = 400;
    return { x: W / 2 + (f * p[0]) / p[2], y: H / 2 - (f * p[1]) / p[2], z: p[2] };
  } else {
    return { x: W / 2 + p[0] * 200, y: H / 2 - p[1] * 200, z: p[2] };
  }
}

function edge(a, b, p) { return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x); }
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
  if (!perspective) return w.wa * a.intensity + w.wb * b.intensity + w.wc * c.intensity;
  const den = w.wa / a.z + w.wb / b.z + w.wc / c.z;
  if (den <= 0) return 0;
  return (w.wa * a.intensity / a.z + w.wb * b.intensity / b.z + w.wc * c.intensity / c.z) / den;
}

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
        let brightness = isFlat ? flatIntensity : intensityAt(w, a, b, c);
        if (brightness === null) continue;
        depthBuffer[idx] = z;
        const col = shadeColor(baseColor, brightness);
        const off = idx * 4;
        pixels[off] = col[0]; pixels[off + 1] = col[1]; pixels[off + 2] = col[2]; pixels[off + 3] = 255;
      }
    }
  }
}

function render() {
  pixels.fill(0);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  depthBuffer.fill(Infinity);

  const model = getModelMatrix();
  const view = translateMat(0, 0, dist);
  const baseColor = [150, 150, 150];

  let firstFaceInfo = null;

  for (const tri of triangles) {
    const camVerts = tri.v.map(i => transformPoint(view, transformPoint(model, vertices[i])));

    const faceN = normalize(cross(sub(
      { x: camVerts[1][0], y: camVerts[1][1], z: camVerts[1][2] },
      { x: camVerts[0][0], y: camVerts[0][1], z: camVerts[0][2] }
    ), sub(
      { x: camVerts[2][0], y: camVerts[2][1], z: camVerts[2][2] },
      { x: camVerts[0][0], y: camVerts[0][1], z: camVerts[0][2] }
    )));
    
    if (!faceN) continue;

    let intensities = [0, 0, 0];

    if (shadingMode === 'flat') {
      const inten = lambert(faceN, lightDir, ambient, strength);
      intensities = [inten, inten, inten];
      if (!firstFaceInfo) {
        firstFaceInfo = { n: faceN, dot: Math.max(0, dot(faceN, normalize(lightDir))), inten, color: shadeColor(baseColor, inten) };
      }
    } else {
      for (let k = 0; k < 3; k++) {
        let n;
        if (normalMode === 'smooth') {
          // У сферы нормаль вершины совпадает с самой вершиной (они нормализованы)
          const worldN = vertices[tri.v[k]];
          const rotatedN = [
            model[0]*worldN[0] + model[1]*worldN[1] + model[2]*worldN[2],
            model[4]*worldN[0] + model[5]*worldN[1] + model[6]*worldN[2],
            model[8]*worldN[0] + model[9]*worldN[1] + model[10]*worldN[2]
          ];
          n = normalize({ x: rotatedN[0], y: rotatedN[1], z: rotatedN[2] });
        } else {
          n = faceN;
        }
        intensities[k] = lambert(n, lightDir, ambient, strength);
      }
      if (!firstFaceInfo && normalMode === 'hard') {
        firstFaceInfo = { n: faceN, dot: Math.max(0, dot(faceN, normalize(lightDir))), inten: intensities[0], color: shadeColor(baseColor, intensities[0]) };
      }
    }

    const projected = camVerts.map((p, k) => {
      const pt = projectPoint(p);
      if (pt) pt.intensity = intensities[k];
      return pt;
    });

    if (projected.some(p => p === null)) continue;

    rasterTriangle(projected[0], projected[1], projected[2], baseColor, shadingMode === 'flat', intensities[0]);
  }

  ctx.putImageData(imageData, 0, 0);

  if (firstFaceInfo) {
    document.getElementById('normal-info').textContent = 
      `(${firstFaceInfo.n.x.toFixed(2)}, ${firstFaceInfo.n.y.toFixed(2)}, ${firstFaceInfo.n.z.toFixed(2)})`;
    document.getElementById('dot-info').textContent = firstFaceInfo.dot.toFixed(3);
    document.getElementById('intensity-info').textContent = firstFaceInfo.inten.toFixed(3);
    document.getElementById('rgb-info').textContent = `rgb(${firstFaceInfo.color.join(', ')})`;
  }
}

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
    rotX = -20; rotY = 30; rotZ = 0; dist = 4;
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
