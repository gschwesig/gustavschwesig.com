(() => {
  const SRC = ['img/ski-1.png', 'img/ski-2.png', 'img/ski-3.png'];
  // Where the skier should sit in the viewport for each frame (fraction of width/height).
  // Drifts down-right across frames → the crop itself adds motion.
  const PLACE = [[0.58, 0.34], [0.64, 0.44], [0.70, 0.54]];
  const PLACE_PORTRAIT = [[0.40, 0.31], [0.50, 0.39], [0.60, 0.47]];
  const ZOOM_PORTRAIT = 1.9;
  const ZOOM = 2.7;            // >1 = tighter crop around the skier (relative to cover-fit)
  const RAMP = ' .\'`,:-~=+*o#%@'; // light → dark
  const GLITCH = '/\\|<>[]{}?!*+#%&$';
  const SKIER_V = 0.45;     // darkness above which a cell counts as skier
  // Skier palette (from the close-up): 1 black, 2 anthracite, 3 light-grey jacket, 4 pink goggles.
  // Light grey is a touch darker than real so it reads on beige.
  const PAL = [null, '#141414', '#3E4147', '#9A9893', '#E58AA5'];
  const CLS_CHARS = [null, '@%#', '#%@', '%#*', '@@o'];
  const FLAKES = ['*', '+', '\u00b7', '*', '+', '.'];
  const FLAKE_COL = ['#A8C7E6', '#7FA8D4', '#A8C7E6', '#3B6EA8'];
  const ACCENTS = ['#3B6EA8', '#A8C7E6', '#1F2E52', '#A4B190', '#E2C55A', '#E79AAE'];

  const canvas = document.getElementById('ascii');
  const ctx = canvas.getContext('2d');
  const stage = canvas.parentElement;
  const hero = stage.parentElement;
  const progEl = document.getElementById('prog');
  const textEl = document.querySelector('.hero-text');

  let classes = [];
  let imgs = [], focus = [], cols = 0, rows = 0, cw = 0, ch = 0, dpr = 1;
  let frames = [];      // per frame: Float32Array of darkness 0..1
  let thresh;           // per-cell dissolve threshold
  let target = 0, p = 0, mouse = { x: -1e4, y: -1e4, inside: false }, mouseP = 0, scrollP = 0;

  const load = s => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = s; });

  // Find skier: centroid of the darkest ~0.25% pixels.
  function findSkier(img) {
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const n = c.width * c.height, lum = new Float32Array(n), hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) { const l = 0.299 * d[i*4] + 0.587 * d[i*4+1] + 0.114 * d[i*4+2]; lum[i] = l; hist[l|0]++; }
    let acc = 0, t = 0; for (; t < 256; t++) { acc += hist[t]; if (acc > n * 0.0025) break; }
    let sx = 0, sy = 0, k = 0;
    for (let i = 0; i < n; i++) if (lum[i] <= t) { sx += i % c.width; sy += (i / c.width) | 0; k++; }
    return { x: sx / k / c.width, y: sy / k / c.height };
  }

  // Per source pixel: which part of the skier is it? 0 = snow.
  function classify(img, f) {
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data, n = c.width * c.height;
    const lum = new Float32Array(n);
    for (let i = 0; i < n; i++) lum[i] = 0.299 * d[i*4] + 0.587 * d[i*4+1] + 0.114 * d[i*4+2];
    const snow = Float32Array.from(lum).sort()[(n * 0.5) | 0];
    const cls = new Uint8Array(n), fx = f.x * c.width, fy = f.y * c.height, R = c.height * 0.09;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      const dx = x - fx, dy = y - fy;
      if (dx * dx + dy * dy > R * R) continue;
      const i = y * c.width + x, r = d[i*4], gg = d[i*4+1], b = d[i*4+2], L = lum[i];
      if (r - gg > 12 && r - b > 8 && L < snow - 25) cls[i] = 4;
      else if (L < 45) cls[i] = 1;
      else if (L < 100) cls[i] = 2;
      else if (L < snow - 14) cls[i] = 3;
    }
    // Pinkish pixels are goggles AND face. Goggles sit directly under the helmet,
    // so keep only the top 2 pink rows; everything below is re-classed by brightness.
    let minY = Infinity;
    for (let i = 0; i < n; i++) if (cls[i] === 4) minY = Math.min(minY, (i / c.width) | 0);
    for (let i = 0; i < n; i++) if (cls[i] === 4 && ((i / c.width) | 0) > minY + 1) {
      const L = lum[i]; cls[i] = L < 45 ? 1 : L < 100 ? 2 : 3;
    }
    return { cls, w: c.width, h: c.height };
  }

  function sampleFrame(i) {
    const portrait = stage.clientWidth < stage.clientHeight;
    const img = imgs[i], f = focus[i], [px, py] = (portrait ? PLACE_PORTRAIT : PLACE)[i];
    // Grid has cols x rows cells; each cell is cw x ch px on screen (non-square).
    const W = cols * cw, H = rows * ch;
    const cover = Math.max(W / img.width, H / img.height) * (portrait ? ZOOM_PORTRAIT : ZOOM);
    // Image offset so that focus point lands at (px*W, py*H), clamped to stay covering.
    let ox = px * W - f.x * img.width * cover, oy = py * H - f.y * img.height * cover;
    ox = Math.min(0, Math.max(W - img.width * cover, ox));
    oy = Math.min(0, Math.max(H - img.height * cover, oy));
    const c = document.createElement('canvas'); c.width = cols; c.height = rows;
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
    g.drawImage(img, ox / cw, oy / ch, img.width * cover / cw, img.height * cover / ch);
    // cell classes: sample a 3x3 grid of source pixels inside each cell
    const C = classes[i], cellCls = new Uint8Array(cols * rows);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const cnt = [0, 0, 0, 0, 0];
      for (let sy = 0; sy < 3; sy++) for (let sx = 0; sx < 3; sx++) {
        const u = (((x + (sx + 0.5) / 3) * cw - ox) / cover) | 0, w = (((y + (sy + 0.5) / 3) * ch - oy) / cover) | 0;
        if (u >= 0 && w >= 0 && u < C.w && w < C.h) cnt[C.cls[w * C.w + u]]++;
      }
      let best = 0;
      if (cnt[4] > 0) best = 4;
      else for (let k = 1; k < 4; k++) if (cnt[k] >= 3 && cnt[k] > (best ? cnt[best] : 0)) best = k;
      cellCls[y * cols + x] = best;
    }
    const d = g.getImageData(0, 0, cols, rows).data, n = cols * rows, out = new Float32Array(n);
    // Contrast stretch on percentiles (snow is low-contrast grey)
    const lum = new Float32Array(n);
    for (let j = 0; j < n; j++) lum[j] = 0.299 * d[j*4] + 0.587 * d[j*4+1] + 0.114 * d[j*4+2];
    const sorted = Float32Array.from(lum).sort();
    const lo = sorted[(n * 0.004) | 0], mid = sorted[(n * 0.5) | 0], hi = sorted[(n * 0.995) | 0];
    for (let j = 0; j < n; j++) {
      // darkness: 0 = brightest snow, 1 = skier. Snow texture mapped to the low end, skier to the top.
      let v;
      if (lum[j] >= mid) v = 0.28 * (1 - (lum[j] - mid) / Math.max(1, hi - mid));
      else v = 0.28 + 0.72 * Math.pow((mid - lum[j]) / Math.max(1, mid - lo), 0.6);
      out[j] = Math.max(0, Math.min(1, v));
    }
    return { v: out, cls: cellCls };
  }

  function layout() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = stage.clientWidth, h = stage.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    const fs = w < 600 ? 7 : w < 1100 ? 8.5 : 9.5;    // font size in CSS px
    cw = fs * 0.62; ch = fs * 1.15;
    cols = Math.ceil(w / cw); rows = Math.ceil(h / ch);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = `400 ${fs}px "Geist Mono", ui-monospace, monospace`;
    ctx.textBaseline = 'top';
    thresh = new Float32Array(cols * rows);
    for (let j = 0; j < thresh.length; j++) {
      // mix of noise + slight diagonal sweep so the dissolve has direction
      const x = j % cols, y = (j / cols) | 0;
      thresh[j] = 0.75 * Math.random() + 0.25 * ((x / cols + y / rows) / 2);
    }
    frames = imgs.map((_, i) => sampleFrame(i));
  }

  function updateTargets() {
    const r = hero.getBoundingClientRect();
    const scrollable = hero.offsetHeight - window.innerHeight;
    scrollP = Math.max(0, Math.min(1, -r.top / (scrollable * 0.85)));
    target = Math.round(Math.max(0, Math.min(2, (scrollP + mouseP) * 2))); // snap to whole frames
  }

  stage.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    const r = stage.getBoundingClientRect();
    mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; mouse.inside = true;
    mouseP = Math.max(0, Math.min(1, (mouse.x / r.width - 0.1) / 0.8));
    updateTargets();
  });
  stage.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') { mouse.inside = false; mouse.x = mouse.y = -1e4; } });

  // Touch: tapping / swiping shows snowflakes under the finger (frames are driven by scroll only).
  // Touch events keep firing while the page scrolls, unlike pointer events.
  let touchTimer = 0;
  const onTouch = e => {
    const t = e.touches[0]; if (!t) return;
    const r = stage.getBoundingClientRect();
    mouse.x = t.clientX - r.left; mouse.y = t.clientY - r.top; mouse.inside = true;
    clearTimeout(touchTimer);
  };
  stage.addEventListener('touchstart', onTouch, { passive: true });
  stage.addEventListener('touchmove', onTouch, { passive: true });
  stage.addEventListener('touchend', () => {
    clearTimeout(touchTimer);
    touchTimer = setTimeout(() => { mouse.inside = false; }, 700);   // flakes linger briefly, then fade
  });
  window.addEventListener('scroll', updateTargets, { passive: true });
  window.addEventListener('resize', () => { layout(); updateTargets(); });

  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let t0 = performance.now(), hoverR = 0;

  // Only render while the hero is on screen.
  let visible = true;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(stage);

  function draw(now) {
    if (!visible) { t0 = now; requestAnimationFrame(draw); return; }
    const dt = Math.min(64, now - t0); t0 = now;
    p += (target - p) * (reduce ? 1 : 1 - Math.pow(0.0008, dt / 1000));
    hoverR += ((mouse.inside ? 1 : 0) - hoverR) * 0.12;
    const k = Math.min(1, Math.floor(p)), f = p - k;       // transition from frame k → k+1
    const FA = frames[k], FB = frames[Math.min(2, k + 1)], A = FA.v, B = FB.v;
    const W = stage.clientWidth, H = stage.clientHeight;
    ctx.clearRect(0, 0, W, H);
    const R = Math.min(W, H) * (W < H ? 0.2 : 0.12), R2 = R * R, tsec = now / 1000;
    const band = 0.045;
    // quiet zone behind the hero text
    const tr = textEl.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    const qx0 = tr.left - sr.left - 40, qx1 = tr.right - sr.left + 60, qy0 = tr.top - sr.top - 40, qy1 = tr.bottom - sr.top + 30;

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const j = y * cols + x, th = thresh[j];
        const useB = f > th, v = useB ? B[j] : A[j];
        let glitch = Math.abs(f - th) < band && f > 0.002 && f < 0.998 && (Math.max(A[j], B[j]) > 0.3 || (j * 2654435761 >>> 0) % 7 === 0);
        const px = x * cw, py = y * ch;

        // mouse influence
        let near = 0;
        if (hoverR > 0.01) {
          const dx = px - mouse.x, dy = py - mouse.y, d2 = dx * dx + dy * dy;
          if (d2 < R2) near = (1 - Math.sqrt(d2) / R) * hoverR;
        }

        let chr, color, alpha;
        if (glitch) {
          chr = GLITCH[(Math.random() * GLITCH.length) | 0];
          color = ACCENTS[(j * 7 + k) % ACCENTS.length]; alpha = 0.9;
        } else {
          const cl = (useB ? FB : FA).cls[j], skier = cl > 0 || v > SKIER_V;
          // hover on snow: a few cells turn into slowly falling snowflakes
          if (!skier && near > 0) {
            const fy = y - Math.floor(tsec * 2.2 + (x % 5) * 0.37);   // drift down over time
            const h = ((x * 73856093) ^ (fy * 19349663)) >>> 0;
            if ((h % 1000) / 1000 < near * 0.32) {
              chr = FLAKES[h % FLAKES.length]; color = FLAKE_COL[(h >> 4) % FLAKE_COL.length];
              alpha = 0.45 + 0.45 * near;
              ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.fillText(chr, px, py);
              continue;
            }
          }
          if (cl) {
            const cs = CLS_CHARS[cl]; chr = cs[(x * 7 + y * 13) % cs.length];
            ctx.globalAlpha = 1; ctx.fillStyle = PAL[cl]; ctx.fillText(chr, px, py);
            continue;
          }
          const idx = Math.round(v * (RAMP.length - 1));
          if (idx === 0) continue;
          chr = RAMP[idx];
          { color = '#1E1E1C'; alpha = (0.18 + 0.82 * Math.pow(v, 1.4)) * (1 - 0.35 * near); }
        }
        if (px > qx0 && px < qx1 && py > qy0 && py < qy1) {
          const ex = Math.min(px - qx0, qx1 - px, py - qy0, qy1 - py);
          alpha *= Math.max(0.08, 1 - Math.min(1, ex / 50));
        }
        ctx.globalAlpha = alpha; ctx.fillStyle = color;
        ctx.fillText(chr, px, py);
      }
    }
    ctx.globalAlpha = 1;
    progEl.textContent = `0${Math.min(3, Math.round(p) + 1)} / 03`;
    requestAnimationFrame(draw);
  }

  Promise.all([Promise.all(SRC.map(load)), document.fonts.ready]).then(([loaded]) => {
    imgs = loaded; focus = imgs.map(findSkier); classes = imgs.map((im, i) => classify(im, focus[i]));
    layout(); updateTargets(); requestAnimationFrame(draw);
  });
})();
