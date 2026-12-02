// Real-data HiDPI 60fps animated logistics constellation canvas.
// Theme-adaptive (5 themes), motion-intensity aware (Settings Studio), with live Park Hover Telemetry HUD.

import { app } from './context.js';

const THEME_PALETTES = {
  daylight: { main: '#0284c7', mainGlow: 'rgba(2,132,199,0.42)', hub: '#05967e', rbc: '#7c3aed', rbcGlow: 'rgba(124,58,237,0.46)', warn: '#d97706', warnGlow: 'rgba(217,119,6,0.42)', ring: 'rgba(2,132,199,0.1)' },
  skyline: { main: '#2563eb', mainGlow: 'rgba(37,99,235,0.42)', hub: '#4f46e5', rbc: '#9333ea', rbcGlow: 'rgba(147,51,234,0.46)', warn: '#d97706', warnGlow: 'rgba(217,119,6,0.42)', ring: 'rgba(79,70,229,0.1)' },
  jade: { main: '#05856c', mainGlow: 'rgba(5,133,108,0.42)', hub: '#0d9488', rbc: '#7c3aed', rbcGlow: 'rgba(124,58,237,0.46)', warn: '#c97837', warnGlow: 'rgba(201,120,55,0.42)', ring: 'rgba(5,133,108,0.1)' },
  champagne: { main: '#b45309', mainGlow: 'rgba(180,83,9,0.42)', hub: '#0f766e', rbc: '#9333ea', rbcGlow: 'rgba(147,51,234,0.44)', warn: '#dc2626', warnGlow: 'rgba(220,38,38,0.4)', ring: 'rgba(180,83,9,0.1)' },
  obsidian: { main: '#00d8ff', mainGlow: 'rgba(0,216,255,0.42)', hub: '#10e5b2', rbc: '#a855f7', rbcGlow: 'rgba(168,85,247,0.48)', warn: '#f59e0b', warnGlow: 'rgba(245,158,11,0.42)', ring: 'rgba(56,189,248,0.07)' },
  aurora: { main: '#38bdf8', mainGlow: 'rgba(56,189,248,0.44)', hub: '#c084fc', rbc: '#f472b6', rbcGlow: 'rgba(244,114,182,0.52)', warn: '#fbbf24', warnGlow: 'rgba(251,191,36,0.42)', ring: 'rgba(192,132,252,0.1)' },
};

export function mountLogisticsCanvas(canvas, opts = {}) {
  if (!canvas) return () => {};
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  const {
    interactive = true,
    maxArcs = 38,
    showLabels = true,
    density = 1,
    highlightPark = 67,
    onParkClick = null,
  } = opts;

  const net = app.network || { nodes: [], links: [] };
  const nodes = net.nodes || [];
  const allLinks = net.links || [];
  const topLinks = [...allLinks].sort((a, b) => b.cost - a.cost).slice(0, maxArcs);

  // Aggregate real per-park telemetry for Hover HUD
  const parkStats = new Map();
  for (const n of nodes) {
    parkStats.set(n.id, { outLinks: 0, inLinks: 0, boxes: 0, cost: 0, trips: 0, tails: 0 });
  }
  for (const l of allLinks) {
    const so = parkStats.get(l.o);
    if (so) {
      so.outLinks++;
      so.boxes += l.boxes || 0;
      so.cost += l.cost || 0;
      so.trips += l.trips || 0;
      so.tails += l.tails || 0;
    }
    const sd = parkStats.get(l.d);
    if (sd) {
      sd.inLinks++;
      sd.boxes += l.boxes || 0;
      sd.cost += l.cost || 0;
    }
  }

  const xs = nodes.map(n => Number(n.x ?? n.lon ?? 0));
  const ys = nodes.map(n => Number(n.y ?? n.lat ?? 0));
  const minX = Math.min(...xs, 0);
  const maxX = Math.max(...xs, 1);
  const minY = Math.min(...ys, 0);
  const maxY = Math.max(...ys, 1);
  const spanX = maxX - minX || 1;
  const spanY = maxY - minY || 1;

  const normNodes = nodes.map(n => ({
    id: n.id,
    nx: 0.1 + ((Number(n.x ?? 0) - minX) / spanX) * 0.8,
    ny: 0.15 + ((Number(n.y ?? 0) - minY) / spanY) * 0.68,
    isHub: n.id === highlightPark || n.id === 14 || n.id === 1 || n.id === 3,
    isRbc: n.id === 67,
    stat: parkStats.get(n.id),
  }));
  const byId = new Map(normNodes.map(n => [n.id, n]));

  const maxCost = Math.max(...topLinks.map(l => l.cost || 1), 1);
  const arcs = topLinks
    .map((l, idx) => {
      const a = byId.get(l.o);
      const b = byId.get(l.d);
      if (!a || !b) return null;
      const tailRatio = l.trips ? l.tails / l.trips : 0;
      return {
        a,
        b,
        o: l.o,
        d: l.d,
        weight: 0.4 + (l.cost / maxCost) * 1.4,
        curveSign: idx % 2 === 0 ? 1 : -1,
        curveAmt: 0.12 + (idx % 4) * 0.035,
        kind: l.d === 67 ? 'rbc' : tailRatio > 0.78 ? 'warn' : 'main',
        speed: 0.14 + ((idx * 37) % 100) / 500,
        phase: ((idx * 61) % 100) / 100,
        particles: idx < 12 ? 2 : 1,
      };
    })
    .filter(Boolean);

  const stars = Array.from({ length: Math.round(34 * density) }, (_, i) => ({
    x: ((i * 73) % 100) / 100,
    y: ((i * 41 + 17) % 100) / 100,
    r: 0.7 + (i % 3) * 0.55,
    a: 0.14 + (i % 5) * 0.06,
  }));

  let width = 0;
  let height = 0;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let raf = 0;
  let stopped = false;
  let mx = 0.5;
  let my = 0.5;
  let hoveredNode = null;

  function motionMode() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'reduced';
    return document.documentElement.dataset.motion || 'vivid';
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    width = Math.max(100, rect.width);
    height = Math.max(100, rect.height);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function screenPos(n) {
    const px = interactive ? (mx - 0.5) * 12 : 0;
    const py = interactive ? (my - 0.5) * 9 : 0;
    return [n.nx * width + px, n.ny * height + py];
  }

  function bezierPt(ax, ay, cx, cy, bx, by, t) {
    const mt = 1 - t;
    return [mt * mt * ax + 2 * mt * t * cx + t * t * bx, mt * mt * ay + 2 * mt * t * cy + t * t * by];
  }

  function frame(now) {
    if (stopped) return;
    const mm = motionMode();
    const speedMul = mm === 'balanced' ? 0.55 : mm === 'reduced' ? 0 : 1;
    const tSec = now * 0.001 * (speedMul || 1);
    const pal = THEME_PALETTES[document.documentElement.dataset.theme] || THEME_PALETTES.daylight;
    const isLight = document.documentElement.dataset.mode === 'light';

    ctx.clearRect(0, 0, width, height);

    // Orbital radar rings + rotating scanner sweep
    const cx0 = width * 0.52;
    const cy0 = height * 0.5;
    const maxR = Math.min(width, height) * 0.45;
    ctx.save();
    for (let i = 1; i <= 3; i++) {
      ctx.beginPath();
      ctx.arc(cx0, cy0, (maxR * i) / 3, 0, Math.PI * 2);
      ctx.strokeStyle = pal.ring;
      ctx.lineWidth = 1;
      ctx.setLineDash(i === 2 ? [4, 6] : []);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    if (speedMul > 0) {
      const ang = (tSec * 0.45) % (Math.PI * 2);
      ctx.beginPath();
      ctx.moveTo(cx0, cy0);
      ctx.arc(cx0, cy0, maxR, ang, ang + 0.35);
      ctx.closePath();
      ctx.fillStyle = pal.ring;
      ctx.fill();
    }
    ctx.restore();

    // Ambient particles (soft sky dots in light mode, star-dust in dark mode)
    for (const s of stars) {
      const twinkle = speedMul > 0 ? s.a * (0.65 + 0.35 * Math.sin(tSec * 1.4 + s.x * 20)) : s.a;
      ctx.beginPath();
      ctx.arc(s.x * width, s.y * height, s.r, 0, Math.PI * 2);
      ctx.fillStyle = isLight
        ? `rgba(2, 132, 199, ${(twinkle * 0.65).toFixed(3)})`
        : `rgba(180, 232, 255, ${twinkle.toFixed(3)})`;
      ctx.fill();
    }

    // Directed Bezier freight corridors & light packets
    for (const arc of arcs) {
      const [ax, ay] = screenPos(arc.a);
      const [bx, by] = screenPos(arc.b);
      const dx = bx - ax;
      const dy = by - ay;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = -dy / dist;
      const ny = dx / dist;
      const cpx = (ax + bx) * 0.5 + nx * dist * arc.curveAmt * arc.curveSign;
      const cpy = (ay + by) * 0.5 + ny * dist * arc.curveAmt * arc.curveSign;

      const color = arc.kind === 'rbc' ? pal.rbc : arc.kind === 'warn' ? pal.warn : pal.main;
      const glow = arc.kind === 'rbc' ? pal.rbcGlow : arc.kind === 'warn' ? pal.warnGlow : pal.mainGlow;
      const isFocus = hoveredNode && (hoveredNode.id === arc.o || hoveredNode.id === arc.d);

      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo(cpx, cpy, bx, by);
      ctx.strokeStyle = isFocus ? color : glow;
      ctx.globalAlpha = isFocus ? 0.92 : isLight ? 0.34 : 0.25;
      ctx.lineWidth = isFocus ? arc.weight + 1.1 : arc.weight;
      ctx.stroke();
      ctx.globalAlpha = 1;

      if (speedMul > 0) {
        const pCount = mm === 'balanced' ? 1 : arc.particles;
        for (let p = 0; p < pCount; p++) {
          const prog = (tSec * arc.speed + arc.phase + p * 0.5) % 1;
          const [px, py] = bezierPt(ax, ay, cpx, cpy, bx, by, prog);
          const [tx, ty] = bezierPt(ax, ay, cpx, cpy, bx, by, Math.max(0, prog - 0.048));

          const grad = ctx.createLinearGradient(tx, ty, px, py);
          grad.addColorStop(0, 'rgba(0,0,0,0)');
          grad.addColorStop(1, color);
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(px, py);
          ctx.strokeStyle = grad;
          ctx.lineWidth = isFocus ? 2.8 : 2.1;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(px, py, isFocus ? 3.2 : 2.3, 0, Math.PI * 2);
          ctx.fillStyle = isLight ? color : '#ffffff';
          ctx.shadowColor = color;
          ctx.shadowBlur = isLight ? 5 : 10;
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      }
    }

    // 21 Actual SHEIN park nodes
    for (const n of normNodes) {
      const [px, py] = screenPos(n);
      const isHover = hoveredNode && hoveredNode.id === n.id;

      if (n.isHub || isHover) {
        const pulse = speedMul > 0 ? (tSec * 0.9 + n.id * 0.3) % 1 : 0.45;
        ctx.beginPath();
        ctx.arc(px, py, 7 + pulse * 14, 0, Math.PI * 2);
        ctx.strokeStyle = n.isRbc ? pal.rbc : pal.hub;
        ctx.globalAlpha = (1 - pulse) * 0.55;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      ctx.beginPath();
      ctx.arc(px, py, isHover ? 6.5 : n.isRbc ? 5.8 : n.isHub ? 4.8 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = n.isRbc ? pal.rbc : n.isHub ? pal.hub : pal.main;
      ctx.shadowColor = n.isRbc ? pal.rbc : pal.main;
      ctx.shadowBlur = isHover ? 12 : isLight ? 4 : 9;
      ctx.fill();
      ctx.shadowBlur = 0;

      ctx.beginPath();
      ctx.arc(px, py, isHover ? 2.5 : 1.7, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();

      if (showLabels && (n.isHub || isHover || width > 420)) {
        ctx.font = `${isHover || n.isRbc ? '700' : '600'} ${isHover ? 11.5 : 10.5}px Inter, system-ui, sans-serif`;
        ctx.fillStyle = isLight
          ? isHover
            ? '#071729'
            : n.isRbc
              ? '#6d28d9'
              : 'rgba(15, 39, 64, 0.85)'
          : isHover
            ? '#ffffff'
            : n.isRbc
              ? '#f3e8ff'
              : 'rgba(226, 242, 255, 0.86)';
        ctx.fillText(n.isRbc ? `67 · RBC中枢` : `P${n.id}`, px + 8, py + 3.5);
      }
    }

    // Live Hover Telemetry HUD Card beside hovered park!
    if (hoveredNode && hoveredNode.stat && width > 320) {
      const [hx, hy] = screenPos(hoveredNode);
      const st = hoveredNode.stat;
      const tailPct = st.trips ? ((st.tails / st.trips) * 100).toFixed(1) : '—';
      const boxW = 188;
      const boxH = 62;
      const bx = hx + boxW + 18 > width ? Math.max(10, hx - boxW - 14) : hx + 14;
      const by = Math.max(44, Math.min(height - boxH - 44, hy - 30));

      ctx.save();
      ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.96)' : 'rgba(7, 14, 28, 0.92)';
      ctx.strokeStyle = hoveredNode.isRbc ? pal.rbc : pal.main;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 9);
      ctx.fill();
      ctx.stroke();

      ctx.font = '700 11.5px Inter, system-ui, sans-serif';
      ctx.fillStyle = isLight ? '#0a1c30' : '#ffffff';
      ctx.fillText(`园区 P${hoveredNode.id}${hoveredNode.isRbc ? ' (RBC 中枢)' : ''}`, bx + 10, by + 18);
      ctx.font = '500 10.5px Inter, system-ui, sans-serif';
      ctx.fillStyle = isLight ? '#4b647f' : '#a9c5e0';
      ctx.fillText(`发/收：${st.outLinks}/${st.inLinks} 线 · 尾车率 ${tailPct}%`, bx + 10, by + 35);
      ctx.fillStyle = pal.hub;
      ctx.fillText(`进出运费 ¥${(st.cost / 10000).toFixed(1)}万（点击问副驾）`, bx + 10, by + 51);
      ctx.restore();
    }

    raf = requestAnimationFrame(frame);
  }

  function onMove(e) {
    const rect = canvas.getBoundingClientRect();
    mx = (e.clientX - rect.left) / (rect.width || 1);
    my = (e.clientY - rect.top) / (rect.height || 1);
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    let best = null;
    let bestD = 22;
    for (const n of normNodes) {
      const [px, py] = screenPos(n);
      const d = Math.hypot(px - cx, py - cy);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    hoveredNode = best;
    canvas.style.cursor = best && onParkClick ? 'pointer' : 'default';
  }

  function onClick() {
    if (hoveredNode && onParkClick) onParkClick(hoveredNode.id);
  }

  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();
  if (interactive) {
    canvas.addEventListener('pointermove', onMove);
    if (onParkClick) canvas.addEventListener('click', onClick);
  }
  raf = requestAnimationFrame(frame);

  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
    ro.disconnect();
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('click', onClick);
  };
}
