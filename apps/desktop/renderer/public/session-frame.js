// The teacher's pointer over the student's screen: a laser dot and strokes that fade away.
// The main process calls `rdPointer` with numbers it has checked; the window lets clicks through.
(() => {
  const COLOR = '#ff2d55';
  /** The dot goes away when the teacher's mouse stops for this long. */
  const LASER_MS = 2500;
  const FADE_AFTER_MS = 3000;
  const FADE_MS = 800;
  const MAX_STROKES = 100;
  const MAX_POINTS = 5000;

  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position: fixed; inset: 0; width: 100%; height: 100%;';
  document.body.append(canvas);
  const context = canvas.getContext('2d');

  /** @type {{ x: number, y: number, at: number } | null} */
  let laser = null;
  /** @type {Map<number, { points: { x: number, y: number }[], endedAt: number | null }>} */
  const strokes = new Map();
  let frame = 0;

  const resize = () => {
    canvas.width = Math.round(innerWidth * devicePixelRatio);
    canvas.height = Math.round(innerHeight * devicePixelRatio);
    schedule();
  };
  addEventListener('resize', resize);
  resize();

  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function draw(now) {
    frame = 0;
    const { width, height } = canvas;
    context.clearRect(0, 0, width, height);
    const scale = devicePixelRatio;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    for (const [id, stroke] of strokes) {
      const age = stroke.endedAt === null ? 0 : now - stroke.endedAt - FADE_AFTER_MS;
      const alpha = age <= 0 ? 1 : 1 - age / FADE_MS;
      if (alpha <= 0) {
        strokes.delete(id);
        continue;
      }
      context.globalAlpha = alpha;
      context.strokeStyle = COLOR;
      context.lineWidth = 5 * scale;
      context.beginPath();
      stroke.points.forEach(({ x, y }, i) => {
        if (i === 0) context.moveTo(x * width, y * height);
        else context.lineTo(x * width, y * height);
      });
      if (stroke.points.length === 1)
        context.lineTo(stroke.points[0].x * width + 0.1, stroke.points[0].y * height);
      context.stroke();
    }
    context.globalAlpha = 1;
    if (laser && now - laser.at > LASER_MS) laser = null;
    if (laser) {
      const x = laser.x * width;
      const y = laser.y * height;
      context.fillStyle = 'rgb(255 45 85 / 25%)';
      context.beginPath();
      context.arc(x, y, 18 * scale, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = COLOR;
      context.beginPath();
      context.arc(x, y, 7 * scale, 0, Math.PI * 2);
      context.fill();
    }
    if (laser || strokes.size > 0) schedule();
  }

  window.rdPointer = {
    laser(x, y) {
      laser = { x, y, at: performance.now() };
      schedule();
    },
    stroke(id, points, end) {
      let stroke = strokes.get(id);
      if (!stroke) {
        if (strokes.size >= MAX_STROKES) strokes.delete(strokes.keys().next().value);
        stroke = { points: [], endedAt: null };
        strokes.set(id, stroke);
      }
      if (stroke.endedAt !== null) return;
      stroke.points.push(...points.slice(0, MAX_POINTS - stroke.points.length));
      if (end) stroke.endedAt = performance.now();
      schedule();
    },
    hide() {
      laser = null;
      schedule();
    },
    clear() {
      laser = null;
      strokes.clear();
      schedule();
    },
  };
})();
