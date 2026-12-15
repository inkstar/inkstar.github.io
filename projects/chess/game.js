'use strict';

const { Chess } = typeof module === 'object' ? require('./vendor/chess.min.js') : ChessJS;

class ChessGame {
  constructor(moves = [], { players, decision, finishedAt } = {}) {
    this.board = new Chess();
    this.moves = [];
    this.result = null;
    this.decision = null;
    this.finishedAt = null;
    this.players = { w: '', b: '' };
    for (const color of ['w', 'b']) this.rename(color, players?.[color]);
    // Replay legal moves so undo, castling rights and repetition survive a reload.
    for (const move of moves) {
      if (typeof move !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)) {
        throw new Error('棋谱格式错误');
      }
      this.play(move.slice(0, 2), move.slice(2, 4), move[4]);
    }
    if (decision && !this.finish(decision.type, decision.color)) throw new Error('无效的终局');
    if (this.result && Number.isSafeInteger(finishedAt) && finishedAt > 0 && finishedAt < 8640000000000000) {
      this.finishedAt = finishedAt;
    }
  }

  rename(color, value) {
    if (this.result || !['w', 'b'].includes(color) || typeof value !== 'string') return false;
    const clean = value.normalize('NFC').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim();
    this.players[color] = Array.from(clean).slice(0, 12).join('');
    return true;
  }

  finish(type, color) {
    if (this.result) return false;
    if (type === 'draw') {
      this.decision = { type };
      this.result = { reason: '双方同意和棋' };
    } else if (type === 'resign' && ['w', 'b'].includes(color)) {
      this.decision = { type, color };
      this.result = { winner: color === 'w' ? 'b' : 'w', reason: color === 'w' ? '白方投降' : '黑方投降' };
    } else return false;
    this.finishedAt = Date.now();
    return true;
  }

  snapshot() {
    return { moves: this.save(), players: { ...this.players }, decision: this.decision, finishedAt: this.finishedAt };
  }

  save() {
    return this.moves.map(({ from, to, promotion }) => from + to + (promotion || ''));
  }

  legalMoves(square) {
    return this.result ? [] : this.board.moves({ square, verbose: true });
  }

  play(from, to, promotion) {
    if (this.result) throw new Error('棋局已结束');
    const move = this.board.move({ from, to, promotion });
    this.moves.push(move);
    this.result = this.outcome();
    if (this.result) this.finishedAt = Date.now();
    return move;
  }

  undo() {
    const move = this.board.undo();
    if (move) {
      this.moves.pop();
      this.result = null;
      this.decision = null;
      this.finishedAt = null;
    }
    return move;
  }

  outcome() {
    const board = this.board;
    if (board.isCheckmate()) {
      return { winner: board.turn() === 'w' ? 'b' : 'w', reason: '将死' };
    }
    if (board.isStalemate()) return { reason: '逼和' };
    if (board.isInsufficientMaterial()) return { reason: '子力不足' };
    if (board.isThreefoldRepetition()) return { reason: '三次重复局面' };
    if (board.isDrawByFiftyMoves()) return { reason: '五十回合规则' };
    return null;
  }
}

if (typeof module === 'object') module.exports = ChessGame;
