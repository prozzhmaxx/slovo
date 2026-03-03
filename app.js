// SLOVO: одностраничная игра с офлайн и онлайн режимами.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {
  getDatabase,
  ref,
  get,
  query,
  orderByChild,
  equalTo,
  limitToFirst,
  set,
  update,
  onValue,
  runTransaction,
  onDisconnect,
  remove,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-database.js";

const WIN_SCORE = 10;
const RUS = "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ";

// Замените на свой конфиг Firebase (Spark/free тариф).
const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT.firebaseapp.com",
  databaseURL: "https://YOUR_PROJECT-default-rtdb.firebaseio.com",
  projectId: "YOUR_PROJECT",
  storageBucket: "YOUR_PROJECT.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID",
};

const hasFirebaseConfig = !Object.values(firebaseConfig).some((v) => String(v).includes("YOUR_"));
let db = null;
if (hasFirebaseConfig) {
  db = getDatabase(initializeApp(firebaseConfig));
}

const $ = (id) => document.getElementById(id);
const screens = [
  "screen-home",
  "screen-offline-setup",
  "screen-offline-game",
  "screen-online-join",
  "screen-online-game",
  "screen-victory",
];
const showScreen = (id) => {
  screens.forEach((s) => $(s).classList.toggle("active", s === id));
};
const pickLetter = () => RUS[Math.floor(Math.random() * RUS.length)];
const nextPair = () => ({ start: pickLetter(), end: pickLetter(), roundStart: Date.now() });
const msToSec = (ms) => (ms / 1000).toFixed(2) + " с";

const offline = {
  players: ["Игрок 1", "Игрок 2"],
  score: [0, 0],
  start: "—",
  end: "—",
  totalWords: 0,
  times: [],
  roundStart: 0,
};

const online = {
  playerId: null,
  playerName: "",
  roomId: null,
  unsub: null,
  submitting: false,
  state: null,
};

function resetOffline() {
  offline.score = [0, 0];
  offline.totalWords = 0;
  offline.times = [];
  offline.roundStart = 0;
  offline.start = "—";
  offline.end = "—";
  renderOffline();
}

function renderOffline() {
  $("offline-start-letter").textContent = offline.start;
  $("offline-end-letter").textContent = offline.end;
  $("offline-score-p1").textContent = offline.players[0];
  $("offline-score-p2").textContent = offline.players[1];
  $("offline-score-line").textContent = `${offline.players[0]}: ${offline.score[0]} - ${offline.score[1]} :${offline.players[1]}`;
}

function finishGame(mode, winnerName, totalWords, times, history = []) {
  const avg = times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0;
  const min = times.length ? Math.min(...times) : 0;
  const max = times.length ? Math.max(...times) : 0;

  $("victory-title").textContent = `ПОБЕДА — @${winnerName}`;
  $("victory-summary").textContent = `Режим: ${mode === "online" ? "Онлайн" : "Офлайн"}`;
  $("victory-stats").innerHTML = `
    <li>Общее количество правильных слов: <b>${totalWords}</b></li>
    <li>Среднее время: <b>${msToSec(avg)}</b></li>
    <li>Самое быстрое: <b>${msToSec(min)}</b></li>
    <li>Самое долгое: <b>${msToSec(max)}</b></li>
  `;
  $("victory-history").innerHTML = history.length
    ? history.map((h) => `<li>${h.player}: ${h.word}</li>`).join("")
    : "";
  showScreen("screen-victory");
}

$("go-offline").onclick = () => showScreen("screen-offline-setup");
$("go-online").onclick = () => {
  showScreen("screen-online-join");
  $("online-status").textContent = hasFirebaseConfig
    ? ""
    : "Заполните Firebase конфиг в app.js, чтобы включить онлайн режим.";
};
document.querySelectorAll(".back-home").forEach((b) => (b.onclick = () => goHome()));

function goHome() {
  cleanupOnline();
  showScreen("screen-home");
}

$("offline-start").onclick = () => {
  offline.players[0] = $("offline-p1").value.trim() || "Игрок 1";
  offline.players[1] = $("offline-p2").value.trim() || "Игрок 2";
  resetOffline();
  showScreen("screen-offline-game");
};

$("offline-new-word").onclick = () => {
  const n = nextPair();
  offline.start = n.start;
  offline.end = n.end;
  offline.roundStart = n.roundStart;
  renderOffline();
};

function offlineAddPoint(idx) {
  if (offline.start === "—") return;
  offline.score[idx] += 1;
  offline.totalWords += 1;
  if (offline.roundStart) offline.times.push(Date.now() - offline.roundStart);
  renderOffline();
  if (offline.score[idx] >= WIN_SCORE) {
    finishGame("offline", offline.players[idx], offline.totalWords, offline.times);
  }
}

$("offline-score-p1").onclick = () => offlineAddPoint(0);
$("offline-score-p2").onclick = () => offlineAddPoint(1);

$("play-again").onclick = () => {
  if (online.state?.status === "finished") {
    cleanupOnline();
    showScreen("screen-online-join");
    return;
  }
  resetOffline();
  showScreen("screen-offline-setup");
};

$("online-ready").onclick = async () => {
  if (!hasFirebaseConfig) return;
  const name = $("online-name").value.trim() || "Игрок";
  online.playerId = crypto.randomUUID();
  online.playerName = name;
  $("online-status").textContent = "Поиск комнаты...";
  await joinOrCreateRoom();
};

async function joinOrCreateRoom() {
  const roomsRef = ref(db, "rooms");
  const waitingQ = query(roomsRef, orderByChild("status"), equalTo("waiting"), limitToFirst(1));
  const snap = await get(waitingQ);

  if (snap.exists()) {
    const [roomId, room] = Object.entries(snap.val())[0];
    online.roomId = roomId;
    const players = room.players || {};
    players[online.playerId] = { name: online.playerName, score: 0, connected: true };
    await update(ref(db, `rooms/${roomId}`), {
      players,
      status: "playing",
      current: room.current || nextPair(),
      winnerId: null,
    });
  } else {
    online.roomId = Math.random().toString(36).slice(2, 8);
    await set(ref(db, `rooms/${online.roomId}`), {
      status: "waiting",
      createdAt: Date.now(),
      current: nextPair(),
      history: {},
      historyCount: 0,
      winnerId: null,
      players: {
        [online.playerId]: { name: online.playerName, score: 0, connected: true },
      },
    });
  }

  await onDisconnect(ref(db, `rooms/${online.roomId}/players/${online.playerId}`)).remove();
  subscribeRoom();
}

function subscribeRoom() {
  showScreen("screen-online-game");
  if (online.unsub) online.unsub();
  online.unsub = onValue(ref(db, `rooms/${online.roomId}`), (snap) => {
    const room = snap.val();
    if (!room) {
      $("online-message").textContent = "Комната удалена.";
      return;
    }
    online.state = room;
    renderOnline(room);
  });
}

function renderOnline(room) {
  const players = room.players || {};
  const ids = Object.keys(players);
  const self = players[online.playerId];
  const other = ids.find((id) => id !== online.playerId);
  const otherName = other ? players[other].name : "ожидание соперника";

  $("online-player-names").textContent = `${self?.name || online.playerName} vs ${otherName}`;
  $("online-start-letter").textContent = room.current?.start || "—";
  $("online-end-letter").textContent = room.current?.end || "—";

  const selfScore = self?.score || 0;
  const otherScore = other ? players[other].score || 0 : 0;
  $("online-score-line").textContent = `${self?.name || online.playerName}: ${selfScore} - ${otherScore} :${otherName}`;

  if (ids.length < 2 && room.status !== "finished") {
    $("online-message").textContent = "Ожидаем второго игрока...";
  }

  const history = Object.values(room.history || {});
  $("online-history").innerHTML = history
    .slice(-8)
    .reverse()
    .map((h) => `<li>${h.player}: ${h.word}</li>`)
    .join("");

  if (room.status === "finished" && room.winnerId && players[room.winnerId]) {
    finishGame(
      "online",
      players[room.winnerId].name,
      history.length,
      history.map((h) => h.timeMs || 0),
      history
    );
  }
}

$("online-new-word").onclick = async () => {
  if (!online.roomId) return;
  await update(ref(db, `rooms/${online.roomId}/current`), { ...nextPair(), lastWord: "" });
};

$("online-submit").onclick = async () => {
  if (online.submitting || !online.roomId) return;
  const word = $("online-answer").value.trim().toLowerCase();
  if (!word) return;

  online.submitting = true;
  $("online-submit").disabled = true;
  try {
    const roomRef = ref(db, `rooms/${online.roomId}`);
    const result = await runTransaction(roomRef, (room) => {
      if (!room || room.status === "finished") return room;
      const players = room.players || {};
      const me = players[online.playerId];
      if (!me) return room;

      const start = (room.current?.start || "").toLowerCase();
      const end = (room.current?.end || "").toLowerCase();
      const normalized = word.replace(/[^а-яё]/g, "");
      if (!normalized || normalized[0] !== start || normalized.at(-1) !== end) return room;
      if (normalized === (room.current?.lastWord || "").toLowerCase()) return room;

      const elapsed = Date.now() - (room.current?.roundStart || Date.now());
      me.score = (me.score || 0) + 1;
      room.historyCount = (room.historyCount || 0) + 1;
      room.history = room.history || {};
      room.history[room.historyCount] = {
        word: normalized,
        player: me.name,
        playerId: online.playerId,
        timeMs: elapsed,
        ts: Date.now(),
      };
      room.current = { ...nextPair(), lastWord: normalized };
      room.status = me.score >= WIN_SCORE ? "finished" : room.status;
      room.winnerId = me.score >= WIN_SCORE ? online.playerId : room.winnerId || null;
      return room;
    });

    if (!result.committed) {
      $("online-message").textContent = "Ответ не принят.";
    } else {
      const currentLast = result.snapshot.val()?.current?.lastWord;
      if (currentLast !== word.replace(/[^а-яё]/g, "")) {
        $("online-message").textContent = "Слово не подходит по буквам или уже было отправлено.";
      } else {
        $("online-message").textContent = "Отлично! +1 очко";
        $("online-answer").value = "";
      }
    }
  } catch {
    $("online-message").textContent = "Ошибка сети, попробуйте еще раз.";
  } finally {
    online.submitting = false;
    $("online-submit").disabled = false;
  }
};

function cleanupOnline() {
  if (online.unsub) online.unsub();
  online.unsub = null;

  if (db && online.roomId && online.playerId) {
    remove(ref(db, `rooms/${online.roomId}/players/${online.playerId}`));
  }

  online.playerId = null;
  online.roomId = null;
  online.state = null;
  online.submitting = false;
}
