"use client";

/**
 * The 3D project view, drawn with the plain Canvas 2D API: a small perspective camera projects the scene and
 * everything is painted back to front. No WebGL, no three.js, no extra library: a few hundred cheap 2D shapes a
 * frame, so it stays smooth on laptops and phones.
 *
 *   - One "core" object in the middle, slowly turning. Its colour is the project's health, the arc around it is
 *     overall progress, and the small beads on its inner ring are the workflow stages.
 *   - Each department is a tower on a ring around the core. The filled part of the tower is that department's
 *     progress. Move the cursor toward a side and the nearest department lights up (click or tap to keep it).
 *   - Small cartoon characters stand at each tower: the people who have tasks there. How they move shows what
 *     they're doing (typing = working, shaking = blocked, swaying = waiting, waving = finished).
 *
 * Drag to turn, wheel or pinch to zoom. Everything drawn comes from real project data. Drawing stops while the
 * view is off screen. With reduced motion, nothing animates by itself and the view redraws only when you interact.
 */
import { useEffect, useLayoutEffect, useRef } from "react";
import type { PychardProjectDepartment, PychardStage, PychardWorker, ProjectHealth, StageStatus, WorkerStatus } from "@/types/pychard";

const STAGE_COLORS: Record<StageStatus, string> = { COMPLETED: "#34d399", ACTIVE: "#a78bfa", BLOCKED: "#fbbf24", PENDING: "#5b6280" };
const HEALTH_COLORS: Record<ProjectHealth, string> = { DONE: "#34d399", ON_TRACK: "#8b7cf6", NOT_STARTED: "#6b7394", AT_RISK: "#fbbf24", DELAYED: "#f87171", CANCELLED: "#6b7394" };
const STATUS_COLORS: Record<WorkerStatus, string> = { WORKING: "#34d399", BLOCKED: "#fbbf24", WAITING: "#94a3b8", DONE: "#60a5fa" };
const SKIN = ["#f1c9a5", "#e0ac82", "#c68a62", "#a96b47", "#7d4c33"];
const HAIR = ["#2b1d14", "#4a3020", "#7a4a25", "#c7903d", "#1f2937", "#a23b2a"];
const BG = "#0b0d24";
const CORE_Y = 1.5;
const TOWER_H = 2.2;
const MAX_AVATARS = 6;
/** How close (in screen units, -1..1) the cursor must be to a tower for it to count as "that side". */
const REACH = 0.7;
const TARGET = { x: 0, y: 1.2, z: 0 };
const FOCAL = 1 / Math.tan((40 / 2) * (Math.PI / 180)); // 40° vertical field of view
const HOME = { yaw: 0, polar: Math.atan2(16.5, 8.6 - 1.2), dist: Math.hypot(16.5, 8.6 - 1.2) };
const LIMITS = { minPolar: 0.25, maxPolar: Math.PI * 0.47, minDist: 8, maxDist: 30 };

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

/** A stable number from a string, so a person always looks the same. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const rgbCache = new Map<string, [number, number, number]>();
function rgbOf(color: string): [number, number, number] {
  let v = rgbCache.get(color);
  if (v) return v;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (m) {
    const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
    v = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  } else v = [139, 143, 245];
  rgbCache.set(color, v);
  return v;
}
const rgba = (color: string, a: number) => { const [r, g, b] = rgbOf(color); return `rgba(${r},${g},${b},${a})`; };
const shade = (color: string, f: number, a = 1) => { const [r, g, b] = rgbOf(color); const c = (n: number) => Math.max(0, Math.min(255, Math.round(n * f))); return `rgba(${c(r)},${c(g)},${c(b)},${a})`; };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function layout(count: number): { x: number; z: number }[] {
  const radius = Math.max(4.4, 2.2 + count * 0.62);
  return Array.from({ length: count }, (_, i) => {
    // Offset by half a step so no tower sits straight in front of the core, hiding it.
    const a = ((i + 0.5) / Math.max(count, 1)) * Math.PI * 2 + Math.PI / 2;
    return { x: Math.cos(a) * radius, z: Math.sin(a) * radius * 0.8 };
  });
}

/** A label pill, drawn once into its own small canvas and reused every frame. */
const labelCache = new Map<string, { c: HTMLCanvasElement; aspect: number }>();
function label(text: string, sub: string | undefined, accent: string) {
  const key = `${text}|${sub ?? ""}|${accent}`;
  let l = labelCache.get(key);
  if (l) return l;
  if (labelCache.size > 300) labelCache.clear();
  const dpr = 2;
  const font = `600 ${15 * dpr}px ui-sans-serif, system-ui, sans-serif`;
  const canvas = document.createElement("canvas");
  const c = canvas.getContext("2d")!;
  c.font = font;
  const w1 = c.measureText(text).width;
  const w2 = sub ? c.measureText(` ${sub}`).width : 0;
  const padX = 10 * dpr;
  canvas.width = Math.ceil(w1 + w2 + padX * 2);
  canvas.height = 28 * dpr;
  c.font = font;
  c.textBaseline = "middle";
  c.fillStyle = "rgba(10,12,32,0.82)";
  c.strokeStyle = accent;
  c.lineWidth = 1.5 * dpr;
  c.beginPath();
  c.roundRect(c.lineWidth, c.lineWidth, canvas.width - c.lineWidth * 2, canvas.height - c.lineWidth * 2, canvas.height / 2);
  c.fill();
  c.stroke();
  c.fillStyle = "#ffffff";
  c.fillText(text, padX, canvas.height / 2 + dpr * 0.5);
  if (sub) { c.fillStyle = accent; c.fillText(` ${sub}`, padX + w1, canvas.height / 2 + dpr * 0.5); }
  l = { c: canvas, aspect: canvas.width / canvas.height };
  labelCache.set(key, l);
  return l;
}

/** A soft round glow in one colour, drawn once and stretched where needed (stands in for a point light). */
const glowCache = new Map<string, HTMLCanvasElement>();
function glow(color: string) {
  let g = glowCache.get(color);
  if (g) return g;
  g = document.createElement("canvas");
  g.width = g.height = 128;
  const c = g.getContext("2d")!;
  const grad = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, rgba(color, 0.9));
  grad.addColorStop(0.35, rgba(color, 0.3));
  grad.addColorStop(1, rgba(color, 0));
  c.fillStyle = grad;
  c.fillRect(0, 0, 128, 128);
  glowCache.set(color, g);
  return g;
}

/* Core geometry: an icosahedron (crystal) and an octahedron (inner wireframe). */
const PHI = (1 + Math.sqrt(5)) / 2;
const ICO_V = [[-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0], [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI], [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1]]
  .map(([x, y, z]) => { const l = Math.hypot(x, y, z) / 0.95; return [x / l, y / l, z / l]; });
const ICO_F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
const OCT_V = [[0.55, 0, 0], [-0.55, 0, 0], [0, 0.55, 0], [0, -0.55, 0], [0, 0, 0.55], [0, 0, -0.55]];
const OCT_E = [[0, 2], [0, 3], [0, 4], [0, 5], [1, 2], [1, 3], [1, 4], [1, 5], [2, 4], [2, 5], [3, 4], [3, 5]];
const LIGHT = (() => { const l = Math.hypot(0.5, 0.8, 0.4); return [0.5 / l, 0.8 / l, 0.4 / l]; })();

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

type P = { x: number; y: number; s: number; z: number };
type Hit = { x0: number; y0: number; x1: number; y1: number };

function createEngine(canvas: HTMLCanvasElement, get: () => WorkflowSceneProps) {
  const ctx = canvas.getContext("2d", { alpha: false })!;
  let W = 1, H = 1, F = 1;
  let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const cam = { yaw: HOME.yaw, polar: HOME.polar, dist: HOME.dist, tYaw: HOME.yaw, tPolar: HOME.polar, tDist: HOME.dist };
  const par = { x: 0, y: 0 };
  const ptr = { nx: 0, ny: 0, px: 0, py: 0, inside: false, down: false, moved: 0 };
  const touches = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  const anim = new Map<string, { scale: number; glow: number }>();
  let crystalY = 0, innerY = 0, innerZ = 0, ringA = 0, ringB = 0;
  let t = 0, last = 0, raf = 0, running = false, alive = true;
  let costSum = 0, costN = 0;
  let lastAim: string | null | undefined;

  // Hit areas from the last frame drawn.
  let towerHits: { id: string; box: Hit }[] = [];
  let beadHits: { key: string; x: number; y: number; r: number }[] = [];
  let avatarHits: { id: string; dept: string; name: string; box: Hit; x: number; y: number }[] = [];
  let hoverBead: string | null = null;
  let hoverWho: { name: string; x: number; y: number } | null = null;

  const sparkles = Array.from({ length: 60 }, (_, i) => {
    const r = (n: number) => ((hash(`s${i}-${n}`) % 10000) / 10000);
    return { x: (r(1) - 0.5) * 26, y: 4 + (r(2) - 0.5) * 9, z: (r(3) - 0.5) * 22, ph: r(4) * 6.28, sp: 0.4 + r(5) * 0.8 };
  });

  // Camera basis, rebuilt each frame.
  let cx = 0, cy = 0, cz = 0; // camera position
  let rx = 1, rz = 0, ux = 0, uy = 1, uz = 0, fx = 0, fy = 0, fz = -1;
  let pyC = 1, pyS = 0, pxC = 1, pxS = 0; // parallax rotation
  let camLocal = [0, 0, 0];

  function basis() {
    const sp = Math.sin(cam.polar);
    cx = TARGET.x + cam.dist * sp * Math.sin(cam.yaw);
    cy = TARGET.y + cam.dist * Math.cos(cam.polar);
    cz = TARGET.z + cam.dist * sp * Math.cos(cam.yaw);
    fx = TARGET.x - cx; fy = TARGET.y - cy; fz = TARGET.z - cz;
    const fl = Math.hypot(fx, fy, fz); fx /= fl; fy /= fl; fz /= fl;
    rx = -fz; rz = fx; const rl = Math.hypot(rx, rz); rx /= rl; rz /= rl;
    ux = -rz * fy; uy = rz * fx - rx * fz; uz = rx * fy;
    pyC = Math.cos(par.y); pyS = Math.sin(par.y); pxC = Math.cos(par.x); pxS = Math.sin(par.x);
    // The camera, seen from inside the (parallax-turned) scene: inverse of Rx(par.x)·Ry(par.y).
    const y1 = cy * pxC + cz * pxS, z1 = -cy * pxS + cz * pxC;
    camLocal = [cx * pyC - z1 * pyS, y1, cx * pyS + z1 * pyC];
  }

  /** World (scene) point to screen. s = pixels per world unit at that depth. */
  function proj(x: number, y: number, z: number): P {
    const x1 = x * pyC + z * pyS, z1 = -x * pyS + z * pyC;
    const y2 = y * pxC - z1 * pxS, z2 = y * pxS + z1 * pxC;
    const dx = x1 - cx, dy = y2 - cy, dz = z2 - cz;
    const vx = dx * rx + dz * rz, vy = dx * ux + dy * uy + dz * uz;
    const depth = dx * fx + dy * fy + dz * fz;
    const zc = Math.max(depth, 0.3);
    const s = F / zc;
    return { x: W / 2 + vx * s, y: H / 2 - vy * s, s, z: depth };
  }

  function circle(x: number, y: number, z: number, r: number, n: number, a0 = 0, sweep = Math.PI * 2): P[] {
    const out: P[] = [];
    for (let i = 0; i <= n; i++) { const a = a0 + (sweep * i) / n; out.push(proj(x + Math.cos(a) * r, y, z + Math.sin(a) * r)); }
    return out;
  }
  function path(pts: { x: number; y: number }[], close = true) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    if (close) ctx.closePath();
  }
  function glowAt(color: string, x: number, y: number, z: number, r: number, alpha: number, flat: boolean) {
    const g = glow(color);
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = alpha;
    if (flat) {
      // An ellipse lying on the floor: take its size from the projected extents.
      const a = proj(x - r, y, z), b = proj(x + r, y, z), c = proj(x, y, z - r), d = proj(x, y, z + r);
      const x0 = Math.min(a.x, b.x, c.x, d.x), x1 = Math.max(a.x, b.x, c.x, d.x), y0 = Math.min(a.y, b.y, c.y, d.y), y1 = Math.max(a.y, b.y, c.y, d.y);
      ctx.drawImage(g, x0, y0, x1 - x0, y1 - y0);
    } else {
      const p = proj(x, y, z); const w = r * 2 * p.s;
      ctx.drawImage(g, p.x - w / 2, p.y - w / 2, w, w);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }
  function drawLabel(text: string, sub: string | undefined, accent: string, p: { x: number; y: number; s: number }, worldH: number, alpha = 1) {
    const l = label(text, sub, accent);
    const h = clamp(worldH * p.s, 15, 26);
    const w = h * l.aspect;
    ctx.globalAlpha = alpha;
    ctx.drawImage(l.c, p.x - w / 2, p.y - h / 2, w, h);
    ctx.globalAlpha = 1;
  }

  /* ---------------- avatar ---------------- */
  function avatar(w: PychardWorker, deptId: string, shirt: string, at: P, k: number, still: boolean) {
    const sc = at.s * 0.62 * k;
    if (sc < 3) return;
    const seed = hash(w.user.id);
    const skin = SKIN[seed % SKIN.length];
    const hair = HAIR[(seed >> 3) % HAIR.length];
    const style = (seed >> 6) % 3;
    const tt = t + (seed % 628) / 100;
    let bx = 0, by = 0, rot = 0, armL = 0, armR = 0;
    if (!still) {
      if (w.status === "WORKING") { by = Math.abs(Math.sin(tt * 5)) * 0.05; armL = -1.1 + Math.sin(tt * 13) * 0.3; armR = -1.1 + Math.cos(tt * 13) * 0.3; }
      else if (w.status === "BLOCKED") { bx = Math.sin(tt * 26) * 0.012; armL = -2.6 + Math.sin(tt * 6) * 0.2; armR = -2.6 - Math.sin(tt * 6) * 0.2; }
      else if (w.status === "WAITING") rot = Math.sin(tt * 1.4) * 0.06;
      else { by = Math.abs(Math.sin(tt * 2.2)) * 0.02; armR = -2.5 + Math.sin(tt * 4) * 0.25; }
    } else if (w.status === "WORKING") { armL = armR = -1.1; }

    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.scale(sc, sc);
    // soft shadow
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.beginPath(); ctx.ellipse(0, 0, 0.3, 0.1, 0, 0, Math.PI * 2); ctx.fill();
    ctx.translate(bx, -by);
    ctx.rotate(rot);
    // body
    ctx.fillStyle = shirt;
    ctx.beginPath(); ctx.roundRect(-0.17, -0.63, 0.34, 0.58, 0.17); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    ctx.beginPath(); ctx.roundRect(-0.12, -0.58, 0.1, 0.3, 0.05); ctx.fill();
    if (sc > 7) {
      if (w.status === "WORKING") {
        ctx.fillStyle = "#1e293b"; ctx.fillRect(-0.17, -0.5, 0.34, 0.2);
        ctx.fillStyle = "#34d399"; ctx.fillRect(-0.17, -0.5, 0.34, 0.025);
        ctx.fillStyle = "#cbd5e1"; ctx.fillRect(-0.2, -0.31, 0.4, 0.04);
      }
      // arms: the angle is a forward swing, so seen from the front the arm looks shorter or points up
      ctx.lineCap = "round"; ctx.lineWidth = 0.1; ctx.strokeStyle = shade(shirt, 0.85);
      for (const [side, a] of [[-1, armL], [1, armR]] as const) {
        const hx = side * 0.27, hy = -0.52 + 0.26 * Math.cos(a);
        ctx.beginPath(); ctx.moveTo(side * 0.2, -0.52); ctx.lineTo(hx, hy); ctx.stroke();
        ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(hx, hy, 0.05, 0, Math.PI * 2); ctx.fill();
      }
    }
    // head + hair
    ctx.fillStyle = skin;
    ctx.beginPath(); ctx.arc(0, -0.8, 0.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = hair;
    ctx.beginPath(); ctx.ellipse(0, -0.84, 0.215, 0.2, 0, Math.PI * 1.02, Math.PI * 1.98); ctx.closePath(); ctx.fill();
    if (style === 1) { ctx.beginPath(); ctx.arc(0, -1.07, 0.08, 0, Math.PI * 2); ctx.fill(); }
    if (style === 2) { ctx.beginPath(); ctx.arc(-0.19, -0.78, 0.065, 0, Math.PI * 2); ctx.arc(0.19, -0.78, 0.065, 0, Math.PI * 2); ctx.fill(); }
    if (sc > 9) {
      ctx.fillStyle = "#111827";
      ctx.beginPath(); ctx.arc(-0.07, -0.8, 0.032, 0, Math.PI * 2); ctx.arc(0.07, -0.8, 0.032, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "rgba(251,113,133,0.45)";
      ctx.beginPath(); ctx.arc(-0.11, -0.74, 0.03, 0, Math.PI * 2); ctx.arc(0.11, -0.74, 0.03, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#111827"; ctx.lineWidth = 0.02; ctx.lineCap = "round";
      ctx.beginPath();
      if (w.status === "BLOCKED") ctx.arc(0, -0.68, 0.045, Math.PI * 1.2, Math.PI * 1.8); else ctx.arc(0, -0.745, 0.045, Math.PI * 0.2, Math.PI * 0.8);
      ctx.stroke();
    }
    // status gem
    ctx.fillStyle = STATUS_COLORS[w.status];
    ctx.beginPath(); ctx.moveTo(0, -1.29); ctx.lineTo(0.07, -1.2); ctx.lineTo(0, -1.11); ctx.lineTo(-0.07, -1.2); ctx.closePath(); ctx.fill();
    ctx.restore();

    avatarHits.push({ id: w.user.id, dept: deptId, name: w.user.name, box: { x0: at.x - 0.3 * sc, x1: at.x + 0.3 * sc, y0: at.y - 1.3 * sc, y1: at.y }, x: at.x, y: at.y - 1.5 * sc });
  }

  /* ---------------- tower ---------------- */
  function towerBase(d: PychardProjectDepartment, at: { x: number; z: number }, a: { scale: number; glow: number }, active: boolean) {
    const k = a.scale;
    const disk = circle(at.x, 0.08, at.z, 1.3 * k, 32);
    path(disk); ctx.fillStyle = "#141836"; ctx.fill();
    ctx.fillStyle = rgba(d.color, active ? 0.22 : 0.07); ctx.fill();
    path(circle(at.x, 0.095, at.z, 1.21 * k, 32)); ctx.strokeStyle = rgba(d.color, active ? 0.95 : 0.5); ctx.lineWidth = Math.max(1, 0.05 * disk[0].s); ctx.stroke();
    if (a.glow > 0.3) glowAt(d.color, at.x, 0.1, at.z, 2 * k, (a.glow - 0.3) * 0.5, true);
  }

  function cylinder(x: number, z: number, r: number, y0: number, y1: number) {
    const b = circle(x, y0, z, r, 20), tp = circle(x, y1, z, r, 20);
    let bl = b[0], br = b[0], tl = tp[0], tr = tp[0];
    for (const p of b) { if (p.x < bl.x) bl = p; if (p.x > br.x) br = p; }
    for (const p of tp) { if (p.x < tl.x) tl = p; if (p.x > tr.x) tr = p; }
    return { b, tp, bl, br, tl, tr };
  }

  function towerBody(d: PychardProjectDepartment, at: { x: number; z: number }, a: { scale: number; glow: number }) {
    const k = a.scale;
    const percent = d.progress.percent;
    const h = Math.max(0.06, (TOWER_H * percent) / 100) * k;
    // ghost tower = 100%
    const g = cylinder(at.x, at.z, 0.3 * k, 0.08, 0.08 + TOWER_H * k);
    ctx.fillStyle = rgba(d.color, 0.1);
    path([g.bl, g.tl, g.tr, g.br]); ctx.fill();
    path(g.tp); ctx.strokeStyle = rgba(d.color, 0.35); ctx.lineWidth = 1; ctx.stroke();
    // solid = progress so far
    const c = cylinder(at.x, at.z, 0.26 * k, 0.08, 0.08 + h);
    const lit = 0.75 + a.glow * 0.45;
    path(c.b); ctx.fillStyle = shade(d.color, 0.6 * lit); ctx.fill();
    const grad = ctx.createLinearGradient(c.bl.x, 0, c.br.x, 0);
    grad.addColorStop(0, shade(d.color, 0.55 * lit)); grad.addColorStop(0.4, shade(d.color, 1.05 * lit)); grad.addColorStop(1, shade(d.color, 0.5 * lit));
    ctx.fillStyle = grad; path([c.bl, c.tl, c.tr, c.br]); ctx.fill();
    path(c.tp); ctx.fillStyle = shade(d.color, 1.25 * lit); ctx.fill();
    const top = proj(at.x, 0.1 + h, at.z);
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(top.x, top.y - 0.06 * top.s, Math.max(1.5, 0.1 * top.s), 0, Math.PI * 2); ctx.fill();
  }

  /* ---------------- core ---------------- */
  function core(p: WorkflowSceneProps, still: boolean) {
    const color = HEALTH_COLORS[p.health];
    const y = CORE_Y + (still ? 0 : Math.sin(t * 0.6) * 0.1);
    const ringY = y - 1.15;
    const c = proj(0, y, 0);
    glowAt(color, 0, y, 0, 2.4, 0.55, false);

    // progress ring + arc + beads behind the crystal
    path(circle(0, ringY, 0, 1.35, 64), false); ctx.strokeStyle = "rgba(255,255,255,0.18)"; ctx.lineWidth = Math.max(1, 0.024 * c.s); ctx.stroke();
    const pct = Math.max(0.005, p.percent / 100);
    path(circle(0, ringY, 0, 1.35, Math.max(2, Math.ceil(64 * pct)), -Math.PI / 2, Math.PI * 2 * pct), false);
    ctx.strokeStyle = color; ctx.lineWidth = Math.max(2, 0.1 * c.s); ctx.lineCap = "round"; ctx.stroke();

    const beads = p.stages.filter((s) => !s.terminal).map((s, i, all) => {
      const a = (i / Math.max(all.length, 1)) * Math.PI * 2 - Math.PI / 2;
      return { s, q: proj(Math.cos(a) * 1.35, ringY, Math.sin(a) * 1.35) };
    });
    const drawBead = ({ s, q }: (typeof beads)[number]) => {
      const lit = p.focusStage === s.key || p.selectedStage === s.key || hoverBead === s.key;
      const r = Math.max(3, 0.11 * q.s * (lit ? 1.7 : 1));
      const col = STAGE_COLORS[s.status];
      if (lit) { ctx.fillStyle = rgba(col, 0.3); ctx.beginPath(); ctx.arc(q.x, q.y, r * 2, 0, Math.PI * 2); ctx.fill(); }
      const g = ctx.createRadialGradient(q.x - r * 0.35, q.y - r * 0.35, r * 0.1, q.x, q.y, r);
      g.addColorStop(0, "#ffffff"); g.addColorStop(0.35, col); g.addColorStop(1, shade(col, 0.55));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2); ctx.fill();
      beadHits.push({ key: s.key, x: q.x, y: q.y, r: Math.max(r, 10) });
    };
    beads.filter((b) => b.q.z > c.z).forEach(drawBead);

    // crystal: real flat-shaded icosahedron, only the faces turned toward the camera
    const ry = crystalY, rxa = still ? 0 : Math.sin(t * 0.25) * 0.12;
    const cyR = Math.cos(ry), syR = Math.sin(ry), cxR = Math.cos(rxa), sxR = Math.sin(rxa);
    const verts = ICO_V.map(([x, yy, z]) => {
      const x1 = x * cyR + z * syR, z1 = -x * syR + z * cyR; // Ry
      return [x1, yy * cxR - z1 * sxR, yy * sxR + z1 * cxR]; // then Rx
    });
    const pv = verts.map(([x, yy, z]) => proj(x, y + yy, z));
    ctx.lineWidth = 1; ctx.lineJoin = "round";
    for (const [i0, i1, i2] of ICO_F) {
      const A = verts[i0], B = verts[i1], C = verts[i2];
      const ex = B[0] - A[0], ey = B[1] - A[1], ez = B[2] - A[2], gx = C[0] - A[0], gy = C[1] - A[1], gz = C[2] - A[2];
      let nx = ey * gz - ez * gy, ny = ez * gx - ex * gz, nz = ex * gy - ey * gx;
      const mx = (A[0] + B[0] + C[0]) / 3, my = (A[1] + B[1] + C[1]) / 3, mz = (A[2] + B[2] + C[2]) / 3;
      if (nx * mx + ny * my + nz * mz < 0) { nx = -nx; ny = -ny; nz = -nz; }
      if (nx * (camLocal[0] - mx) + ny * (camLocal[1] - y - my) + nz * (camLocal[2] - mz) <= 0) continue;
      const nl = Math.hypot(nx, ny, nz);
      const lambert = Math.max(0, (nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]) / nl);
      path([pv[i0], pv[i1], pv[i2]]);
      ctx.fillStyle = shade(color, 0.55 + lambert * 0.85, 0.9); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.18)"; ctx.stroke();
    }
    // inner wireframe
    const iy = innerY, iz = innerZ, ciy = Math.cos(iy), siy = Math.sin(iy), ciz = Math.cos(iz), siz = Math.sin(iz);
    const ov = OCT_V.map(([x, yy, z]) => {
      const x1 = x * ciz - yy * siz, y1 = x * siz + yy * ciz; // Rz
      return proj(x1 * ciy + z * siy, y + y1, -x1 * siy + z * ciy); // then Ry
    });
    ctx.strokeStyle = "rgba(255,255,255,0.7)";
    ctx.beginPath();
    for (const [a, b] of OCT_E) { ctx.moveTo(ov[a].x, ov[a].y); ctx.lineTo(ov[b].x, ov[b].y); }
    ctx.stroke();
    // tilted orbit rings
    for (const [r, ax, ay, spin, col] of [[1.5, Math.PI / 2.4, 0.3, ringA, "rgba(165,180,252,0.55)"], [1.75, Math.PI / 1.7, -0.5, ringB, "rgba(196,181,253,0.35)"]] as const) {
      const cax = Math.cos(ax), sax = Math.sin(ax), cay = Math.cos(ay), say = Math.sin(ay);
      const pts: P[] = [];
      for (let i = 0; i <= 48; i++) {
        const u = (i / 48) * Math.PI * 2 + spin;
        const px = Math.cos(u) * r, py = Math.sin(u) * r;
        const x1 = px * cay, z1 = -px * say; // Ry (z = 0)
        pts.push(proj(x1, y + py * cax - z1 * sax, py * sax + z1 * cax)); // Rx
      }
      path(pts, false); ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.stroke();
    }
    beads.filter((b) => b.q.z <= c.z).forEach(drawBead);

    // stage labels (hovered or selected)
    for (const { s, q } of beads) {
      if (hoverBead === s.key || p.selectedStage === s.key) drawLabel(s.name, `${s.progress.percent}%`, STAGE_COLORS[s.status], { x: q.x, y: q.y - 0.36 * q.s, s: q.s }, 0.3);
    }
  }

  /* ---------------- frame ---------------- */
  function draw(dt: number) {
    const p = get();
    const still = p.reducedMotion;
    const t0 = performance.now();
    if (!still) {
      t += dt;
      crystalY += dt * 0.11; innerY -= dt * 0.2; innerZ += dt * 0.08; ringA += dt * 0.05; ringB -= dt * 0.035;
      const k = Math.min(1, dt * 2.5);
      const tx = ptr.inside && !ptr.down ? ptr.nx : 0, ty = ptr.inside && !ptr.down ? ptr.ny : 0;
      par.y += (tx * 0.16 - par.y) * k;
      par.x += (-ty * 0.05 - par.x) * k;
    }
    const ck = still ? 1 : Math.min(1, dt * 10);
    cam.yaw += (cam.tYaw - cam.yaw) * ck; cam.polar += (cam.tPolar - cam.polar) * ck; cam.dist += (cam.tDist - cam.dist) * ck;
    basis();

    towerHits = []; beadHits = []; avatarHits = [];

    // background
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const bg = ctx.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, Math.max(W, H) * 0.8);
    bg.addColorStop(0, "#151a40"); bg.addColorStop(1, BG);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

    const spots = layout(p.departments.length);
    const floorR = Math.max(7, spots.reduce((m, s) => Math.max(m, Math.hypot(s.x, s.z)), 0) + 2.6);
    // floor
    path(circle(0, -0.01, 0, floorR, 64)); ctx.fillStyle = "#10132e"; ctx.fill();
    ctx.strokeStyle = "rgba(99,102,241,0.18)"; ctx.lineWidth = 1; ctx.stroke();
    glowAt(HEALTH_COLORS[p.health], 0, 0, 0, 6, 0.35, true);
    glowAt("#7c3aed", -8, 0, -6, 9, 0.18, true);
    glowAt("#38bdf8", 8, 0, 8, 8, 0.12, true);
    path(circle(0, 0.002, 0, 1.92, 64)); ctx.strokeStyle = "rgba(99,102,241,0.4)"; ctx.lineWidth = Math.max(1, 0.05 * proj(0, 0, 0).s); ctx.stroke();

    // per-department animated state
    const ak = still ? 1 : Math.min(1, dt * 7);
    const states = p.departments.map((d, i) => {
      let a = anim.get(d.id);
      if (!a) { a = { scale: 1, glow: 0.5 }; anim.set(d.id, a); }
      const active = p.activeDept === d.id, dimmed = !!p.activeDept && !active;
      a.scale += ((active ? 1.1 : 1) - a.scale) * ak;
      a.glow += ((active ? 1.1 : dimmed ? 0.18 : 0.5) - a.glow) * ak;
      const at = spots[i];
      return { d, at, a, active, dimmed, c: proj(at.x, 0, at.z) };
    });

    // beams from the core to each tower
    const o = proj(0, 0.04, 0);
    for (const s of states) {
      ctx.strokeStyle = rgba(s.d.color, s.active ? 0.55 : 0.16);
      ctx.lineWidth = Math.max(1, 0.05 * s.c.s);
      ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(s.c.x, s.c.y); ctx.stroke();
    }
    // tower bases, far to near
    const byDepth = [...states].sort((a, b) => b.c.z - a.c.z);
    for (const s of byDepth) towerBase(s.d, s.at, s.a, s.active);

    // standing things, painted far to near
    const items: { z: number; draw: () => void }[] = [];
    for (const s of states) {
      if (s.c.z < 0.3) continue;
      items.push({ z: s.c.z, draw: () => towerBody(s.d, s.at, s.a) });
      const shown = s.d.workers.slice(0, MAX_AVATARS);
      shown.forEach((w, i) => {
        const a = Math.PI * 0.2 + (i / Math.max(shown.length - 1, 1)) * Math.PI * 1.6 + (shown.length === 1 ? Math.PI * 0.4 : 0);
        const q = proj(s.at.x + Math.cos(a) * 0.98 * s.a.scale, 0.09, s.at.z + Math.sin(a) * 0.98 * s.a.scale);
        if (q.z >= 0.3) items.push({ z: q.z, draw: () => avatar(w, s.d.id, s.d.color, q, s.a.scale, still) });
      });
      const top = proj(s.at.x, TOWER_H * s.a.scale + 0.3, s.at.z);
      const w = 1.3 * s.a.scale * s.c.s;
      towerHits.push({ id: s.d.id, box: { x0: s.c.x - w, x1: s.c.x + w, y0: top.y, y1: s.c.y + 0.5 * w } });
    }
    const cz0 = proj(0, CORE_Y, 0).z;
    items.push({ z: cz0, draw: () => core(p, still) });
    items.sort((a, b) => b.z - a.z);
    for (const it of items) it.draw();

    // labels on top of everything
    for (const s of states) {
      if (s.c.z < 0.3) continue;
      const l = proj(s.at.x, (TOWER_H + 0.75) * s.a.scale, s.at.z);
      drawLabel(s.d.name, `${s.d.progress.percent}%`, s.d.color, l, 0.34, s.dimmed ? 0.55 : 1);
      const extra = s.d.workers.length - MAX_AVATARS;
      if (extra > 0) drawLabel(`+${extra} more`, undefined, "#94a3b8", proj(s.at.x, 0.4, s.at.z + 1.5 * s.a.scale), 0.26);
    }
    if (hoverWho) drawLabel(hoverWho.name, undefined, "#ffffff", { x: hoverWho.x, y: hoverWho.y, s: 40 }, 0.32);

    // sparkles
    if (!still) {
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = "#a5b4fc";
      for (const sp of sparkles) {
        const q = proj(sp.x + Math.sin(t * 0.2 * sp.sp + sp.ph) * 0.4, sp.y + Math.sin(t * 0.25 * sp.sp + sp.ph) * 0.5, sp.z);
        if (q.z < 0.5 || q.x < 0 || q.x > W || q.y < 0 || q.y > H) continue;
        const r = clamp(0.06 * q.s, 0.8, 2.2);
        ctx.globalAlpha = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * 2 * sp.sp + sp.ph));
        ctx.fillRect(q.x - r, q.y - r, r * 2, r * 2);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    }

    aimCheck(p, spots);

    // If frames are slow, drop to 1× pixels once (like an adaptive resolution).
    costSum += performance.now() - t0; costN++;
    if (costN >= 45) { if (costSum / costN > 10 && dpr > 1) { dpr = 1; resize(); } costSum = 0; costN = 0; }
  }

  /** Which tower the cursor points toward (it doesn't have to touch it). */
  function aimCheck(p: WorkflowSceneProps, spots: { x: number; z: number }[]) {
    let best: number | null = null, bestX = 0;
    if (ptr.inside && !ptr.down) {
      let min = REACH;
      spots.forEach((s, i) => {
        const q = proj(s.x, TOWER_H * 0.5, s.z);
        const nx = (q.x / W) * 2 - 1, ny = -((q.y / H) * 2 - 1);
        const d = Math.hypot(nx - ptr.nx, (ny - ptr.ny) * 0.8);
        if (d < min) { min = d; best = i; bestX = nx; }
      });
    }
    const id = best === null ? null : p.departments[best]?.id ?? null;
    if (id !== lastAim) { lastAim = id; p.onAim(id, bestX < 0 ? "left" : "right"); }
  }

  function loop(now: number) {
    raf = 0;
    if (!alive) return;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    draw(dt);
    if (running) raf = requestAnimationFrame(loop);
  }
  function invalidate() { if (!raf && alive && !get().paused) raf = requestAnimationFrame(loop); }

  function resize() {
    const r = canvas.getBoundingClientRect();
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    F = (H / 2) * FOCAL;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    invalidate();
  }

  /* ---------------- input ---------------- */
  function at(e: PointerEvent | WheelEvent) {
    const r = canvas.getBoundingClientRect();
    ptr.px = e.clientX - r.left; ptr.py = e.clientY - r.top;
    ptr.nx = (ptr.px / W) * 2 - 1; ptr.ny = -((ptr.py / H) * 2 - 1);
  }
  const inBox = (b: Hit) => ptr.px >= b.x0 && ptr.px <= b.x1 && ptr.py >= b.y0 && ptr.py <= b.y1;
  function hover() {
    const bead = beadHits.find((b) => Math.hypot(b.x - ptr.px, b.y - ptr.py) <= b.r)?.key ?? null;
    const who = bead ? null : avatarHits.slice().reverse().find((a) => inBox(a.box)) ?? null;
    hoverBead = bead;
    hoverWho = who ? { name: who.name, x: who.x, y: who.y } : null;
    canvas.style.cursor = ptr.down ? "grabbing" : bead || who || towerHits.some((h) => inBox(h.box)) ? "pointer" : "grab";
  }
  const zoom = (f: number) => { cam.tDist = clamp(cam.tDist * f, LIMITS.minDist, LIMITS.maxDist); if (get().reducedMotion) cam.dist = cam.tDist; invalidate(); };

  const onEnter = (e: PointerEvent) => { ptr.inside = true; at(e); invalidate(); };
  const onLeave = () => { ptr.inside = false; hoverBead = null; hoverWho = null; invalidate(); };
  const onDown = (e: PointerEvent) => {
    at(e); ptr.down = true; ptr.moved = 0;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture(e.pointerId);
    hover();
  };
  const onMove = (e: PointerEvent) => {
    const prevX = ptr.px, prevY = ptr.py;
    at(e); ptr.inside = true;
    if (ptr.down && touches.has(e.pointerId)) {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size >= 2) {
        const [a, b] = [...touches.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch) zoom(pinch / d);
        pinch = d; ptr.moved += 10;
      } else {
        const dx = ptr.px - prevX, dy = ptr.py - prevY;
        ptr.moved += Math.abs(dx) + Math.abs(dy);
        cam.tYaw -= (2 * Math.PI * dx) / H;
        cam.tPolar = clamp(cam.tPolar - (2 * Math.PI * dy) / H, LIMITS.minPolar, LIMITS.maxPolar);
        if (get().reducedMotion) { cam.yaw = cam.tYaw; cam.polar = cam.tPolar; }
      }
    }
    hover();
    invalidate();
  };
  const onUp = (e: PointerEvent) => {
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = 0;
    if (!ptr.down) return;
    if (touches.size === 0) ptr.down = false;
    at(e);
    if (ptr.moved < 6 && touches.size === 0) {
      const p = get();
      const bead = beadHits.find((b) => Math.hypot(b.x - ptr.px, b.y - ptr.py) <= b.r);
      // Topmost first: stage beads, then people (drawn over towers), then towers.
      const person = bead ? null : avatarHits.slice().reverse().find((a) => inBox(a.box));
      if (bead) p.onSelectStage(bead.key);
      else if (person && p.onPickPerson) p.onPickPerson(person.id, person.dept);
      else p.onPin(towerHits.find((h) => inBox(h.box))?.id ?? null);
    }
    hover();
    invalidate();
  };
  const onWheel = (e: WheelEvent) => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.08 : 1 / 1.08); };

  canvas.addEventListener("pointerenter", onEnter);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  return {
    /** Start or stop the animation loop to match the props; redraw once either way. */
    sync() {
      const p = get();
      const want = !p.paused && !p.reducedMotion;
      if (want !== running) { running = want; last = 0; }
      if (p.paused) { if (raf) cancelAnimationFrame(raf); raf = 0; return; }
      invalidate();
    },
    reset() {
      cam.tYaw = HOME.yaw; cam.tPolar = HOME.polar; cam.tDist = HOME.dist;
      if (get().reducedMotion) { cam.yaw = HOME.yaw; cam.polar = HOME.polar; cam.dist = HOME.dist; }
      invalidate();
    },
    destroy() {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerenter", onEnter);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("wheel", onWheel);
    },
  };
}

/* ------------------------------------------------------------------ */
/* React wrapper                                                       */
/* ------------------------------------------------------------------ */

export type WorkflowSceneProps = {
  health: ProjectHealth;
  percent: number;
  stages: PychardStage[];
  departments: PychardProjectDepartment[];
  /** The department to light up: the pinned one, or the one the cursor points toward. */
  activeDept: string | null;
  focusStage: string | null;
  selectedStage: string | null;
  onAim: (deptId: string | null, side: "left" | "right") => void;
  /** A click on a tower passes its id; a click on empty space passes null (the page then pins whichever is lit). */
  onPin: (deptId: string | null) => void;
  onSelectStage: (key: string) => void;
  /** A click on a person: opens their department's card with them highlighted. */
  onPickPerson?: (userId: string, deptId: string) => void;
  resetKey: number;
  reducedMotion: boolean;
  paused: boolean;
};

export default function WorkflowScene(props: WorkflowSceneProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  const engine = useRef<ReturnType<typeof createEngine> | null>(null);

  // The engine reads the newest props every frame; it never re-renders React.
  useLayoutEffect(() => { latest.current = props; engine.current?.sync(); });
  useEffect(() => {
    if (!canvas.current) return;
    const e = createEngine(canvas.current, () => latest.current);
    engine.current = e;
    e.sync();
    return () => { e.destroy(); engine.current = null; };
  }, []);
  useEffect(() => { if (props.resetKey) engine.current?.reset(); }, [props.resetKey]);

  return <canvas ref={canvas} style={{ display: "block", width: "100%", height: "100%", touchAction: "none", userSelect: "none" }} role="img" aria-label="3D project view: drag to turn, scroll to zoom" />;
}
