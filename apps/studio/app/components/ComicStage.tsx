'use client';
/**
 * ATS-UI-COMIC: real Three.js / WebGL cel-shaded 3D hero for the Next UI.
 *
 * The same American-comic language as the portable UI's `/comic-3d.mjs`:
 * three-band MeshToonMaterial ramp, normal-extruded inverted-hull ink outlines,
 * halftone dot stage, speed-line backdrop and extruded starbursts. Drag to
 * orbit; `prefers-reduced-motion` stops the idle animation. WebGL failure
 * degrades silently to the CSS panel backdrop.
 */
import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

const INK = 0x14111b;
const STEPS = [
  { word: 'ZOOM!', kind: 'NAVIGATE', color: 0x29b6f6 },
  { word: 'TYPE!', kind: 'INPUT', color: 0xff5c8a },
  { word: 'POW!', kind: 'CLICK', color: 0x8be04e },
  { word: 'ASSERT!', kind: 'ASSERT', color: 0xffd23f },
];

function rampTexture() {
  const tex = new THREE.DataTexture(new Uint8Array([64, 148, 255]), 3, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function halftoneTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 192;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#fff8e7';
  g.fillRect(0, 0, 192, 192);
  g.fillStyle = '#1b1626';
  for (let y = 0; y < 192; y += 16) {
    for (let x = 0; x < 192; x += 16) {
      g.beginPath();
      g.arc(x + (Math.floor(y / 16) % 2 ? 8 : 0), y, 2.6, 0, Math.PI * 2);
      g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function outlined(geometry: THREE.BufferGeometry, color: number, ramp: THREE.Texture, thickness = 0.05) {
  const group = new THREE.Group();
  const ink = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
  ink.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>\ntransformed += normalize(normal) * ${thickness.toFixed(4)};`,
    );
  };
  group.add(new THREE.Mesh(geometry, ink));
  group.add(new THREE.Mesh(geometry, new THREE.MeshToonMaterial({ color, gradientMap: ramp })));
  return group;
}

export default function ComicStage() {
  const host = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.className = 'comic-canvas';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(44, 1, 0.1, 100);
    camera.position.set(0, 1.1, 10.5);
    const ramp = rampTexture();
    const halftone = halftoneTexture();

    scene.add(new THREE.AmbientLight(0xffffff, 0.9));
    const key = new THREE.DirectionalLight(0xfff3c4, 2.2);
    key.position.set(6, 8, 9);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x4fd1ff, 1.1);
    rim.position.set(-6, -3, -5);
    scene.add(rim);

    if (halftone) {
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(26, 12),
        new THREE.MeshBasicMaterial({ map: halftone, side: THREE.DoubleSide }),
      );
      floor.rotation.x = -Math.PI / 2.4;
      floor.position.set(0, -2.6, -1);
      scene.add(floor);
    }

    const world = new THREE.Group();
    scene.add(world);

    // Extruded comic starburst behind the step panels.
    const star = new THREE.Shape();
    for (let i = 0; i < 24; i++) {
      const r = i % 2 ? 0.8 : 1.35;
      const a = (i / 24) * Math.PI * 2;
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      if (i === 0) star.moveTo(x, y); else star.lineTo(x, y);
    }
    star.closePath();
    const burst = outlined(
      new THREE.ExtrudeGeometry(star, { depth: 0.22, bevelEnabled: false }),
      0xffd23f,
      ramp,
      0.045,
    );
    burst.position.set(-4.1, 1.6, -2.6);
    world.add(burst);

    const panels: THREE.Group[] = [];
    STEPS.forEach((s, i) => {
      const panel = outlined(new THREE.BoxGeometry(2.1, 1.1, 0.24), s.color, ramp, 0.045);
      const t = i / (STEPS.length - 1);
      panel.position.set((t - 0.5) * 6.6, Math.sin(t * Math.PI) * 1.3 - 0.4, Math.sin(t * Math.PI * 2) * 0.6);
      panel.rotation.y = (t - 0.5) * -0.5;
      panel.rotation.z = (i % 2 ? -1 : 1) * 0.06;
      panel.userData.baseY = panel.position.y;
      world.add(panel);
      panels.push(panel);
      if (i > 0) {
        const prev = panels[i - 1].position;
        const curve = new THREE.CatmullRomCurve3([
          prev.clone().add(new THREE.Vector3(0.95, 0, 0)),
          prev.clone().lerp(panel.position, 0.5).add(new THREE.Vector3(0, 0, 0.45)),
          panel.position.clone().add(new THREE.Vector3(-0.95, 0, 0)),
        ]);
        world.add(new THREE.Mesh(
          new THREE.TubeGeometry(curve, 14, 0.055, 6, false),
          new THREE.MeshToonMaterial({ color: INK, gradientMap: ramp }),
        ));
      }
    });

    let yaw = 0, targetYaw = 0, dragging = false, lastX = 0;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const onDown = (e: PointerEvent) => { dragging = true; lastX = e.clientX; renderer.domElement.setPointerCapture?.(e.pointerId); };
    const onMove = (e: PointerEvent) => { if (dragging) { targetYaw = THREE.MathUtils.clamp(targetYaw + (e.clientX - lastX) * 0.007, -0.8, 0.8); lastX = e.clientX; } };
    const onUp = () => { dragging = false; };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('pointercancel', onUp);

    const resize = () => {
      const w = Math.max(el.clientWidth || 600, 200);
      const h = Math.max(el.clientHeight || 190, 140);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(el);
    resize();

    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = (now - start) / 1000;
      yaw += (targetYaw - yaw) * 0.1;
      world.rotation.y = yaw + (reduce ? 0 : Math.sin(t * 0.3) * 0.04);
      if (!reduce) {
        burst.rotation.z = Math.sin(t * 0.45) * 0.08;
        panels.forEach((p, i) => { p.position.y = (p.userData.baseY as number) + Math.sin(t * 1.4 + i * 0.8) * 0.07; });
      }
      renderer.render(scene, camera);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('pointercancel', onUp);
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach((m) => m.dispose());
        }
      });
      ramp.dispose();
      halftone?.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);
  return <div ref={host} className="comic-stage-hero" aria-hidden="true" />;
}
