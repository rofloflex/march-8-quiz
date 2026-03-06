(() => {
  const LS_KEY = "svoya_igra_state_v2";

  // ---------- helpers ----------
  const $ = (id) => document.getElementById(id);
  const norm = (s) => (s || "").trim();
  const uniq = (arr) => Array.from(new Set(arr));
  const sortNumAsc = (a, b) => a - b;

  function animateOnce(el, cls) {
    if (!el) return;
    el.classList.remove(cls);
    // restart animation
    void el.offsetWidth;
    el.classList.add(cls);
  }

  function setAnswerStatus(text, cls) {
    const el = $("answerResult");
    if (!el) return;
    el.textContent = text || "";
    el.className = "answer-result" + (cls ? (" " + cls) : "");
  }

  function setStatus(t) { $("status").textContent = t; }

  // ---------- load questions ----------
  async function loadQuestions() {
    const res = await fetch("/questions/questions.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`Не удалось загрузить questions.json: ${res.status}`);
    const data = await res.json();

    if (!data || !Array.isArray(data.categories)) {
      throw new Error("Неверный формат questions.json: нет categories");
    }

    data.categories.forEach((c) => {
      if (!c || typeof c.name !== "string" || !Array.isArray(c.questions)) {
        throw new Error("Неверный формат categories: ожидается {name, questions[]}");
      }
    });

    return data;
  }

  // ---------- state ----------
  function defaultState() {
    return {
      version: 2,
      view: "reg", // reg | game
      teams: [{ name: "", score: 0 }, { name: "", score: 0 }], // 2..6
      categories: [],
      values: [],
      used: {},        // key -> bool
      history: [],     // undo stack
      cellResults: {}  // key -> {status:"correct"|"wrong", teamName}
    };
  }

  function readState() {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    try {
      const st = JSON.parse(raw);
      if (!st || st.version !== 2) return null;
      if (!Array.isArray(st.teams) || !Array.isArray(st.history)) return null;
      if (!st.cellResults || typeof st.cellResults !== "object") st.cellResults = {};
      return st;
    } catch {
      return null;
    }
  }

  function writeState() {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
  }

  function validTeamNames(names) {
    if (names.length < 2 || names.length > 6) return false;
    if (names.some((n) => n.length === 0)) return false;
    return new Set(names).size === names.length;
  }

  function makeKey(catIdx, value) { return `${catIdx}_${value}`; }

  // ---------- in-memory ----------
  let qdata = null;          // loaded JSON
  let qmap = new Map();      // key -> question object
  let state = null;

  // ---------- timers ----------
  let catTimers = [];        // category timers by index
  let catAnswerTimers = [];  // category answer timers by index
  let timerId = null;
  let timerInitialSec = 15;
  let timerRemaining = 15;
  let timerRunning = false;

  // answer (scoring) timer
  let ansTimerId = null;
  let ansTimerInitialSec = 10;
  let ansTimerRemaining = 10;

  function stopMediaInModal() {
    const box = $("mediaBox");
    if (!box) return;
    box.querySelectorAll("audio, video").forEach((el) => {
      try {
        el.pause();
        el.currentTime = 0;
      } catch {}
    });
  }

  function timerRender() {
    if ($("timerLabel")) $("timerLabel").textContent = `${timerRemaining} сек`;
  }

  function timerStop() {
    if (timerId) clearInterval(timerId);
    timerId = null;
    timerRunning = false;
  }

  function timerReset(toSec = timerInitialSec) {
    timerStop();
    timerRemaining = Math.max(0, Math.floor(toSec));
    timerRender();
  }

  function timerStart() {
    if (timerRunning) return;
    timerRunning = true;

    // first start: reveal question
    if (modalPhase === "ready") {
      setModalPhase("asking");
    }

    timerId = setInterval(() => {
      timerRemaining -= 1;
      if (timerRemaining <= 0) {
        timerRemaining = 0;
        timerRender();
        timerStop();
        // по окончанию — стоп медиа
        stopMediaInModal();
        // прячем вопрос и даём начислить
        setModalPhase("scoring");
        return;
      }
      timerRender();
    }, 1000);
  }

  function timerPause() {
    timerStop();
  }

  // ---------- answer timer (during scoring) ----------
  function ansTimerRender() {
    const row = $("ansTimerRow");
    const lab = $("ansTimerLabel");
    if (!row || !lab) return;
    lab.textContent = `${ansTimerRemaining} сек`;
  }

  function ansTimerStop() {
    if (ansTimerId) clearInterval(ansTimerId);
    ansTimerId = null;
  }

  function ansTimerReset(toSec = ansTimerInitialSec) {
    ansTimerStop();
    ansTimerRemaining = Math.max(0, Math.floor(toSec));
    ansTimerRender();
  }

  function autoNobodyShowAnswer() {
    // Treat as "Никому" and show correct answer; user closes manually
    if (modalPhase !== "scoring") return;

    ansTimerStop();
    applyOutcome({ kind: "nobody", auto: true });
  }

  function ansTimerStart() {
    ansTimerReset(ansTimerInitialSec);
    ansTimerId = setInterval(() => {
      ansTimerRemaining -= 1;
      if (ansTimerRemaining <= 0) {
        ansTimerRemaining = 0;
        ansTimerRender();
        ansTimerStop();
        autoNobodyShowAnswer();
        return;
      }
      ansTimerRender();
    }, 1000);
  }

  // ---------- build question map + board meta ----------
  function applyQuestionsToState(data) {
    const categories = data.categories.map((c) => c.name);

    // timers by category (can be undefined)
    catTimers = data.categories.map((c) => Number(c.timer));
    catAnswerTimers = data.categories.map((c) => Number(c.answer_timer));

    // union of all values across categories
    const values = uniq(
      data.categories.flatMap((c) => c.questions.map((q) => Number(q.value)))
    ).filter((v) => Number.isFinite(v)).sort(sortNumAsc);

    // map questions by (categoryIndex, value)
    qmap = new Map();
    data.categories.forEach((cat, ci) => {
      cat.questions.forEach((q) => {
        const v = Number(q.value);
        if (!Number.isFinite(v)) return;
        qmap.set(makeKey(ci, v), q);
      });
    });

    state.categories = categories;
    state.values = values;

    // ensure used keys exist
    for (let ci = 0; ci < categories.length; ci++) {
      for (const v of values) {
        const k = makeKey(ci, v);
        if (state.used[k] === undefined) state.used[k] = false;
      }
    }

    // drop used keys that no longer exist (optional)
    Object.keys(state.used).forEach((k) => {
      const [ciStr, vStr] = k.split("_");
      const ci = Number(ciStr), v = Number(vStr);
      if (!Number.isFinite(ci) || !Number.isFinite(v)) return;
      if (ci < 0 || ci >= categories.length) delete state.used[k];
      else if (!values.includes(v)) delete state.used[k];
    });

    // drop cell results for removed cells
    if (!state.cellResults || typeof state.cellResults !== "object") state.cellResults = {};
    Object.keys(state.cellResults).forEach((k) => {
      const [ciStr, vStr] = k.split("_");
      const ci = Number(ciStr), v = Number(vStr);
      if (!Number.isFinite(ci) || !Number.isFinite(v)) return delete state.cellResults[k];
      if (ci < 0 || ci >= categories.length) delete state.cellResults[k];
      else if (!values.includes(v)) delete state.cellResults[k];
    });
  }

  // ---------- UI: registration ----------
  function renderTeamInputs() {
    const wrap = $("teamInputs");
    wrap.innerHTML = "";

    state.teams.forEach((t, idx) => {
      const box = document.createElement("div");

      const label = document.createElement("label");
      label.textContent = `Команда ${idx + 1}`;

      const input = document.createElement("input");
      input.value = t.name || "";
      input.placeholder = `Название команды ${idx + 1}`;
      input.addEventListener("input", () => {
        state.teams[idx].name = input.value;
        writeState();
        syncRegButtons();
      });

      box.appendChild(label);
      box.appendChild(input);
      wrap.appendChild(box);
    });

    syncRegButtons();
  }

  function syncRegButtons() {
    $("btnAddTeam").disabled = state.teams.length >= 6;
    $("btnRemoveTeam").disabled = state.teams.length <= 2;

    const names = state.teams.map((t) => norm(t.name));
    $("btnRegSave").disabled = !validTeamNames(names);
  }

  // ---------- UI: game ----------
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  function renderScoreboard() {
    const sb = $("scoreboard");
    sb.innerHTML = "";

    const sorted = state.teams
      .map((t, idx) => ({ ...t, _idx: idx }))
      .sort((a, b) => (b.score - a.score) || (a._idx - b._idx));

    for (const t of sorted) {
      const div = document.createElement("div");
      div.className = "team";
      div.innerHTML =
        `<h3 title="${escapeHtml(t.name)}">${escapeHtml(t.name)}</h3>` +
        `<div class="score">${t.score}</div>`;
      sb.appendChild(div);
    }
  }

  function renderBoard() {
    const table = $("board");
    table.innerHTML = "";

    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    state.categories.forEach((cat) => {
      const th = document.createElement("th");
      th.textContent = cat;
      hr.appendChild(th);
    });
    thead.appendChild(hr);

    const tbody = document.createElement("tbody");
    for (const v of state.values) {
      const tr = document.createElement("tr");
      for (let ci = 0; ci < state.categories.length; ci++) {
        const td = document.createElement("td");
        const k = makeKey(ci, v);
        const hasQ = qmap.has(k);
        const used = !!state.used[k];

        const btn = document.createElement("button");
        const res = state.cellResults?.[k];
        const extraCls = res?.status ? (" " + res.status) : "";
        btn.className = "cellbtn" + (used ? " used" : "") + (!hasQ ? " missing" : "") + extraCls;
        const teamLine = res?.teamName ? `<span class="cell-team">${escapeHtml(res.teamName)}</span>` : "";
        btn.innerHTML = `${v}${teamLine}`;
        btn.disabled = used || !hasQ;
        btn.onclick = () => openQuestion(ci, v);

        td.appendChild(btn);
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }

    table.appendChild(thead);
    table.appendChild(tbody);
  }

  function updateUndoButton() {
    $("btnUndo").disabled = !(state.history && state.history.length > 0);
  }

  // ---------- modal ----------
  let currentKey = null;
  let currentValue = null;
  let currentCatIdx = null;
  let currentQuestion = null;

  // phases: ready -> asking -> scoring -> answer
  let modalPhase = "ready";

  function setModalPhase(phase) {
    const prevPhase = modalPhase;
    modalPhase = phase;

    const showQuestion = phase === "asking";
    const showAnswer = phase === "answer";
    const canScore = phase === "scoring";

    // hint
    if (phase !== "answer") setAnswerStatus("", "");
    if (phase === "ready") {
      $("qHint").textContent = "Нажмите «Старт», чтобы показать вопрос.";
    } else if (phase === "asking") {
      $("qHint").textContent = "";
    } else if (phase === "scoring") {
      $("qHint").textContent = "Время вышло. Начислите баллы (или «Никому»). Правильный ответ покажем по кнопке «Показать ответ».";
    } else if (phase === "answer") {
      $("qHint").textContent = "";
    }

    // question/media
    if (phase === "asking" && prevPhase !== "asking") {
      animateOnce($("qText"), "reveal");
      animateOnce($("mediaBox"), "reveal");
    }
    $("qText").style.display = showQuestion ? "block" : "none";
    // !!! было "grid", но у тебя CSS flex — ставим flex
    $("mediaBox").style.display = showQuestion ? "flex" : "none";

    // scoring (кнопки начисления доступны всегда)
    $("awardBtns").querySelectorAll("button").forEach((b) => (b.disabled = false));
    $("btnAll").disabled = false;
    $("btnNobody").disabled = false;

    // answer timer row (only in scoring)
    if ($("ansTimerRow")) $("ansTimerRow").style.display = canScore ? "block" : "none";
    if (canScore) {
      // start countdown only when entering scoring
      if (prevPhase !== "scoring") ansTimerStart();
    } else {
      if (prevPhase === "scoring") ansTimerStop();
    }

    // timer buttons
    $("btnTimerStart").disabled = phase === "scoring" || phase === "answer";
    $("btnTimerPause").disabled = phase !== "asking";

    // answer
    $("answerBox").style.display = showAnswer ? "block" : "none";
    // показывать ответ только по кнопке
    if ($("btnShowAnswer")) {
      $("btnShowAnswer").style.display = (phase === "scoring") ? "inline-block" : "none";
      $("btnShowAnswer").disabled = (phase !== "scoring");
    }
    $("btnDone").style.display = showAnswer ? "inline-block" : "none";
  }

  function openQuestion(catIdx, value) {
    currentCatIdx = catIdx;
    currentValue = value;
    currentKey = makeKey(catIdx, value);

    const q = qmap.get(currentKey);
    currentQuestion = q || null;

    // --- timer: question.timer > category.timer > default 15
    const qTimer = Number(q?.timer);
    const cTimer = Number(catTimers[catIdx]);
    timerInitialSec = Number.isFinite(qTimer) ? qTimer : (Number.isFinite(cTimer) ? cTimer : 15);
    timerReset(timerInitialSec); // показываем, но не стартуем

    // --- answer timer: question.answer_timer > category.answer_timer > default 10
    const qAns = Number(q?.answer_timer);
    const cAns = Number(catAnswerTimers[catIdx]);
    ansTimerInitialSec = Number.isFinite(qAns) ? qAns : (Number.isFinite(cAns) ? cAns : 10);
    ansTimerReset(ansTimerInitialSec);

    $("qCat").textContent = `Категория: ${state.categories[catIdx]}`;
    $("qTitle").textContent = `Вопрос за ${value}`;
    $("qValuePill").textContent = value;
    $("qText").textContent = q?.text ?? "";

    // media
    const mediaBox = $("mediaBox");
    mediaBox.innerHTML = "";
    if (q?.image) {
      const img = document.createElement("img");
      img.src = q.image;
      img.alt = "image";
      mediaBox.appendChild(img);
    }
    if (q?.video) {
      const video = document.createElement("video");
      video.src = q.video;
      video.controls = true;
      video.playsInline = true;
      mediaBox.appendChild(video);
    }
    if (q?.audio) {
      const audio = document.createElement("audio");
      audio.src = q.audio;
      audio.controls = true;
      mediaBox.appendChild(audio);
    }

    // award buttons (+ and -)
    const awardBtns = $("awardBtns");
    awardBtns.innerHTML = "";
    state.teams.forEach((t, teamIdx) => {
      const plus = document.createElement("button");
      plus.className = "award-plus";
      plus.textContent = `+${value} → ${t.name}`;
      plus.onclick = () => applyOutcome({ kind: "award_one", teamIdx, delta: +currentValue });
      awardBtns.appendChild(plus);

      const minus = document.createElement("button");
      minus.className = "award-minus";
      minus.textContent = `-${value} → ${t.name}`;
      minus.onclick = () => applyOutcome({ kind: "award_one", teamIdx, delta: -currentValue });
      awardBtns.appendChild(minus);
    });

    $("btnAll").textContent = `Всем +${value}`;
    $("backdrop").style.display = "flex";
    // play opening animation
    $("backdrop").classList.remove("show");
    void $("backdrop").offsetWidth;
    $("backdrop").classList.add("show");

    // start in "ready": question hidden, scoring disabled
    $("aText").textContent = "";
    setModalPhase("ready");
  }

  function closeModal() {
    timerStop();
    ansTimerStop();
    stopMediaInModal();

    $("backdrop").classList.remove("show");
    $("backdrop").style.display = "none";
    currentKey = null;
    currentValue = null;
    currentCatIdx = null;
    currentQuestion = null;
    $("mediaBox").innerHTML = "";
    $("answerBox").style.display = "none";
    $("btnDone").style.display = "none";
  }

  // delta: +currentValue or -currentValue for award_one
  function applyOutcome({ kind, teamIdx = null, delta = null, auto = false }) {
    if (!currentKey) return;
    // if (modalPhase !== "scoring") return;


    const prevScores = state.teams.map((t) => t.score);
    const prevUsed = !!state.used[currentKey];
    const prevCellResult = state.cellResults ? state.cellResults[currentKey] : undefined;

    if (kind === "award_one") {
      const d = (delta === null) ? currentValue : delta;
      state.teams[teamIdx].score += d;
    } else if (kind === "award_all") {
      state.teams.forEach((t) => (t.score += currentValue));
    } else if (kind === "nobody") {
      // no score change
    }

    // state.used[currentKey] = true;

    // save cell visual result (for board coloring + team label)
    if (!state.cellResults || typeof state.cellResults !== "object") state.cellResults = {};
    if (kind === "award_one") {
      const name = state.teams[teamIdx]?.name ?? "";
      state.cellResults[currentKey] = { status: ((delta ?? 0) >= 0 ? "correct" : "wrong"), teamName: name };
    } else if (kind === "award_all") {
      state.cellResults[currentKey] = { status: "correct", teamName: "Все" };
    } else if (kind === "nobody") {
      delete state.cellResults[currentKey];
    }

    state.history.push({
      kind,
      key: currentKey,
      value: currentValue,
      delta,
      teamIdx,
      prevUsed,
      prevScores,
      prevCellResult
    });

    writeState();
    renderScoreboard();
    renderBoard();
    updateUndoButton();

    // show correct answer AFTER scoring
    // status line
    if (kind === "award_one") {
      const name = state.teams[teamIdx]?.name ?? "";
      if ((delta ?? 0) >= 0) {
        setAnswerStatus(`🟢 Команда "${name}" +${currentValue}`, "status-green");
      } else {
        setAnswerStatus(`🔴 Команда "${name}" -${currentValue}`, "status-red");
      }
    } else if (kind === "award_all") {
      setAnswerStatus(`🟢 Всем +${currentValue}`, "status-green");
    } else if (kind === "nobody") {
      if (auto) setAnswerStatus("❌ Ответ никому не засчитан (время вышло)", "status-red");
      else setAnswerStatus("⚪ Никому", "status-gray");
    }
    // ответ НЕ показываем автоматически — только по кнопке «Показать ответ»
  }

  
  function showAnswerFromCurrent() {
    if (!currentQuestion) return;

    // остановим таймер ответа (если идёт)
    ansTimerStop();

    // заполнить блок ответа
    const ans = currentQuestion?.answer ?? "";
    const ansBox = $("aText");
    ansBox.innerHTML = "";

    if (currentQuestion?.answer_image) {
      const img = document.createElement("img");
      img.src = currentQuestion.answer_image;
      img.style.maxWidth = "80%";
      ansBox.appendChild(img);
    } else {
      ansBox.textContent = ans || "(Ответ не указан)";
    }

    setModalPhase("answer");
  }

// ---------- wire events ----------
  function wire() {
    $("btnAddTeam").onclick = () => {
      if (state.teams.length >= 6) return;
      state.teams.push({ name: "", score: 0 });
      writeState();
      renderTeamInputs();
      setStatus("команда добавлена");
    };

    $("btnRemoveTeam").onclick = () => {
      if (state.teams.length <= 2) return;
      state.teams.pop();
      writeState();
      renderTeamInputs();
      setStatus("команда удалена");
    };

    $("btnRegLoad").onclick = async () => {
      const st = readState();
      if (st) state = st;
      applyQuestionsToState(qdata);
      writeState();
      render();
      setStatus("загружено из кеша");
    };

    $("btnClearAll").onclick = () => {
      localStorage.removeItem(LS_KEY);
      state = defaultState();
      applyQuestionsToState(qdata);
      writeState();
      render();
      setStatus("кеш очищен");
    };

    $("btnRegSave").onclick = () => {
      const names = state.teams.map((t) => norm(t.name));
      if (!validTeamNames(names)) return;

      state.teams = names.map((n) => ({ name: n, score: 0 }));
      Object.keys(state.used).forEach((k) => (state.used[k] = false));
      state.history = [];
      state.view = "game";

      writeState();
      render();
      setStatus("игра начата");
    };

    $("btnBackToReg").onclick = () => {
      state.view = "reg";
      writeState();
      render();
    };

    $("btnResetScores").onclick = () => {
      state.teams.forEach((t) => (t.score = 0));
      state.history = [];
      writeState();
      renderScoreboard();
      updateUndoButton();
    };

    $("btnResetBoard").onclick = () => {
      Object.keys(state.used).forEach((k) => (state.used[k] = false));
      state.cellResults = {};
      state.history = [];
      writeState();
      renderBoard();
      updateUndoButton();
    };

    $("btnResetAll").onclick = () => {
      localStorage.removeItem(LS_KEY);
      state = defaultState();
      applyQuestionsToState(qdata);
      writeState();
      render();
    };

    $("btnUndo").onclick = () => {
      if (!state.history.length) return;
      const last = state.history.pop();

      state.teams.forEach((t, i) => (t.score = last.prevScores[i] ?? 0));
      state.used[last.key] = last.prevUsed;
      if (!state.cellResults || typeof state.cellResults !== "object") state.cellResults = {};
      if (last.prevCellResult === undefined) delete state.cellResults[last.key];
      else state.cellResults[last.key] = last.prevCellResult;

      writeState();
      renderScoreboard();
      renderBoard();
      updateUndoButton();
    };

    // modal / award
    $("btnClose").onclick = closeModal;
    $("btnNobody").onclick = () => applyOutcome({ kind: "nobody" });
    $("btnAll").onclick = () => applyOutcome({ kind: "award_all" });

    if ($("btnShowAnswer")) {
      $("btnShowAnswer").onclick = showAnswerFromCurrent;
    }

    $("backdrop").addEventListener("click", (e) => {
      if (e.target === $("backdrop")) closeModal();
    });

    // timer buttons
    $("btnTimerStart").onclick = timerStart;
    $("btnTimerPause").onclick = timerPause;
    $("btnTimerReset").onclick = () => {
      timerReset(timerInitialSec);
      stopMediaInModal();
      setModalPhase("ready");
    };

    // close after answer
    $("btnDone").onclick = closeModal;
  }

  // ---------- render ----------
  function render() {
    setStatus(localStorage.getItem(LS_KEY) ? "кеш есть" : "кеша нет");

    $("viewReg").style.display = state.view === "reg" ? "block" : "none";
    $("viewGame").style.display = state.view === "game" ? "block" : "none";

    if (state.view === "reg") {
      renderTeamInputs();
    } else {
      const names = state.teams.map((t) => norm(t.name));
      if (!validTeamNames(names)) {
        state.view = "reg";
        writeState();
        renderTeamInputs();
        $("viewReg").style.display = "block";
        $("viewGame").style.display = "none";
        return;
      }
      renderScoreboard();
      renderBoard();
      updateUndoButton();
    }
  }

  // ---------- boot ----------
  (async () => {
    try {
      qdata = await loadQuestions();
    } catch (e) {
      document.body.innerHTML =
        `<div class="card"><h2>Ошибка</h2><p class="muted">${escapeHtml(e.message)}</p></div>`;
      return;
    }

    state = readState() || defaultState();
    applyQuestionsToState(qdata);

    const names = state.teams.map((t) => norm(t.name));
    if (
      state.view !== "game" &&
      validTeamNames(names) &&
      (state.teams.some(t => t.score !== 0) || Object.values(state.used).some(Boolean))
    ) {
      state.view = "game";
    }

    writeState();
    wire();
    render();
  })();
})();