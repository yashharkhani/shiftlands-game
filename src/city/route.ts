// The GPS: the quickest way by road between two points, over the street grid (layout.ts). Nodes are the junctions where
// a N-S line meets an E-W one; an edge is the stretch of a line between two neighbouring junctions where that road
// exists and is dry. The cost is time: length over a cruising speed by class (highways quickest), plus a little for
// every turn, more for turning back the way the vehicle faces. A* with a straight-line bound; nothing is stored, every
// answer comes from the layout's own functions, so it works anywhere.
import { G, WATER, newAxis, Cell, type City, type Roads } from './layout';

/** cruising speed by class for the cost (m/s): streets, avenues, highways */
const SPEED = [11, 16, 25];
const TURN = 4, BACK = 10;

export function createRouter(L: City) {
  const { SX, SZ } = L.salts;
  const AX = newAxis(), RS: Roads = { x: newAxis(), z: newAxis(), cx: 0, cz: 0, ex: 0, ez: 0, cell: Cell.NORMAL };
  /** the next line crossing a road along z (ns) or x, past `a` going `dir` */
  function nextLine(a: number, dir: number, ns: boolean) {
    const A = L.axis(a + dir * 0.05, ns ? SZ : SX, AX);
    const k = dir > 0 ? Math.floor(A.u / A.sp) + 1 : Math.ceil(A.u / A.sp) - 1;
    return A.i * G + k * A.sp;
  }
  const clsOfLine = (v: number, ns: boolean) => L.clsOf(L.axis(v + 1e-3, ns ? SX : SZ, AX), ns ? L.PHX : L.PHZ);
  /** does the road along z (ns, at x = line) or x exist and stay dry at `along` */
  const roadAt = (ns: boolean, line: number, along: number) => (ns ? L.roads(line + 0.01, along, RS).ex : L.roads(along, line + 0.01, RS).ez) > 0 && L.height(ns ? line : along, ns ? along : line) > WATER + 0.3;
  const key = (x: number, z: number) => Math.round(x * 4) * 1048576 + Math.round(z * 4);

  /** the road a point is on (or nearest to): which line, which way, where along it */
  function onRoad(x: number, z: number) {
    const h = L.nearestRoad(x, z), ns = Math.abs(Math.sin(h.yaw)) < 0.5;
    const line = L.axis((ns ? h.x : h.z) + 0.01, ns ? SX : SZ, AX).line;
    return { ns, line, a: ns ? h.z : h.x, dist: h.dist, cls: clsOfLine(line, ns) };
  }

  interface Node { x: number; z: number; g: number; f: number; from: Node | null; dir: number; ns: boolean; open: boolean }
  /** The way from (x0, z0) (facing yaw) to (x1, z1): a polyline x, z, x, z ... along the roads' centre lines, from the
   *  start to the target, or null when there is no way by road within reach (water between, too far). */
  function route(x0: number, z0: number, yaw: number, x1: number, z1: number, maxNodes = 12000): number[] | null {
    const s = onRoad(x0, z0), t = onRoad(x1, z1);
    if (s.dist > 120 || t.dist > 400) return null;
    const pt = (ns: boolean, line: number, a: number) => (ns ? [line, a] : [a, line]);
    const sp = pt(s.ns, s.line, s.a), tp = pt(t.ns, t.line, t.a);
    // the same stretch of the same road: straight there
    if (s.ns === t.ns && Math.abs(s.line - t.line) < 0.5) {
      const lo = Math.min(s.a, t.a), hi = Math.max(s.a, t.a); let ok = true;
      for (let a = lo; a < hi && ok; a += 40) ok = roadAt(s.ns, s.line, a);
      if (ok && hi - lo < 300) return [x0, z0, sp[0], sp[1], tp[0], tp[1], x1, z1];
    }
    const fwd = s.ns ? Math.cos(yaw) : Math.sin(yaw); // + when the vehicle faces + along its road
    const nodes = new Map<number, Node>(), open: Node[] = [];
    const hBound = (x: number, z: number) => Math.hypot(x - tp[0], z - tp[1]) / SPEED[2];
    const push = (x: number, z: number, g: number, from: Node | null, dir: number, ns: boolean) => {
      const k = key(x, z); let n = nodes.get(k);
      if (n && n.g <= g) return;
      if (!n) { n = { x, z, g, f: 0, from, dir, ns, open: true }; nodes.set(k, n); } else { n.g = g; n.from = from; n.dir = dir; n.ns = ns; n.open = true; }
      n.f = g + hBound(x, z); open.push(n);
    };
    // from the start: to the junctions either side along its road (back the way it faces costs more)
    for (const d of [1, -1]) {
      const j = nextLine(s.a, d, s.ns);
      if (!roadAt(s.ns, s.line, (s.a + j) / 2)) continue;
      const [jx, jz] = pt(s.ns, s.line, j);
      push(jx, jz, Math.abs(j - s.a) / SPEED[s.cls] + (d * fwd < -0.3 ? BACK : 0), null, d, s.ns);
    }
    // the target's two junctions, with what is left from each to the target
    const goals = new Map<number, number>();
    for (const d of [1, -1]) {
      const j = nextLine(t.a, d, t.ns);
      if (!roadAt(t.ns, t.line, (t.a + j) / 2)) continue;
      const [jx, jz] = pt(t.ns, t.line, j); goals.set(key(jx, jz), Math.abs(j - t.a) / SPEED[t.cls]);
    }
    if (!goals.size || !open.length) return null;
    let best: Node | null = null, bestCost = Infinity, n = 0;
    while (open.length && n++ < maxNodes) {
      let bi = 0; for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
      const c = open[bi]; open[bi] = open[open.length - 1]; open.pop();
      if (!c.open) continue; c.open = false;
      if (c.f >= bestCost) break;
      const left = goals.get(key(c.x, c.z));
      if (left !== undefined && c.g + left < bestCost) { bestCost = c.g + left; best = c; }
      // on along either line through this junction, either way
      for (const ns of [true, false]) {
        const line = ns ? c.x : c.z, a = ns ? c.z : c.x, cls = clsOfLine(line, ns);
        for (const d of [1, -1]) {
          if (c.from && ns === c.ns && d === -c.dir) continue; // not straight back
          const j = nextLine(a, d, ns);
          if (!roadAt(ns, line, (a + j) / 2)) continue;
          const [jx, jz] = pt(ns, line, j);
          push(jx, jz, c.g + Math.abs(j - a) / SPEED[cls] + (c.from && ns !== c.ns ? TURN : 0), c, d, ns);
        }
      }
    }
    if (!best) return null;
    const path: number[] = [];
    for (let q: Node | null = best; q; q = q.from) path.unshift(q.x, q.z);
    return [x0, z0, sp[0], sp[1], ...path, tp[0], tp[1], x1, z1];
  }
  return { route };
}
