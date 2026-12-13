'use strict';

const { Chess } = typeof module === 'object' ? require('./vendor/chess.min.js') : ChessJS;

class ChessGame {
  constructor(moves = []) {
    this.board = new Chess();
    this.moves = [];
    this.result = null;
    // Replay legal moves so undo, castling rights and repetition survive a reload.
    for (const move of moves) {
      if (typeof move !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)) {
        throw new Error('棋谱格式错误');
      }
      this.play(move.slice(0, 2), move.slice(2, 4), move[4]);
    }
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
    return move;
  }

  undo() {
    const move = this.board.undo();
    if (move) {
      this.moves.pop();
      this.result = null;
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
