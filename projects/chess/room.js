'use strict';

const roomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),
  n => n.toString(16).padStart(2, '0')).join('');
const validToken = value => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);

// Session credentials never go into the invitation. A disconnected guest keeps
// their seat, even while the creator is reloading the page.
class ChessRoom {
  constructor(id, hostColor, notify) {
    this.id = id;
    this.notify = notify;
    this.key = 'inkstar.room.' + id;
    this.status = 'connecting';
    this.attempts = 0;
    let saved;
    try { saved = JSON.parse(sessionStorage.getItem(this.key)); } catch {}
    this.creator = Boolean(hostColor || saved?.creator);
    this.seat = saved?.seat || (this.creator ? null : roomToken());
    this.match = new ChessRoom.Match(saved?.match || { host: hostColor || 'w' });
    this.persist();
  }

  get color() {
    return this.creator ? this.match.host : (this.match.host === 'w' ? 'b' : 'w');
  }

  get ready() {
    return this.status === 'playing' && !this.pending;
  }

  persist() {
    try {
      sessionStorage.setItem(this.key, JSON.stringify({
        creator: this.creator, seat: this.seat, match: this.match.snapshot(),
      }));
    } catch {}
  }

  setStatus(status, event) {
    this.status = status;
    this.pending = false;
    this.notify(event);
  }

  connect() {
    this.stop();
    if (!window.Peer || !window.RTCPeerConnection) return this.setStatus('unsupported');
    const resuming = (this.seat && this.creator) || this.attempts;
    this.setStatus(resuming ? 'reconnecting' : 'connecting');
    let peer;
    try {
      peer = new Peer('inkstar-' + (this.creator ? this.id : roomToken()), { secure: true });
    } catch {
      return this.setStatus('unsupported');
    }
    this.peer = peer;
    this.timer = setTimeout(() => this.retry(), 16000);
    peer.on('open', () => {
      if (this.peer !== peer) return;
      if (this.creator) {
        clearTimeout(this.timer);
        this.attempts = 0;
        this.setStatus(this.seat ? 'reconnecting' : 'waiting');
      } else {
        const conn = peer.connect('inkstar-' + this.id, { reliable: true, serialization: 'json' });
        this.watch(conn);
      }
    });
    peer.on('connection', conn => {
      if (this.peer !== peer || !this.creator || conn.serialization !== 'json') return conn.close();
      this.watch(conn);
    });
    const lost = () => {
      if (this.peer === peer && !this.connection?.open) this.retry();
    };
    peer.on('error', error => {
      // Failure to negotiate one incoming connection must not evict a player.
      if (this.creator && peer.open && !peer.disconnected && error.type !== 'network') return;
      lost();
    });
    peer.on('disconnected', lost);
    peer.on('close', lost);
  }

  watch(conn) {
    const peer = this.peer;
    const timeout = setTimeout(() => {
      if (conn !== this.connection) conn.close();
    }, 15000);
    const lost = () => {
      clearTimeout(timeout);
      if (this.peer !== peer || (this.creator && this.connection !== conn)) return;
      this.connection = null;
      clearInterval(this.heartbeat);
      if (this.creator && peer.open && !peer.disconnected) this.setStatus('reconnecting');
      else this.retry();
    };
    conn.on('close', lost);
    conn.on('error', lost);
    conn.on('open', () => {
      if (!this.creator && this.peer === peer) conn.send({ type: 'join', seat: this.seat });
    });
    conn.on('data', message => {
      if (this.peer !== peer || !message || typeof message !== 'object') return;
      if (conn !== this.connection) {
        if (this.creator) {
          if (message.type !== 'join' || !validToken(message.seat)) return;
          if (this.seat && this.seat !== message.seat) {
            conn.send({ type: 'full' });
            setTimeout(() => conn.close(), 800);
            return;
          }
          // Claim synchronously before sending any position or awaiting another event.
          this.seat = message.seat;
          this.persist();
        } else if (message.type === 'full') {
          this.stop();
          return this.setStatus('full');
        } else if (message.type !== 'state') return;

        clearTimeout(timeout);
        clearTimeout(this.timer);
        this.attempts = 0;
        const previous = this.connection;
        this.connection = conn;
        previous?.close();
        this.keepAlive(conn);
        if (this.creator) {
          this.sync();
          this.setStatus('playing');
          return;
        }
      }
      this.lastSeen = Date.now();
      if (message.type === 'ping') return;
      if (message.type === 'leave') {
        this.stop();
        this.setStatus('ended');
      } else if (this.creator && message.type === 'action') {
        this.commit(message.action, this.color === 'w' ? 'b' : 'w');
      } else if (!this.creator && message.type === 'state') {
        try {
          const next = new ChessRoom.Match(message.match);
          if (next.version < this.match.version) return;
          this.match = next;
          this.persist();
        } catch {
          this.stop();
          this.setStatus('failed');
          return;
        }
        if (message.event === 'rename' && this.status === 'playing') this.notify('rename');
        else this.setStatus('playing', message.event);
      }
    });
  }

  keepAlive(conn) {
    clearInterval(this.heartbeat);
    this.lastSeen = Date.now();
    this.heartbeat = setInterval(() => {
      if (!conn.open || Date.now() - this.lastSeen > 35000) this.retry();
      else conn.send({ type: 'ping' });
    }, 6000);
  }

  act(action) {
    if (!this.ready || !this.connection?.open) return;
    action.version = this.match.version;
    if (this.creator) this.commit(action, this.color);
    else {
      if (action.type !== 'rename') this.pending = true;
      this.connection.send({ type: 'action', action });
      if (this.pending) this.notify();
    }
  }

  commit(action, color) {
    const before = this.match.offer;
    const moves = this.match.game.moves;
    const previousMove = moves[moves.length - 1];
    if (!this.match.apply(color, action)) return this.sync();
    const event = action.type === 'accept' ? before.type : action.type;
    this.persist();
    this.sync(event);
    this.notify(event, previousMove);
  }

  sync(event) {
    this.connection.send({ type: 'state', match: this.match.snapshot(), event });
  }

  retry() {
    this.stop();
    if (++this.attempts > 8) return this.setStatus('failed');
    this.setStatus('reconnecting');
    this.timer = setTimeout(() => this.connect(), Math.min(4000, 500 * this.attempts) + Math.random() * 450);
  }

  stop() {
    clearInterval(this.heartbeat);
    clearTimeout(this.timer);
    const peer = this.peer;
    this.peer = null;
    this.connection = null;
    peer?.destroy();
  }

  leave() {
    if (this.connection?.open) this.connection.send({ type: 'leave' });
    try { sessionStorage.removeItem(this.key); } catch {}
    this.stop();
  }
}
ChessRoom.Match = typeof module === 'object' ? require('./match.js') : OnlineMatch;
if (typeof module === 'object') module.exports = ChessRoom;
