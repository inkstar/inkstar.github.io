(function (root) {
  'use strict';
  const PI = Math.PI;
  const mod = x => ((x % PI) + PI) % PI;
  function solve(p, a, b, theta) {
    const dx = Math.cos(theta), dy = Math.sin(theta);
    const u = p.x / a, v = p.y / b, U = dx / a, V = dy / b;
    const A = U * U - V * V, B = 2 * (u * U - v * V), C = u * u - v * v - 1;
    const epsA = 1e-12 * (U * U + V * V);
    const epsB = 1e-12 * Math.max(1, Math.abs(u * U), Math.abs(v * V));
    // This equivalent expression avoids cancellation in B² − 4AC.
    let D = 4 * ((v * v + 1) * U * U - 2 * u * v * U * V + (u * u - 1) * V * V);
    const epsD = 1e-12 * Math.max(1, B * B, Math.abs(4 * A * C));
    let kind, roots = [];
    if (Math.abs(A) <= epsA) {
      if (Math.abs(B) <= epsB) kind = 'asymptote';
      else { kind = 'parallel'; roots = [-C / B]; }
    } else if (D < -epsD) kind = 'disjoint';
    else if (Math.abs(D) <= epsD) { kind = 'tangent'; roots = [-B / (2 * A)]; D = 0; }
    else {
      kind = 'secant';
      const q = -.5 * (B + (B >= 0 ? 1 : -1) * Math.sqrt(D));
      roots = q === 0 ? [(-B - Math.sqrt(D)) / (2 * A), (-B + Math.sqrt(D)) / (2 * A)] : [q / A, C / q];
      roots.sort((x, y) => x - y);
    }
    return { A, B, C, D, kind, count: roots.length, dx, dy, points: roots.map(t => ({ x: p.x + t * dx, y: p.y + t * dy, t })) };
  }
  function category(p, a, b) {
    const u = p.x / a, v = p.y / b, s = u * u - v * v;
    if (Math.hypot(u, v) < 1e-9) return 'center';
    if (Math.abs(s) < 1e-9) return 'asymptote';
    if (Math.abs(s - 1) < 1e-9) return 'curve';
    return s > 1 ? 'branch' : 'between';
  }
  function critical(p, a, b) {
    const u = p.x / a, v = p.y / b;
    const xx = (v * v + 1) / (a * a), yy = (u * u - 1) / (b * b);
    const alpha = (xx + yy) / 2, beta = (xx - yy) / 2, gamma = -u * v / (a * b);
    const R = Math.hypot(beta, gamma), tangents = [];
    if (R > 0 && Math.abs(alpha / R) <= 1 + 1e-12) {
      const phi = Math.atan2(gamma, beta), delta = Math.acos(Math.max(-1, Math.min(1, -alpha / R)));
      for (const theta of [mod((phi + delta) / 2), mod((phi - delta) / 2)]) {
        if (solve(p, a, b, theta).kind === 'tangent' && !tangents.some(t => Math.abs(Math.sin(t - theta)) < 1e-7)) tangents.push(theta);
      }
    }
    return { tangents: tangents.sort((x, y) => x - y), parallels: [Math.atan2(b, a), PI - Math.atan2(b, a)] };
  }
  const api = { solve, category, critical, mod };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HyperbolaMath = api;
})(typeof window !== 'undefined' ? window : globalThis);
