'use strict';

// Render from the final position, independent of screen size, orientation and
// the user's current selection. The public QR never contains an invitation.
const publicChessUrl = 'https://www.inkstar.org/projects/chess/';
const cardDialog = byId('card');
const cardPreview = byId('card-preview');
const cardInfo = byId('card-info');
let cardUrl;
let cardFile;
let exportId = 0;

function loadArtwork(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

const types = 'kqrbnp';
function pieceStrip(color) {
  // Embed only local SVG geometry. Player text is drawn directly on the canvas.
  const defs = new XMLSerializer().serializeToString(document.querySelector('.symbols defs'));
  const white = color === 'w';
  const use = Array.from(types, (type, i) =>
    '<use href="#piece-' + type + '" x="' + (64 * i) + '" width="64" height="64"/>').join('');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="768" height="128" viewBox="0 0 384 64">' +
    '<style>.detail,.highlight{fill:none;stroke-width:1.9;stroke:' + (white ? '#1a2422' : '#f4e5c5') + '}' +
    (white ? '.highlight{stroke:none}' : '') + '</style>' + defs +
    '<g stroke-linejoin="round" stroke-linecap="round" stroke-width="2.25" stroke="' +
    (white ? '#1a2422' : '#101716') + '" fill="url(#' + (white ? 'ivory' : 'ebony') + ')">' + use + '</g></svg>';
  return loadArtwork('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
}

async function createCard(position, online) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext('2d');
  const [white, black, landscape] = await Promise.all([
    pieceStrip('w'), pieceStrip('b'),
    location.protocol === 'file:' ? null : loadArtwork('valley.webp').catch(() => null),
  ]);
  const ink = '#163f35';
  const gold = '#ac7c32';
  const paper = '#fff1d6';
  const serif = '"Songti SC","STSong","Noto Serif CJK SC",serif';
  const sans = '"PingFang SC","Microsoft YaHei",sans-serif';
  function text(value, x, y, size, width, color = ink, font = sans, align = 'center') {
    ctx.fillStyle = color;
    ctx.font = 'bold ' + size + 'px ' + font;
    if (ctx.measureText(value).width > width) {
      ctx.font = 'bold ' + Math.floor(size * width / ctx.measureText(value).width) + 'px ' + font;
    }
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(value, x, y, width);
  }
  function drawPiece(color, type, x, y, size) {
    ctx.drawImage(color === 'w' ? white : black, types.indexOf(type) * 128, 0, 128, 128,
      x - size / 2, y - size / 2, size, size);
  }
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, 1080, 1350);
  if (landscape) {
    ctx.drawImage(landscape, 0, 125, 1080, 1070);
    const mist = ctx.createLinearGradient(0, 130, 0, 510);
    mist.addColorStop(0, paper);
    mist.addColorStop(1, 'rgba(255,241,214,0)');
    ctx.fillStyle = mist;
    ctx.fillRect(0, 120, 1080, 400);
  }
  ctx.fillStyle = gold;
  for (const x of [304, 776]) {
    ctx.fillRect(x < 540 ? 72 : x, 63, 232, 2);
    ctx.save();
    ctx.translate(x, 64);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-6, -6, 12, 12);
    ctx.restore();
  }
  text('国际象棋  ·  对局战报', 540, 66, 38, 408, ink, serif);
  for (const side of ['w', 'b']) {
    const x = side === 'w' ? 235 : 845;
    drawPiece(side, 'k', x - 44, 139, 53);
    text(names[side], x + 26, 141, 32, 100);
    text(position.players[side] || names[side], x, 206, 52, 360, ink, serif);
  }
  const { winner, reason } = position.result;
  text(score(winner), 540, 182, 86, 209, ink, 'Georgia,serif');
  const outcome = winner ? names[winner] + '获胜  ·  ' + reason : reason;
  text(outcome + '  ·  共 ' + position.moves.length + ' 步', 540, 278, 34, 870, '#604923');

  const left = 140, top = 345, cell = 100;
  ctx.save();
  ctx.shadowColor = '#18271a66';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  ctx.fillStyle = ink;
  ctx.fillRect(left - 16, top - 16, 832, 832);
  ctx.restore();
  ctx.strokeStyle = '#e3bf78';
  ctx.lineWidth = 2;
  ctx.strokeRect(left - 9, top - 9, 818, 818);
  const last = position.moves[position.moves.length - 1];
  position.board.board().forEach((row, r) => row.forEach((man, file) => {
    const x = left + file * cell, y = top + r * cell;
    const dark = (r + file) % 2;
    const square = 'abcdefgh'[file] + (8 - r);
    const highlight = last && (last.from === square || last.to === square);
    ctx.fillStyle = highlight ? (dark ? '#b3ae57' : '#f9da85') : (dark ? '#588372' : '#f4e5c5');
    ctx.fillRect(x, y, cell, cell);
    if (man) drawPiece(man.color, man.type, x + 50, y + 50, 92);
  }));
  ctx.fillStyle = ink;
  ctx.fillRect(0, 1194, 1080, 156);
  ctx.fillStyle = '#deba71';
  ctx.fillRect(0, 1194, 1080, 4);
  const end = new Date(position.finishedAt);
  const date = [end.getFullYear(), end.getMonth() + 1, end.getDate()].map(n => String(n).padStart(2, '0')).join('.');
  text('Inkstar', 64, 1250, 46, 300, paper, 'Georgia,serif', 'left');
  text(date + '    /    ' + (online ? '在线对弈' : '同屏对弈'), 64, 1305, 27, 510, '#e6d4ac', sans, 'left');
  text('扫码开局', 790, 1275, 30, 170, paper);
  const qr = qrcode(0, 'M');
  qr.addData(publicChessUrl);
  qr.make();
  const src = document.createElement('canvas');
  drawQr(src, qr, 3);
  ctx.drawImage(src, 954 - Math.floor(src.width / 2), 1273 - Math.floor(src.height / 2));
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(), 'image/png'));
}

async function exportCard() {
  if (!game.result) return;
  const request = ++exportId;
  const position = new ChessGame(game.save(), game.snapshot());
  byId('card-actions').hidden = cardPreview.hidden = true;
  cardInfo.textContent = '正在生成战报…';
  cardDialog.showModal();
  try {
    const blob = await createCard(position, Boolean(room));
    if (request !== exportId) return;
    const filename = '国际象棋战报-' + position.finishedAt + '.png';
    cardUrl = URL.createObjectURL(blob);
    cardFile = new File([blob], filename, { type: 'image/png' });
    cardPreview.src = cardUrl;
    cardPreview.hidden = byId('card-actions').hidden = false;
    byId('share-card').hidden = !navigator.share || !navigator.canShare?.({ files: [cardFile] });
    cardInfo.textContent = '可长按图片保存或转发';
  } catch {
    cardInfo.textContent = '图片生成失败，请关闭后重试。';
  }
}

byId('export-card').onclick = byId('show-card').onclick = exportCard;
byId('save-card').onclick = () => {
  const link = document.createElement('a');
  link.href = cardUrl;
  link.download = cardFile.name;
  document.body.append(link);
  link.click();
  link.remove();
};
byId('share-card').onclick = async () => {
  try {
    await navigator.share({ title: '国际象棋战报', files: [cardFile] });
  } catch (error) {
    if (error.name !== 'AbortError') cardInfo.textContent = '请先保存图片，再从相册分享。';
  }
};
cardDialog.onclose = () => {
  exportId++;
  cardPreview.removeAttribute('src');
  if (cardUrl) URL.revokeObjectURL(cardUrl);
  cardFile = cardUrl = null;
};
