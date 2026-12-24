/* 新概念英语第一册 · 交互式学习平台 Frontend */

const readingView = localData("readingView", {});
const state = {
  lessonsIndex: [],
  currentLesson: null,
  accent: "us", // 默认美式女声 (us | uk)
  speed: 1.0,   // 连续语速 0.50x - 1.50x
  showTranslation: readingView.translation !== false,
  showIllustrations: readingView.illustrations !== false,
  loopFull: false,
  filter: "all",
  searchQuery: "",
  vocabMap: new Map(), // lower(word) -> vocabRecord
  vocabList: [],
  completedLessons: new Set(),
  // Audio playback
  audio: document.getElementById("reader"),
  isPlayingFull: false,
  playingLineIdx: -1,
  playSessionId: 0,
  // Popover
  activeWordData: null,
  // Quiz
  quizIdx: 0,
  quizRevealed: false,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function showToast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2200);
}

function escapeHtml(str) {
  return (str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Split multi-sentence text or long single sentences into individually playable parts
function splitReadableParts(text) {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];

  // 1. Split multiple sentences (protect common abbreviations; do not split parenthetical tags like "(Swedish)")
  const prot = clean.replace(/\b(Mr|Mrs|Ms|Dr|St|No)\./g, "$1<DOT>");
  const sents = prot
    .split(/(?<=[.!?]["'’”]?)\s+(?=[A-Z"'‘“])/)
    .map((s) => s.replace(/<DOT>/g, ".").trim())
    .filter((s) => /[A-Za-z]/.test(s));
  if (sents.length >= 2) return sents;

  // 2. For long single sentences (>= 65 chars), split at natural clause breaks
  if (clean.length >= 65) {
    // Prefer splitting before conjunctions after comma, or at semicolons
    let clauses = clean
      .split(/(?<=;)\s+|(?<=,)\s+(?=(?:but|and|so|because|when|while|which|who|where|although|though|if|then)\b)/i)
      .map((s) => s.trim())
      .filter(Boolean);
    if (clauses.length === 1 && clean.includes(", ")) {
      // Fallback: split at the comma closest to the middle
      const mid = clean.length / 2;
      let bestIdx = -1;
      let bestDist = Infinity;
      let pos = clean.indexOf(", ");
      while (pos !== -1) {
        if (pos >= 18 && clean.length - pos >= 20) {
          const d = Math.abs(pos - mid);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = pos;
          }
        }
        pos = clean.indexOf(", ", pos + 2);
      }
      if (bestIdx !== -1) {
        clauses = [clean.slice(0, bestIdx + 1).trim(), clean.slice(bestIdx + 2).trim()];
      }
    }
    if (clauses.length >= 2 && clauses.every((c) => c.length >= 16)) {
      return clauses;
    }
  }

  return [clean];
}

function splitZhSentences(zh) {
  const clean = (zh || "").trim();
  if (!clean) return [];
  return clean
    .split(/(?<=[。！？?!])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// ============================================================================
// One persistent element, with play() called directly inside the user's tap.
// Never await a dictionary request or a bridge callback before starting it.
let cancelPlayback = null;
let retryPlayback = null;

function stopAudio() {
  ++state.playSessionId;
  if (cancelPlayback) cancelPlayback();
  retryPlayback = null;
  $("#retryAudio").classList.add("hidden");
  state.isPlayingFull = false;
  state.playingLineIdx = -1;
  state.audio.pause();
  state.audio.loop = false;
  state.audio.ontimeupdate = null;
  updatePlayUI();
}

function setPlaybackSpeed() {
  const speed = Math.max(0.5, Math.min(1.5, Number(state.speed) || 1.0));
  state.audio.defaultPlaybackRate = speed;
  state.audio.playbackRate = speed;
}

function updateSpeedUI() {
  const speed = Math.max(0.5, Math.min(1.5, Number(state.speed) || 1.0));
  state.speed = Math.round(speed * 100) / 100;
  const slider = $("#speedRange");
  const label = $("#speedValue");
  if (slider) slider.value = String(state.speed);
  if (label) label.textContent = `${state.speed.toFixed(2)}x`;
  setPlaybackSpeed();
}

function playClip(text, accent, session, lesson = null) {
  const audio = state.audio;
  const query = encodeURIComponent(text.trim());
  const id = lesson ? `lesson-${lesson.lessonNumber}` : state.recordings?.[text.trim().replace(/\s+/g, " ").toLowerCase()];
  const url = staticSite
    ? `./audio/${accent}/${id}.mp3`
    : `/api/tts?text=${query}&accent=${accent}&rate=%2B0%25`;

  return new Promise(resolve => {
    let finished = false;
    let speaking = false;
    let timer;
    const clearAudio = () => {
      clearTimeout(timer);
      audio.onended = audio.onerror = audio.onplaying = audio.onwaiting = null;
    };
    function finish(success) {
      if (finished) return;
      finished = true;
      clearAudio();
      cancelPlayback = null;
      if (!success) {
        audio.pause();
        if (speaking) window.speechSynthesis.cancel();
      }
      resolve(success);
    }
    function fallback() {
      if (finished || speaking || session !== state.playSessionId) return;
      clearAudio();
      audio.pause();
      if (lesson || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return finish(false);
      speaking = true;
      try {
        const digits = "zero one two three four five six seven eight nine".split(" ");
        const spoken = text.replace(/\b0[0-9]{3,}\b/g, number =>
          Array.from(number, digit => digits[Number(digit)]).join(" "));
        const utterance = new SpeechSynthesisUtterance(spoken);
        utterance.lang = { uk: "en-GB", us: "en-US" }[accent] || "en-US";
        utterance.rate = state.speed || 1.0;
        utterance.onend = () => finish(true);
        utterance.onerror = () => finish(false);
        timer = setTimeout(() => finish(false), 12000 + text.length * 200);
        window.speechSynthesis.speak(utterance);
      } catch (_) { finish(false); }
    }
    cancelPlayback = () => finish(false);
    function onStall() {
      clearTimeout(timer);
      timer = setTimeout(fallback, 12000);
    }
    audio.onended = () => finish(true);
    audio.onerror = fallback;
    audio.onplaying = () => clearTimeout(timer);
    audio.onwaiting = onStall;
    onStall();
    try {
      if (staticSite && !id) return fallback();
      audio.src = url;
      setPlaybackSpeed();
      const playing = audio.play();
      if (playing) playing.catch(error => {
        if (finished || speaking) return;
        if (error.name === "NotAllowedError") finish(false);
        else fallback();
      });
    } catch (_) { fallback(); }
  });
}

function offerRetry(action) {
  retryPlayback = action;
  $("#retryAudio").classList.remove("hidden");
  showToast("未能播放，请检查网络或点下方按钮重试");
}

function retryClip() {
  if (retryPlayback) retryPlayback();
}

async function playText(text, accentOverride = null, idx = -1) {
  if (!text || !text.trim()) return;
  stopAudio();
  const session = state.playSessionId;
  state.playingLineIdx = idx;
  const result = playClip(text, accentOverride || state.accent, session);
  updatePlayUI();
  const ok = await result;
  if (session !== state.playSessionId) return;
  state.playingLineIdx = -1;
  updatePlayUI();
  if (!ok) offerRetry(() => playText(text, accentOverride, idx));
}

function playSingleLine(idx) {
  const line = state.currentLesson?.lines[idx];
  if (line) playText(line.text, null, idx);
}

async function playFullLesson(start = 0) {
  const lesson = state.currentLesson;
  if (!lesson?.lines.length) return showToast("本课暂无可朗读的课文句子");
  if (state.isPlayingFull) return stopAudio();
  stopAudio();
  const session = state.playSessionId;
  state.isPlayingFull = true;
  if (staticSite && lesson.cues) {
    const cues = lesson.cues[state.accent];
    const audio = state.audio;
    audio.loop = state.loopFull;
    const follow = () => {
      if (session !== state.playSessionId) return;
      let index = 0;
      while (index + 1 < cues.length && cues[index + 1] <= audio.currentTime) index++;
      if (state.playingLineIdx === index) return;
      state.playingLineIdx = index;
      updatePlayUI();
      $(`.line-row[data-idx="${index}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    };
    audio.ontimeupdate = follow;
    const result = playClip("", state.accent, session, lesson);
    follow();
    const ok = await result;
    if (session !== state.playSessionId) return;
    stopAudio();
    if (!ok) offerRetry(() => playFullLesson());
    return;
  }
  let i = start;
  do {
    state.playingLineIdx = i;
    const result = playClip(lesson.lines[i].text, state.accent, session);
    updatePlayUI();
    const row = $(`.line-row[data-idx="${i}"]`);
    if (row) row.scrollIntoView({ behavior: "smooth", block: "nearest" });
    const ok = await result;
    if (session !== state.playSessionId) return;
    if (!ok) {
      stopAudio();
      offerRetry(() => playFullLesson(i));
      return;
    }
    i++;
    if (i === lesson.lines.length && state.loopFull) i = 0;
  } while (i < lesson.lines.length);
  stopAudio();
}

function updateFloatingStop() {
  const rect = $("#playFullBtn").getBoundingClientRect();
  const belowHeader = rect.bottom > $(".topbar").getBoundingClientRect().bottom && rect.top < window.innerHeight;
  $("#floatingStop").classList.toggle("hidden", !state.isPlayingFull || belowHeader);
}

function updatePlayUI() {
  const playBtn = $("#playFullBtn");
  const stopBtn = $("#stopAudioBtn");
  updateFloatingStop();
  if (state.isPlayingFull) {
    playBtn.classList.add("playing");
    $("#playFullIcon").textContent = "■";
    $("#playFullLabel").textContent = "结束朗读";
    stopBtn.disabled = false;
  } else {
    playBtn.classList.remove("playing");
    $("#playFullIcon").textContent = "▶";
    $("#playFullLabel").textContent = "朗读全文";
    stopBtn.disabled = !cancelPlayback;
  }

  $$(".line-row").forEach((row) => {
    const idx = Number(row.dataset.idx);
    row.classList.toggle("speaking", idx === state.playingLineIdx);
  });
}

// ============================================================================
// Tokenize English Text into Clickable Words
// ============================================================================
function renderClickableText(text) {
  // Phone numbers play directly without opening the word dictionary.
  const parts = (text || "").split(/(\b0[0-9]{3,}\b|[A-Za-z]+(?:'[A-Za-z]+)?)/g);
  return parts
    .map((part) => {
      if (/^0[0-9]{3,}$/.test(part)) {
        return `<button class="number-token" data-speak="${part}" aria-label="朗读号码 ${part}">${part}</button>`;
      }
      if (/^[A-Za-z]+(?:'[A-Za-z]+)?$/.test(part)) {
        const lower = part.toLowerCase();
        const inVocab = state.vocabMap.has(lower) ? " in-vocab" : "";
        return `<span class="word-token${inVocab}" data-word="${escapeHtml(part)}">${escapeHtml(part)}</span>`;
      }
      return escapeHtml(part);
    })
    .join("");
}

function refreshVocabHighlights() {
  $$(".word-token").forEach((el) => {
    const w = (el.dataset.word || "").toLowerCase();
    el.classList.toggle("in-vocab", state.vocabMap.has(w));
  });
  $$(".usage-add-btn").forEach((btn) => {
    const w = (btn.dataset.word || "").toLowerCase();
    const saved = state.vocabMap.has(w);
    btn.classList.toggle("saved", saved);
    btn.textContent = saved ? "✓ 已收藏" : "+ 生词本";
  });
}

// ============================================================================
// Word Click Popover (Pronounce + IPA + Meaning + Add to Vocab)
// ============================================================================
function positionPopover(rect) {
  const pop = $("#wordPopover");
  if (window.innerWidth <= 780) {
    if (rect.bottom > pop.getBoundingClientRect().top - 10) {
      window.scrollBy(0, rect.bottom - pop.getBoundingClientRect().top + 20);
    }
    return;
  }
  const popW = Math.min(340, window.innerWidth - 24);
  const popH = pop.offsetHeight || 260;
  let left = rect.left + rect.width / 2 - popW / 2;
  left = Math.max(12, Math.min(left, window.innerWidth - popW - 12));
  let top = rect.bottom + 10;
  if (top + popH > window.innerHeight - 16) {
    // Try placing above the word; otherwise clamp neatly inside viewport
    const above = rect.top - popH - 10;
    top = above >= 72 ? above : Math.max(72, window.innerHeight - popH - 16);
  }
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
}

async function handleWordClick(wordEl, event) {
  event.stopPropagation();
  const rawWord = wordEl.dataset.word;
  if (!rawWord) return;

  $$(".word-token.active-word").forEach((el) => el.classList.remove("active-word"));
  wordEl.classList.add("active-word");
  state.selectedToken = wordEl;
  state.activeWordData = null;
  $("#wordPopover").scrollTop = 0;

  // Immediately pronounce the clicked word in selected female accent!
  playText(rawWord);

  // Position popover near clicked word
  const pop = $("#wordPopover");
  pop.classList.remove("hidden");
  const rect = wordEl.getBoundingClientRect();
  if (window.innerWidth > 780) positionPopover(rect);

  $("#popWord").textContent = rawWord;
  const row = wordEl.closest(".line-row");
  const example = row
    ? state.currentLesson.lines[Number(row.dataset.idx)].text
    : wordEl.parentElement.textContent.trim();
  const lesson = state.currentLesson.lessonNumber;
  const meaning = studentMeaning(rawWord, lesson, example);
  $("#popDefs").textContent = meaning === "暂无释义" ? "正在查词…" : meaning;
  $("#popUk").textContent = "";
  $("#popUs").textContent = "";
  state.activeWordData = { displayWord: rawWord, word: rawWord, example, meaning };
  updatePopoverVocabBtn();
  try {
    const data = await lookupWord(rawWord);
    if (wordEl !== state.selectedToken) return;
    const brief = studentMeaning(rawWord, lesson, example, data.defs?.[0]?.zh || data.bookMeaning);
    state.activeWordData = { ...data, displayWord: rawWord, example, meaning: brief };
    $("#popDefs").textContent = brief;
    $("#popUk").textContent = data.uk || "";
    $("#popUs").textContent = data.us || data.uk || "";
  } catch (_) {
    if (wordEl !== state.selectedToken) return;
    $("#popDefs").textContent = meaning;
  }
  requestAnimationFrame(() => {
    if (state.selectedToken === wordEl) positionPopover(wordEl.getBoundingClientRect());
  });
}

function updatePopoverVocabBtn() {
  const data = state.activeWordData;
  if (!data) return;
  const w = (data.displayWord || data.word || "").toLowerCase();
  const saved = state.vocabMap.has(w);
  const btn = $("#popVocabBtn");
  btn.classList.toggle("saved", saved);
  btn.textContent = saved ? "✓ 已在生词本（点击移出）" : "+ 加入生词本";
}

function closePopover() {
  state.selectedToken = null;
  $("#wordPopover").classList.add("hidden");
  $$(".word-token.active-word").forEach((el) => el.classList.remove("active-word"));
}

// ============================================================================
// Lessons Loading & Rendering
// ============================================================================
async function loadLessonsIndex() {
  state.lessonsIndex = await readJSON(staticSite ? "./data/index.json" : "/api/lessons");
  renderSidebar();
}

function renderSidebar() {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.lessonsIndex.filter((l) => {
    if (state.filter === "odd" && !l.isOdd) return false;
    if (state.filter === "even" && l.isOdd) return false;
    if (state.filter === "done" && !state.completedLessons.has(l.lessonNumber)) return false;
    if (q) {
      const hay = `${l.lessonNumber} lesson ${l.lessonNumber} ${l.titleEn} ${l.titleZh}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const listEl = $("#lessonList");
  if (!filtered.length) {
    listEl.innerHTML = `<div class="empty-state">未找到匹配的课程</div>`;
    return;
  }

  const activeNum = state.currentLesson?.lessonNumber;
  listEl.innerHTML = filtered
    .map((l) => {
      const isDone = state.completedLessons.has(l.lessonNumber);
      const isActive = l.lessonNumber === activeNum;
      return `
        <div class="lesson-item ${l.isOdd ? "odd" : "even"} ${isActive ? "active" : ""}" data-num="${l.lessonNumber}">
          <div class="lesson-num-badge">${l.lessonNumber}</div>
          <div class="lesson-item-info">
            <div class="lesson-item-en">${escapeHtml(l.titleEn)}</div>
            <div class="lesson-item-zh">${escapeHtml(l.titleZh || (l.isOdd ? "课文精讲" : "句型与练习"))}</div>
          </div>
          ${isDone ? `<span class="lesson-done-mark" title="已学">✓</span>` : ""}
        </div>
      `;
    })
    .join("");
}

async function openLesson(num) {
  stopAudio();
  closePopover();
  const request = state.lessonRequest = (state.lessonRequest || 0) + 1;
  let lesson;
  try {
    lesson = await readJSON(staticSite ? `./data/${num}.json?v=2` : `/api/lessons/${num}`);
  } catch (_) {
    showToast("课程加载失败，请检查网络后重试");
    return;
  }
  if (request !== state.lessonRequest) return;
  stopAudio();
  closePopover();
  state.currentLesson = lesson;

  // Save last visited lesson
  saveProgress({ lastLesson: num });

  // Hero
  $("#lessonBadge").textContent = `Lesson ${lesson.lessonNumber}`;
  $("#lessonTypeBadge").textContent = lesson.isOdd ? "课文精讲" : "句型与练习";
  $("#lessonTitleEn").innerHTML = renderClickableText(lesson.titleEn);
  $("#lessonTitleZh").textContent = lesson.titleZh || "";

  $("#prevLessonBtn").disabled = num <= 1;
  $("#nextLessonBtn").disabled = num >= 144;

  const isDone = state.completedLessons.has(num);
  const doneBtn = $("#markCompleteBtn");
  doneBtn.classList.toggle("done", isDone);
  doneBtn.textContent = isDone ? "✓ 已学完本课" : "✓ 标记已学";

  // Listening Question
  if (lesson.questionEn) {
    $("#questionBanner").classList.remove("hidden");
    $("#questionEn").innerHTML = renderClickableText(lesson.questionEn);
    $("#questionZh").textContent = lesson.questionZh || "";
  } else {
    $("#questionBanner").classList.add("hidden");
  }

  // Load cropped illustrations for both odd and even lessons.
  $("#illusSection").classList.add("hidden");
  $("#illusContent").replaceChildren();
  readJSON(staticSite ? `./figures/${num}.json` : `/api/lesson-media/${num}`)
    .then(media => {
      if (state.currentLesson === lesson) renderLessonMedia(lesson, media.cards || []);
    })
    .catch(() => {
      if (state.currentLesson === lesson && state.showIllustrations) showToast("本课插图加载失败");
    });

  // Keep even-lesson audio available without rendering a second set of sentences.
  const linesEl = $("#linesList");
  $("#readingSection").classList.toggle("hidden", !lesson.isOdd);
  const trans = lesson.translation || [];
  if (lesson.isOdd && lesson.lines?.length) {
    const exactPair = trans.length === lesson.lines.length;
    let html = lesson.lines
      .map((ln, idx) => {
        const spk = ln.speaker ? `<span class="speaker-tag">${escapeHtml(ln.speaker)}</span>` : "";
        const zhText = ln.zh || (exactPair ? trans[idx] : "");
        const pairedZh = zhText ? `<div class="line-zh">${escapeHtml(zhText)}</div>` : "";
        const parts = splitReadableParts(ln.text);
        const enHtml =
          parts.length >= 2
            ? parts
                .map(
                  (part) =>
                    `<span class="clause-unit"><button class="clause-play-btn" data-speak="${escapeHtml(part)}" title="单独朗读这句">🔊</button>${renderClickableText(part)}</span>`
                )
                .join(" ")
            : renderClickableText(ln.text);
        return `
          <div class="line-row" data-idx="${idx}">
            <button class="line-play-btn" data-play-line="${idx}" title="朗读整句">🔊</button>
            <div class="line-body">
              <div class="line-en">${spk}${enHtml}</div>
              ${pairedZh}
            </div>
          </div>
        `;
      })
      .join("");
    linesEl.innerHTML = html;
  } else {
    linesEl.replaceChildren();
  }

  // Vocabulary & Usage Summary Cards below the text
  // Ignore stray headings and part-of-speech markers from the scanned word lists.
  lesson.usageSummary = (lesson.usageSummary || [])
    .filter(card => !/^(?:notes? on the text\b|v\.$)/i.test(card.word))
    .map(card => ({
      ...card,
      meaning: studentMeaning(card.word, num, card.example, card.meaning),
    }));
  const usageCards = lesson.usageSummary;
  const usageGrid = $("#usageGrid");
  if (usageCards.length) {
    $("#usageSection").classList.remove("hidden");
    usageGrid.innerHTML = usageCards
      .map((u) => {
        const saved = state.vocabMap.has(u.word.toLowerCase());
        const phrasesHtml =
          u.phrases && u.phrases.length
            ? `<div class="usage-phrases">${u.phrases
                .map(
                  (p) =>
                    `<div class="usage-phrase-item">• <strong data-speak="${escapeHtml(p.en)}">${escapeHtml(p.en)}</strong> ${escapeHtml(p.zh)}</div>`
                )
                .join("")}</div>`
            : "";
        const formsHtml =
          u.forms && u.forms.length
            ? `<div class="usage-phrase-item">词形：${escapeHtml(u.forms.join(" · "))}</div>`
            : "";
        const exHtml = u.example
          ? `<div class="usage-example" data-speak="${escapeHtml(u.example)}" title="点击朗读例句">🔊 ${escapeHtml(u.example)}</div>`
          : "";
        const extra = phrasesHtml || formsHtml
          ? `<details class="usage-extra"><summary>更多用法</summary>${phrasesHtml}${formsHtml}</details>`
          : "";

        return `
          <div class="usage-card">
            <div class="usage-top">
              <div class="usage-word-group">
                <span class="usage-word" data-speak="${escapeHtml(u.word)}" title="点击朗读">${escapeHtml(u.word)}</span>
              </div>
              <div class="usage-actions">
                <button class="tiny-icon-btn" data-speak="${escapeHtml(u.word)}" title="朗读单词">🔊</button>
                <button class="tiny-icon-btn usage-add-btn ${saved ? "saved" : ""}" data-word="${escapeHtml(u.word)}">${saved ? "✓ 已收藏" : "+ 生词本"}</button>
              </div>
            </div>
            <div class="usage-meaning">${escapeHtml(u.meaning)}</div>
            <div class="usage-ipa">
              ${u.uk ? `<span>英 ${escapeHtml(u.uk)}</span>` : ""}
              ${u.us ? `<span>美 ${escapeHtml(u.us)}</span>` : ""}
            </div>
            ${exHtml}
            ${extra}
          </div>
        `;
      })
      .join("");
  } else {
    $("#usageSection").classList.add("hidden");
  }

  // Notes / Translation / Exercises Panels
  $("#panel-notes").innerHTML = lesson.notes?.length
    ? lesson.notes.map((n) => `<div class="note-item">${escapeHtml(n)}</div>`).join("")
    : `<div class="empty-state">本课无额外课文注释</div>`;

  $("#panel-translation").innerHTML = lesson.translation?.length
    ? lesson.translation.map((t) => `<div class="trans-item">${escapeHtml(t)}</div>`).join("")
    : `<div class="empty-state">本课无参考译文</div>`;

  $("#panel-exercises").innerHTML = lesson.exercises?.length
    ? lesson.exercises
        .map(
          (ex) =>
            `<div class="ex-item"><button class="line-play-btn small" style="display:inline-flex;margin-right:8px" data-speak="${escapeHtml(ex)}">🔊</button>${renderClickableText(ex)}</div>`
        )
        .join("")
    : `<div class="empty-state">本课无书面练习（偶数课包含书面练习）</div>`;

  // Auto-select most useful detail tab
  updateDetailTabs(true);

  renderSidebar();
  setCatalog(false);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderLessonMedia(lesson, cards) {
  if (!cards.length) return;
  const container = $("#illusContent");
  $("#illusSection").classList.remove("hidden");
  // A single cropped picture can be enlarged. There is no full-page fallback.
  if (cards.length === 1) {
    $("#illusSubText").textContent = "点击插图可放大查看";
    container.innerHTML = `
      <div class="illus-banner-wrap">
        <img src="${cards[0].imageUrl}" alt="Lesson ${lesson.lessonNumber} 插图" id="illusBannerImg" title="点击放大查看" />
      </div>
    `;
    const img = $("#illusBannerImg");
    if (img) {
      img.onclick = () => {
        $("#figureModalTitle").textContent = `Lesson ${lesson.lessonNumber} · 课文插图`;
        $("#figureModalBody").innerHTML = `<img src="${cards[0].imageUrl}" alt="课文插图" />`;
        $("#figureModal").classList.remove("hidden");
      };
    }
    return;
  }

  $("#illusSubText").textContent = `共 ${cards.length} 张图文卡片 · 点击图片朗读整段，点击每句旁 🔊 分句朗读，点击单词查音标释义`;
  container.innerHTML = `<div class="illus-cards-grid">${cards
    .map((c) => {
      const speakAttr = c.caption ? `data-speak="${escapeHtml(c.caption)}"` : "";
      let captionHtml = `<div class="hint-text" style="text-align:center;">看图练习（结合本课句型造句）</div>`;
      if (c.caption) {
        const parts = splitReadableParts(c.caption);
        if (parts.length >= 2) {
          const zhParts = splitZhSentences(c.captionZh);
          const paired = zhParts.length === parts.length;
          captionHtml = `
            <div class="illus-caption-list">
              ${parts
                .map(
                  (part, pIdx) => `
                  <div class="illus-caption-row">
                    <button class="line-play-btn small" data-speak="${escapeHtml(part)}" title="单独朗读这句">🔊</button>
                    <div class="illus-caption-body">
                      <div class="illus-caption-text">${renderClickableText(part)}</div>
                      ${paired && zhParts[pIdx] ? `<div class="illus-caption-zh line-zh">${escapeHtml(zhParts[pIdx])}</div>` : ""}
                    </div>
                  </div>
                `
                )
                .join("")}
              ${!paired && c.captionZh ? `<div class="illus-caption-zh line-zh" style="padding-left:36px">${escapeHtml(c.captionZh)}</div>` : ""}
            </div>
          `;
        } else {
          captionHtml = `
            <div class="illus-caption-row">
              <button class="line-play-btn small" data-speak="${escapeHtml(c.caption)}" title="朗读该句">🔊</button>
              <div class="illus-caption-body">
                <div class="illus-caption-text">${renderClickableText(c.caption)}</div>
                ${c.captionZh ? `<div class="illus-caption-zh line-zh">${escapeHtml(c.captionZh)}</div>` : ""}
              </div>
            </div>
          `;
        }
      }
      return `
        <div class="illus-card">
          <div class="illus-img-wrap" ${speakAttr} title="${c.caption ? "点击图片朗读全部" : "情景插图"}">
            ${c.number ? `<span class="illus-num-badge">${escapeHtml(c.number)}</span>` : ""}
            <img src="${c.imageUrl}" alt="图 ${c.number || c.index + 1}" loading="lazy" />
          </div>
          ${captionHtml}
        </div>
      `;
    })
    .join("")}</div>`;
}

function updateDetailTabs(reset = false) {
  const lesson = state.currentLesson;
  if (!lesson) return;
  const tabs = $$(".detail-tab");
  for (const tab of tabs) {
    const name = tab.dataset.tab;
    const available = lesson[name]?.length && (name !== "translation" || state.showTranslation);
    tab.classList.toggle("hidden", !available);
  }
  const active = !reset && $(".detail-tab.active:not(.hidden)");
  const next = active || $(".detail-tab:not(.hidden)");
  $(".detail-tabs-card").classList.toggle("hidden", !next);
  switchDetailTab(next?.dataset.tab);
}

function applyReadingView() {
  document.body.classList.toggle("hide-translations", !state.showTranslation);
  document.body.classList.toggle("hide-illustrations", !state.showIllustrations);
  for (const [selector, label, visible] of [
    ["#transToggleBtn", "译文", state.showTranslation],
    ["#illusToggleBtn", "插图", state.showIllustrations],
  ]) {
    const btn = $(selector);
    btn.textContent = (visible ? "隐藏" : "显示") + label;
    btn.setAttribute("aria-expanded", String(visible));
  }
  updateDetailTabs();
}

function toggleReadingView(key) {
  // Keep the first visible English sentence in place as Chinese lines reflow.
  const top = $(".topbar").getBoundingClientRect().bottom;
  const anchor = $$(".line-row, .usage-card, .detail-tabs-card").find(el => {
    const rect = el.getBoundingClientRect();
    return rect.top <= top + 16 && rect.bottom > top;
  });
  const before = anchor?.getBoundingClientRect().top;
  state[key] = !state[key];
  applyReadingView();
  if (anchor && anchor.getClientRects().length) {
    window.scrollBy(0, anchor.getBoundingClientRect().top - before);
  }
  saveLocal("readingView", { translation: state.showTranslation, illustrations: state.showIllustrations });
}

function switchDetailTab(tabName) {
  $$(".detail-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
  ["notes", "translation", "exercises"].forEach((t) => {
    $(`#panel-${t}`).classList.toggle("hidden", t !== tabName);
  });
}

// ============================================================================
// Vocabulary Notebook (生词本) & Flashcard Quiz
// ============================================================================
async function loadVocabBook() {
  const saved = staticSite ? localData("vocab", []) : await readJSON("/api/vocab");
  // Shorten existing entries for display without rewriting the saved records.
  state.vocabList = saved.map(item => ({
    ...item,
    meaning: studentMeaning(item.word, item.lessonNumber, item.example, item.meaning),
  }));
  state.vocabMap = new Map(state.vocabList.map((v) => [v.word.toLowerCase(), v]));
  updateVocabBadge();
  refreshVocabHighlights();
  renderVocabDrawer();
}

function updateVocabBadge() {
  $("#vocabCount").textContent = state.vocabList.length;
  const mastered = state.vocabList.filter((v) => v.status === "mastered").length;
  $("#vocabSummaryText").textContent = `共 ${state.vocabList.length} 个生词 · 已掌握 ${mastered} 个`;
}

async function addWordToVocab(payload) {
  await changeVocab("POST", payload.word, payload);
  await loadVocabBook();
  updatePopoverVocabBtn();
  showToast(`已将「${payload.word}」加入生词本`);
}

async function removeWordFromVocab(word) {
  await changeVocab("DELETE", word);
  await loadVocabBook();
  updatePopoverVocabBtn();
  showToast(`已从生词本移出「${word}」`);
}

async function cycleWordStatus(word, currentStatus) {
  const next = currentStatus === "new" ? "learning" : currentStatus === "learning" ? "mastered" : "new";
  await changeVocab("PATCH", word, { status: next });
  await loadVocabBook();
}

function renderVocabDrawer() {
  const q = ($("#vocabSearchInput")?.value || "").trim().toLowerCase();
  const statusF = $("#vocabStatusFilter")?.value || "all";

  const filtered = state.vocabList.filter((v) => {
    if (statusF !== "all" && v.status !== statusF) return false;
    if (q && !`${v.word} ${v.meaning}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const container = $("#vocabItems");
  if (!filtered.length) {
    container.innerHTML = `<div class="empty-state">生词本为空。在课文中点击任意单词即可一键加入生词本！</div>`;
    return;
  }

  const statusLabels = { new: "未掌握", learning: "学习中", mastered: "已掌握" };

  container.innerHTML = filtered
    .map(
      (v) => `
      <div class="vocab-card">
        <div class="vocab-card-top">
          <div>
            <span class="vocab-card-word" data-speak="${escapeHtml(v.word)}">${escapeHtml(v.word)}</span>
          </div>
          <div class="usage-actions">
            <button class="tiny-icon-btn" data-speak="${escapeHtml(v.word)}" title="朗读">🔊</button>
            <button class="tiny-icon-btn" data-del-vocab="${escapeHtml(v.word)}" title="移出生词本">🗑</button>
          </div>
        </div>
        <div class="vocab-card-meta">
          ${v.uk ? `英 ${escapeHtml(v.uk)}` : ""} ${v.us ? `· 美 ${escapeHtml(v.us)}` : ""}
        </div>
        <div class="usage-meaning">${escapeHtml(v.meaning || "")}</div>
        <div class="vocab-card-footer">
          <button class="status-badge ${v.status}" data-cycle-status="${escapeHtml(v.word)}" data-cur="${v.status}" title="点击切换掌握状态">
            ${statusLabels[v.status] || "未掌握"}
          </button>
          ${
            v.lessonNumber
              ? `<button class="mini-btn" data-jump-lesson="${v.lessonNumber}">来自第 ${v.lessonNumber} 课 →</button>`
              : ""
          }
        </div>
      </div>
    `
    )
    .join("");
}

function renderQuiz() {
  const box = $("#quizBox");
  const pool = state.vocabList.filter((v) => v.status !== "mastered");
  const list = pool.length ? pool : state.vocabList;

  if (!list.length) {
    box.innerHTML = `<div class="empty-state">请先在课文中收藏一些生词，再来开启闪卡与听写自测！</div>`;
    return;
  }

  const item = list[state.quizIdx % list.length];
  box.innerHTML = `
    <div class="quiz-card">
      <div style="font-size:12px;color:var(--ink-muted)">第 ${(state.quizIdx % list.length) + 1} / ${list.length} 词</div>
      <div class="quiz-word">${escapeHtml(item.word)}</div>
      <div class="quiz-ipa">${escapeHtml(item.uk || "")} ${item.us ? `· ${escapeHtml(item.us)}` : ""}</div>
      <button class="primary-btn" id="quizSpeakBtn">🔊 听发音</button>
      ${
        state.quizRevealed
          ? `<div class="quiz-answer">
              <div class="usage-meaning">${escapeHtml(item.meaning || "")}</div>
              ${item.example ? `<div style="font-size:12.5px;color:var(--ink-muted);margin-top:6px;font-style:italic">${escapeHtml(item.example)}</div>` : ""}
            </div>
            <div class="quiz-actions">
              <button class="secondary-btn" id="quizLearningBtn">再练一次</button>
              <button class="primary-btn" id="quizMasteredBtn" style="background:var(--green)">✓ 已掌握，下一词</button>
            </div>`
          : `<button class="secondary-btn" id="quizRevealBtn">查看释义与例句</button>`
      }
    </div>
  `;

  $("#quizSpeakBtn").onclick = () => playText(item.word);
  if ($("#quizRevealBtn")) {
    $("#quizRevealBtn").onclick = () => {
      state.quizRevealed = true;
      renderQuiz();
    };
  }
  if ($("#quizLearningBtn")) {
    $("#quizLearningBtn").onclick = async () => {
      await changeVocab("PATCH", item.word, { status: "learning" });
      await loadVocabBook();
      state.quizIdx += 1;
      state.quizRevealed = false;
      renderQuiz();
    };
  }
  if ($("#quizMasteredBtn")) {
    $("#quizMasteredBtn").onclick = async () => {
      await changeVocab("PATCH", item.word, { status: "mastered" });
      await loadVocabBook();
      state.quizIdx += 1;
      state.quizRevealed = false;
      renderQuiz();
    };
  }
}

function exportVocabCsv() {
  if (!state.vocabList.length) return showToast("生词本为空");
  const header = "Word,UK IPA,US IPA,POS,Meaning,Lesson,Status\n";
  const rows = state.vocabList
    .map((v) =>
      [v.word, v.uk, v.us, v.pos, v.meaning, v.lessonNumber || "", v.status]
        .map((c) => `"${String(c || "").replace(/"/g, '""')}"`)
        .join(",")
    )
    .join("\n");
  const blob = new Blob(["\uFEFF" + header + rows], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "新概念英语第一册_生词本.csv";
  a.click();
}

// ============================================================================
// Progress Persistence
// ============================================================================
async function loadProgress() {
  const prog = staticSite ? localData("progress", {}) : await readJSON("/api/progress");
  state.completedLessons = new Set(prog.completedLessons || []);
  state.accent = ["uk", "us"].includes(prog.accent) ? prog.accent : "us";
  if (typeof prog.speed === "number" && prog.speed >= 0.5 && prog.speed <= 1.5) {
    state.speed = prog.speed;
  } else if (typeof prog.rate === "string" && /^[+-]\d+%$/.test(prog.rate)) {
    state.speed = Math.max(0.5, Math.min(1.5, 1 + parseInt(prog.rate, 10) / 100));
  }
  updateSpeedUI();
  updateAccentUI();
  updateProgressUI();
  return prog;
}

async function saveProgress(patch) {
  if (staticSite) return saveLocal("progress", { ...localData("progress", {}), ...patch });
  await fetch("/api/progress", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

function updateProgressUI() {
  $("#progressText").textContent = `已学 ${state.completedLessons.size}/144 课`;
}

function updateAccentUI() {
  $$(".accent-btn").forEach((b) => b.classList.toggle("active", b.dataset.accent === state.accent));
}

// ============================================================================
// Event Bindings & Init
// ============================================================================
function setCatalog(open) {
  $("#sidebar").classList.toggle("open", open);
  $("#sidebarToggle").setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("catalog-open", open);
  if (open) {
    stopAudio();
    $("#lessonList .active")?.scrollIntoView({ block: "nearest" });
  }
}

function bindEvents() {
  $("#catalogShade").onclick = () => setCatalog(false);
  $("#floatingStop").onclick = stopAudio;
  window.addEventListener("scroll", () => {
    if (state.isPlayingFull) updateFloatingStop();
  }, { passive: true });
  $("#retryAudio").onclick = retryClip;
  // A late WeChat bridge may permit a previously blocked playback request.
  document.addEventListener("WeixinJSBridgeReady", retryClip, { once: true });
  window.addEventListener("pagehide", stopAudio);
  // Accent switcher
  $$(".accent-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state.accent === btn.dataset.accent) return;
      stopAudio();
      state.accent = btn.dataset.accent;
      updateAccentUI();
      saveProgress({ accent: state.accent });
      const labels = { uk: "英式女声", us: "美式女声" };
      showToast(`已切换为${labels[state.accent]}`);
    });
  });

  // Continuous speed slider (0.5x - 1.5x)
  const speedRange = $("#speedRange");
  speedRange.addEventListener("input", (e) => {
    state.speed = parseFloat(e.target.value);
    updateSpeedUI();
  });
  speedRange.addEventListener("change", () => {
    saveProgress({ speed: state.speed });
    showToast(`语速已调整为 ${state.speed.toFixed(2)}x`);
  });
  $("#speedValue").addEventListener("dblclick", () => {
    state.speed = 1.0;
    updateSpeedUI();
    saveProgress({ speed: 1.0 });
    showToast("语速已恢复为 1.00x");
  });

  // Sidebar search & filter
  $("#lessonSearch").addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    renderSidebar();
  });

  $$(".filter-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      $$(".filter-tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      state.filter = tab.dataset.filter;
      renderSidebar();
    });
  });

  $("#lessonList").addEventListener("click", (e) => {
    const item = e.target.closest(".lesson-item");
    if (item) openLesson(Number(item.dataset.num));
  });

  $("#sidebarToggle").addEventListener("click", () => {
    setCatalog(!$("#sidebar").classList.contains("open"));
  });

  // Lesson navigation & audio controls
  $("#prevLessonBtn").addEventListener("click", () => {
    if (state.currentLesson && state.currentLesson.lessonNumber > 1) {
      openLesson(state.currentLesson.lessonNumber - 1);
    }
  });

  $("#nextLessonBtn").addEventListener("click", () => {
    if (state.currentLesson && state.currentLesson.lessonNumber < 144) {
      openLesson(state.currentLesson.lessonNumber + 1);
    }
  });

  $("#playFullBtn").addEventListener("click", () => playFullLesson());
  $("#stopAudioBtn").addEventListener("click", stopAudio);

  $("#loopToggleBtn").addEventListener("click", () => {
    state.loopFull = !state.loopFull;
    if (state.isPlayingFull && state.currentLesson.cues) state.audio.loop = state.loopFull;
    $("#loopToggleBtn").classList.toggle("active", state.loopFull);
    $("#loopToggleBtn").textContent = state.loopFull ? "🔁 循环: 开" : "🔁 循环: 关";
  });

  $("#transToggleBtn").addEventListener("click", () => toggleReadingView("showTranslation"));
  $("#illusToggleBtn").addEventListener("click", () => toggleReadingView("showIllustrations"));

  $("#playQuestionBtn").addEventListener("click", () => {
    if (state.currentLesson?.questionEn) playText(state.currentLesson.questionEn);
  });

  $("#markCompleteBtn").addEventListener("click", async () => {
    const num = state.currentLesson?.lessonNumber;
    if (!num) return;
    if (state.completedLessons.has(num)) {
      state.completedLessons.delete(num);
    } else {
      state.completedLessons.add(num);
      showToast(`🎉 恭喜完成第 ${num} 课！`);
    }
    await saveProgress({ completedLessons: Array.from(state.completedLessons) });
    updateProgressUI();
    renderSidebar();
    const isDone = state.completedLessons.has(num);
    $("#markCompleteBtn").classList.toggle("done", isDone);
    $("#markCompleteBtn").textContent = isDone ? "✓ 已学完本课" : "✓ 标记已学";
  });

  $("#closeFigureModal").addEventListener("click", () => $("#figureModal").classList.add("hidden"));
  $("#figureModal").addEventListener("click", (e) => {
    if (e.target.id === "figureModal") $("#figureModal").classList.add("hidden");
  });

  // Delegated clicks inside main content (word click, line play, usage speak, add vocab)
  $("#mainContent").addEventListener("click", async (e) => {
    const wordEl = e.target.closest(".word-token");
    if (wordEl) return handleWordClick(wordEl, e);

    const linePlay = e.target.closest("[data-play-line]");
    if (linePlay) return playSingleLine(Number(linePlay.dataset.playLine));

    const speakEl = e.target.closest("[data-speak]");
    if (speakEl) return playText(speakEl.dataset.speak);

    const addBtn = e.target.closest(".usage-add-btn");
    if (addBtn) {
      const w = addBtn.dataset.word;
      if (state.vocabMap.has(w.toLowerCase())) {
        return removeWordFromVocab(w);
      }
      const card = (state.currentLesson?.usageSummary || []).find((u) => u.word === w);
      if (card) {
        return addWordToVocab({
          word: card.word,
          uk: card.uk || "",
          us: card.us || "",
          pos: card.pos || "",
          meaning: card.meaning,
          lessonNumber: state.currentLesson.lessonNumber,
          example: card.example || "",
        });
      }
    }
  });

  // Add all lesson words
  $("#addAllLessonWordsBtn").addEventListener("click", async () => {
    const cards = state.currentLesson?.usageSummary || [];
    let added = 0;
    for (const card of cards) {
      if (!state.vocabMap.has(card.word.toLowerCase())) {
        await changeVocab("POST", card.word, {
            word: card.word,
            uk: card.uk || "",
            us: card.us || "",
            pos: card.pos || "",
            meaning: card.meaning,
            lessonNumber: state.currentLesson.lessonNumber,
            example: card.example || "",
          });
        added += 1;
      }
    }
    await loadVocabBook();
    showToast(added ? `已批量加入 ${added} 个本课生词` : "本课生词已全部在生词本中");
  });

  // Detail tabs
  $$(".detail-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchDetailTab(btn.dataset.tab));
  });

  // Popover controls
  $("#popClose").addEventListener("click", closePopover);
  $("#popPlayUk").addEventListener("click", () => {
    if (state.activeWordData) playText(state.activeWordData.displayWord || state.activeWordData.word, "uk");
  });
  $("#popPlayUs").addEventListener("click", () => {
    if (state.activeWordData) playText(state.activeWordData.displayWord || state.activeWordData.word, "us");
  });
  $("#popVocabBtn").addEventListener("click", () => {
    const d = state.activeWordData;
    if (!d) return;
    const w = d.displayWord || d.word;
    if (state.vocabMap.has(w.toLowerCase())) {
      removeWordFromVocab(w);
    } else {
      const meaning = d.meaning;
      addWordToVocab({
        word: w,
        uk: d.uk || "",
        us: d.us || "",
        pos: d.bookPos || (d.defs?.[0]?.pos || ""),
        meaning,
        lessonNumber: state.currentLesson?.lessonNumber || null,
        example: d.example || "",
      });
    }
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest("#wordPopover") && !e.target.closest(".word-token")) {
      closePopover();
    }
  });

  // Vocabulary Drawer controls
  const openDrawer = () => {
    setCatalog(false);
    stopAudio();
    $("#vocabBackdrop").classList.remove("hidden");
    $("#vocabDrawer").classList.remove("hidden");
    renderVocabDrawer();
  };
  const closeDrawer = () => {
    $("#vocabBackdrop").classList.add("hidden");
    $("#vocabDrawer").classList.add("hidden");
  };

  $("#openVocabBtn").addEventListener("click", openDrawer);
  $("#closeVocabBtn").addEventListener("click", closeDrawer);
  $("#vocabBackdrop").addEventListener("click", closeDrawer);

  $$(".drawer-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      $$(".drawer-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const mode = btn.dataset.mode;
      $("#vocabListView").classList.toggle("hidden", mode !== "list");
      $("#vocabQuizView").classList.toggle("hidden", mode !== "quiz");
      if (mode === "quiz") {
        state.quizRevealed = false;
        renderQuiz();
      }
    });
  });

  $("#vocabSearchInput").addEventListener("input", renderVocabDrawer);
  $("#vocabStatusFilter").addEventListener("change", renderVocabDrawer);
  $("#exportVocabBtn").addEventListener("click", exportVocabCsv);

  $("#vocabItems").addEventListener("click", (e) => {
    const speak = e.target.closest("[data-speak]");
    if (speak) return playText(speak.dataset.speak);

    const del = e.target.closest("[data-del-vocab]");
    if (del) return removeWordFromVocab(del.dataset.delVocab);

    const cyc = e.target.closest("[data-cycle-status]");
    if (cyc) return cycleWordStatus(cyc.dataset.cycleStatus, cyc.dataset.cur);

    const jump = e.target.closest("[data-jump-lesson]");
    if (jump) {
      closeDrawer();
      openLesson(Number(jump.dataset.jumpLesson));
    }
  });
}

async function init() {
  applyReadingView();
  bindEvents();
  const prog = await loadProgress();
  const [recordings] = await Promise.all([
    staticSite ? readJSON("./audio/index.json?v=2") : null,
    loadLessonsIndex(), loadVocabBook(),
  ]);
  state.recordings = recordings;
  await openLesson(prog.lastLesson || 1);
}

init().catch(() => { $("#lessonTitleEn").textContent = "加载失败，请刷新页面重试"; });
