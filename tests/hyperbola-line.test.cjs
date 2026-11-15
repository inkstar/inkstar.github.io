const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../projects/hyperbola-line/math.js');
const PI = Math.PI;
function onCurve(r, a, b) {
  for (const p of r.points) {
    const lhs = p.x * p.x / (a * a), rhs = p.y * p.y / (b * b) + 1;
    assert.ok(Math.abs(lhs - rhs) <= 1e-8 * Math.max(1, lhs, rhs), `not on curve: ${JSON.stringify(p)}`);
  }
}
test('vertical lines include zero, vertex tangency, and two intersections', () => {
  for (const [x, kind, count] of [[0, 'disjoint', 0], [2, 'tangent', 1], [3, 'secant', 2]]) {
    const r = M.solve({ x, y: .7 }, 2, 1.5, PI / 2);
    assert.equal(r.kind, kind); assert.equal(r.count, count); onCurve(r, 2, 1.5);
  }
});
test('asymptote direction: coincidence gives zero, parallel displacement gives one', () => {
  const theta = Math.atan2(1.5, 2);
  assert.equal(M.solve({ x: 0, y: 0 }, 2, 1.5, theta).kind, 'asymptote');
  assert.equal(M.solve({ x: 2, y: 1.5 }, 2, 1.5, theta).count, 0);
  const r = M.solve({ x: 2, y: 0 }, 2, 1.5, theta);
  assert.equal(r.kind, 'parallel'); assert.equal(r.count, 1); onCurve(r, 2, 1.5);
});
test('all five position classes, tangent counts, possible intersection counts', () => {
  for (const [p, category, counts, tangents] of [
    [{ x: 0, y: 0 }, 'center', [0, 2], 0],
    [{ x: 2, y: 1.5 }, 'asymptote', [0, 1, 2], 1],
    [{ x: 2, y: 0 }, 'curve', [1, 2], 1],
    [{ x: 3.2, y: 0 }, 'branch', [1, 2], 0],
    [{ x: 0, y: 1.35 }, 'between', [0, 1, 2], 2],
    [{ x: 1, y: 0 }, 'between', [0, 1, 2], 2]
  ]) {
    assert.equal(M.category(p, 2, 1.5), category);
    const c = M.critical(p, 2, 1.5); assert.equal(c.tangents.length, tangents);
    const got = new Set();
    for (const theta of [...Array.from({ length: 360 }, (_, i) => i * PI / 360), ...c.tangents, ...c.parallels]) {
      const r = M.solve(p, 2, 1.5, theta); got.add(r.count); onCurve(r, 2, 1.5);
    }
    assert.deepEqual([...got].sort(), counts);
    for (const theta of c.tangents) assert.equal(M.solve(p, 2, 1.5, theta).kind, 'tangent');
  }
});
test('near an asymptote a remote finite intersection must still be counted', () => {
  const r = M.solve({ x: 0, y: 1 }, 2, 1.5, Math.atan2(1.5, 2) + 1e-6);
  assert.equal(r.count, 2); assert.ok(r.points.some(p => Math.abs(p.x) > 1e5)); onCurve(r, 2, 1.5);
});
test('nonvertex curve points and scaled hyperbolas retain the proper classification', () => {
  for (const [a, b] of [[.5, 5], [5, .5], [3.7, 2.4]]) for (const sign of [-1, 1]) {
    const p = { x: sign * a * Math.cosh(.7), y: b * Math.sinh(.7) };
    assert.equal(M.category(p, a, b), 'curve');
    const c = M.critical(p, a, b); assert.equal(c.tangents.length, 1);
    const r = M.solve(p, a, b, c.tangents[0]); assert.equal(r.count, 1); onCurve(r, a, b);
    assert.ok(Math.hypot(r.points[0].x - p.x, r.points[0].y - p.y) < 1e-6);
  }
});
