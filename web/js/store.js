// ブラウザの中（IndexedDB）への自動保存。画像も入るので localStorage ではなく IndexedDB
const DB = "muscle-chara-tool", STORE = "projects", KEY = "current";

function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function saveLocal(project) {
  const db = await open();
  await new Promise((res, rej) => { const tx = db.transaction(STORE, "readwrite"); tx.objectStore(STORE).put(JSON.stringify(project), KEY); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  db.close();
}

export async function loadLocal() {
  const db = await open();
  const s = await new Promise((res, rej) => { const tx = db.transaction(STORE, "readonly"); const r = tx.objectStore(STORE).get(KEY); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  db.close();
  return s ? JSON.parse(s) : null;
}
