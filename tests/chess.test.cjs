const { test } = require('node:test');
const assert = require('node:assert/strict');
const ChessGame = require('../projects/chess/game.js');

test('white starts, only legal moves are accepted and undo stops at the initial position', () => {
  const game = new ChessGame();
  const start = game.board.fen();
  assert.equal(game.undo(), null);
  assert.deepEqual(game.legalMoves('e7'), []);
  assert.deepEqual(game.legalMoves('e2').map(m => m.to).sort(), ['e3', 'e4']);
  assert.throws(() => game.play('e2', 'e5'));
  game.play('e2', 'e4');
  assert.equal(game.board.turn(), 'b');
  assert.throws(() => game.play('d2', 'd4'));
  assert.equal(game.undo().san, 'e4');
  assert.equal(game.board.fen(), start);
  assert.deepEqual(game.save(), []);
});

test('undo restores a capture, survives a reload, and permits a new continuation', () => {
  const game = new ChessGame(['e2e4', 'd7d5', 'e4d5']);
  const restored = new ChessGame(game.save());
  assert.equal(restored.board.fen(), game.board.fen());
  assert.equal(restored.undo().captured, 'p');
  assert.deepEqual(restored.board.get('d5'), { color: 'b', type: 'p' });
  assert.deepEqual(restored.board.get('e4'), { color: 'w', type: 'p' });
  restored.undo();
  restored.play('c7', 'c5');
  assert.deepEqual(restored.save(), ['e2e4', 'c7c5']);
  assert.throws(() => new ChessGame(['e2e4', 'e2e3']));
  assert.throws(() => new ChessGame(['--']));
});

test('undoing castling restores both pieces and castling rights', () => {
  const game = new ChessGame(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5']);
  const before = game.board.fen();
  assert.equal(game.play('e1', 'g1').san, 'O-O');
  assert.equal(game.board.get('f1').type, 'r');
  game.undo();
  assert.equal(game.board.fen(), before);
  assert.ok(game.legalMoves('e1').some(m => m.to === 'g1'));
});

test('undoing en passant restores the pawn on its original file and the capture right', () => {
  const game = new ChessGame(['e2e4', 'a7a6', 'e4e5', 'd7d5']);
  const before = game.board.fen();
  assert.equal(game.play('e5', 'd6').captured, 'p');
  assert.equal(game.board.get('d5'), undefined);
  game.undo();
  assert.equal(game.board.fen(), before);
  assert.ok(game.legalMoves('e5').some(m => m.to === 'd6'));
});

test('promotion supports all four choices, reloading and undoing the promoted capture', () => {
  const opening = ['a2a4', 'h7h5', 'a4a5', 'h5h4', 'a5a6', 'h4h3', 'a6b7', 'h3g2'];
  const game = new ChessGame(opening);
  const before = game.board.fen();
  assert.throws(() => game.play('b7', 'a8'));
  for (const type of ['q', 'r', 'b', 'n']) {
    game.play('b7', 'a8', type);
    assert.equal(new ChessGame(game.save()).board.get('a8').type, type);
    game.undo();
    assert.equal(game.board.fen(), before);
  }
});

test('checkmate locks play until undo and illegal replies to check are excluded', () => {
  const game = new ChessGame(['f2f3', 'e7e5', 'g2g4', 'd8h4']);
  assert.deepEqual(game.result, { winner: 'b', reason: '将死' });
  assert.deepEqual(game.legalMoves('e2'), []);
  assert.throws(() => game.play('e2', 'e4'));
  game.undo();
  assert.equal(game.result, null);
  game.undo();
  game.play('a2', 'a3');
  game.play('d8', 'h4');
  assert.equal(game.board.isCheck(), true);
  assert.deepEqual(game.legalMoves('e2'), []);
  assert.equal(game.play('g2', 'g3').san, 'g3');
});

test('threefold repetition is tracked across saves and can be undone', () => {
  const cycle = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
  const game = new ChessGame([...cycle, ...cycle]);
  assert.deepEqual(game.result, { reason: '三次重复局面' });
  const restored = new ChessGame(game.save());
  restored.undo();
  assert.equal(restored.result, null);
  restored.play('f6', 'g8');
  assert.deepEqual(restored.result, game.result);
});

test('stalemate, insufficient material and the fifty-move rule end the game', () => {
  const game = new ChessGame();
  for (const [fen, reason] of [
    ['7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', '逼和'],
    ['7k/8/6K1/8/8/8/8/8 w - - 0 1', '子力不足'],
    ['7k/8/6K1/8/8/8/R7/8 w - - 100 60', '五十回合规则'],
  ]) {
    game.board.load(fen);
    assert.deepEqual(game.outcome(), { reason });
  }
});

test('player names are sanitized, capped at 12 characters, persisted and locked after game end', () => {
  const game = new ChessGame();
  assert.equal(game.rename('w', '  \u202eAlice\n  '), true);
  assert.equal(game.rename('b', '一二三四五六七八九十十一十二'), true);
  assert.equal(game.rename('x', 'Nope'), false);
  assert.equal(game.rename('w', 123), false);
  assert.deepEqual(game.players, { w: 'Alice', b: '一二三四五六七八九十十一' });

  const restored = new ChessGame(game.save(), game.snapshot());
  assert.deepEqual(restored.players, game.players);

  assert.equal(game.finish('resign', 'w'), true);
  assert.equal(game.rename('w', 'Late'), false);
  assert.equal(game.players.w, 'Alice');
});

test('resign and agreed draw end the game, survive reload and clear on undo', () => {
  const resigned = new ChessGame(['e2e4', 'e7e5']);
  assert.equal(resigned.finish('resign', 'w'), true);
  assert.deepEqual(resigned.result, { winner: 'b', reason: '白方投降' });
  assert.deepEqual(resigned.decision, { type: 'resign', color: 'w' });
  assert.ok(Number.isSafeInteger(resigned.finishedAt));
  assert.equal(resigned.finish('draw'), false);
  assert.deepEqual(resigned.legalMoves('g1'), []);

  const restoredResign = new ChessGame(resigned.save(), resigned.snapshot());
  assert.deepEqual(restoredResign.result, resigned.result);
  assert.equal(restoredResign.finishedAt, resigned.finishedAt);
  assert.equal(restoredResign.undo().san, 'e5');
  assert.equal(restoredResign.result, null);
  assert.equal(restoredResign.decision, null);
  assert.equal(restoredResign.finishedAt, null);

  const drawn = new ChessGame(['e2e4']);
  assert.equal(drawn.finish('draw'), true);
  assert.deepEqual(drawn.result, { reason: '双方同意和棋' });
  const restoredDraw = new ChessGame(drawn.save(), drawn.snapshot());
  assert.deepEqual(restoredDraw.result, { reason: '双方同意和棋' });
});
