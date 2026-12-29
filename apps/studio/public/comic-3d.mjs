/**
 * ATS-UI-COMIC: real Three.js / WebGL cel-shaded ("American comic") 3D stage.
 *
 * The portable UI's flow view is a genuine 3D scene, not a CSS pseudo-3D card
 * stack: a PerspectiveCamera renders MeshToonMaterial geometry with a 3-step
 * hard gradient map, inverted-hull ink outlines, halftone dot stage planes,
 * 3D comic-panel cards with canvas-drawn lettering, extruded starbursts, and
 * tube connectors with arrowheads. The reader can orbit (drag), zoom (wheel),
 * and click a panel to focus its step.
 *
 * It is loaded from the Bridge as a same-origin ES module (`/vendor/three.module.js`
 * via an import map in fallback.html), so it needs no external CDN and works
 * under the Bridge's `script-src 'self'` CSP. If WebGL is unavailable the
 * caller keeps its DOM projection and this module reports `webgl:false`.
 */
import * as THREE from 'three';

const INK = 0x14111b;
const PALETTE = {
  ASSERT:   { face: '#ffd23f', edge: '#ff8c1a', word: 'ASSERT!' },
  NAVIGATE: { face: '#29b6f6', edge: '#1565c0', word: 'ZOOM!' },
  INPUT:    { face: '#ff5c8a', edge: '#c2185b', word: 'TYPE!' },
  CLICK:    { face: '#8be04e', edge: '#3d8b1d', word: 'POW!' },
  DEFAULT:  { face: '#f5efe0', edge: '#9e8f6e', word: 'STEP!' },
};

function toonGradient() {
  // Three hard bands (shadow / mid / lit) -- the cel-shading signature.
  const tex = new THREE.DataTexture(new Uint8Array([64, 148, 255]), 3, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function halftoneTexture(base = '#f7e9c7', dot = '#1b1626', step = 18, radius = 3.2) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = dot;
  for (let y = 0; y < 256; y += step) {
    for (let x = 0; x < 256; x += step) {
      const off = (Math.floor(y / step) % 2) * (step / 2);
      g.beginPath();
      g.arc(x + off, y, radius, 0, Math.PI * 2);
      g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function speedLineTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#1a2444';
  g.fillRect(0, 0, 512, 512);
  g.save();
  g.translate(256, 256);
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    g.fillStyle = i % 3 === 0 ? '#2b6fd6' : (i % 3 === 1 ? '#ffd23f' : '#192c5c');
    g.beginPath();
    g.moveTo(Math.cos(a) * 60, Math.sin(a) * 60);
    g.lineTo(Math.cos(a - 0.018) * 380, Math.sin(a - 0.018) * 380);
    g.lineTo(Math.cos(a + 0.018) * 380, Math.sin(a + 0.018) * 380);
    g.closePath();
    g.fill();
  }
  g.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function cardFaceTexture(step, palette) {
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 300;
  const g = c.getContext('2d');
  g.fillStyle = '#fff8e7';
  g.fillRect(0, 0, 640, 300);
  // Comic halftone corner and diagonal action stripe.
  g.fillStyle = palette.edge;
  g.globalAlpha = 0.16;
  for (let y = 8; y < 300; y += 22) for (let x = 8; x < 640; x += 22) {
    g.beginPath(); g.arc(x + (y % 44 ? 11 : 0), y, 3.4, 0, Math.PI * 2); g.fill();
  }
  g.globalAlpha = 1;
  g.fillStyle = palette.face;
  g.beginPath();
  g.moveTo(0, 0); g.lineTo(285, 0); g.lineTo(205, 104); g.lineTo(0, 104); g.closePath();
  g.fill();
  g.strokeStyle = INK;
  g.lineWidth = 10;
  g.strokeRect(5, 5, 630, 290);
  g.beginPath(); g.moveTo(0, 104); g.lineTo(205, 104); g.lineTo(285, 0); g.stroke();

  g.fillStyle = '#14111b';
  g.font = '900 34px "Arial Black", Impact, system-ui, sans-serif';
  g.fillText(`${palette.word}  ·  ${step.kind}`, 22, 68);
  g.font = '800 20px Consolas, monospace';
  g.fillText(`LINE ${step.line}`, 480, 66);

  const code = String(step.code || '').slice(0, 74);
  g.font = '700 22px Consolas, monospace';
  let y = 152;
  for (const chunk of code.match(/.{1,42}/g) || ['']) {
    g.fillText(chunk, 24, y);
    y += 30;
  }
  g.fillStyle = palette.edge;
  g.font = '900 16px system-ui, sans-serif';
  g.fillText('CLICK PANEL TO FOCUS  ▸', 24, 272);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function outlined(geometry, material, thickness = 0.045) {
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(geometry, material);
  const ink = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
  // True normal-extruded inverted hull: even thickness on every face, unlike
  // uniform scaling which distorts thin comic panels.
  ink.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>\ntransformed += normalize(normal) * ${thickness.toFixed(4)};`,
    );
  };
  const hull = new THREE.Mesh(geometry, ink);
  group.add(hull, mesh);
  group.userData.mesh = mesh;
  return group;
}

function starShape(points = 12, outer = 1.35, inner = 0.78) {
  const shape = new THREE.Shape();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : outer;
    const a = (i / (points * 2)) * Math.PI * 2;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

export function createComicStage(host, options = {}) {
  const { onSelect, maxCards = 10 } = options;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'default' });
  } catch {
    return { webgl: false, setNodes() {}, focus() {}, resize() {}, dispose() {} };
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'comic-canvas';
  renderer.domElement.setAttribute('aria-hidden', 'true');
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 120);
  camera.position.set(0, 1.4, 13.5);

  const gradient = toonGradient();
  const halftone = halftoneTexture();
  const speedLines = speedLineTexture();

  scene.add(new THREE.AmbientLight(0xffffff, 0.85));
  const key = new THREE.DirectionalLight(0xfff3c4, 2.3);
  key.position.set(6, 9, 8);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x4fd1ff, 1.1);
  rim.position.set(-7, -3, -5);
  scene.add(rim);

  // Backdrop: comic speed lines + halftone stage floor, both real 3D planes.
  const backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(46, 28),
    new THREE.MeshBasicMaterial({ map: speedLines, depthWrite: false, transparent: true, opacity: 0.56 }),
  );
  backdrop.position.set(0, 0, -9);
  scene.add(backdrop);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(32, 18),
    new THREE.MeshBasicMaterial({ map: halftone, side: THREE.DoubleSide }),
  );
  floor.rotation.x = -Math.PI / 2.35;
  floor.position.set(0, -3.6, -1);
  scene.add(floor);

  const world = new THREE.Group();
  // Lift and nudge the 3D comic panels into the clear area left of the
  // storyboard strip, so the DOM list never covers the cards.
  world.position.set(-0.45, 0.55, 0);
  scene.add(world);
  const dynamic = new THREE.Group();
  world.add(dynamic);

  // Extruded comic starburst behind the flow with its own ink outline.
  const burstGeo = new THREE.ExtrudeGeometry(starShape(), { depth: 0.24, bevelEnabled: false });
  const burst = outlined(
    burstGeo,
    new THREE.MeshToonMaterial({ color: 0xffd23f, gradientMap: gradient }),
    0.05,
  );
  burst.position.set(-4.8, 2.3, -3.2);
  burst.scale.setScalar(1.15);
  world.add(burst);

  const bolt = outlined(
    new THREE.IcosahedronGeometry(0.62, 0),
    new THREE.MeshToonMaterial({ color: 0xff5c8a, gradientMap: gradient }),
    0.05,
  );
  bolt.position.set(5.2, -1.9, -2.3);
  world.add(bolt);

  const cards = [];
  const connectors = new THREE.Group();
  let selectedIndex = -1;
  let yaw = 0, pitch = 0, targetYaw = 0, targetPitch = 0, zoom = 13.5;
  let dragging = false, lastX = 0, lastY = 0, moved = false;
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  function clearGroup(group) {
    while (group.children.length) {
      const child = group.children.pop();
      child.traverse?.((o) => {
        o.geometry?.dispose?.();
        if (Array.isArray(o.material)) o.material.forEach((m) => { m.map?.dispose?.(); m.dispose?.(); });
        else { o.material?.map?.dispose?.(); o.material?.dispose?.(); }
      });
    }
  }

  function setNodes(steps = []) {
    clearGroup(dynamic);
    cards.length = 0;
    dynamic.add(connectors);
    const shown = steps.slice(0, maxCards);
    const n = shown.length;
    const points = [];

    shown.forEach((step, i) => {
      const pal = PALETTE[step.kind] || PALETTE.DEFAULT;
      const faceTex = cardFaceTexture(step, pal);
      const front = new THREE.MeshToonMaterial({ map: faceTex, gradientMap: gradient });
      const side = new THREE.MeshToonMaterial({ color: new THREE.Color(pal.edge), gradientMap: gradient });
      const geo = new THREE.BoxGeometry(3.5, 1.64, 0.22);
      const card = outlined(geo, [side, side, side, side, front, side], 0.045);
      const t = n > 1 ? i / (n - 1) : 0.5;
      const x = (t - 0.5) * 7.4;
      const y = 1.6 - Math.sin(t * Math.PI) * 2.5 + (i % 2 ? -0.42 : 0.42);
      const z = Math.sin(t * Math.PI * 2) * 1.15;
      card.position.set(x, y, z);
      card.rotation.y = (t - 0.5) * -0.45;
      card.rotation.z = (i % 2 ? -1 : 1) * 0.055;
      card.userData.step = step;
      card.userData.baseY = y;
      card.userData.index = i;
      dynamic.add(card);
      cards.push(card);
      points.push(new THREE.Vector3(x, y, z));
    });

    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1];
      const mid = a.clone().lerp(b, 0.5);
      mid.z += 0.55;
      const curve = new THREE.CatmullRomCurve3([a.clone().add(new THREE.Vector3(1.65, 0, 0)), mid, b.clone().add(new THREE.Vector3(-1.65, 0, 0))]);
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 20, 0.065, 8, false),
        new THREE.MeshToonMaterial({ color: 0x14111b, gradientMap: gradient }),
      );
      connectors.add(tube);
      const tip = curve.getPoint(0.92);
      const tangent = curve.getTangent(0.92);
      const arrow = new THREE.Mesh(
        new THREE.ConeGeometry(0.19, 0.46, 6),
        new THREE.MeshToonMaterial({ color: 0xffd23f, gradientMap: gradient }),
      );
      arrow.position.copy(tip);
      arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent.normalize());
      connectors.add(arrow);
    }
    if (selectedIndex >= n) selectedIndex = -1;
    focus(selectedIndex);
    resize();
  }

  function focus(index) {
    selectedIndex = index;
    cards.forEach((card, i) => {
      const active = i === index;
      card.scale.setScalar(active ? 1.1 : 1);
      card.userData.mesh.material[4].emissive?.setHex?.(active ? 0x332200 : 0x000000);
    });
    if (index >= 0 && cards[index]) {
      const p = cards[index].position;
      targetYaw = THREE.MathUtils.clamp(-p.x * 0.045, -0.5, 0.5);
      targetPitch = THREE.MathUtils.clamp(p.y * 0.025, -0.25, 0.25);
    }
  }

  function resize() {
    const w = Math.max(host.clientWidth || 640, 200);
    const h = Math.max(host.clientHeight || 420, 220);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  ro?.observe(host);
  resize();

  const dom = renderer.domElement;
  const onDown = (e) => { dragging = true; moved = false; lastX = e.clientX; lastY = e.clientY; dom.setPointerCapture?.(e.pointerId); };
  const onMove = (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
    targetYaw = THREE.MathUtils.clamp(targetYaw + dx * 0.006, -0.85, 0.85);
    targetPitch = THREE.MathUtils.clamp(targetPitch + dy * 0.004, -0.42, 0.42);
    lastX = e.clientX; lastY = e.clientY;
  };
  const onUp = (e) => {
    if (!dragging) return;
    dragging = false;
    dom.releasePointerCapture?.(e.pointerId);
    if (moved) return;
    const rect = dom.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(cards.map((c) => c.userData.mesh), false);
    if (hits.length) {
      const card = cards.find((c) => c.userData.mesh === hits[0].object);
      if (card) { focus(card.userData.index); onSelect?.(card.userData.step, card.userData.index); }
    }
  };
  const onWheel = (e) => { e.preventDefault(); zoom = THREE.MathUtils.clamp(zoom + e.deltaY * 0.008, 8.5, 19); };
  dom.addEventListener('pointerdown', onDown);
  dom.addEventListener('pointermove', onMove);
  dom.addEventListener('pointerup', onUp);
  dom.addEventListener('pointercancel', onUp);
  dom.addEventListener('wheel', onWheel, { passive: false });

  let raf = 0, started = performance.now();
  const tick = (now) => {
    const t = (now - started) / 1000;
    yaw += (targetYaw - yaw) * 0.09;
    pitch += (targetPitch - pitch) * 0.09;
    world.rotation.y = yaw + (reduceMotion ? 0 : Math.sin(t * 0.28) * 0.035);
    world.rotation.x = pitch;
    camera.position.z += (zoom - camera.position.z) * 0.1;
    camera.lookAt(0, 0, 0);
    if (!reduceMotion) {
      burst.rotation.z = Math.sin(t * 0.4) * 0.09;
      bolt.rotation.set(t * 0.35, t * 0.5, 0);
      cards.forEach((card, i) => {
        card.position.y = card.userData.baseY + Math.sin(t * 1.4 + i * 0.7) * 0.07;
      });
    }
    renderer.render(scene, camera);
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  return {
    webgl: true,
    setNodes,
    focus,
    resize,
    dispose() {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      dom.removeEventListener('pointerdown', onDown);
      dom.removeEventListener('pointermove', onMove);
      dom.removeEventListener('pointerup', onUp);
      dom.removeEventListener('pointercancel', onUp);
      dom.removeEventListener('wheel', onWheel);
      clearGroup(world);
      gradient.dispose(); halftone.dispose(); speedLines.dispose();
      renderer.dispose();
      dom.remove();
    },
  };
}
