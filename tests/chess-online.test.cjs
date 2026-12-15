const { test } = require('node:test');
const assert = require('node:assert/strict');
const OnlineMatch = require('../projects/chess/match.js');

function play(match, by, type, data = {}) {
  return match.apply(by, { type, version: match.version, ...data });
}

test('a black creator cannot play white, submit an illegal move or replay an old turn', () => {
  const match = new OnlineMatch({ host: 'b' });
  const e4 = { from: 'e2', to: 'e4' };
  assert.equal(play(match, 'b', 'move', e4), false);
  assert.equal(play(match, 'w', 'move', { from: 'e2', to: 'e5' }), false);
  assert.equal(play(match, 'w', 'move', e4), true);
  const stale = { from: 'e7', to: 'e5', version: 0 };
  assert.equal(play(match, 'b', 'move', stale), false);
  assert.equal(play(match, 'b', 'move', { from: 'e7', to: 'e5' }), true);
  assert.deepEqual(match.snapshot().moves, ['e2e4', 'e7e5']);
});

test('offers require the other side, freeze play and support cancellation or rejection', () => {
  const match = new OnlineMatch({ host: 'w' });
  assert.equal(play(match, 'w', 'undo'), false);
  assert.equal(play(match, 'b', 'swap'), true);
  assert.equal(play(match, 'b', 'accept'), false);
  assert.equal(play(match, 'w', 'move', { from: 'e2', to: 'e4' }), false);
  assert.equal(play(match, 'w', 'cancel'), false);
  assert.equal(play(match, 'w', 'accept'), true);
  assert.equal(match.host, 'b');
  play(match, 'w', 'move', { from: 'e2', to: 'e4' });
  assert.equal(play(match, 'b', 'swap'), false);
  play(match, 'w', 'undo');
  assert.equal(play(match, 'b', 'decline'), true);
  play(match, 'b', 'restart');
  assert.equal(play(match, 'b', 'cancel'), true);
  assert.deepEqual(match.snapshot().moves, ['e2e4']);
});

test('an offer and the complete game survive reconnect, including undo after mate', () => {
  const moves = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];
  const match = new OnlineMatch({ host: 'w', moves, version: 4 });
  assert.equal(match.game.result.winner, 'b');
  play(match, 'w', 'undo');
  const rejoined = new OnlineMatch(JSON.parse(JSON.stringify(match.snapshot())));
  assert.equal(play(rejoined, 'b', 'accept'), true);
  assert.deepEqual(rejoined.snapshot().moves, moves.slice(0, -1));
  assert.equal(rejoined.game.result, null);
  play(rejoined, 'b', 'restart');
  assert.equal(play(rejoined, 'w', 'accept'), true);
  assert.deepEqual(rejoined.snapshot().moves, []);
  assert.equal(rejoined.host, 'w');
});

const ChessRoom = require('../projects/chess/room.js');
const { EventEmitter } = require('node:events');

test('only the first guest can play and their seat stays locked across disconnects', t => {
  const room = new ChessRoom('c'.repeat(32), 'b', () => {});
  room.peer = { open: true, destroy() {} };
  t.after(() => room.stop());
  const connect = key => {
    const conn = new EventEmitter();
    conn.open = true;
    conn.messages = [];
    conn.send = message => conn.messages.push(message);
    conn.close = () => { conn.open = false; conn.emit('close'); };
    room.watch(conn);
    conn.emit('data', { type: 'join', seat: key.repeat(32) });
    return conn;
  };
  const first = connect('a');
  const next = connect('b');
  assert.equal(first.messages[0].type, 'state');
  assert.deepEqual(next.messages, [{ type: 'full' }]);
  const move = { type: 'action', action: { version: 0, type: 'move', from: 'e2', to: 'e4' } };
  next.emit('data', move);
  assert.equal(room.match.version, 0);
  first.emit('data', move);
  assert.equal(room.match.version, 1);
  first.close();
  assert.equal(room.status, 'reconnecting');
  const late = connect('d');
  assert.deepEqual(late.messages, [{ type: 'full' }]);
  const same = connect('a');
  assert.deepEqual(same.messages[0].match.moves, ['e2e4']);
  assert.equal(room.connection, same);
  assert.equal(room.status, 'playing');
  next.close();
  late.close();
});

test('online match supports draw offers, resignation and player renaming across swap and restart', () => {
  const match = new OnlineMatch({ host: 'w' });
  assert.equal(match.apply('w', { type: 'rename', name: '白棋手' }), true);
  assert.equal(match.apply('b', { type: 'rename', name: '黑棋手' }), true);
  assert.equal(match.version, 0);

  assert.equal(play(match, 'w', 'swap'), true);
  assert.equal(play(match, 'b', 'accept'), true);
  assert.equal(match.host, 'b');
  assert.deepEqual(match.game.players, { w: '黑棋手', b: '白棋手' });

  assert.equal(play(match, 'w', 'move', { from: 'e2', to: 'e4' }), true);
  assert.equal(play(match, 'b', 'draw'), true);
  assert.equal(play(match, 'b', 'accept'), false);
  assert.equal(play(match, 'w', 'accept'), true);
  assert.deepEqual(match.game.result, { reason: '双方同意和棋' });
  assert.equal(play(match, 'w', 'draw'), false);
  assert.equal(play(match, 'b', 'resign'), false);
  assert.equal(match.apply('w', { type: 'rename', name: '改名失败' }), false);

  assert.equal(play(match, 'w', 'restart'), true);
  assert.equal(play(match, 'b', 'accept'), true);
  assert.equal(match.game.result, null);
  assert.deepEqual(match.game.players, { w: '黑棋手', b: '白棋手' });

  assert.equal(play(match, 'b', 'resign'), true);
  assert.deepEqual(match.game.result, { winner: 'w', reason: '黑方投降' });
  const restored = new OnlineMatch(JSON.parse(JSON.stringify(match.snapshot())));
  assert.deepEqual(restored.game.result, match.game.result);
  assert.deepEqual(restored.game.players, match.game.players);
});

test('room syncs player renames without advancing version', t => {
  const events = [];
  const room = new ChessRoom('d'.repeat(32), 'w', event => events.push(event));
  room.peer = { open: true, destroy() {} };
  t.after(() => room.stop());
  const conn = new EventEmitter();
  conn.open = true;
  conn.messages = [];
  conn.send = message => conn.messages.push(message);
  conn.close = () => { conn.open = false; conn.emit('close'); };
  room.watch(conn);
  conn.emit('data', { type: 'join', seat: 'e'.repeat(32) });

  conn.emit('data', { type: 'action', action: { type: 'rename', name: '好友', version: 0 } });
  assert.equal(room.match.version, 0);
  assert.equal(room.match.game.players.b, '好友');
  assert.equal(conn.messages.at(-1).event, 'rename');
  assert.equal(events.at(-1), 'rename');
  conn.close();
});
