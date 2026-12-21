// The screen of the web sample: drawing, tapping, sounds and moving between levels.
// The drawing follows FireflyTrails/GameView.swift.

const COLOUR = ['#ffcc4d', '#73e6bf', '#8cbfff', '#ff8c99', '#cca6ff'];
const PRAISE = ['Great job!', 'Awesome!', 'Brilliant!', 'Fantastic!', 'You nailed it!', 'Stellar!', 'Wonderful!', 'Superb!', 'Amazing!', 'Nice one!'];
const FLIGHT = 0.9;
const NIGHT = '#0d1221';

const $ = id => document.getElementById(id);
const canvas = $('board');
const ctx = canvas.getContext('2d');
const now = () => performance.now() / 1000;

// Progress is kept in this browser only. Private windows may refuse to store it.
const saved = {
  get(key, fallback) { try { return localStorage.getItem('arrowblaze.' + key) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem('arrowblaze.' + key, value); } catch {} },
};

let index = Math.min(Math.max(parseInt(saved.get('item', '0'), 10) || 0, 0), LEVELS.length);
let muted = saved.get('muted', '0') === '1';
let item, board, step, note, hint, bump, leaving, flights, lit, claimed, turned, total, streak, advancing;
let view = { side: 40, x: 0, y: 0 };

// ---- Sounds, made from sine waves like the app's ----

let audio;
function tone(pitch, delay, length, decay, level) {
  const rate = audio.sampleRate, buffer = audio.createBuffer(1, Math.ceil(length * rate), rate), data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    const t = i / rate;
    data[i] = (Math.sin(2 * Math.PI * pitch * t) + 0.3 * Math.sin(4 * Math.PI * pitch * t)) * Math.exp(-t * decay) * level;
  }
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(audio.destination);
  source.start(audio.currentTime + delay);
}
function play(kind, run = 0) {
  if (muted) return;
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    const steps = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
    if (kind === 'escape') tone(392 * 2 ** (steps[Math.min(run, steps.length - 1)] / 12), 0, 0.35, 12, 0.25);
    else if (kind === 'bump') tone(110, 0, 0.25, 18, 0.5);
    else [523, 659, 784, 1047].forEach((p, i) => tone(p, i * 0.11, 1.2, 3.5, 0.16));
  } catch {}
}

// ---- Levels ----

function load() {
  clearTimeout(advancing);
  if (index >= LEVELS.length) { $('end').hidden = false; return; }
  $('end').hidden = true;
  item = LEVELS[index];
  board = new Board(item.board);
  step = 0;
  note = hint = bump = null;
  leaving = [];
  flights = [];
  lit = new Map();
  claimed = [];
  turned = new Map();
  total = board.trails.length;
  streak = 0;
  $('praise').className = '';
  $('praise').textContent = '';
  refresh();
}

const lesson = () => (item.lesson && step < item.lesson.steps.length ? item.lesson.steps[step] : null);

function next() {
  index += 1;
  saved.set('item', String(index));
  load();
}

/** Puts the words and buttons in step with the board. */
function refresh() {
  const guide = lesson();
  $('title').textContent = item.number ? `Level ${item.number} of 50` : 'Tutorial';
  $('turns').hidden = board.hand.size === 0;
  $('turns').textContent = `⟳ ${board.turnsLeft}`;
  $('turns').title = `${board.turnsLeft} turns left`;
  $('sound').textContent = muted ? 'Sound off' : 'Sound on';
  $('skip').hidden = !guide;
  $('hint').disabled = board.isCleared || !!guide;
  $('undo').disabled = !board.canUndo || board.isCleared || !!guide;
  $('redo').disabled = !board.canRedo || board.isCleared || !!guide;
  $('restart').disabled = !!guide;
  $('safety').hidden = board.isCleared;
  $('safety').disabled = !board.canUndo || !!guide;
  $('next').hidden = !board.isCleared;
  $('next').textContent = index === LEVELS.length - 1 ? 'Finish' : item.number ? 'Next level' : 'Play the level';
  canvas.setAttribute('aria-label', `Puzzle board, ${board.trails.length} trails left`);

  let advice;
  const rainbow = board.gold !== null && board.trails.some(t => t.id === board.gold);
  if (board.isCleared) advice = item.number ? `You lit the ${item.picture.name}!` : 'Nicely done. Now try a level.';
  else if (guide) advice = guide.caption;
  else if (rainbow && !note && !board.isStuck) advice = 'Rainbow trail! Free it and the whole board clears.';
  else if (board.isStuck) advice = 'Stuck! Go back to safety and try a different order.';
  else if (note) advice = note;
  else if (item.hard) advice = 'A hard one. Think before you tap!';
  else advice = 'Free every firefly to reveal the hidden picture.';
  if ($('advice').textContent !== advice) $('advice').textContent = advice;
}

// ---- Playing ----

function tap(cell) {
  if (board.isCleared) return;
  const guide = lesson();
  if (guide) {
    // A tutorial step accepts only the move it asks for.
    const move = guide.move;
    if (move.turn) { if (cell[0] !== move.turn[0] || cell[1] !== move.turn[1]) return; }
    else if (board.hand.has(board.at(cell)) || board.trailAt(cell)?.id !== move.trail) return;
  }
  const inside = cell[0] >= 0 && cell[0] < board.width && cell[1] >= 0 && cell[1] < board.height;
  if (!inside) return;
  if (board.hand.has(board.at(cell))) {
    if (board.turnsLeft === 0) { note = 'No turns left. Undo a turn to use it somewhere else.'; refresh(); }
    else apply(board.turn(cell));
    return;
  }
  const trail = board.trailAt(cell);
  if (trail) apply(board.tap(trail.id));
}

function apply(result) {
  const t = now();
  leaving = leaving.filter(l => t - l.start < 1);
  if (result.kind === 'escaped') {
    const gone = result.trail;
    leaving.push({ trail: gone, route: result.route, start: t });
    for (const n of result.route.lanterns) turned.set(n, t + 0.25);
    play('escape', streak++);
    hint = bump = note = null;
    send(gone.cells[gone.cells.length - 1]);
    // The rainbow trail takes all the others with it, one after another.
    if (gone.id === board.gold) {
      board.swept.forEach((other, i) => {
        leaving.push({ trail: other, route: { cells: [], heading: other.heading }, start: t + 0.15 + i * 0.03 });
        send(other.cells[other.cells.length - 1]);
      });
    }
    advance();
    if (board.isCleared) cleared();
    else if (board.isStuck) play('bump');
  } else if (result.kind === 'turned') {
    turned.set(board.at(result.cell), t);
    play('escape', 0);
    hint = bump = note = null;
    advance();
  } else if (result.kind === 'blocked') {
    bump = { id: result.trail.id, route: result.route, start: t };
    hint = note = null;
    play('bump');
    streak = 0;
  }
  refresh();
}

function advance() {
  if (!lesson()) return;
  step += 1;
  if (!lesson()) note = item.lesson.done;
}

function cleared() {
  // Small boards have fewer fireflies than their picture has stars; light the rest.
  item.picture.stars.forEach((_, i) => { if (!lit.has(i)) lit.set(i, now() + FLIGHT); });
  play('win');
  $('praise').textContent = PRAISE[(index * 7) % PRAISE.length];
  $('praise').className = '';
  void $('praise').offsetWidth; // Restarts the animation.
  $('praise').className = 'show';
  advancing = setTimeout(next, 3000);
}

/** Sends a firefly to the nearest star nobody has claimed. */
function send(from) {
  const x = (from[0] + 0.5) / board.width, y = (from[1] + 0.5) / board.height;
  let best = -1, distance = Infinity;
  item.picture.stars.forEach(([sx, sy], i) => {
    const d = Math.hypot(sx - x, sy - y);
    if (!lit.has(i) && d < distance) { best = i; distance = d; }
  });
  if (best < 0) return;
  flights = flights.filter(f => now() - f.start < FLIGHT);
  lit.set(best, now() + FLIGHT);
  claimed.push(best);
  flights.push({ from, star: best, start: now() });
}

/** Puts out the stars and redraws after moves are taken back. */
function rewound(before) {
  for (const [n, slash] of board.lanterns) if (before.get(n) !== slash) turned.set(n, now());
  while (claimed.length > total - board.trails.length) lit.delete(claimed.pop());
  leaving = [];
  flights = [];
  bump = hint = note = null;
  streak = 0;
}

$('undo').onclick = () => {
  const before = new Map(board.lanterns);
  if (board.undo()) { rewound(before); refresh(); }
};
$('redo').onclick = () => { if (board.redoMove) apply(board.redo()); };
$('restart').onclick = () => load();
$('safety').onclick = () => {
  const before = new Map(board.lanterns);
  const steps = board.backToSafety();
  if (steps === 0) {
    bump = null;
    note = "You're still on track. This can be finished.";
  } else {
    rewound(before);
    note = `Went back ${steps} ${steps === 1 ? 'move' : 'moves'}. Try another order.`;
    play('escape', 0);
  }
  refresh();
};
$('hint').onclick = () => {
  bump = null;
  const move = board.solution()?.[0];
  hint = move ?? null;
  note = !move ? 'No way to finish from here. Go back to safety.' : move.turn ? 'Turn the glowing lantern first.' : null;
  refresh();
};
$('skip').onclick = () => {
  step = item.lesson.steps.length;
  // A warm-up board is skipped altogether; level 1 is both tutorial and level, so it stays.
  if (!item.number) next(); else refresh();
};
$('next').onclick = next;
$('again').onclick = () => { index = 0; saved.set('item', '0'); load(); };
$('sound').onclick = () => { muted = !muted; saved.set('muted', muted ? '1' : '0'); refresh(); };

canvas.addEventListener('pointerdown', event => {
  if (index >= LEVELS.length) return;
  const box = canvas.getBoundingClientRect();
  tap([Math.floor((event.clientX - box.left - view.x) / view.side), Math.floor((event.clientY - box.top - view.y) / view.side)]);
});

// ---- Drawing ----

const centre = c => [(c[0] + 0.5) * view.side, (c[1] + 0.5) * view.side];
/** Two squares that are not neighbours: the firefly went through a portal between them. */
const jump = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) !== 1;

/** The point `distance` squares from a trail's tail, following its route past the head. */
function point(cells, heading, distance) {
  const last = cells.length - 1;
  if (distance >= last) {
    const beyond = distance - last;
    return centre([cells[last][0] + heading[0] * beyond, cells[last][1] + heading[1] * beyond]);
  }
  const i = Math.max(Math.floor(distance), 0), t = distance - i, a = cells[i], b = cells[i + 1];
  if (jump(a, b)) return centre(t < 0.5 ? a : b);
  return centre([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
}

function dot(x, y, r, fill) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}
function line(points, colour, width, dash = []) {
  ctx.beginPath();
  points.forEach(([x, y, move], i) => (i === 0 || move ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.stroke();
  ctx.setLineDash([]);
}
function shape(points, fill) {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}
const rgba = (hex, a) => `rgba(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',')},${a})`;

/** Circle, square, triangle, diamond or cross: one for each trail colour. */
function mark(kind, x, y, r, fill) {
  if (kind === 0) return dot(x, y, r, fill);
  ctx.fillStyle = fill;
  if (kind === 1) ctx.fillRect(x - r * 0.85, y - r * 0.85, r * 1.7, r * 1.7);
  else if (kind === 2) shape([[x, y - r], [x + r, y + r * 0.8], [x - r, y + r * 0.8]], fill);
  else if (kind === 3) shape([[x, y - r * 1.15], [x + r * 1.15, y], [x, y + r * 1.15], [x - r * 1.15, y]], fill);
  else {
    ctx.fillRect(x - r, y - r * 0.35, r * 2, r * 0.7);
    ctx.fillRect(x - r * 0.35, y - r, r * 0.7, r * 2);
  }
}

/** Draws a trail slid `offset` squares along its own route. */
function drawTrail(trail, route, offset, colour, glow, rainbow) {
  const side = view.side;
  offset = Math.max(offset, 0);
  const cells = route ? trail.cells.concat(route.cells) : trail.cells;
  const heading = route ? route.heading : trail.heading;
  const at = d => point(cells, heading, d);
  const end = offset + trail.cells.length - 1;

  // The body is a line through each corner, broken where it jumps through a portal.
  const stops = [offset];
  for (let corner = Math.floor(offset) + 1; corner < end; corner++) stops.push(corner);
  stops.push(end);
  const path = [at(offset)];
  for (let i = 1; i < stops.length; i++) {
    const segment = Math.floor(stops[i - 1]);
    const through = segment < cells.length - 1 && jump(cells[segment], cells[segment + 1]);
    path.push([...at(stops[i]), through]);
  }
  const head = at(end), tail = at(offset);

  let paint = colour;
  if (rainbow !== undefined) {
    paint = ctx.createLinearGradient(tail[0], tail[1], head[0] + 1, head[1] + 1);
    for (let i = 0; i <= 6; i++) paint.addColorStop(i / 6, `hsl(${((i / 6 + rainbow * 0.6) % 1) * 360},100%,57%)`);
    const beat = (Math.sin(rainbow * 4) + 1) / 2;
    line(path, `rgba(255,230,128,${0.2 + 0.25 * beat})`, side * (0.7 + 0.15 * beat));
    line(path, '#fff', side * 0.36);
  } else {
    line(path, rgba(colour, glow), side * 0.55);
  }
  line(path, paint, side * (rainbow === undefined ? 0.2 : 0.26));

  // The arrow follows the path round any bend, and keeps its heading through a portal.
  let segment = Math.ceil(end) - 1;
  let [dx, dy] = heading;
  if (segment < cells.length - 1) {
    segment = Math.max(segment, 0);
    while (segment > 0 && jump(cells[segment], cells[segment + 1])) segment--;
    dx = cells[segment + 1][0] - cells[segment][0];
    dy = cells[segment + 1][1] - cells[segment][1];
  }
  const [hx, hy] = head;
  const arrow = [[hx + dx * side * 0.42, hy + dy * side * 0.42],
    [hx - dx * side * 0.08 - dy * side * 0.3, hy - dy * side * 0.08 + dx * side * 0.3],
    [hx - dx * side * 0.08 + dy * side * 0.3, hy - dy * side * 0.08 - dx * side * 0.3]];
  if (rainbow !== undefined) line([...arrow, arrow[0]], '#fff', side * 0.1);
  shape(arrow, paint);
}

function drawSky(t) {
  const { stars, lines } = item.picture;
  const width = board.width * view.side, height = board.height * view.side, span = Math.min(width, height) * 0.92;
  const at = i => [(width - span) / 2 + stars[i][0] * span, (height - span) / 2 + stars[i][1] * span];
  const on = i => lit.has(i) && lit.get(i) <= t;
  for (const [a, b] of lines) {
    if (on(a) && on(b)) line([at(a), at(b)], `rgba(255,255,255,${board.isCleared ? 0.85 : 0.4})`, board.isCleared ? 3 : 1.5);
  }
  stars.forEach((_, i) => {
    if (!on(i)) return;
    const [x, y] = at(i), flare = Math.max(1 - (t - lit.get(i)) * 2, 0) * 12;
    dot(x, y, 9 + flare + Math.sin(t * 3 + i) * 1.5, 'rgba(255,230,128,.25)');
    dot(x, y, 4, '#fff');
  });
  return at;
}

function tile(x, y, size, radius) {
  ctx.beginPath();
  ctx.roundRect(x - size / 2, y - size / 2, size, size, radius);
}

function drawLanterns(t) {
  const side = view.side;
  for (const [n, slash] of board.lanterns) {
    const [x, y] = centre(board.cell(n));
    const swing = turned.has(n) ? Math.min(Math.max((t - turned.get(n)) / 0.3, 0), 1) : 1;
    const angle = (slash ? -1 : 1) * Math.PI / 4 + (1 - swing) * Math.PI / 2;
    const byHand = board.hand.has(n);
    const tint = byHand ? '#e0ebff' : '#ffb840';
    const hinted = hint?.turn && board.at(hint.turn) === n;
    const pulse = byHand ? (hinted ? 0.9 : 0.65) + 0.3 * Math.sin(t * (hinted ? 7 : 3)) : 0.7;
    tile(x, y, side * 0.88, side * 0.2);
    ctx.fillStyle = rgba(tint, byHand ? (hinted ? 0.3 : 0.14) : 0.18);
    ctx.fill();
    ctx.strokeStyle = rgba(tint, Math.min(pulse, 1));
    ctx.lineWidth = byHand ? 3 : 1.5;
    ctx.stroke();
    const dx = Math.cos(angle) * side * 0.4, dy = Math.sin(angle) * side * 0.4;
    line([[x - dx, y - dy], [x + dx, y + dy]], byHand ? '#fff' : '#ffedb3', side * 0.14);
    if (byHand) {
      // A knob in the middle and a circular arrow in the corner: "turn me".
      dot(x, y, side * 0.12, NIGHT);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      const bx = x + side * 0.24, by = y - side * 0.24;
      ctx.beginPath();
      ctx.arc(bx, by, side * 0.1, -40 * Math.PI / 180, 230 * Math.PI / 180);
      ctx.lineWidth = 2.2;
      ctx.stroke();
      const tipX = bx + Math.cos(230 * Math.PI / 180) * side * 0.1, tipY = by + Math.sin(230 * Math.PI / 180) * side * 0.1;
      line([[tipX - side * 0.07, tipY - side * 0.01], [tipX, tipY], [tipX + side * 0.02, tipY - side * 0.08]], '#fff', 2.2);
    }
  }
}

function drawPortals(t) {
  const side = view.side, tints = ['#59d9ff', '#ff73d9', '#99ff66', '#ff994d'];
  const pair = new Map();
  for (const n of [...board.portals.keys()].sort((a, b) => a - b)) {
    if (pair.has(n)) continue;
    const index = pair.size / 2;
    pair.set(n, index);
    pair.set(board.at(board.portals.get(n)), index);
  }
  for (const [n, i] of pair) {
    const [x, y] = centre(board.cell(n)), tint = tints[i % tints.length];
    dot(x, y, side * 0.42, rgba(tint, 0.14));
    [0.36, 0.24, 0.12].forEach((radius, ring) => {
      ctx.beginPath();
      ctx.arc(x, y, side * radius, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(tint, 0.95 - ring * 0.2);
      ctx.lineWidth = side * 0.06;
      ctx.setLineDash([side * 0.2, side * 0.12]);
      ctx.lineDashOffset = t * (ring % 2 === 0 ? 14 : -14);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
    });
  }
}

/** Colour gates show their mark, doors an arrow, blinking gates are barred or open. */
function drawGates() {
  const side = view.side;
  for (const [n, gate] of board.gates) {
    const [x, y] = centre(board.cell(n));
    const box = (fill, stroke, width, dash = []) => {
      tile(x, y, side * 0.88, side * 0.1);
      ctx.fillStyle = fill;
      ctx.fill();
      if (!stroke) return;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.setLineDash(dash);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    if (gate.kind === 'colour') {
      const tint = COLOUR[gate.value % 5];
      box(rgba(tint, 0.3), tint, 3.5);
      mark(gate.value, x, y, side * 0.2, tint);
      // The corner shows which colour comes next.
      const cx = x + side * 0.32, cy = y - side * 0.32;
      dot(cx, cy, side * 0.15, NIGHT);
      mark(gate.other, cx, cy, side * 0.09, COLOUR[gate.other % 5]);
    } else if (gate.kind === 'door') {
      const [dx, dy] = WAYS[gate.value];
      box('rgba(255,255,255,.1)');
      for (const edge of [-1, 1]) {
        const across = edge * side * 0.4;
        line([[x - dy * across - dx * side * 0.42, y + dx * across - dy * side * 0.42],
          [x - dy * across + dx * side * 0.42, y + dx * across + dy * side * 0.42]], 'rgba(255,255,255,.75)', 3);
      }
      for (const shift of [-0.14, 0.12]) {
        const tx = x + dx * side * (shift + 0.12), ty = y + dy * side * (shift + 0.12);
        line([[tx - dx * side * 0.18 - dy * side * 0.2, ty - dy * side * 0.18 + dx * side * 0.2], [tx, ty],
          [tx - dx * side * 0.18 + dy * side * 0.2, ty - dy * side * 0.18 - dx * side * 0.2]], '#fff299', side * 0.09);
      }
    } else {
      const open = gate.value === 1, ink = open ? '#99ffb3' : '#ff8066';
      box(rgba(ink, open ? 0.08 : 0.3), ink, 2.5, open ? [6, 6] : []);
      for (const bar of open ? [-0.32, 0.32] : [-0.24, 0, 0.24]) {
        line([[x + side * bar, y - side * 0.28], [x + side * bar, y + side * 0.28]], ink, side * 0.09);
      }
    }
  }
}

function draw() {
  requestAnimationFrame(draw);
  if (!board) return;
  const t = now(), ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const side = Math.min(width / board.width, height / board.height, 56);
  view = { side, x: (width - side * board.width) / 2, y: (height - side * board.height) / 2 };
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.translate(view.x, view.y);
  ctx.lineCap = ctx.lineJoin = 'round';

  for (let y = 0; y < board.height; y++) for (let x = 0; x < board.width; x++) dot(...centre([x, y]), 1.5, 'rgba(255,255,255,.18)');
  const starAt = drawSky(t);
  drawLanterns(t);
  drawPortals(t);
  drawGates();

  const guide = lesson();
  const bumpAge = bump ? t - bump.start : 1;
  const hinted = hint && !hint.turn ? hint.trail : null;
  const coloured = [...board.gates.values()].some(g => g.kind === 'colour');
  for (const trail of board.trails) {
    let colour = COLOUR[trail.id % 5], offset = 0, glow = 0.22, route = null;
    if (bump && bumpAge < 0.4) {
      if (trail.id === bump.id) {
        // Lunge up to whatever is in the way, then spring back.
        route = bump.route;
        offset = Math.sin(bumpAge / 0.4 * Math.PI) * (Math.min(route.cells.length, 12) + 0.35);
        colour = '#ff453a';
      } else if (trail.id === bump.route.blocker?.id) {
        glow = 0.8;
      }
    }
    if (trail.id === hinted) { glow = 0.45 + 0.35 * Math.sin(t * 7); colour = '#ffffff'; }
    // During a tutorial step only the trails it is about stand out.
    ctx.globalAlpha = guide && trail.id !== guide.preview && trail.id !== guide.move.trail ? 0.25 : 1;
    const shining = trail.id === board.gold && colour !== '#ff453a' && trail.id !== hinted;
    drawTrail(trail, route, offset, colour, glow, shining ? t : undefined);
    const tail = point(trail.cells, trail.heading, 0);
    if (trail.id === board.gold) {
      const points = Array.from({ length: 10 }, (_, i) => {
        const angle = i * Math.PI / 5 - Math.PI / 2, reach = side * 0.3 * (i % 2 === 0 ? 1 : 0.45);
        return [tail[0] + Math.cos(angle) * reach, tail[1] + Math.sin(angle) * reach];
      });
      shape(points, '#fff');
      line([...points, points[0]], '#ffbf33', 2);
    } else if (coloured && offset === 0) {
      // With colour gates about, colour is not the only clue.
      mark(trail.id % 5, tail[0], tail[1], side * 0.15, NIGHT);
    }
    ctx.globalAlpha = 1;
  }

  // After a wrong tap, or for a hint, show where the firefly would go.
  let shown = null;
  const find = id => board.trails.find(tr => tr.id === id);
  if (bump && bumpAge < 1.2 && find(bump.id)) shown = [find(bump.id), bump.route];
  else if (guide?.preview !== undefined && find(guide.preview)) shown = [find(guide.preview), board.route(find(guide.preview))];
  else if (hinted !== null && find(hinted)) shown = [find(hinted), board.route(find(hinted))];
  if (shown) {
    const [trail, route] = shown;
    const cells = [trail.cells[trail.cells.length - 1], ...route.cells];
    const path = cells.map((cell, i) => [...centre(cell), i > 0 && jump(cells[i - 1], cell)]);
    if (!route.blocker) path.push(point(cells, route.heading, cells.length));
    line(path, route.blocker ? '#ff453a' : '#fff', 2.5, [2, 7]);
  }

  for (const gone of leaving) {
    const age = Math.max(t - gone.start, 0);
    if (age >= 1) continue;
    drawTrail(gone.trail, gone.route, age * 8 + age * age * 45, COLOUR[gone.trail.id % 5], 0.5,
      gone.trail.id === board.gold ? t : undefined);
  }

  for (const flight of flights) {
    const progress = (t - flight.start) / FLIGHT;
    if (progress < 0 || progress >= 1) continue;
    const from = centre(flight.from), to = starAt(flight.star);
    // A curved path, with a short tail behind the firefly.
    for (let k = 0; k < 6; k++) {
      const u = Math.max(progress - k * 0.035, 0), e = u * u * (3 - 2 * u);
      const swerve = Math.sin(e * Math.PI) * (flight.star % 2 === 0 ? 50 : -50);
      dot(from[0] + (to[0] - from[0]) * e + swerve, from[1] + (to[1] - from[1]) * e, 6 - k * 0.8, `rgba(255,242,140,${1 - k * 0.16})`);
    }
  }

  // A pulsing ring and a finger on the one thing to tap.
  if (guide) {
    const trail = guide.move.turn ? null : find(guide.move.trail);
    const cell = guide.move.turn ?? trail?.cells[Math.floor((trail.cells.length - 1) / 2)];
    if (cell) {
      const [x, y] = centre(cell), beat = (Math.sin(t * 5) + 1) / 2;
      ctx.beginPath();
      ctx.arc(x, y, side * (0.45 + 0.15 * beat), 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255,255,255,${0.9 - 0.4 * beat})`;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.font = `${side * 0.75}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#fff';
      ctx.fillText('👆', x + side * 0.05 * beat, y + side * 0.05 * beat);
    }
  }
}

load();
requestAnimationFrame(draw);
