// GitHub Pages has no Python process. Keep the original API for local users.
const staticSite = document.documentElement.hasAttribute("data-static");
const memoryStore = new Map();
let dictionaryRequest;
let storageWarning = false;

function localData(name, fallback) {
  if (memoryStore.has(name)) return memoryStore.get(name);
  try {
    const value = JSON.parse(localStorage.getItem("nce1." + name));
    if (value) return value;
  } catch (_) { /* A private browser may block storage. */ }
  return fallback;
}

function saveLocal(name, value) {
  memoryStore.set(name, value);
  try {
    localStorage.setItem("nce1." + name, JSON.stringify(value));
  } catch (_) {
    if (!storageWarning) {
      storageWarning = true;
      showToast("浏览器限制了存储，记录仅在本次打开期间有效");
    }
  }
}

async function readJSON(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("加载失败 " + url);
  return response.json();
}

async function lookupWord(raw) {
  const key = raw.toLowerCase().replace(/’/g, "'");
  if (!staticSite) return readJSON("/api/dictionary/" + encodeURIComponent(key));
  if (!dictionaryRequest) {
    dictionaryRequest = readJSON("./data/dictionary.json").catch(error => {
      dictionaryRequest = null;
      throw error;
    });
  }
  const dict = await dictionaryRequest;
  const candidates = [key, key.replace(/'s$/, ""), key.replace(/ies$/, "y"),
    key.replace(/s$/, ""), key.replace(/(es|ed|ing)$/, ""), key.replace(/(ed|ing)$/, "e")];
  for (const word of candidates) {
    if (Object.prototype.hasOwnProperty.call(dict, word)) return dict[word];
  }
  return { word: key, defs: [] };
}

async function changeVocab(method, word, payload) {
  if (!staticSite) {
    const url = "/api/vocab" + (method === "POST" ? "" : "/" + encodeURIComponent(word));
    const response = await fetch(url, {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error("生词本更新失败");
    return;
  }
  const records = localData("vocab", []);
  const index = records.findIndex(v => v.word.toLowerCase() === word.toLowerCase());
  if (method === "POST" && index < 0) records.unshift({ ...payload, status: "new" });
  if (method === "PATCH" && index >= 0) Object.assign(records[index], payload);
  if (method === "DELETE" && index >= 0) records.splice(index, 1);
  saveLocal("vocab", records);
}
