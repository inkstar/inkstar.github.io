'use strict';

// Only the room creator orders actions. A version covers both the position and
// any outstanding offer, so an answer can never undo a later move.
class OnlineMatch {
  constructor({ host, moves = [], version = 0, offer = null }) {
    if (!['w', 'b'].includes(host) || !Array.isArray(moves) ||
        !Number.isSafeInteger(version) || version < 0 ||
        (offer && (!['undo', 'restart', 'swap'].includes(offer.type) ||
                   !['w', 'b'].includes(offer.by)))) throw new Error('无效对局');
    this.host = host;
    this.version = version;
    this.offer = offer;
    this.game = new OnlineMatch.Game(moves);
  }

  snapshot() {
    return { host: this.host, version: this.version, moves: this.game.save(), offer: this.offer };
  }

  apply(color, action) {
    if (!['w', 'b'].includes(color) || !action || action.version !== this.version) return false;
    const { type, from, to, promotion } = action;
    if (this.offer) {
      if (color === this.offer.by ? type !== 'cancel' : !['accept', 'decline'].includes(type)) return false;
      if (type === 'accept') {
        if (this.offer.type === 'undo') this.game.undo();
        else if (this.offer.type === 'restart') this.game = new OnlineMatch.Game();
        else this.host = this.host === 'w' ? 'b' : 'w';
      }
      this.offer = null;
    } else if (type === 'move') {
      if (this.game.board.turn() !== color || typeof from !== 'string' || !/^[a-h][1-8]$/.test(from)) return false;
      const legal = this.game.legalMoves(from).some(m => m.to === to && m.promotion === promotion);
      if (!legal) return false;
      this.game.play(from, to, promotion);
    } else if (type === 'undo' || type === 'restart' || type === 'swap') {
      if (type === 'undo' && !this.game.moves.length) return false;
      if (type === 'swap' && this.game.moves.length) return false;
      this.offer = { by: color, type };
    } else return false;
    this.version++;
    return true;
  }
}
OnlineMatch.Game = typeof module === 'object' ? require('./game.js') : ChessGame;
if (typeof module === 'object') module.exports = OnlineMatch;
