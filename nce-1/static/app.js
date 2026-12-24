/* 新概念英语第一册 · 交互式学习平台 Frontend */

const state = {
  lessonsIndex: [],
  currentLesson: null,
  accent: "zh", // 默认中式女声 (zh | uk | us)
  rate: "+0%",
  showTranslation: true,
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
  // Even-lesson illustration mode ("cards" | "sheet")
  illusMode: "cards",
  currentMedia: null,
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
  const speed = staticSite ? 1 + parseInt(state.rate, 10) / 100 : 1;
  state.audio.defaultPlaybackRate = speed;
  state.audio.playbackRate = speed;
}

function playClip(text, accent, session, lesson = null) {
  const audio = state.audio;
  const query = encodeURIComponent(text.trim());
  const id = lesson ? `lesson-${lesson.lessonNumber}` : state.recordings?.[text.trim().replace(/\s+/g, " ").toLowerCase()];
  const url = staticSite
    ? `./audio/${accent}/${id}.mp3${accent === "zh" ? "?v=2" : ""}`
    : `/api/tts?text=${query}&accent=${accent}&rate=${encodeURIComponent(state.rate)}`;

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
        utterance.lang = accent === "zh" && /[0-9]/.test(text)
          ? "en-GB" : { uk: "en-GB", us: "en-US", zh: "zh-CN" }[accent];
        utterance.rate = 1 + parseInt(state.rate, 10) / 100;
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
  $("#popPos").textContent = "";
  $("#popUk").textContent = "...";
  $("#popUs").textContent = "...";
  $("#popDefs").innerHTML = `<div class="def-row">查询词典中...</div>`;
  $("#popPhrases").classList.add("hidden");
  $("#popForms").classList.add("hidden");

  try {
    const data = await lookupWord(rawWord);
    if (wordEl !== state.selectedToken) return;
    state.activeWordData = {
      ...data,
      displayWord: rawWord,
      example: wordEl.closest(".line-row")?.querySelector(".line-en")?.textContent?.trim() || "",
    };
    renderPopoverData(state.activeWordData);
    requestAnimationFrame(() => { if (state.selectedToken === wordEl) positionPopover(wordEl.getBoundingClientRect()); });
  } catch (e) {
    if (state.selectedToken !== wordEl) return;
    $("#popDefs").innerHTML = `<div class="def-row">词典加载失败</div>`;
  }
}

function renderPopoverData(data) {
  $("#popWord").textContent = data.displayWord || data.word;
  const firstPos = data.bookPos || (data.defs && data.defs[0]?.pos) || "";
  $("#popPos").textContent = firstPos;
  $("#popPos").classList.toggle("hidden", !firstPos);
  $("#popUk").textContent = data.uk || "/-/";
  $("#popUs").textContent = data.us || data.uk || "/-/";

  const defs = data.defs || [];
  let defsHtml = "";
  if (defs.length) {
    defsHtml = defs
      .map(
        (d) =>
          `<div class="def-row"><span class="def-pos">${escapeHtml(d.pos || "")}</span><span>${escapeHtml(d.zh || "")}</span></div>`
      )
      .join("");
  } else if (data.bookMeaning) {
    defsHtml = `<div class="def-row"><span>${escapeHtml(data.bookMeaning)}</span></div>`;
  } else {
    defsHtml = `<div class="def-row">暂无释义</div>`;
  }
  $("#popDefs").innerHTML = defsHtml;

  if (data.phrases && data.phrases.length) {
    $("#popPhrases").innerHTML =
      `<strong>常用搭配：</strong><br>` +
      data.phrases.map((p) => `• <b>${escapeHtml(p.en)}</b> ${escapeHtml(p.zh)}`).join("<br>");
    $("#popPhrases").classList.remove("hidden");
  } else {
    $("#popPhrases").classList.add("hidden");
  }

  if (data.forms && data.forms.length) {
    $("#popForms").innerHTML = `<strong>词形：</strong>${escapeHtml(data.forms.join(" · "))}`;
    $("#popForms").classList.remove("hidden");
  } else {
    $("#popForms").classList.add("hidden");
  }

  updatePopoverVocabBtn();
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

  // Even-Lesson Illustrations (Scheme 1 & Scheme 2)
  if (!lesson.isOdd) {
    $("#illusSection").classList.remove("hidden");
    $("#illusContent").innerHTML = `<div class="empty-state">正在加载本课情景插图...</div>`;
    state.currentMedia = null;
    readJSON(staticSite ? `./figures/${lesson.lessonNumber}.json` : `/api/lesson-media/${lesson.lessonNumber}`)
      .then((media) => {
        if (state.currentLesson?.lessonNumber !== lesson.lessonNumber) return;
        state.currentMedia = media;
        renderLessonMedia();
      })
      .catch(() => {
        if (state.currentLesson !== lesson) return;
        $("#illusContent").innerHTML = `<div class="empty-state">插图加载失败</div>`;
      });
  } else {
    state.currentMedia = null;
    $("#illusSection").classList.add("hidden");
  }

  // Interactive Lines
  const linesEl = $("#linesList");
  const trans = lesson.translation || [];
  if (lesson.lines && lesson.lines.length) {
    const exactPair = lesson.isOdd && trans.length === lesson.lines.length;
    let html = lesson.lines
      .map((ln, idx) => {
        const spk = ln.speaker ? `<span class="speaker-tag">${escapeHtml(ln.speaker)}</span>` : "";
        const pairedZh =
          exactPair && trans[idx]
            ? `<div class="line-zh ${state.showTranslation ? "" : "hidden"}">${escapeHtml(trans[idx])}</div>`
            : "";
        return `
          <div class="line-row" data-idx="${idx}">
            <button class="line-play-btn" data-play-line="${idx}" title="朗读整句">🔊</button>
            <div class="line-body">
              <div class="line-en">${spk}${renderClickableText(ln.text)}</div>
              ${pairedZh}
            </div>
          </div>
        `;
      })
      .join("");
    if (!exactPair && trans.length) {
      html += `
        <div class="line-zh ${state.showTranslation ? "" : "hidden"}" style="margin-top:12px;padding:12px 14px;background:#f8f5ec;border-radius:10px;border:1px solid var(--border);">
          <div style="font-weight:700;color:var(--accent);margin-bottom:6px;font-size:12.5px;">🇨🇳 参考译文</div>
          ${trans.map((t) => `<div style="margin-bottom:4px;">${escapeHtml(t)}</div>`).join("")}
        </div>
      `;
    }
    linesEl.innerHTML = html;
  } else {
    linesEl.innerHTML = `<div class="empty-state">本课以看图句型操练为主，可点击上方「📖 原书扫描」查看原图，或在下方查看本课词汇与书面练习。</div>`;
  }

  // Vocabulary & Usage Summary Cards below the text
  const usageCards = lesson.usageSummary || [];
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
        const noteHtml = u.noteTip ? `<div class="usage-note">💡 ${escapeHtml(u.noteTip)}</div>` : "";

        return `
          <div class="usage-card">
            <div class="usage-top">
              <div class="usage-word-group">
                <span class="usage-word" data-speak="${escapeHtml(u.word)}" title="点击朗读">${escapeHtml(u.word)}</span>
                ${u.pos ? `<span class="usage-pos">${escapeHtml(u.pos)}</span>` : ""}
              </div>
              <div class="usage-actions">
                <button class="tiny-icon-btn" data-speak="${escapeHtml(u.word)}" title="朗读单词">🔊</button>
                <button class="tiny-icon-btn usage-add-btn ${saved ? "saved" : ""}" data-word="${escapeHtml(u.word)}">${saved ? "✓ 已收藏" : "+ 生词本"}</button>
              </div>
            </div>
            <div class="usage-ipa">
              ${u.uk ? `<span>英 ${escapeHtml(u.uk)}</span>` : ""}
              ${u.us ? `<span>美 ${escapeHtml(u.us)}</span>` : ""}
            </div>
            <div class="usage-meaning">${escapeHtml(u.meaning || u.bookMeaning || "")}</div>
            ${phrasesHtml}
            ${formsHtml}
            ${exHtml}
            ${noteHtml}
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
  const defaultTab = lesson.notes?.length ? "notes" : lesson.exercises?.length ? "exercises" : "translation";
  switchDetailTab(defaultTab);

  renderSidebar();
  setCatalog(false);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderLessonMedia() {
  const media = state.currentMedia;
  if (!media) return;
  const container = $("#illusContent");
  $$(".illus-mode-btn").forEach((b) => b.classList.toggle("active", b.dataset.illusMode === state.illusMode));

  if (state.illusMode === "cards") {
    if (media.cards && media.cards.length >= 2) {
      $("#illusSubText").textContent = `共 ${media.cards.length} 张卡片，点带有图注的图片听发音，点单词查释义`;
      container.innerHTML = `<div class="illus-cards-grid">${media.cards
        .map((c) => {
          const speakAttr = c.caption ? `data-speak="${escapeHtml(c.caption)}"` : "";
          return `
            <div class="illus-card">
              <div class="illus-img-wrap" ${speakAttr} title="${c.caption ? "点击图片朗读句子" : "情景插图"}">
                ${c.number ? `<span class="illus-num-badge">${escapeHtml(c.number)}</span>` : ""}
                <img src="${c.imageUrl}" alt="图 ${c.number || c.index + 1}" loading="lazy" />
              </div>
              ${
                c.caption
                  ? `<div class="illus-caption-row">
                      <button class="line-play-btn small" data-speak="${escapeHtml(c.caption)}" title="朗读该句">🔊</button>
                      <div class="illus-caption-text">${renderClickableText(c.caption)}</div>
                    </div>`
                  : `<div class="hint-text" style="text-align:center;">看图练习（结合本课句型造句）</div>`
              }
            </div>
          `;
        })
        .join("")}</div>`;
      return;
    }
    // Fallback to sheet if page has no bordered grid
    $("#illusSubText").textContent = "本课显示原书插图，点图片放大查看";
  } else {
    $("#illusSubText").textContent = "点图片放大查看，向下滑动可点读句型";
  }

  container.innerHTML = `
    <div class="illus-sheet-wrap">
      <img src="${media.sheetUrl}" alt="Lesson ${media.lessonNumber} 插图" id="illusSheetImg" title="点击放大查看" />
    </div>
  `;
  const img = $("#illusSheetImg");
  if (img) {
    img.onclick = () => {
      $("#pdfModalTitle").textContent = `Lesson ${media.lessonNumber} · 高清原书插图`;
      $("#pdfModalBody").innerHTML = `<img src="${media.sheetUrl}" alt="高清插图" />`;
      $("#pdfModal").classList.remove("hidden");
    };
  }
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
  state.vocabList = staticSite ? localData("vocab", []) : await readJSON("/api/vocab");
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
            <span class="usage-pos">${escapeHtml(v.pos || "")}</span>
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
              <div><strong>${escapeHtml(item.pos || "")}</strong> ${escapeHtml(item.meaning || "")}</div>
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
  state.accent = ["uk", "us", "zh"].includes(prog.accent) ? prog.accent : "zh";
  if (staticSite && prog.rate) {
    state.rate = prog.rate;
    $("#speedSelect").value = prog.rate;
  }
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
      const labels = { zh: "中式女声", uk: "英式女声", us: "美式女声" };
      showToast(`已切换为${labels[state.accent]}`);
    });
  });

  // Speed selector
  $("#speedSelect").addEventListener("change", (e) => {
    state.rate = e.target.value;
    if (staticSite) {
      setPlaybackSpeed();
      saveProgress({ rate: state.rate });
    }
    showToast(`语速已调整为 ${e.target.options[e.target.selectedIndex].text}`);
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

  $("#transToggleBtn").addEventListener("click", () => {
    state.showTranslation = !state.showTranslation;
    $("#transToggleBtn").classList.toggle("active", state.showTranslation);
    $("#transToggleBtn").textContent = state.showTranslation ? "译文: 开" : "译文: 关";
    $$(".line-zh").forEach((el) => el.classList.toggle("hidden", !state.showTranslation));
  });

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

  // Original PDF page preview modal
  $("#viewPdfBtn").addEventListener("click", () => {
    stopAudio();
    const pages = state.currentLesson?.pdfPages || [];
    if (!pages.length) return;
    $("#pdfModalTitle").textContent = `Lesson ${state.currentLesson.lessonNumber} · 原书扫描页 (PDF 第 ${pages.join(", ")} 页)`;
    $("#pdfModalBody").innerHTML = pages
      .map((p) => `<img src="${staticSite ? `./pages/${p}.png` : `/api/page-image/${p}`}" alt="PDF 第 ${p} 页" loading="lazy" />`)
      .join("");
    $("#pdfModal").classList.remove("hidden");
  });

  $("#closePdfModal").addEventListener("click", () => $("#pdfModal").classList.add("hidden"));
  $("#pdfModal").addEventListener("click", (e) => {
    if (e.target.id === "pdfModal") $("#pdfModal").classList.add("hidden");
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
          meaning: card.meaning || card.bookMeaning || "",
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
            meaning: card.meaning || card.bookMeaning || "",
            lessonNumber: state.currentLesson.lessonNumber,
            example: card.example || "",
          });
        added += 1;
      }
    }
    await loadVocabBook();
    showToast(added ? `已批量加入 ${added} 个本课生词` : "本课生词已全部在生词本中");
  });

  // Even-lesson illustration mode toggle (Scheme 1 vs Scheme 2)
  $$(".illus-mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.illusMode = btn.dataset.illusMode;
      renderLessonMedia();
    });
  });

  // Detail tabs
  $$(".detail-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchDetailTab(btn.dataset.tab));
  });

  // Popover controls
  $("#popClose").addEventListener("click", closePopover);
  $("#popPlayZh")?.addEventListener("click", () => {
    if (state.activeWordData) playText(state.activeWordData.displayWord || state.activeWordData.word, "zh");
  });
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
      const meaning = (d.defs || []).map((x) => (x.pos ? `${x.pos} ${x.zh}` : x.zh)).join("；") || d.bookMeaning || "";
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
