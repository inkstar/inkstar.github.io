'use strict';

const panel = byId('room-panel');
const onlineButton = byId('online');
const descriptions = {
  connecting: ['正在连接', '正在建立对局，请稍候。', '连接中'],
  waiting: ['等待好友加入', '请保持页面打开，好友扫码或打开链接即可加入。', '查看邀请'],
  playing: ['在线对弈', '对手已连接。在线和棋、悔棋和重新开局需要对方同意。', '在线对弈'],
  reconnecting: ['等待连接', '正在尝试恢复连接，请双方保持本页打开。', '等待连接'],
  full: ['房间已满', '已有一位好友加入，此邀请不能再使用。你可以返回同屏，创建自己的邀请。', '房间已满'],
  unsupported: ['浏览器不支持联机', '请使用新版 Safari 或 Chrome 打开邀请链接。', '无法联机'],
  failed: ['连接失败', '请确认双方网络正常、房主仍在等待，再重新连接。', '连接失败'],
  ended: ['对局已结束', '对方已离开，原邀请不再有效。', '已结束'],
};
const offerText = {
  draw: ['和棋', '同意后本局将以和棋结束，双方都可以导出战报。'],
  undo: ['悔棋', '同意后撤回最后一步棋。'],
  restart: ['重新开局', '同意后清空本局棋谱，双方保持原棋色。'],
  swap: ['交换棋色', '同意后交换黑白双方，白方先走。'],
};
let localSession;
let lastStatus;
let lastColor;
let toastTimer;

function toast(message) {
  clearTimeout(toastTimer);
  byId('toast').textContent = message;
  byId('toast').hidden = false;
  toastTimer = setTimeout(() => { byId('toast').hidden = true; }, 2700);
}

function closePanels() {
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
}

function inviteLink() {
  const local = location.protocol === 'file:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const base = local ? 'https://www.inkstar.org/projects/chess/' : location.origin + location.pathname;
  return base + '#room=' + room.id;
}

function showInvite() {
  const url = inviteLink();
  byId('link').value = url;
  byId('share').hidden = !navigator.share;
  byId('copy').textContent = '复制链接';
  const code = qrcode(0, 'M');
  code.addData(url);
  code.make();
  drawQr(byId('qr'), code, 8);
}

function drawQr(canvas, code, scale) {
  const count = code.getModuleCount();
  canvas.width = canvas.height = (count + 8) * scale;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#102b23';
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) {
      if (code.isDark(i, j)) ctx.fillRect((j + 4) * scale, (i + 4) * scale, scale, scale);
    }
  }
}

function showPanel() {
  const [title, info] = descriptions[room.status];
  const showSide = ['playing', 'waiting'].includes(room.status);
  byId('room-title').textContent = title;
  byId('room-info').textContent = (showSide ? '你执' + names[room.color][0] + '。' : '') + info;
  byId('retry').hidden = !['failed', 'reconnecting'].includes(room.status);
  byId('swap').hidden = !room.ready || game.moves.length > 0 || Boolean(game.result);
  byId('share-panel').hidden = room.status !== 'waiting';
  if (room.status === 'waiting') showInvite();
  byId('leave-room').textContent = room.status === 'playing' ? '结束对局' :
    room.status === 'waiting' ? '取消邀请' : '返回同屏';
  if (!panel.open) panel.showModal();
}

function showOffer(offer) {
  const mine = offer.by === room.color;
  const [name, detail] = offerText[offer.type];
  byId('offer-title').textContent = mine ? '已申请' + name : playerName(offer.by) + '申请' + name;
  byId('offer-info').textContent = mine ? '等待对方确认。' + detail : detail;
  byId('decline').textContent = mine ? '取消申请' : '拒绝';
  byId('accept').hidden = mine;
  byId('offer').showModal();
}

// After a reconnect both sides use the creator's last accepted position.
// In particular the guest never advances the board until a move is accepted.
function onRoomChange(event, previousMove) {
  const { status, color, match } = room;
  if (event === 'rename' && status === 'playing') {
    game = match.game;
    renderPlayer(byId('top-player'), opposite(bottom));
    renderPlayer(byId('bottom-player'), bottom);
    return;
  }
  const changed = status !== lastStatus;
  const previous = previousMove || game.moves[game.moves.length - 1];
  const accepted = !match.offer && !room.pending;
  stopDrag();
  select(null);
  game = match.game;
  if (lastColor !== color) bottom = color;
  lastColor = color;
  lastStatus = status;
  onlineButton.querySelector('span').textContent = descriptions[status][2];
  onlineButton.classList.toggle('connected', status === 'playing');
  const editing = byId('edit-name').open && event === 'move' && !game.result;
  if ((changed || match.offer || event) && !editing) closePanels();
  if (event === 'move') updatePosition(game.moves[game.moves.length - 1]);
  else if (event === 'undo' && accepted && previous && game.board.get(previous.from)) {
    updatePosition(previous, true);
  } else render();

  if (status !== 'playing') {
    if (changed || panel.open) showPanel();
  } else if (match.offer) {
    showOffer(match.offer);
  } else if (game.result && (changed || event === 'resign' || event === 'draw')) {
    showResult();
  } else if (changed) {
    toast('已连接，你执' + names[color][0] + '。' + (game.players[color] ? names[game.board.turn()] + '走棋' : '点铅笔设置昵称'));
  } else if (event === 'decline') toast('申请已被拒绝');
  else if (event === 'cancel') toast('申请已取消');
  else if (event === 'swap') toast('已换色，你执' + names[color][0]);
  else if (event === 'restart') toast('新对局已开始，白方先走');
}

function startRoom(id, color) {
  localSession = { game, bottom };
  lastColor = lastStatus = null;
  room = new ChessRoom(id, color, onRoomChange);
  if (color) {
    room.match.game.rename(color, byId('invite-name').value);
    room.persist();
  }
  window.history.replaceState(null, '', '#room=' + id);
  room.connect();
}

function leaveRoom() {
  room.leave();
  room = null;
  closePanels();
  window.history.replaceState(null, '', location.pathname + location.search);
  onlineButton.querySelector('span').textContent = '邀请好友';
  onlineButton.classList.remove('connected');
  game = localSession.game;
  bottom = localSession.bottom;
  localSession = null;
  updatePosition();
}

onlineButton.onclick = () => room ? showPanel() : byId('invite').showModal();
const colorOptions = document.querySelectorAll('[data-color]');
colorOptions.forEach(button => {
  button.onclick = () => {
    colorOptions.forEach(option => option.setAttribute('aria-pressed', String(option === button)));
  };
});
byId('create-room').onclick = () => {
  const pick = document.querySelector('[data-color][aria-pressed=true]').dataset.color;
  const color = pick === 'random' ? (crypto.getRandomValues(new Uint8Array(1))[0] % 2 ? 'b' : 'w') : pick;
  startRoom(roomToken(), color);
};
byId('link').onclick = () => byId('link').select();
byId('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(byId('link').value);
    byId('copy').textContent = '已复制';
  } catch {
    byId('link').select();
    byId('copy').textContent = document.execCommand('copy') ? '已复制' : '请长按链接复制';
  }
};
byId('share').onclick = async () => {
  try {
    await navigator.share({ title: '国际象棋 · 双人对弈', text: '来和我下一局国际象棋！', url: inviteLink() });
  } catch (error) {
    if (error.name !== 'AbortError') byId('link').select();
  }
};
byId('retry').onclick = () => {
  room.attempts = 0;
  room.connect();
};
byId('swap').onclick = () => room.act({ type: 'swap' });
byId('offer').oncancel = event => event.preventDefault();
byId('accept').onclick = () => room.act({ type: 'accept' });
byId('decline').onclick = () => room.act({ type: room.match.offer.by === room.color ? 'cancel' : 'decline' });
byId('leave-room').onclick = () => {
  if (room.status === 'playing' || (room.status === 'reconnecting' && game.moves.length)) {
    byId('leave-confirm').showModal();
  } else leaveRoom();
};
byId('leave').onclick = leaveRoom;
window.addEventListener('pagehide', () => room?.stop());
window.addEventListener('pageshow', event => {
  if (event.persisted && room && !['full', 'ended'].includes(room.status)) room.connect();
});

const invitation = new URLSearchParams(location.hash.slice(1)).get('room');
if (validToken(invitation)) startRoom(invitation);
