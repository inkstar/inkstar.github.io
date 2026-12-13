'use strict';

const byId = id => document.getElementById(id);
const board = byId('board');
const names = { w: '白方', b: '黑方' };
const pieces = { p: '兵', n: '马', b: '象', r: '车', q: '后', k: '王' };
const opposite = color => color === 'w' ? 'b' : 'w';
const storageKey = 'inkstar.chess.v1';

let game = new ChessGame();
let bottom = 'w';
let sound = true;
let selected = null;
let targets = [];
let drag = null;
let audio;
let room = null;

function canMove() {
  return !game.result && (!room || (room.ready && !room.match.offer && room.color === game.board.turn()));
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (!Array.isArray(saved?.moves)) return;
    game = new ChessGame(saved.moves);
    bottom = saved.bottom === 'b' ? 'b' : 'w';
    sound = saved.sound !== false;
    byId('auto-flip').checked = saved.autoFlip === true;
    byId('hints').checked = saved.hints !== false;
    byId('coordinates').checked = saved.coordinates !== false;
  } catch {
    // Invalid or unavailable storage should never block a local game.
  }
}

function save() {
  if (room) return;
  try {
    localStorage.setItem(storageKey, JSON.stringify({
      moves: game.save(), bottom, sound,
      autoFlip: byId('auto-flip').checked,
      hints: byId('hints').checked,
      coordinates: byId('coordinates').checked,
    }));
  } catch {
    // In private browsing the game may only last for this tab.
  }
}

function playSound(capture = false) {
  if (!sound || !window.AudioContext) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
    const start = audio.currentTime;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(capture ? 480 : 680, start);
    tone.frequency.exponentialRampToValueAtTime(140, start + .068);
    volume.gain.setValueAtTime(.17, start);
    volume.gain.exponentialRampToValueAtTime(.001, start + .09);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + .1);
  } catch {
    // Continue silently when the browser blocks audio.
  }
}

function piece(color, type) {
  return '<svg class="piece ' + color + '" aria-hidden="true"><use href="#piece-' + type + '"/></svg>';
}

function resultLabel() {
  return game.result.winner ? names[game.result.winner] + '获胜' : '和棋';
}

function renderPlayer(element, color) {
  const captured = game.moves.filter(m => m.color === color && m.captured)
    .map(m => piece(opposite(color), m.captured)).join('');
  let badge = '';
  if (game.result) {
    if (color === (game.result.winner || bottom)) {
      badge = '<button class="badge" id="summary">' + resultLabel() + '</button>';
    }
  } else if (color === game.board.turn() && (!room || room.status === 'playing')) {
    badge = game.board.isCheck()
      ? '<span class="badge check">被将军</span>'
      : '<span class="badge">走棋中</span>';
  }
  const player = room ? (room.color === color ? ' · 我' : ' · 对手') : '';
  element.innerHTML = piece(color, 'k') + '<strong>' + names[color] + player + '</strong>' +
    '<span class="captures">' + captured + '</span>' + badge;
}

const squares = Array.from({ length: 64 }, () => {
  const cell = document.createElement('button');
  cell.className = 'square';
  board.append(cell);
  return cell;
});

function renderBoard() {
  const last = game.moves[game.moves.length - 1];
  const checked = game.board.isCheck();
  const hints = byId('hints').checked;
  board.classList.toggle('hide-hints', !hints);
  board.classList.toggle('hide-coords', !byId('coordinates').checked);
  squares.forEach((cell, i) => {
    const index = bottom === 'w' ? i : 63 - i;
    const file = 'abcdefgh'[index % 8];
    const rank = 8 - Math.floor(index / 8);
    const square = file + rank;
    const current = game.board.get(square);
    const target = targets.find(move => move.to === square);
    const own = current?.color === game.board.turn();
    const danger = own && checked && current.type === 'k';
    cell.dataset.square = square;
    cell.className = 'square' + ((i % 8 + Math.floor(i / 8)) % 2 ? ' dark' : '');
    if (own && canMove()) cell.classList.add('playable');
    if (last && (last.from === square || last.to === square)) cell.classList.add('last');
    if (selected === square) cell.classList.add('selected');
    if (danger) cell.classList.add('danger');
    if (target) cell.classList.add('target', target.captured ? 'capture' : 'quiet');
    cell.setAttribute('aria-pressed', String(selected === square));
    cell.setAttribute('aria-label', square + (current ? ' ' + names[current.color] + pieces[current.type] : ' 空格') +
      (danger ? ' 被将军' : '') + (hints && target ? (target.captured ? ' 可吃子' : ' 可走') : ''));
    cell.innerHTML = (i % 8 === 0 ? '<span class="rank">' + rank + '</span>' : '') +
      (i >= 56 ? '<span class="file">' + file + '</span>' : '') +
      (current ? piece(current.color, current.type) : '');
  });
}

function render() {
  renderBoard();
  renderPlayer(byId('top-player'), opposite(bottom));
  renderPlayer(byId('bottom-player'), bottom);
  const blocked = room && (!room.ready || room.match.offer);
  byId('undo').disabled = !game.moves.length || Boolean(blocked);
  byId('restart').disabled = Boolean(blocked);
  byId('auto-flip').closest('label').hidden = Boolean(room);
  byId('round').textContent = game.result ? Math.ceil(game.moves.length / 2) : game.board.moveNumber();
  byId('sound').setAttribute('aria-pressed', String(sound));
  byId('sound').querySelector('use').setAttribute('href', sound ? '#volume' : '#mute');
  byId('announcement').textContent = game.result ? resultLabel() + '，' + game.result.reason :
    names[game.board.turn()] + (game.board.isCheck() ? '被将军' : '走棋');
  if (byId('summary')) byId('summary').onclick = showResult;
}

function select(square) {
  selected = square;
  targets = square ? game.legalMoves(square) : [];
}

function updatePosition(move, undo = false, animate = true) {
  select(null);
  const previousBottom = bottom;
  if (!room && byId('auto-flip').checked && !game.result) bottom = game.board.turn();
  render();
  save();
  if (!move) return;
  playSound(Boolean(move.captured));
  if (animate && previousBottom === bottom && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const start = board.querySelector('[data-square="' + (undo ? move.to : move.from) + '"]');
    const end = board.querySelector('[data-square="' + (undo ? move.from : move.to) + '"]');
    const dx = start.offsetLeft - end.offsetLeft;
    const dy = start.offsetTop - end.offsetTop;
    end.querySelector('.piece').animate?.([
      { transform: 'translate(' + dx + 'px,' + dy + 'px)', zIndex: 1 },
      { transform: 'translate(0,0)', zIndex: 1 },
    ], { duration: 145, easing: 'ease-out' });
  }
  if (game.result) showResult();
}

function play(from, to, promotion, animate = true) {
  if (!canMove()) return;
  if (room) room.act({ type: 'move', from, to, promotion });
  else updatePosition(game.play(from, to, promotion), false, animate);
}

function moveTo(to, animate = true) {
  const move = targets.find(m => m.to === to);
  if (!move) return;
  if (!move.promotion) {
    play(selected, to, undefined, animate);
    return;
  }
  const choices = byId('choices');
  choices.replaceChildren();
  for (const type of ['q', 'r', 'b', 'n']) {
    const choice = document.createElement('button');
    choice.innerHTML = piece(move.color, type) + pieces[type];
    choice.onclick = () => {
      byId('promote').close();
      play(move.from, to, type);
    };
    choices.append(choice);
  }
  byId('promote').showModal();
}

function undo() {
  if (room) return room.act({ type: 'undo' });
  const move = game.undo();
  if (move) updatePosition(move, true);
}

function reset() {
  if (room) return room.act({ type: 'restart' });
  game = new ChessGame();
  bottom = 'w';
  updatePosition();
}

board.addEventListener('click', event => {
  const square = event.target.closest('.square')?.dataset.square;
  if (!square || !canMove() || drag) return;
  if (targets.some(move => move.to === square)) {
    moveTo(square);
  } else {
    const own = game.board.get(square)?.color === game.board.turn();
    select(own && selected !== square ? square : null);
    renderBoard();
  }
});

// Capture only once the finger leaves the tap threshold. Ordinary taps and
// keyboard clicks keep their native button behavior.
board.addEventListener('pointerdown', event => {
  const cell = event.target.closest('.playable');
  if (!event.isPrimary || event.button !== 0 || !cell) return;
  drag = { id: event.pointerId, cell, x: event.clientX, y: event.clientY };
});

function cellAt(event) {
  return document.elementFromPoint(event.clientX, event.clientY)?.closest('.square');
}

board.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  if (!drag.ghost) {
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 7) return;
    board.setPointerCapture(event.pointerId);
    select(drag.cell.dataset.square);
    renderBoard();
    drag.cell.classList.add('drag-source');
    drag.ghost = drag.cell.querySelector('.piece').cloneNode(true);
    drag.ghost.classList.add('drag-piece');
    drag.ghost.style.width = drag.ghost.style.height = drag.cell.clientWidth + 'px';
    document.body.append(drag.ghost);
  }
  drag.ghost.style.left = event.clientX + 'px';
  drag.ghost.style.top = event.clientY + 'px';
  drag.hover?.classList.remove('hovered');
  drag.hover = cellAt(event);
  drag.hover?.classList.add('hovered');
});

function stopDrag() {
  if (!drag) return;
  drag.ghost?.remove();
  drag.hover?.classList.remove('hovered');
  drag.cell.classList.remove('drag-source');
  drag = null;
}

window.addEventListener('pointerup', event => {
  if (drag?.id !== event.pointerId) return;
  const to = drag.ghost && cellAt(event)?.dataset.square;
  stopDrag();
  if (to) moveTo(to, false);
});
window.addEventListener('pointercancel', stopDrag);
window.addEventListener('blur', stopDrag);
board.addEventListener('contextmenu', event => event.preventDefault());

function showResult() {
  const { winner, reason } = game.result;
  byId('trophy').innerHTML = winner ? piece(winner, 'k') : piece('w', 'k') + piece('b', 'k');
  byId('result').textContent = resultLabel();
  byId('reason').textContent = reason + ' · 共 ' + game.moves.length + ' 步';
  byId('end').showModal();
}

byId('undo').onclick = undo;
byId('rotate').onclick = () => {
  bottom = opposite(bottom);
  select(null);
  render();
  save();
};
byId('sound').onclick = () => {
  sound = !sound;
  render();
  save();
  if (sound) playSound();
};
byId('settings').onclick = () => byId('options').showModal();
byId('options').onchange = event => {
  if (event.target.id === 'auto-flip' && event.target.checked) bottom = game.board.turn();
  render();
  save();
};
byId('history').onclick = () => {
  const rows = byId('moves');
  rows.replaceChildren();
  for (let i = 0; i < game.moves.length; i += 2) {
    const row = rows.insertRow();
    row.insertCell().textContent = i / 2 + 1;
    row.insertCell().textContent = game.moves[i].san;
    row.insertCell().textContent = game.moves[i + 1]?.san || '—';
  }
  byId('empty').hidden = game.moves.length > 0;
  byId('record').showModal();
  const sheet = rows.closest('.sheet');
  sheet.scrollTop = sheet.scrollHeight;
};
byId('restart').onclick = () => room ? reset() : byId('confirm').showModal();
byId('reset').onclick = () => {
  byId('confirm').close();
  reset();
};
byId('end-undo').onclick = () => {
  byId('end').close();
  undo();
};
byId('again').onclick = () => {
  byId('end').close();
  reset();
};
document.querySelectorAll('.close').forEach(button => {
  button.onclick = () => button.closest('dialog').close();
});
document.addEventListener('keydown', event => {
  if (document.querySelector('dialog[open]')) return;
  if (event.key === 'Escape') {
    stopDrag();
    select(null);
    renderBoard();
  }
});

restore();
render();
