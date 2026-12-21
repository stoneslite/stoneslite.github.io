// The game rules and solver, a port of FireflyTrails/Board.swift. Tools/web-check.js compares the two.
// A move is {trail: id} or {turn: [x, y]}.

const WAYS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // Right, down, left, up.
const COLOURS = 5;

class Board {
  constructor(data) {
    if (!data) return;
    this.width = data.width;
    this.height = data.height;
    this.turnsLeft = data.turns;
    this.gold = data.gold === undefined ? null : data.gold;
    this.trails = data.trails.map(t => ({ id: t.id, cells: t.cells, heading: t.heading }));
    // Squares are numbered row by row, so sorting by number is sorting by (y, x).
    const at = (x, y) => y * data.width + x;
    this.lanterns = new Map(data.lanterns.map(([x, y, slash]) => [at(x, y), !!slash]));
    this.hand = new Set(data.lanterns.filter(l => l[3]).map(([x, y]) => at(x, y)));
    this.portals = new Map(data.portals.map(([x, y, a, b]) => [at(x, y), [a, b]]));
    this.gates = new Map(data.gates.map(([x, y, kind, value, other]) => [at(x, y), { kind, value, other }]));
    this.history = [];
    this.future = [];
    this.swept = [];
  }

  at(c) { return c[1] * this.width + c[0]; }
  cell(n) { return [n % this.width, Math.floor(n / this.width)]; }
  get isCleared() { return this.trails.length === 0; }
  get isStuck() { return !this.isCleared && this.freeTrail() === null && (this.hand.size === 0 || this.turnsLeft === 0); }
  get canUndo() { return this.history.length > 0; }
  get canRedo() { return this.future.length > 0; }
  get redoMove() { return this.canRedo ? this.future[this.future.length - 1] : null; }
  get blinks() { return [...this.gates.values()].some(g => g.kind === 'blink'); }

  // A copy that can be moved on its own. Trails, lantern maps and gates are never changed in place
  // by a move on the copy that the original can see.
  clone() {
    const copy = Object.assign(new Board(), this);
    copy.trails = this.trails.slice();
    copy.lanterns = new Map(this.lanterns);
    copy.gates = new Map([...this.gates].map(([k, g]) => [k, { ...g }]));
    copy.history = this.history.slice();
    copy.future = this.future.slice();
    return copy;
  }

  snapshot() {
    return {
      trails: this.trails.slice(), lanterns: new Map(this.lanterns),
      gates: new Map([...this.gates].map(([k, g]) => [k, { ...g }])), turnsLeft: this.turnsLeft,
    };
  }

  restore(s) {
    this.trails = s.trails.slice();
    this.lanterns = new Map(s.lanterns);
    this.gates = new Map([...s.gates].map(([k, g]) => [k, { ...g }]));
    this.turnsLeft = s.turnsLeft;
  }

  occupancy() {
    const grid = new Array(this.width * this.height).fill(-1);
    for (const trail of this.trails) for (const c of trail.cells) grid[this.at(c)] = trail.id;
    return grid;
  }

  // The way a firefly would fly from a trail's head.
  route(trail, grid = this.occupancy()) {
    const route = { cells: [], lanterns: [], portals: [], gates: [], heading: trail.heading, blocker: null };
    const head = trail.cells[trail.cells.length - 1];
    let x = head[0] + route.heading[0], y = head[1] + route.heading[1], gap = 0;
    while (x >= 0 && x < this.width && y >= 0 && y < this.height) {
      const n = y * this.width + x;
      // Its own body moves out of the way as it flies.
      if (grid[n] >= 0 && grid[n] !== trail.id) { route.blocker = { id: grid[n], gap }; return route; }
      const gate = this.gates.get(n);
      if (gate) {
        // The rainbow trail is every colour, so any colour gate lets it by.
        const anyColour = gate.kind === 'colour' && trail.id === this.gold;
        if (!anyColour && !admits(gate, trail.id, route.heading)) { route.blocker = { id: -1, gap }; return route; }
        route.gates.push({ cell: n, heading: route.heading });
      }
      route.cells.push([x, y]);
      if (this.lanterns.has(n)) {
        route.heading = bend(route.heading, this.lanterns.get(n));
        route.lanterns.push(n);
      }
      const twin = this.portals.get(n);
      if (twin) {
        route.portals.push(n);
        route.cells.push(twin);
        [x, y] = twin;
      }
      x += route.heading[0];
      y += route.heading[1];
      gap += 1;
      // Going round and round between lanterns counts as blocked.
      if (gap > this.width * this.height) { route.blocker = { id: trail.id, gap: 0 }; return route; }
    }
    return route;
  }

  trailAt(cell) {
    return this.trails.find(t => t.cells.some(c => c[0] === cell[0] && c[1] === cell[1])) || null;
  }

  freeTrail() {
    const grid = this.occupancy();
    const found = this.trails.find(t => !this.route(t, grid).blocker);
    return found ? found.id : null;
  }

  // Takes a trail off and changes whatever its firefly used.
  remove(index, route) {
    const [gone] = this.trails.splice(index, 1);
    if (gone.id === this.gold) this.trails = [];
    for (const n of route.lanterns) if (!this.hand.has(n)) this.lanterns.set(n, !this.lanterns.get(n));
    for (const passage of route.gates) passed(this.gates.get(passage.cell));
    this.blink();
  }

  // Every move opens or shuts the blinking gates.
  blink() {
    for (const gate of this.gates.values()) if (gate.kind === 'blink' && gate.value >= 0) gate.value = 1 - gate.value;
  }

  tap(id) {
    const index = this.trails.findIndex(t => t.id === id);
    if (index < 0) return { kind: 'ignored' };
    const trail = this.trails[index];
    const route = this.route(trail);
    if (route.blocker) return { kind: 'blocked', trail, route };
    this.history.push(this.snapshot());
    this.future = [];
    this.swept = trail.id === this.gold ? this.trails.filter(t => t.id !== trail.id) : [];
    this.remove(index, route);
    return { kind: 'escaped', trail, route };
  }

  // Turns a hand lantern. It costs one turn, and Undo takes it back.
  turn(cell) {
    const n = this.at(cell);
    if (!this.hand.has(n) || this.turnsLeft <= 0) return { kind: 'ignored' };
    this.history.push(this.snapshot());
    this.future = [];
    this.lanterns.set(n, !this.lanterns.get(n));
    this.turnsLeft -= 1;
    this.blink();
    return { kind: 'turned', cell };
  }

  play(move) { return move.turn ? this.turn(move.turn) : this.tap(move.trail); }

  redo() {
    const move = this.redoMove;
    if (!move) return { kind: 'ignored' };
    const rest = this.future.slice(0, -1);
    const result = this.play(move);
    this.future = rest;
    return result;
  }

  undo() {
    const last = this.history.pop();
    if (!last) return false;
    // If the rainbow trail left, that was the move, whatever else went with it.
    const missing = last.trails.filter(old => !this.trails.some(t => t.id === old.id));
    const gone = missing.find(t => t.id === this.gold) || missing[0];
    if (gone) {
      this.future.push({ trail: gone.id });
    } else {
      const n = [...this.hand].find(k => last.lanterns.get(k) !== this.lanterns.get(k));
      if (n !== undefined) this.future.push({ turn: this.cell(n) });
    }
    this.restore(last);
    return true;
  }

  // Undoes moves until the board can be finished again. Returns how many were undone.
  backToSafety() {
    if (!this.history.length || this.solution() !== null) return 0;
    let safe = 0, dead = this.history.length;
    while (dead - safe > 1) {
      const middle = (safe + dead) >> 1;
      const then = this.clone();
      then.restore(this.history[middle]);
      if (then.solution() !== null) safe = middle; else dead = middle;
    }
    const steps = this.history.length - safe;
    this.future = [];
    this.restore(this.history[safe]);
    this.history.length = safe;
    return steps;
  }

  // Moves that clear the board from here, turns included, or null if there are none.
  solution(limit = 40000) {
    const blinking = this.blinks;
    const dead = new Set();
    let budget = limit;
    const bare = board => {
      const copy = board.clone();
      copy.history = [];
      copy.future = [];
      return copy;
    };
    const search = (start, moves, lastTurn) => {
      const board = bare(start);
      moves = moves.slice();
      // A trail whose way out uses no lantern can always go first: it only makes room.
      let grid = board.occupancy();
      let index = 0;
      while (index < board.trails.length) {
        const trail = board.trails[index];
        const route = board.route(trail, grid);
        if (!blinking && !route.blocker && !route.lanterns.length && !route.gates.length) {
          moves.push({ trail: trail.id });
          board.remove(index, route);
          grid = board.occupancy();
          index = 0;
          lastTurn = null;
        } else {
          index += 1;
        }
      }
      if (board.isCleared) return moves;

      const key = [board.trails.map(t => t.id), [...board.lanterns.values()].map(Number),
        [...board.gates.values()].map(g => g.value + '.' + g.other), board.turnsLeft, lastTurn].join('|');
      budget -= 1;
      if (budget < 0 || dead.has(key)) return null;

      const touched = new Set();
      for (let i = 0; i < board.trails.length; i++) {
        const trail = board.trails[i];
        const route = board.route(trail, grid);
        for (const n of route.lanterns) touched.add(n);
        if (route.blocker) continue;
        const next = bare(board);
        next.remove(i, route);
        const found = search(next, [...moves, { trail: trail.id }], null);
        if (found) return found;
      }
      // Turning a lantern that no route touches changes nothing, and turning one back at once is a waste.
      if (board.turnsLeft > 0) {
        for (const n of [...board.hand].sort((a, b) => a - b)) {
          if (!(blinking || touched.has(n)) || n === lastTurn) continue;
          const next = bare(board);
          next.turn(board.cell(n));
          const found = search(next, [...moves, { turn: board.cell(n) }], n);
          if (found) return found;
        }
      }
      dead.add(key);
      return null;
    };
    return search(this, [], null);
  }
}

function admits(gate, id, heading) {
  if (gate.value < 0) return true;
  if (gate.kind === 'colour') return id % COLOURS === gate.value;
  if (gate.kind === 'door') return heading[0] === WAYS[gate.value][0] && heading[1] === WAYS[gate.value][1];
  return gate.value === 1;
}

// What happens once a firefly has gone through. Blinking gates change on every move instead.
function passed(gate) {
  if (gate.kind === 'colour') [gate.value, gate.other] = [gate.other, gate.value];
  else if (gate.kind === 'door') gate.value = (gate.value + 1) % 4;
}

// Turns a direction off a lantern. `slash` leans like "/", otherwise like "\".
function bend([x, y], slash) { return slash ? [0 - y, 0 - x] : [y, x]; }

if (typeof module !== 'undefined') module.exports = { Board, WAYS, COLOURS };
