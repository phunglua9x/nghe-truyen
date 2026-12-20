// Lưu âm thanh và tiến độ nghe trong IndexedDB của máy.
const TEN = 'nghe-truyen';
let moSan = null;

function mo() {
  if (moSan) return moSan;
  moSan = new Promise((ok, loi) => {
    const r = indexedDB.open(TEN, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('am_thanh')) db.createObjectStore('am_thanh');
      if (!db.objectStoreNames.contains('tien_do')) db.createObjectStore('tien_do');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => loi(r.error);
  });
  return moSan;
}

async function giaoDich(kho, kieu, viec) {
  const db = await mo();
  return new Promise((ok, loi) => {
    const tx = db.transaction(kho, kieu);
    const s = tx.objectStore(kho);
    const r = viec(s);
    tx.oncomplete = () => ok(r && 'result' in r ? r.result : undefined);
    tx.onerror = () => loi(tx.error);
    tx.onabort = () => loi(tx.error);
  });
}

export const lay = (kho, khoa) => giaoDich(kho, 'readonly', s => s.get(khoa));
export const dat = (kho, khoa, gt) => giaoDich(kho, 'readwrite', s => s.put(gt, khoa));
export const xoa = (kho, khoa) => giaoDich(kho, 'readwrite', s => s.delete(khoa));
export const cacKhoa = kho => giaoDich(kho, 'readonly', s => s.getAllKeys());

export async function tatCa(kho) {
  const db = await mo();
  return new Promise((ok, loi) => {
    const kq = {};
    const tx = db.transaction(kho, 'readonly');
    const r = tx.objectStore(kho).openCursor();
    r.onsuccess = () => { const c = r.result; if (c) { kq[c.key] = c.value; c.continue(); } };
    tx.oncomplete = () => ok(kq);
    tx.onerror = () => loi(tx.error);
  });
}
