// Nghe Truyện: thư viện, thêm chương, theo dõi tạo âm thanh, trình phát, cài đặt.
import * as db from './db.js';
import { GH } from './gh.js';
import { chiaDoan } from './chia.js';

const PHIEN_BAN_APP = '21/12 · 10';
const REPO_MAC_DINH = 'phunglua9x/nghe-truyen-data';
const CAU_HINH_MAC_DINH = { mo_hinh: 'gemini-3.8-flash-tts', giong: 'Riko', do_dai_doan: 8000, gioi_han_ngay: 10 };
const TOC_DO = [0.7, 0.8, 0.9, 1.0, 1.1, 1.25];
const HEN_GIO = [0, 15, 30, 45, 60, 'chuong'];
const KY_TU_MOI_PHUT = 850; // đo thật: khoảng 14 ký tự mỗi giây
const THE_LOAI = ['Võng du', 'Tiên hiệp', 'Huyền huyễn', 'Kiếm hiệp', 'Trinh thám', 'Khoa huyễn', 'Đô thị', 'Ngôn tình', 'Lịch sử', 'Kinh dị', 'Khác'];
const CHUA_LOAI = 'Chưa chọn thể loại';
const MAU_BIA = ['#2f4a6d', '#5a3d5c', '#3d5a4a', '#6b4a2f', '#2f5d62', '#6a3b3b', '#47552f', '#46406b', '#6b5a2f', '#34465f', '#5d3550', '#2f5a45'];

const $ = (s, g = document) => g.querySelector(s);
const am = $('#am');
const view = $('#view');

// ------------------------------------------------------------ trạng thái
const ls = {
  lay: (k, md) => { try { const v = localStorage.getItem('nt.' + k); return v == null ? md : JSON.parse(v); } catch (e) { return md; } },
  dat: (k, v) => localStorage.setItem('nt.' + k, JSON.stringify(v)),
};

const S = {
  token: ls.lay('token', ''),
  repo: ls.lay('repo', REPO_MAC_DINH),
  trangThai: ls.lay('trangThai', null),   // trang-thai.json từ nhánh kho-tam
  hangDoi: ls.lay('hangDoi', []),         // ["slug/so", ...] trong queue trên main
  tenTruyen: ls.lay('tenTruyen', {}),     // slug -> tên
  info: ls.lay('info', {}),               // slug -> info.json {ten, chuong: {mã: {tap, so}}}
  cauHinh: ls.lay('cauHinh', CAU_HINH_MAC_DINH),
  truyen: ls.lay('truyen', null),         // slug truyện đang xem
  dangNghe: ls.lay('dangNghe', null),     // khóa chương phát gần nhất
  tocDo: ls.lay('tocDo', 1),
  capNhatLuc: ls.lay('capNhatLuc', null),
  coAm: new Set(),                        // khóa chương có âm thanh trong máy
  thoiLuongMay: {},                       // khóa -> giây (từ âm thanh trong máy)
  tienDo: {},
  dangTai: new Set(),
  loiMang: '',
  henGio: { kieu: 0, het: 0 },
  tam: null,                              // {khoa, url} nghe thử phần đã xong
  khoaDangPhat: null,
};

const gh = () => (S.token ? new GH(S.token, S.repo) : null);

// ------------------------------------------------------------ tiện ích
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function phut(giay) {
  if (!isFinite(giay) || giay < 0) giay = 0;
  giay = Math.round(giay);
  const h = Math.floor(giay / 3600), m = Math.floor((giay % 3600) / 60), s = giay % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
function so(n) { return Number(n).toLocaleString('vi-VN'); }
function taoSlug(ten) {
  return ten.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'd')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'truyen';
}
function tachKhoa(khoa) { const i = khoa.lastIndexOf('/'); return { slug: khoa.slice(0, i), ma: khoa.slice(i + 1) }; }
// Tập/Chương là nhãn sửa được; mã chương không đổi nên sửa nhãn không phải tạo lại âm thanh.
function nhanCua(khoa) {
  const { slug, ma } = tachKhoa(khoa);
  const n = S.info[slug]?.chuong?.[ma];
  if (n) return { tap: String(n.tap || ''), so: String(n.so || '') };
  const st = S.trangThai?.chuong?.[khoa];
  if (st && ('tap' in st || 'so' in st)) return { tap: String(st.tap || ''), so: String(st.so || '') };
  return /^\d+(\.\d+)?$/.test(ma) ? { tap: '', so: ma } : { tap: '', so: '' };
}
function tenChuong(khoa) {
  const { tap, so } = nhanCua(khoa);
  return [tap && `Tập ${tap}`, so && `Chương ${so}`].filter(Boolean).join(' · ') || 'Chưa đánh số';
}
const soHoc = x => { const n = parseFloat(String(x).replace(',', '.')); return isFinite(n) ? n : null; };
function soSanhChuong(a, b) {
  const na = nhanCua(a), nb = nhanCua(b);
  const ta = na.tap ? (soHoc(na.tap) ?? Infinity) : 0, tb = nb.tap ? (soHoc(nb.tap) ?? Infinity) : 0;
  if (ta !== tb) return ta - tb;
  const ca = soHoc(na.so) ?? Infinity, cb = soHoc(nb.so) ?? Infinity;
  if (ca !== cb) return ca - cb;
  return tachKhoa(a).ma < tachKhoa(b).ma ? -1 : 1;
}
function ngayPT() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date()); }
function luotCon() {
  const l = S.trangThai?.luot;
  const gioiHan = Number(S.cauHinh.gioi_han_ngay) || 10;
  if (!l || l.ngay !== ngayPT()) return { con: gioiHan, gioiHan };
  return { con: l.het ? 0 : Math.max(0, (l.gioi_han || gioiHan) - (l.da_dung || 0)), gioiHan: l.gioi_han || gioiHan };
}
let henToast = 0;
function bao(tin, ms = 3500, hanhDong) {
  const t = $('#toast');
  t.textContent = tin; t.hidden = false;
  if (hanhDong) {
    const b = document.createElement('button');
    b.className = 'hoan-tac'; b.textContent = hanhDong.nhan;
    b.onclick = () => { t.hidden = true; hanhDong.lam(); };
    t.appendChild(b);
  }
  clearTimeout(henToast);
  henToast = setTimeout(() => { t.hidden = true; }, ms);
}
const ICON = {
  caiDat: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg>',
  trang: s => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${s > 60 ? 1.2 : 1.8}" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/></svg>`,
  cong: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  lui: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  xuong: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  dung: '<svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>',
  phat: '<svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>',
  truoc: '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 5h2v14H5zM20 5v14L9 12z"/></svg>',
  sau: '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17 5h2v14h-2zM4 5l11 7L4 19z"/></svg>',
  canh: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#f0c674" stroke-width="2" stroke-linecap="round" aria-hidden="true" style="flex:none;margin-top:1px"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/></svg>',
  tim: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
  phatNho: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l13-7.5z"/></svg>',
  dungNho: '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
  phai: '<svg class="mui" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#a3b0b6" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  xep: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"/></svg>',
  nha: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-6h4v6"/></svg>',
  them: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>',
  song: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 12h3l2-6 4 12 2-6h5"/></svg>',
  banh: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/></svg>',
  khoa: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#7fd6b4" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none;margin-top:1px"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
};

// ------------------------------------------------------------ dữ liệu chương
function cacTruyen() {
  const tap = new Set();
  const an = S.anTam || new Set();
  for (const k of S.hangDoi) if (!an.has(k)) tap.add(tachKhoa(k).slug);
  for (const k of Object.keys(S.trangThai?.chuong || {})) if (!an.has(k)) tap.add(tachKhoa(k).slug);
  for (const k of S.coAm) if (!an.has(k)) tap.add(tachKhoa(k).slug);
  return [...tap].sort();
}
function tenCua(slug) {
  if (S.info[slug]?.ten) return S.info[slug].ten;
  if (S.tenTruyen[slug]) return S.tenTruyen[slug];
  for (const [k, v] of Object.entries(S.trangThai?.chuong || {})) if (tachKhoa(k).slug === slug && v.ten_truyen) return v.ten_truyen;
  return slug;
}
function truyenHienTai() {
  const ds = cacTruyen();
  if (S.truyen && ds.includes(S.truyen)) return S.truyen;
  return ds[0] || null;
}
function cacChuong(slug) {
  const tap = new Set();
  for (const k of S.hangDoi) if (tachKhoa(k).slug === slug) tap.add(k);
  for (const k of Object.keys(S.trangThai?.chuong || {})) if (tachKhoa(k).slug === slug) tap.add(k);
  for (const k of S.coAm) if (tachKhoa(k).slug === slug) tap.add(k);
  for (const k of S.anTam || []) tap.delete(k);
  return [...tap].sort(soSanhChuong);
}
function tinhTrang(khoa) {
  const st = S.trangThai?.chuong?.[khoa];
  const td = S.tienDo[khoa];
  const dur = S.thoiLuongMay[khoa] || st?.thoi_luong || 0;
  if (S.coAm.has(khoa)) {
    if (td?.vi_tri > 3) return { nhan: 'Đang nghe', mau: 't-nhan', san: true, dur, dang: true };
    if (td?.da_nghe) return { nhan: 'Đã nghe', mau: 't-phu', san: true, dur };
    return { nhan: 'Sẵn sàng', mau: 't-chu', san: true, dur };
  }
  if (!st) return { nhan: S.hangDoi.includes(khoa) ? 'Chờ tạo' : 'Chưa tạo', mau: 't-canh', dur };
  if (st.trang_thai === 'xong') {
    if (S.dangTai.has(khoa)) return { nhan: 'Đang tải về', mau: 't-canh', dur };
    if (st.tren_github) return { nhan: 'Chờ tải về', mau: 't-canh', dur };
    return { nhan: 'Trên Google Drive', mau: 't-phu', dur };
  }
  if (st.trang_thai === 'dang_tao') return { nhan: `Đang tạo ${st.xong_doan || 0}/${st.tong_doan || '?'}`, mau: 't-canh', dur };
  if (st.trang_thai === 'het_luot') return { nhan: `Chờ lượt ${st.xong_doan || 0}/${st.tong_doan || '?'}`, mau: 't-canh', dur };
  if (st.trang_thai === 'loi') return { nhan: 'Lỗi', mau: 't-loi', dur };
  if (st.trang_thai === 'chua_co_khoa') return { nhan: 'Thiếu khóa', mau: 't-loi', dur };
  return { nhan: 'Chờ tạo', mau: 't-canh', dur };
}

async function napMay() {
  const keys = await db.cacKhoa('am_thanh');
  S.coAm = new Set(keys);
  S.tienDo = await db.tatCa('tien_do');
  for (const [k, v] of Object.entries(S.tienDo)) if (v?.thoi_luong) S.thoiLuongMay[k] = v.thoi_luong;
}

// ------------------------------------------------------------ đồng bộ với GitHub
let dangDongBo = null;
async function dongBo({ imLang = true } = {}) {
  const g = gh();
  if (!g) return;
  if (dangDongBo) return dangDongBo;
  dangDongBo = (async () => {
    try {
      const [cay, tt, ch] = await Promise.all([g.cayMain(), g.docJson('trang-thai.json', 'kho-tam'), g.docJson('cau-hinh.json')]);
      S.hangDoi = cay.map(p => p.match(/^queue\/([^/]+)\/([A-Za-z0-9._-]{1,40})\.txt$/)).filter(Boolean).map(m => `${m[1]}/${m[2]}`);
      const coInfo = [...new Set(cay.map(p => p.match(/^queue\/([^/]+)\/info\.json$/)).filter(Boolean).map(m => m[1]))];
      const info = {};
      await Promise.all(coInfo.map(async sl => { info[sl] = (await g.docJson(`queue/${sl}/info.json`)) || {}; }));
      S.info = info;
      for (const [sl, v] of Object.entries(info)) if (v.ten) S.tenTruyen[sl] = v.ten;
      S.trangThai = tt;
      S.cauHinh = { ...CAU_HINH_MAC_DINH, ...(ch || {}) };
      await donChuongDaXoa();
      S.capNhatLuc = Date.now();
      S.loiMang = '';
      ls.dat('hangDoi', S.hangDoi); ls.dat('trangThai', S.trangThai); ls.dat('tenTruyen', S.tenTruyen); ls.dat('info', S.info);
      ls.dat('cauHinh', S.cauHinh); ls.dat('capNhatLuc', S.capNhatLuc);
    } catch (e) {
      S.loiMang = e.message;
      if (!imLang) bao(e.message);
    } finally {
      dangDongBo = null;
    }
    veLai();
    if (tuyen().ten === 'caiDat') veDrive();
    taiChuongMoi();
  })();
  return dangDongBo;
}

// Chương đã bị xóa trên GitHub (từ máy này hay nơi khác) thì xóa luôn bản trong máy.
// Chỉ đụng tới chương app đã tải từ GitHub, không đụng MP3 bạn tự nhập từ Tệp.
async function donChuongDaXoa() {
  const daBao = new Set(ls.lay('daBao', []));
  const conTren = new Set([...S.hangDoi, ...Object.keys(S.trangThai?.chuong || {})]);
  for (const k of [...S.coAm]) {
    if (!daBao.has(k) || conTren.has(k) || (k === S.khoaDangPhat && !am.paused)) continue;
    if (k === S.khoaDangPhat) { am.removeAttribute('src'); am.load(); S.khoaDangPhat = null; }
    await xoaTrongMay(k);
    daBao.delete(k);
  }
  ls.dat('daBao', [...daBao]);
}
async function xoaTrongMay(k) {
  await db.xoa('am_thanh', k);
  await db.xoa('tien_do', k);
  S.coAm.delete(k);
  delete S.tienDo[k];
  delete S.thoiLuongMay[k];
  if (S.dangNghe === k) { S.dangNghe = null; ls.dat('dangNghe', null); }
}

// Phiên bản âm thanh trên máy. GitHub làm sạch lại chương cũ thì tăng ban_am, máy tải lại bản mới.
const banMay = k => (ls.lay('banAm', {})[k] || 1);
function datBanMay(k, b) { const m = ls.lay('banAm', {}); m[k] = b; ls.dat('banAm', m); }
const banCan = v => v.ban_am || 1;
const theDaTai = (k, b) => (b > 1 ? `${k}@${b}` : k);

let dangTaiVe = false;
async function taiChuongMoi() {
  const g = gh();
  if (!g || dangTaiVe) return;
  const xong = Object.entries(S.trangThai?.chuong || {}).filter(([, v]) => v.trang_thai === 'xong' && v.tren_github);
  const can = xong.filter(([k, v]) => !S.coAm.has(k) || banMay(k) < banCan(v));
  const daTai = xong.filter(([k, v]) => S.coAm.has(k) && banMay(k) >= banCan(v)).map(([k, v]) => theDaTai(k, banCan(v)));
  if (!can.length && !daTai.length) return;
  dangTaiVe = true;
  try {
    for (const [k, v] of can) {
      S.dangTai.add(k); veLai();
      try {
        const lamLai = S.coAm.has(k);
        const blob = await g.docBlob(`mp3/${k}.mp3`, 'kho-tam');
        await db.dat('am_thanh', k, blob);
        S.coAm.add(k);
        datBanMay(k, banCan(v));
        daTai.push(theDaTai(k, banCan(v)));
        if (lamLai) {
          if (k === S.khoaDangPhat && am.paused) await napChuong(k);
          bao(`Đã tải lại ${tenChuong(k)} bản không còn tiếng xẹt`);
        }
      } catch (e) {
        bao(`Chưa tải được ${tenChuong(k)}: ${e.message}`);
      } finally {
        S.dangTai.delete(k);
        veLai();
      }
    }
    if (daTai.length) await baoDaTai(daTai);
  } finally {
    dangTaiVe = false;
  }
}

// Báo cho GitHub biết iPhone đã có bản nào, để bộ tạo xóa MP3 khỏi GitHub sau khi đã lên Google Drive.
async function baoDaTai(ds) {
  const g = gh();
  const daBao = new Set(ls.lay('daBao', []));
  const moi = ds.filter(t => !daBao.has(t));
  if (!moi.length) return;
  try {
    const hienCo = (await g.docJson('da-tai.json')) || { ds: [] };
    const tap = new Set([...(hienCo.ds || []), ...moi]);
    await g.ghi('da-tai.json', JSON.stringify({ ds: [...tap].sort() }, null, 1) + '\n', `iPhone đã tải ${moi.length} chương`);
    for (const t of moi) { daBao.add(t); daBao.add(t.split('@')[0]); }
    ls.dat('daBao', [...daBao]);
  } catch (e) { /* thử lại lần đồng bộ sau */ }
}

let henDongBo = 0;
function henLaiDongBo() {
  clearTimeout(henDongBo);
  const conViec = Object.values(S.trangThai?.chuong || {}).some(v => v.trang_thai === 'dang_tao' || v.trang_thai === 'cho')
    || S.hangDoi.some(k => !S.trangThai?.chuong?.[k]);
  const ms = conViec ? 15000 : 60000;
  henDongBo = setTimeout(async () => {
    if (document.visibilityState === 'visible') await dongBo();
    henLaiDongBo();
  }, ms);
}

// ------------------------------------------------------------ định tuyến
function tuyen() {
  const h = location.hash.replace(/^#\/?/, '');
  const p = h.split('/').map(decodeURIComponent);
  if (p[0] === 'them') return { ten: 'them', slug: p[1] || null };
  if (p[0] === 'cai-dat') return { ten: 'caiDat' };
  if (p[0] === 'tim') return { ten: 'tim' };
  if (p[0] === 'dang-tao') return { ten: 'dangTao' };
  if (p[0] === 'truyen' && p[1]) return { ten: 'truyen', slug: p[1] };
  if (p[0] === 'tao' && p.length >= 3) return { ten: 'tao', khoa: p.slice(1).join('/') };
  if (p[0] === 'nghe' && p.length >= 3) return { ten: 'nghe', khoa: p.slice(1).join('/') };
  return { ten: 'trangChu' };
}
function di(hash) { location.hash = hash; }
const duongChuong = (loai, khoa) => `#/${loai}/${khoa.split('/').map(encodeURIComponent).join('/')}`;

let tuyenTruoc = '';
function veLai({ batBuoc = false } = {}) {
  const t = tuyen();
  const ma = JSON.stringify(t);
  // Không vẽ lại màn đang gõ chữ.
  if (!batBuoc && ma === tuyenTruoc && ['them', 'caiDat', 'nghe', 'tim'].includes(t.ten)) { veKhung(); return; }
  // Đang đọc giữa trang thì vẽ lại không nhảy lên đầu.
  const cuon = ma === tuyenTruoc ? window.scrollY : 0;
  const doiTrang = ma !== tuyenTruoc;
  tuyenTruoc = ma;
  const ve = { trangChu: veTrangChu, tim: veTim, truyen: veTruyen, dangTao: veDangTao, them: veThem, tao: veTao, nghe: veNghe, caiDat: veCaiDat }[t.ten];
  ve(t);
  veKhung();
  if (doiTrang) window.scrollTo(0, 0); else if (cuon) window.scrollTo(0, cuon);
}

// ------------------------------------------------------------ truyện: bìa, thể loại, tiến độ
function bamSo(chu) { let h = 0; for (const c of chu) h = (h * 31 + c.codePointAt(0)) >>> 0; return h; }
function mauBia(slug) { return MAU_BIA[bamSo(slug) % MAU_BIA.length]; }
function theLoaiCua(slug) { return S.info[slug]?.the_loai || ''; }
function bia(slug, lop = '') {
  const tl = theLoaiCua(slug);
  return `<span class="bia2 ${lop}" style="background:${mauBia(slug)}" aria-hidden="true"><span class="tl">${esc(tl || 'Truyện')}</span><span class="tn">${esc(tenCua(slug))}</span></span>`;
}
// Mã chương là "c" + thời điểm thêm (cơ số 36), nên biết được truyện nào mới thêm.
function lucThem(slug) {
  let m = 0;
  for (const k of cacChuong(slug)) { const ma = tachKhoa(k).ma; if (/^c[0-9a-z]+$/.test(ma)) m = Math.max(m, parseInt(ma.slice(1), 36) || 0); }
  return m;
}
const ganDay = () => ls.lay('ganDay', {});
function ghiGanDay(slug) { const g = ganDay(); g[slug] = Date.now(); ls.dat('ganDay', g); }
function chuongNghe(k) { return S.coAm.has(k) || (S.tam && S.tam.khoa === k); }
// Chương nên nghe tiếp của một truyện: chương đang nghe dở, rồi tới chương đầu tiên chưa nghe xong.
function tiepTheoCua(slug) {
  const ds = cacChuong(slug).filter(k => S.coAm.has(k));
  if (S.dangNghe && tachKhoa(S.dangNghe).slug === slug && S.coAm.has(S.dangNghe)
    && (!S.tienDo[S.dangNghe]?.da_nghe || S.tienDo[S.dangNghe]?.vi_tri > 3)) return S.dangNghe;
  return ds.find(k => S.tienDo[k]?.vi_tri > 3 && !S.tienDo[k]?.da_nghe) || ds.find(k => !S.tienDo[k]?.da_nghe) || null;
}
function tomTat(slug) {
  const ds = cacChuong(slug);
  const daNghe = ds.filter(k => S.tienDo[k]?.da_nghe && !(S.tienDo[k]?.vi_tri > 3)).length;
  const dangTao = ds.filter(k => { const t = S.trangThai?.chuong?.[k]?.trang_thai; return !S.coAm.has(k) && t && t !== 'xong'; }).length
    + ds.filter(k => !S.trangThai?.chuong?.[k] && !S.coAm.has(k)).length;
  const tiep = tiepTheoCua(slug);
  const td = tiep ? S.tienDo[tiep] || {} : {};
  const dur = tiep ? (S.thoiLuongMay[tiep] || S.trangThai?.chuong?.[tiep]?.thoi_luong || 0) : 0;
  return { ds, tong: ds.length, daNghe, dangTao, tiep, viTri: td.vi_tri || 0, dur, coTap: ds.some(k => nhanCua(k).tap) };
}
function dongTrangThai(slug) {
  const t = tomTat(slug);
  if (t.tiep && t.viTri > 3) return { chu: tenChuong(t.tiep), mau: 'var(--nhan)' };
  if (t.tiep) return { chu: (t.daNghe ? 'Tiếp: ' : '') + tenChuong(t.tiep), mau: t.daNghe ? 'var(--nhan)' : 'var(--phu)' };
  if (t.tong && t.daNghe === t.tong) return { chu: 'Đã nghe hết', mau: 'var(--phu)' };
  if (t.dangTao) return { chu: `${t.dangTao} chương đang tạo`, mau: 'var(--canh)' };
  return { chu: `${t.tong} chương`, mau: 'var(--phu)' };
}
function theSach(slug) {
  const t = tomTat(slug), d = dongTrangThai(slug);
  const pt = t.tong ? Math.round(t.daNghe / t.tong * 100) : 0;
  return `<a class="sach" href="#/truyen/${encodeURIComponent(slug)}">${bia(slug)}
    <span class="vach3"><i style="width:${pt}%;${t.tong && t.daNghe === t.tong ? 'background:#3f5a50' : ''}"></i></span>
    <span class="nho12" style="color:${d.mau}">${esc(d.chu)}</span><span class="an">${esc(tenCua(slug))}</span></a>`;
}

// iPhone chỉ cho phát âm thanh khi người dùng vừa chạm. Chạm "Nghe tiếp" thì mở khóa phần phát ngay trong lúc chạm,
// rồi mới nạp tệp từ bộ nhớ máy, nhờ vậy bấm một lần là phát luôn.
const IM_LANG = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
let daMoKhoa = false;
function moKhoaPhat() {
  if (daMoKhoa || S.khoaDangPhat) return;
  daMoKhoa = true;
  try { am.src = IM_LANG; const p = am.play(); if (p) p.catch(() => {}); } catch (e) {}
}
document.addEventListener('click', e => {
  const n = e.target.closest('[data-nghe]');
  if (!n) return;
  e.preventDefault();
  moKhoaPhat();
  S.phatNgay = true;
  di(duongChuong('nghe', n.dataset.nghe));
});

// ------------------------------------------------------------ khung: thanh dưới và thanh phát nhỏ
function veKhung() {
  const t = tuyen().ten;
  const coTab = t !== 'nghe' && t !== 'tim';
  const k = S.khoaDangPhat || (S.dangNghe && S.coAm.has(S.dangNghe) ? S.dangNghe : null);
  const coMini = t !== 'nghe' && !!k;
  document.body.classList.toggle('co-tab', coTab);
  document.body.classList.toggle('co-day', coTab && coMini);
  document.body.classList.toggle('co-duoi', coTab || coMini);
  doCaoDuoi();
  const tab = $('#tab');
  if (coTab) {
    const muc = [['#/', 'Trang chủ', ICON.nha, ['trangChu', 'truyen']], ['#/them', 'Thêm', ICON.them, ['them']],
      ['#/dang-tao', 'Đang tạo', ICON.song, ['dangTao', 'tao']], ['#/cai-dat', 'Cài đặt', ICON.banh, ['caiDat']]];
    tab.innerHTML = muc.map(([h, ten, ic, ds]) => `<a href="${h}" class="${ds.includes(t) ? 'bat' : ''}"${ds.includes(t) ? ' aria-current="page"' : ''}>${ic}${ten}</a>`).join('');
  } else tab.innerHTML = '';
  veMini(coMini ? k : null);
}
function veMini(k) {
  const m = $('#mini');
  if (!k) { m.innerHTML = ''; return; }
  const { slug } = tachKhoa(k);
  const dangPhat = S.khoaDangPhat === k && !am.paused;
  const dur = (S.khoaDangPhat === k && isFinite(am.duration) && am.duration) || S.thoiLuongMay[k] || 0;
  const t = S.khoaDangPhat === k ? (choTua ?? am.currentTime) : (S.tienDo[k]?.vi_tri || 0);
  const pt = dur ? Math.min(100, t / dur * 100) : 0;
  m.innerHTML = `<div class="dong"><button class="mo" id="mini-mo" aria-label="Mở trình phát">
      <span class="bia2" style="width:34px;height:48px;padding:0;border-radius:5px;background:${mauBia(slug)}" aria-hidden="true"></span>
      <span class="chu"><span class="t1">${esc(tenCua(slug))}</span><span class="t2" id="mini-t2">${esc(tenChuong(k))} · ${dangPhat ? 'còn ' + Math.ceil((dur - t) / 60) + ' phút' : 'dừng ở ' + phut(t)}</span></span></button>
    <button class="nut-tron" id="mini-phat" aria-label="${dangPhat ? 'Tạm dừng' : 'Phát'}">${dangPhat ? ICON.dungNho : ICON.phatNho.replace('18', '24').replace('18', '24')}</button></div>
    <div class="vach"><i id="mini-vach" style="width:${pt.toFixed(1)}%"></i></div>`;
  $('#mini-mo').onclick = () => { di(duongChuong('nghe', k)); };
  $('#mini-phat').onclick = async () => {
    if (S.khoaDangPhat === k) { if (am.paused) am.play().catch(() => {}); else am.pause(); return; }
    moKhoaPhat(); await napChuong(k, { phat: true }); veKhung();
  };
}
function capNhatMini() {
  const v = $('#mini-vach'), t2 = $('#mini-t2');
  const k = S.khoaDangPhat;
  if (!v || !k) return;
  const dur = isFinite(am.duration) && am.duration ? am.duration : S.thoiLuongMay[k] || 0;
  const t = choTua ?? am.currentTime;
  v.style.width = (dur ? Math.min(100, t / dur * 100) : 0).toFixed(1) + '%';
  if (t2) t2.textContent = `${tenChuong(k)} · ${!am.paused ? 'còn ' + Math.ceil((dur - t) / 60) + ' phút' : 'dừng ở ' + phut(t)}`;
}

// ------------------------------------------------------------ bảng chọn từ dưới lên
function moBang(tieuDe, muc, chon) {
  const b = $('#bang');
  b.innerHTML = `<button class="nen" aria-label="Đóng"></button><div class="tam" role="dialog" aria-label="${esc(tieuDe)}">
    <div class="ke-ngang"></div><h2 style="margin:0 4px 8px;font-size:17px">${esc(tieuDe)}</h2>
    ${muc.map((m, i) => `<button class="muc ${m.bat ? 'bat' : ''}" data-i="${i}"><span>${esc(m.nhan)}</span>${m.bat ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#7fd6b4" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>' : ''}</button>`).join('')}</div>`;
  b.hidden = false;
  const dong = () => { b.hidden = true; b.innerHTML = ''; };
  b.querySelector('.nen').onclick = dong;
  b.querySelectorAll('.muc').forEach(n => n.onclick = () => { dong(); chon(muc[+n.dataset.i].gt); });
  b.querySelector('.muc.bat, .muc')?.focus();
}

// ------------------------------------------------------------ 1. Trang chủ
function veTrangChu() {
  const loai = S.loaiChon || 'Tất cả';
  const { con, gioiHan } = luotCon();
  const ds = cacTruyen();
  const g = ganDay();
  const theoGanDay = ds.slice().sort((a, b) => (g[b] || 0) - (g[a] || 0) || lucThem(b) - lucThem(a));
  const gio = new Date().getHours();
  let than = '';
  if (!S.token) than += `<div class="hop-vang">${ICON.canh}<div>Chưa nối với GitHub. Vào <a href="#/cai-dat" style="text-decoration:underline">Cài đặt</a> và dán token để bắt đầu.</div></div>`;
  const loaiCo = THE_LOAI.filter(l => ds.some(s => theLoaiCua(s) === l));
  if (ds.some(s => !theLoaiCua(s))) loaiCo.push(CHUA_LOAI);
  const chips = ['Tất cả', ...loaiCo].map(l => `<button class="chip ${l === loai ? 'bat' : ''}" data-loai="${esc(l)}" aria-pressed="${l === loai}">${esc(l)}</button>`).join('');
  if (!ds.length && S.token) than += '<div class="phu14" style="padding:12px 0">Chưa có truyện nào. Bấm Thêm ở thanh dưới để dán chương đầu tiên.</div>';
  else if (loai === 'Tất cả') {
    const dangNghe = theoGanDay.filter(s => { const t = tomTat(s); return t.tiep && (t.viTri > 3 || t.daNghe || g[s]); }).slice(0, 8);
    if (dangNghe.length) than += `<section class="cot" style="gap:12px"><h2>Nghe tiếp</h2><div class="ke">${dangNghe.map(s => {
      const t = tomTat(s), pt = t.dur ? Math.min(100, t.viTri / t.dur * 100) : 0;
      const dangPhat = S.khoaDangPhat === t.tiep && !am.paused;
      return `<div class="the-tiep"><a href="#/truyen/${encodeURIComponent(s)}" aria-label="${esc(tenCua(s))}">${bia(s)}</a>
        <a href="#/truyen/${encodeURIComponent(s)}" style="flex:1;min-width:0;display:flex;flex-direction:column;gap:5px">
          <span style="font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(tenCua(s))}</span>
          <span class="nho12">${esc(tenChuong(t.tiep))}</span>
          <span class="vach3"><i style="width:${pt.toFixed(1)}%"></i></span>
          <span class="nho12" style="color:var(--nhan)">${dangPhat ? 'Đang phát · ' : ''}${t.dur ? 'còn ' + Math.ceil((t.dur - t.viTri) / 60) + ' phút' : 'Sẵn sàng'}</span></a>
        <button class="nut-phat" data-nghe="${esc(t.tiep)}" aria-label="Nghe tiếp ${esc(tenCua(s))}">${ICON.phatNho}</button></div>`;
    }).join('')}</div></section>`;
    const ke = (tieuDe, dsS, them) => dsS.length ? `<section class="cot" style="gap:12px"><div class="dau-ke"><h2>${esc(tieuDe)} ${them ? `<span>${dsS.length} truyện</span>` : ''}</h2>
      ${them ? `<button class="lien" data-loai="${esc(tieuDe)}">Xem hết</button>` : ''}</div><div class="ke">${dsS.map(theSach).join('')}</div></section>` : '';
    if (ds.length > 4) than += ke('Mới thêm', ds.slice().sort((a, b) => lucThem(b) - lucThem(a)).slice(0, 8), false);
    for (const l of loaiCo) than += ke(l, theoGanDay.filter(s => (theLoaiCua(s) || CHUA_LOAI) === l), true);
  } else {
    const xep = S.xepTheo || 'ganDay';
    let dsL = ds.filter(s => (theLoaiCua(s) || CHUA_LOAI) === loai);
    dsL = xep === 'ten' ? dsL.sort((a, b) => tenCua(a).localeCompare(tenCua(b), 'vi'))
      : xep === 'moi' ? dsL.sort((a, b) => lucThem(b) - lucThem(a)) : dsL.sort((a, b) => (g[b] || 0) - (g[a] || 0) || lucThem(b) - lucThem(a));
    than += `<div class="dau-ke" style="margin-top:-6px"><span class="phu14">${dsL.length} truyện</span>
      <button class="vien-nho" id="xep">${ICON.xep}${{ ganDay: 'Nghe gần đây', ten: 'Tên A–Z', moi: 'Mới thêm' }[xep]}</button></div>
      <div class="luoi">${dsL.map(theSach).join('')}</div>`;
  }
  const capNhat = S.loiMang ? `<span class="t-canh">${esc(S.loiMang)}</span>`
    : S.capNhatLuc ? `Cập nhật lúc ${new Date(S.capNhatLuc).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` : '';
  view.innerHTML = `
    <div class="hang"><div><div class="phu">${gio < 11 ? 'Chào buổi sáng' : gio < 18 ? 'Chào buổi chiều' : 'Chào buổi tối'}</div><h1>Nghe Truyện</h1></div>
      <a class="tron" href="#/tim" aria-label="Tìm truyện">${ICON.tim}</a></div>
    <div class="vien-dau"><span class="cham${con ? '' : ' vang'}"></span>Hôm nay còn ${con}/${gioiHan} lượt tạo giọng</div>
    ${ds.length ? `<div class="ke" role="group" aria-label="Thể loại">${chips}</div>` : ''}
    ${than}
    <button class="chan" id="lam-moi" style="background:none;border:0;min-height:44px">${capNhat || ' '}</button>`;
  view.querySelectorAll('[data-loai]').forEach(b => b.onclick = () => { S.loaiChon = b.dataset.loai; window.scrollTo(0, 0); veLai({ batBuoc: true }); });
  const x = $('#xep');
  if (x) x.onclick = () => moBang('Sắp xếp', [['ganDay', 'Nghe gần đây'], ['ten', 'Tên A–Z'], ['moi', 'Mới thêm']].map(([gt, nhan]) => ({ gt, nhan, bat: (S.xepTheo || 'ganDay') === gt })),
    gt => { S.xepTheo = gt; veLai({ batBuoc: true }); });
  $('#lam-moi').onclick = () => dongBo({ imLang: false });
}

// ------------------------------------------------------------ Tìm
function veTim() {
  view.innerHTML = `
    <div class="hang"><label style="flex:1;position:relative;display:block"><span class="an">Tìm truyện hoặc thể loại</span>
      <span style="position:absolute;left:14px;top:14px;color:var(--phu)">${ICON.tim}</span>
      <input id="o-tim" class="o-nhap" type="search" placeholder="Tên truyện hoặc thể loại" style="padding-left:44px" autocomplete="off" value="${esc(S.tuTim || '')}"></label>
      <a href="#/" class="lien" style="padding:0 4px;display:flex;align-items:center;min-height:44px">Hủy</a></div>
    <div class="phu" id="tim-tt"></div><div class="ds" id="tim-kq"></div>`;
  const o = $('#o-tim');
  const loc = () => {
    S.tuTim = o.value;
    const q = o.value.trim().toLowerCase().normalize('NFC');
    const ds = cacTruyen();
    const kq = q ? ds.filter(s => tenCua(s).toLowerCase().includes(q) || (theLoaiCua(s) || '').toLowerCase().includes(q)) : [];
    $('#tim-tt').textContent = q ? `${kq.length} kết quả` : `${ds.length} truyện trong máy. Gõ tên truyện hoặc thể loại.`;
    $('#tim-kq').innerHTML = kq.map(s => `<a class="dong-chuong" href="#/truyen/${encodeURIComponent(s)}" style="padding:4px 0">
      <span class="bia2" style="width:44px;height:62px;padding:5px;border-radius:6px;background:${mauBia(s)}" aria-hidden="true"></span>
      <span style="flex:1;min-width:0;display:flex;flex-direction:column;gap:3px"><span style="font-weight:600">${esc(tenCua(s))}</span>
      <span class="phu">${esc(theLoaiCua(s) || CHUA_LOAI)} · ${esc(dongTrangThai(s).chu)}</span></span></a>`).join('');
  };
  o.oninput = loc;
  loc();
  setTimeout(() => o.focus(), 50);
}

// ------------------------------------------------------------ Trang một truyện
function veTruyen({ slug }) {
  if (!cacTruyen().includes(slug)) { di('#/'); return; }
  S.truyen = slug; ls.dat('truyen', slug);
  const t = tomTat(slug);
  const soTap = new Set(t.ds.map(k => nhanCua(k).tap).filter(Boolean)).size;
  const an = !!S.anDaNghe;
  const tl = theLoaiCua(slug);
  let nut;
  if (t.tiep) nut = `<button class="nut lon" data-nghe="${esc(t.tiep)}" style="flex:1;gap:8px">${ICON.phatNho}${t.viTri > 3 ? 'Nghe tiếp' : 'Nghe'} ${esc(tenChuong(t.tiep))}</button>`;
  else if (t.ds.some(k => S.coAm.has(k))) nut = `<button class="nut lon" data-nghe="${esc(t.ds.find(k => S.coAm.has(k)))}" style="flex:1;gap:8px">${ICON.phatNho}Nghe lại từ đầu</button>`;
  else nut = `<a class="nut lon rong" href="#/dang-tao" style="flex:1">Chưa có chương nào nghe được</a>`;
  // Nhóm theo tập. Tập đang nghe mở sẵn, tập khác gập lại.
  const nhom = [];
  for (const k of t.ds) { const tap = nhanCua(k).tap; let n = nhom[nhom.length - 1]; if (!n || n.tap !== tap) { n = { tap, ds: [] }; nhom.push(n); } n.ds.push(k); }
  const tapMo = t.tiep ? nhanCua(t.tiep).tap : (nhom[0]?.tap ?? '');
  const mo = S.tapMo?.[slug] || {};
  const dong = k => {
    const tt = tinhTrang(k);
    if (an && S.tienDo[k]?.da_nghe && !(S.tienDo[k]?.vi_tri > 3)) return '';
    const td = S.tienDo[k] || {}, dur = tt.dur;
    const pt = tt.san ? (td.da_nghe && !(td.vi_tri > 3) ? 100 : dur ? Math.min(100, (td.vi_tri || 0) / dur * 100) : 0)
      : (() => { const st = S.trangThai?.chuong?.[k]; return st?.tong_doan ? (st.xong_doan || 0) / st.tong_doan * 100 : 0; })();
    const nhanTT = S.khoaDangPhat === k && !am.paused ? 'Đang phát' : tt.san && td.vi_tri > 3 && dur ? `Còn ${Math.ceil((dur - td.vi_tri) / 60)} phút` : tt.nhan === 'Sẵn sàng' && dur ? `${Math.round(dur / 60)} phút` : tt.nhan;
    const n = nhanCua(k);
    const thuoc = tt.san ? `data-nghe="${esc(k)}"` : `href="${duongChuong('tao', k)}"`;
    return `<${tt.san ? 'button' : 'a'} class="dong-chuong${k === S.dangNghe && tt.san ? ' dang' : ''}" ${thuoc} style="color:inherit">
      <span class="so-tron ${tt.mau}">${esc(n.so || '–')}</span>
      <span style="flex:1;min-width:0;display:flex;flex-direction:column;gap:5px">
        <span class="hang" style="gap:8px"><span class="ten" style="${td.da_nghe && !(td.vi_tri > 3) ? 'color:var(--phu)' : ''}">${esc(n.so ? 'Chương ' + n.so : tenChuong(k))}</span>
        <span class="nhan-tt ${S.khoaDangPhat === k ? 't-nhan' : tt.mau}" style="font-weight:500">${esc(nhanTT)}</span></span>
        <span class="vach3"><i style="width:${pt.toFixed(1)}%;${!tt.san ? 'background:var(--canh)' : td.da_nghe && !(td.vi_tri > 3) ? 'background:#3f5a50' : ''}"></i></span>
      </span></${tt.san ? 'button' : 'a'}>`;
  };
  const dsHtml = nhom.map(n => {
    const daNghe = n.ds.filter(k => S.tienDo[k]?.da_nghe && !(S.tienDo[k]?.vi_tri > 3)).length;
    const dongs = n.ds.map(dong).join('') || '<div class="phu" style="padding:12px 4px">Đã nghe hết phần này.</div>';
    if (!t.coTap) return `<div class="ds">${dongs}</div>`;
    const dangMo = mo[n.tap] ?? (n.tap === tapMo);
    const dangNgheTap = t.tiep && nhanCua(t.tiep).tap === n.tap;
    const phu = daNghe === n.ds.length ? `Đã nghe hết · ${n.ds.length} chương` : dangNgheTap ? `Đang nghe · ${daNghe}/${n.ds.length} chương` : daNghe ? `${daNghe}/${n.ds.length} chương` : `${n.ds.length} chương`;
    return `<details class="tap" data-tap="${esc(n.tap)}" ${dangMo ? 'open' : ''}><summary>
      <span style="flex:1;display:flex;flex-direction:column;gap:2px"><span style="font-weight:600;font-size:16px">${n.tap ? 'Tập ' + esc(n.tap) : 'Chưa có tập'}</span>
      <span class="phu" style="${dangNgheTap && daNghe < n.ds.length ? 'color:var(--nhan)' : ''}">${phu}</span></span>${ICON.phai}</summary><div class="ds">${dongs}</div></details>`;
  }).join('');
  view.innerHTML = `
    <div class="vien-trai"><a class="tron" href="#/" aria-label="Về trang chủ">${ICON.lui}</a><div style="flex:1"></div></div>
    <div style="display:flex;gap:16px">${bia(slug).replace('class="bia2 "', 'class="bia2" ').replace('style="', 'style="width:116px;height:164px;border-radius:12px;padding:12px;')}
      <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:6px;padding-top:2px">
        <h1 class="nho" style="font-size:21px;line-height:1.25">${esc(tenCua(slug))}</h1>
        <label class="phu" style="display:flex;align-items:center;gap:6px">Thể loại
          <select id="the-loai" style="min-height:34px;border-radius:8px;border:1px solid var(--vien);background:var(--mat);color:var(--chu);padding:0 6px;font-size:14px">
            ${tl ? '' : `<option value="" selected>Chưa chọn</option>`}${THE_LOAI.map(l => `<option ${l === tl ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <div class="phu">${soTap ? soTap + ' tập · ' : ''}${t.tong} chương · giọng ${esc(S.cauHinh.giong)}</div>
        <div class="phu" style="color:${dongTrangThai(slug).mau}">${t.daNghe ? `Đã nghe ${t.daNghe}/${t.tong} chương` : esc(dongTrangThai(slug).chu)}</div>
      </div></div>
    <div style="display:flex;gap:10px">${nut}
      <a class="tron" href="#/them/${encodeURIComponent(slug)}" aria-label="Thêm chương cho truyện này" style="width:52px;height:52px;border-radius:16px">${ICON.cong}</a></div>
    <div class="dau-ke"><h2>Danh sách chương</h2><button class="vien-nho ${an ? 'bat' : ''}" id="an-da-nghe" aria-pressed="${an}">${an ? 'Hiện tất cả' : 'Ẩn đã nghe'}</button></div>
    <div class="cot" style="gap:0">${dsHtml || '<div class="phu14">Chưa có chương nào.</div>'}</div>`;
  $('#an-da-nghe').onclick = () => { S.anDaNghe = !an; veLai({ batBuoc: true }); };
  view.querySelectorAll('details.tap').forEach(d => d.addEventListener('toggle', () => {
    S.tapMo = S.tapMo || {}; S.tapMo[slug] = { ...(S.tapMo[slug] || {}), [d.dataset.tap]: d.open };
  }));
  $('#the-loai').onchange = async e => {
    const moi = e.target.value;
    if (!gh()) { bao('Dán token GitHub trong Cài đặt trước.'); return; }
    try {
      const info = (await gh().docJson(`queue/${slug}/info.json`)) || {};
      info.the_loai = moi;
      await gh().ghi(`queue/${slug}/info.json`, JSON.stringify(info, null, 1) + '\n', `Thể loại: ${moi}`);
      S.info[slug] = info; ls.dat('info', S.info);
      bao(`Đã chuyển sang ${moi}.`);
      veLai({ batBuoc: true });
    } catch (er) { bao(er.message); }
  };
}

// ------------------------------------------------------------ Đang tạo (danh sách)
function veDangTao() {
  const { con, gioiHan } = luotCon();
  const ds = [...new Set([...S.hangDoi, ...Object.keys(S.trangThai?.chuong || {})])]
    .filter(k => !S.coAm.has(k) && S.trangThai?.chuong?.[k]?.trang_thai !== 'xong' || S.dangTai.has(k))
    .sort((a, b) => tenCua(tachKhoa(a).slug).localeCompare(tenCua(tachKhoa(b).slug), 'vi') || soSanhChuong(a, b));
  const choTai = Object.entries(S.trangThai?.chuong || {}).filter(([k, v]) => v.trang_thai === 'xong' && v.tren_github && !S.coAm.has(k)).map(([k]) => k);
  const pt = gioiHan ? (gioiHan - con) / gioiHan * 100 : 0;
  const the = k => {
    const st = S.trangThai?.chuong?.[k] || {}, tt = tinhTrang(k);
    const p = st.tong_doan ? (st.xong_doan || 0) / st.tong_doan * 100 : 0;
    const khi = st.trang_thai === 'het_luot' ? 'Hết lượt hôm nay, GitHub tự làm tiếp sau 15:15.' : st.trang_thai === 'dang_tao' ? 'GitHub đang tạo, bạn khóa máy được.'
      : st.trang_thai === 'loi' ? (st.loi || 'Có lỗi, GitHub sẽ thử lại.') : !st.trang_thai ? 'Chờ GitHub nhận việc.' : tt.nhan;
    return `<a class="the" href="${duongChuong('tao', k)}" style="gap:8px;padding:16px;border-radius:16px">
      <span class="nho12">${esc(tenCua(tachKhoa(k).slug))}</span>
      <span class="hang" style="align-items:baseline"><span style="font-weight:600">${esc(tenChuong(k))}</span><span class="phu">${st.tong_doan ? `${st.xong_doan || 0}/${st.tong_doan} đoạn` : ''}</span></span>
      <span class="thanh"><i style="width:${p.toFixed(1)}%"></i></span><span class="phu">${esc(khi)}</span></a>`;
  };
  view.innerHTML = `<h1>Đang tạo</h1>
    <div class="the" style="gap:10px;border-radius:16px"><div class="hang"><span style="font-size:14px">Lượt Gemini hôm nay</span><span style="font-weight:600">${gioiHan - con} / ${gioiHan}</span></div>
      <div class="thanh day"><i style="width:${pt}%;background:${con ? 'var(--nhan)' : 'var(--canh)'}"></i></div>
      <div class="phu">${con ? `Còn ${con} lượt.` : 'Hết lượt hôm nay.'} Hết lượt thì GitHub tự làm tiếp sau 15:15, không cần mở app.</div></div>
    ${choTai.length ? `<div class="hop-xanh">${ICON.khoa}<div>${choTai.length} chương đã tạo xong, app đang tải về máy.</div></div>` : ''}
    ${ds.map(the).join('') || '<div class="phu14">Không có chương nào đang tạo.</div>'}`;
}

// ------------------------------------------------------------ 2. Thêm chương
// Gợi ý Tập/Chương cho chương mới: cùng tập với chương cuối, số chương kế tiếp.
function goiYNhan(slug) {
  const ds = slug ? cacChuong(slug) : [];
  if (!ds.length) return { tap: '', so: '1' };
  const cuoi = nhanCua(ds[ds.length - 1]);
  const cungTap = ds.map(nhanCua).filter(n => n.tap === cuoi.tap).map(n => soHoc(n.so)).filter(x => x != null);
  const so = cungTap.length ? String(Math.floor(Math.max(...cungTap)) + 1) : '';
  return { tap: cuoi.tap, so };
}

// Ghi nhãn Tập/Chương của một chương vào queue/<truyện>/info.json (đọc bản mới nhất trước khi ghi).
async function ghiNhan(slug, ma, nhan, { ten, theLoai, xoa = false } = {}) {
  const g = gh();
  const info = (await g.docJson(`queue/${slug}/info.json`)) || {};
  if (ten) info.ten = ten;
  if (theLoai && !info.the_loai) info.the_loai = theLoai;
  info.chuong = info.chuong || {};
  if (xoa) delete info.chuong[ma];
  else info.chuong[ma] = { tap: nhan.tap || '', so: nhan.so || '' };
  await g.ghi(`queue/${slug}/info.json`, JSON.stringify(info, null, 1) + '\n',
    xoa ? 'Bỏ nhãn chương' : `Nhãn ${[nhan.tap && 'tập ' + nhan.tap, nhan.so && 'chương ' + nhan.so].filter(Boolean).join(', ') || 'chưa đánh số'}`);
  S.info[slug] = info; ls.dat('info', S.info);
  if (info.ten) { S.tenTruyen[slug] = info.ten; ls.dat('tenTruyen', S.tenTruyen); }
}

function lamSachNhan(x) { return String(x || '').trim().replace(/\s+/g, ' ').slice(0, 20); }

function trungNhan(slug, nhan, boQua) {
  if (!nhan.so && !nhan.tap) return null;
  return cacChuong(slug).find(k => k !== boQua && nhanCua(k).tap === nhan.tap && nhanCua(k).so === nhan.so) || null;
}

function veThem({ slug: slugChon } = {}) {
  const dsTruyen = cacTruyen().sort((a, b) => (ganDay()[b] || 0) - (ganDay()[a] || 0) || tenCua(a).localeCompare(tenCua(b), 'vi'));
  const slug = slugChon && dsTruyen.includes(slugChon) ? slugChon : truyenHienTai();
  const gy = goiYNhan(slug);
  view.innerHTML = `
    <h1>Thêm chương</h1>
    <div><label class="nhan" for="truyen">Truyện</label>
      <select id="truyen" class="o-nhap">
        ${dsTruyen.map(s => `<option value="${esc(s)}" ${s === slug ? 'selected' : ''}>${esc(tenCua(s))}</option>`).join('')}
        <option value="__moi" ${dsTruyen.length ? '' : 'selected'}>Truyện mới…</option>
      </select></div>
    <div id="o-ten-moi" class="${dsTruyen.length ? 'an' : ''}"><label class="nhan" for="ten-moi">Tên truyện mới</label>
      <input id="ten-moi" class="o-nhap" type="text" placeholder="Gõ tên truyện">
      <label class="nhan" for="loai-moi" style="margin-top:12px">Thể loại</label>
      <select id="loai-moi" class="o-nhap">${THE_LOAI.map(l => `<option>${esc(l)}</option>`).join('')}</select></div>
    <div style="display:flex;gap:12px">
      <div style="flex:1"><label class="nhan" for="o-tap">Tập (nếu có)</label>
        <input id="o-tap" class="o-nhap" type="text" inputmode="decimal" value="${esc(gy.tap)}" placeholder="Bỏ trống" style="font-weight:600"></div>
      <div style="flex:1"><label class="nhan" for="o-chuong">Chương</label>
        <input id="o-chuong" class="o-nhap" type="text" inputmode="decimal" value="${esc(gy.so)}" placeholder="Bỏ trống" style="font-weight:600"></div>
    </div>
    <div class="cot" style="flex:1"><label class="nhan" for="noi-dung" style="margin:0">Nội dung chương</label>
      <textarea id="noi-dung" class="o-nhap" placeholder="Dán nội dung chương vào đây…"></textarea></div>
    <div class="the" style="padding:14px 16px;gap:6px;border-radius:16px">
      <div class="dong-tinh"><span>Ước tính</span><span id="uoc-tinh">Chưa có chữ</span></div>
      <div class="dong-tinh"><span>Số lượt dùng</span><span id="so-luot">0 / còn ${luotCon().con} hôm nay</span></div>
      <div class="phu" id="ghi-chu-luot" style="font-size:12px">Tập và Chương đều không bắt buộc, sửa lại sau được mà không tốn lượt.</div>
    </div>
    <button class="nut lon" id="tao" disabled>Tạo âm thanh</button>`;
  const chon = $('#truyen'), tenMoi = $('#o-ten-moi'), nd = $('#noi-dung');
  chon.onchange = () => {
    tenMoi.classList.toggle('an', chon.value !== '__moi');
    const g2 = goiYNhan(chon.value === '__moi' ? null : chon.value);
    $('#o-tap').value = g2.tap; $('#o-chuong').value = g2.so;
  };
  const capNhat = () => {
    const khoi = chiaDoan(nd.value, Number(S.cauHinh.do_dai_doan) || 8000);
    const kt = khoi.reduce((a, k) => a + k.length, 0);
    const { con } = luotCon();
    $('#uoc-tinh').textContent = kt ? `~${so(kt)} ký tự · ~${Math.max(1, Math.round(kt / KY_TU_MOI_PHUT))} phút nghe` : 'Chưa có chữ';
    $('#so-luot').textContent = `${khoi.length} / còn ${con} hôm nay`;
    $('#ghi-chu-luot').textContent = khoi.length > con
      ? `Hôm nay làm được ${con} đoạn, phần còn lại GitHub tự làm tiếp sau 15:15 hôm sau.`
      : khoi.length ? 'Gửi xong là bạn khóa máy được, GitHub tự tạo âm thanh.' : 'Tập và Chương đều không bắt buộc, sửa lại sau được mà không tốn lượt.';
    $('#tao').disabled = !khoi.length;
  };
  nd.oninput = capNhat;
  $('#tao').onclick = async () => {
    const g = gh();
    if (!g) { bao('Vào Cài đặt dán token GitHub trước.'); return; }
    let s = chon.value, ten;
    if (s === '__moi') {
      ten = $('#ten-moi').value.trim();
      if (!ten) { bao('Nhập tên truyện.'); return; }
      s = taoSlug(ten);
    }
    const nhan = { tap: lamSachNhan($('#o-tap').value), so: lamSachNhan($('#o-chuong').value) };
    const trung = trungNhan(s, nhan);
    if (trung && !confirm(`Đã có ${tenChuong(trung)}. Vẫn thêm một chương mới cùng số?`)) return;
    const ma = 'c' + Date.now().toString(36);
    const khoa = `${s}/${ma}`;
    const nut = $('#tao');
    nut.disabled = true; nut.textContent = 'Đang gửi lên GitHub…';
    try {
      await ghiNhan(s, ma, nhan, { ten, theLoai: ten ? $('#loai-moi').value : undefined });
      await g.ghi(`queue/${s}/${ma}.txt`, nd.value, `Thêm ${[nhan.tap && 'tập ' + nhan.tap, nhan.so && 'chương ' + nhan.so].filter(Boolean).join(' ') || 'chương'}`);
      if (!S.hangDoi.includes(khoa)) S.hangDoi.push(khoa);
      S.truyen = s; ls.dat('truyen', s);
      bao('Đã gửi. Bạn có thể khóa máy.');
      di(duongChuong('tao', khoa));
      setTimeout(() => dongBo(), 4000);
    } catch (e) {
      bao(e.message, 6000);
      nut.disabled = false; nut.textContent = 'Tạo âm thanh';
    }
  };
}

// Ô sửa Tập/Chương, dùng ở màn Đang tạo và Trình phát.
function oSuaNhan(khoa) {
  const n = nhanCua(khoa);
  return `<details id="sua-nhan"><summary class="phu14" style="min-height:44px;display:flex;align-items:center;justify-content:center;cursor:pointer">Sửa tập và chương</summary>
    <div class="the" style="border-radius:16px;gap:10px;margin-top:6px">
      <div style="display:flex;gap:12px">
        <div style="flex:1"><label class="nhan" for="sua-tap">Tập</label><input id="sua-tap" class="o-nhap" inputmode="decimal" value="${esc(n.tap)}" placeholder="Bỏ trống"></div>
        <div style="flex:1"><label class="nhan" for="sua-chuong">Chương</label><input id="sua-chuong" class="o-nhap" inputmode="decimal" value="${esc(n.so)}" placeholder="Bỏ trống"></div>
      </div>
      <button class="nut" id="luu-nhan">Lưu</button>
      <div class="ghi-chu">Chỉ đổi tên, không tạo lại âm thanh. Tên tệp trên Google Drive cũng được đổi theo.</div>
    </div></details>`;
}
function ganSuaNhan(khoa) {
  const nut = $('#luu-nhan');
  if (!nut) return;
  nut.onclick = async () => {
    if (!gh()) { bao('Dán token GitHub trong Cài đặt trước.'); return; }
    const { slug, ma } = tachKhoa(khoa);
    const nhan = { tap: lamSachNhan($('#sua-tap').value), so: lamSachNhan($('#sua-chuong').value) };
    const trung = trungNhan(slug, nhan, khoa);
    if (trung && !confirm(`Đã có ${tenChuong(trung)}. Vẫn đặt trùng số?`)) return;
    nut.disabled = true; nut.textContent = 'Đang lưu…';
    try {
      await ghiNhan(slug, ma, nhan);
      if (S.trangThai?.chuong?.[khoa]) Object.assign(S.trangThai.chuong[khoa], nhan);
      bao(`Đã đổi thành ${tenChuong(khoa)}.`);
      if (S.khoaDangPhat === khoa) capNhatMediaSession();
      veLai({ batBuoc: true });
    } catch (e) { bao(e.message); nut.disabled = false; nut.textContent = 'Lưu'; }
  };
}

// ------------------------------------------------------------ 3. Đang tạo
// Đoạn có âm thanh dài bất thường so với số chữ (nhiều khả năng Gemini đọc lặp).
function canhBaoLap(khoa) {
  const nl = S.trangThai?.chuong?.[khoa]?.nghi_lap;
  if (!nl || !Object.keys(nl).length) return '';
  const ds = Object.entries(nl).map(([i, g]) => `đoạn ${i} (${phut(g)})`).join(', ');
  return `<div class="hop-vang">${ICON.canh}<div>Có thể Gemini đã đọc lặp ở ${esc(ds)}: âm thanh dài hơn hẳn so với số chữ. Bạn nghe lại chỗ đó, nếu bị lặp thì báo mình.</div></div>`;
}

function veTao({ khoa }) {
  const { slug } = tachKhoa(khoa);
  const st = S.trangThai?.chuong?.[khoa];
  if (S.coAm.has(khoa)) { di(duongChuong('nghe', khoa)); return; }
  const tong = st?.tong_doan || 0, xong = st?.xong_doan || 0;
  const tt = st?.trang_thai || 'cho';
  const xongHet = tt === 'xong';
  const buoc = [];
  for (let i = 1; i <= tong; i++) {
    const daXong = xongHet || i <= xong;
    const dang = !daXong && tt === 'dang_tao' && i === (st?.dang_doan || xong + 1);
    const ghi = daXong ? 'Xong' : dang ? 'Đang tạo…' : tt === 'het_luot' ? 'Chờ lượt mới' : tt === 'loi' && i === xong + 1 ? 'Lỗi' : 'Chờ';
    buoc.push({ dau: daXong ? '✓' : String(i), lop: daXong ? 'xong' : dang ? 'dang' : '', ten: `Đoạn ${i}`, ghi });
  }
  buoc.push({ dau: xongHet ? '✓' : String(tong + 1), lop: xongHet ? 'xong' : '', ten: 'Ghép và đổi sang MP3', ghi: xongHet ? 'Xong' : 'Chờ' });
  const dangTai = S.dangTai.has(khoa);
  buoc.push({ dau: String(tong + 2), lop: dangTai ? 'dang' : '', ten: 'Tải về iPhone', ghi: dangTai ? 'Đang tải…' : xongHet && !st?.tren_github ? 'Nhập từ Google Drive' : 'Chờ' });
  const pt = tong ? (xongHet ? 100 : xong / tong * 100) : 0;
  let hop;
  if (tt === 'loi') hop = `<div class="hop-vang">${ICON.canh}<div>${esc(st.loi || 'Có lỗi khi tạo.')} GitHub sẽ thử lại ở lần chạy sau.</div></div>`;
  else if (tt === 'chua_co_khoa') hop = `<div class="hop-vang">${ICON.canh}<div>GitHub chưa có khóa Gemini. Thêm secret GEMINI_API_KEY vào repo nghe-truyen-data.</div></div>`;
  else if (tt === 'het_luot') hop = `<div class="hop-vang">${ICON.canh}<div>Hết lượt Gemini hôm nay. GitHub tự làm tiếp sau 15:15, bạn không cần mở app.</div></div>`;
  else if (xongHet && !st?.tren_github) hop = `<div class="hop-vang">${ICON.canh}<div>Bản MP3 đã nằm trong Google Drive, thư mục Nghe Truyen. Vào Cài đặt, chọn Nhập MP3 từ Tệp để đưa vào app.</div></div>`;
  else hop = `<div class="hop-xanh">${ICON.khoa}<div>Bạn có thể khóa máy hoặc đóng app. GitHub tạo tiếp kể cả khi điện thoại tắt, xong thì app tự tải về lần mở sau.</div></div>`;
  const choChay = !st;
  view.innerHTML = `
    <div class="vien-trai"><a class="tron" href="#/dang-tao" aria-label="Về danh sách đang tạo">${ICON.lui}</a><div style="flex:1"></div></div>
    <div><h1>${xongHet ? 'Đã tạo xong' : 'Đang tạo'} ${esc(tenChuong(khoa))}</h1>
      <div class="phu14" style="margin-top:6px">${esc(tenCua(slug))} · giọng ${esc(S.cauHinh.giong)}</div></div>
    <div class="the" style="padding:20px">
      <div class="hang" style="align-items:baseline"><span class="so-lon">${tong ? `${xongHet ? tong : xong}/${tong}` : '…'}</span>
        <span class="phu14">${choChay ? 'đang chờ GitHub nhận' : 'đoạn đã xong'}</span></div>
      <div class="thanh day"><i style="width:${pt}%"></i></div>
    </div>
    <div class="ds">${tong ? buoc.map(b => `<div class="buoc"><span class="dau ${b.lop}">${b.dau}</span><span class="ten">${esc(b.ten)}</span><span class="phu">${esc(b.ghi)}</span></div>`).join('')
      : '<div class="phu14" style="padding:4px">GitHub thường nhận việc trong vòng một phút.</div>'}</div>
    ${hop}${canhBaoLap(khoa)}
    <div class="day-duoi">
      ${xong && !xongHet ? '<button class="nut lon" id="nghe-thu">Nghe thử phần đã xong</button>' : ''}
      <a class="nut lon rong" href="#/truyen/${encodeURIComponent(slug)}">Về trang truyện</a>
      ${oSuaNhan(khoa)}
      <button class="nut do" id="xoa-chuong">Xóa chương này</button>
    </div>`;
  ganSuaNhan(khoa);
  const nt = $('#nghe-thu');
  if (nt) nt.onclick = async () => {
    nt.disabled = true; nt.textContent = 'Đang tải phần đã xong…';
    try {
      const g = gh();
      const phan = [];
      for (let i = 1; i <= xong; i++) phan.push(await g.docBlob(`doan/${khoa}/${i}.mp3`, 'kho-tam'));
      if (S.tam) URL.revokeObjectURL(S.tam.url);
      S.tam = { khoa, url: URL.createObjectURL(new Blob(phan, { type: 'audio/mpeg' })) };
      di(duongChuong('nghe', khoa));
    } catch (e) { bao(e.message); nt.disabled = false; nt.textContent = 'Nghe thử phần đã xong'; }
  };
  $('#xoa-chuong').onclick = () => xoaChuong(khoa);
}

// Xóa có Hoàn tác: chờ 6 giây rồi mới xóa thật, trong lúc đó chương được ẩn khỏi danh sách.
let choXoa = null;
function xoaChuong(khoa) {
  const { slug } = tachKhoa(khoa);
  const ten = tenChuong(khoa);
  if (choXoa) { clearTimeout(choXoa.hen); xoaThat(choXoa.khoa); }
  if (S.khoaDangPhat === khoa) am.pause();
  S.anTam = new Set([...(S.anTam || []), khoa]);
  choXoa = { khoa, hen: setTimeout(() => { choXoa = null; xoaThat(khoa); }, 6000) };
  bao(`Đã xóa ${ten}. Bản trên Google Drive vẫn giữ.`, 6000, { nhan: 'Hoàn tác', lam: () => {
    if (choXoa?.khoa === khoa) { clearTimeout(choXoa.hen); choXoa = null; }
    S.anTam.delete(khoa); veLai({ batBuoc: true });
  } });
  di(`#/truyen/${encodeURIComponent(slug)}`);
}
async function xoaThat(khoa) {
  const { slug, ma } = tachKhoa(khoa);
  const ten = tenChuong(khoa);
  try {
    if (S.khoaDangPhat === khoa) { am.pause(); am.removeAttribute('src'); am.load(); S.khoaDangPhat = null; }
    const g = gh();
    if (g) {
      await g.xoa(`queue/${khoa}.txt`, `Xóa ${ten}`);
      const conLai = S.hangDoi.filter(k => k !== khoa && tachKhoa(k).slug === slug);
      if (!conLai.length) { await g.xoa(`queue/${slug}/info.json`, `Xóa truyện ${tenCua(slug)}`); delete S.info[slug]; ls.dat('info', S.info); }
      else if (S.info[slug]?.chuong?.[ma]) await ghiNhan(slug, ma, {}, { xoa: true });
    }
    await xoaTrongMay(khoa);
    S.hangDoi = S.hangDoi.filter(k => k !== khoa);
    if (S.trangThai?.chuong) delete S.trangThai.chuong[khoa];
    ls.dat('hangDoi', S.hangDoi);
    S.anTam?.delete(khoa);
    veLai({ batBuoc: true });
  } catch (e) { S.anTam?.delete(khoa); bao(`Chưa xóa được ${ten}: ${e.message}`); veLai({ batBuoc: true }); }
}

// ------------------------------------------------------------ 4. Trình phát
async function napChuong(khoa, { phat = false } = {}) {
  let url;
  const tam = S.tam && S.tam.khoa === khoa && !S.coAm.has(khoa);
  if (tam) url = S.tam.url;
  else {
    const blob = await db.lay('am_thanh', khoa);
    if (!blob) { bao('Chương này chưa có trong máy.'); return false; }
    if (am.dataset.url && am.dataset.url !== S.tam?.url) URL.revokeObjectURL(am.dataset.url);
    url = URL.createObjectURL(blob);
  }
  luuViTri();
  S.khoaDangPhat = khoa;
  am.dataset.tam = tam ? '1' : '';
  am.dataset.url = url;
  am.src = url;
  am.load();
  const td = S.tienDo[khoa];
  await new Promise(ok => { am.addEventListener('loadedmetadata', ok, { once: true }); setTimeout(ok, 4000); });
  // iPhone thường chưa nạp tệp trước khi bấm phát, nên chỗ nghe dở được giữ chờ và áp lại khi âm thanh sẵn sàng.
  choTua = (!tam && td?.vi_tri > 1) ? td.vi_tri : null;
  apChoTua();
  am.defaultPlaybackRate = am.playbackRate = S.tocDo;
  am.preservesPitch = true;
  if (!tam) { S.dangNghe = khoa; ls.dat('dangNghe', khoa); }
  capNhatMediaSession();
  if (phat) { try { await am.play(); } catch (e) {} }
  return true;
}

function chuongKe(khoa, buoc) {
  const ds = cacChuong(tachKhoa(khoa).slug).filter(k => S.coAm.has(k));
  const i = ds.indexOf(khoa);
  return i < 0 ? null : ds[i + buoc] || null;
}

let luuLanCuoi = 0;
let choTua = null;
function apChoTua() {
  if (choTua == null) return;
  if (am.readyState < 1 || !isFinite(am.duration) || !am.duration) return;
  if (choTua >= am.duration - 2) { choTua = null; return; }
  try { am.currentTime = choTua; } catch (e) { return; }
  if (Math.abs(am.currentTime - choTua) < 2) choTua = null;
}
['loadedmetadata', 'loadeddata', 'canplay', 'playing'].forEach(ev => am.addEventListener(ev, () => { apChoTua(); capNhatThanhTua(); }));

async function luuViTri(batBuoc = true) {
  const k = S.khoaDangPhat;
  // Chưa nhảy về chỗ nghe dở thì không ghi, để không đè mất vị trí cũ bằng 0.
  if (!k || am.dataset.tam || !isFinite(am.currentTime) || choTua != null) return;
  const now = Date.now();
  if (!batBuoc && now - luuLanCuoi < 5000) return;
  luuLanCuoi = now;
  const cu = S.tienDo[k] || {};
  const dur = isFinite(am.duration) ? am.duration : cu.thoi_luong;
  const v = { ...cu, vi_tri: am.currentTime, thoi_luong: dur, cap_nhat: now };
  // Chỉ coi là nghe xong khi tới gần cuối; nghe lại quá 5 giây thì bỏ dấu đã nghe để còn nhớ chỗ dừng.
  if (dur && am.currentTime > dur * 0.97) { v.da_nghe = true; v.vi_tri = 0; }
  else if (am.currentTime > 5) v.da_nghe = false;
  S.tienDo[k] = v;
  if (dur) S.thoiLuongMay[k] = dur;
  try { await db.dat('tien_do', k, v); } catch (e) {}
}

function capNhatMediaSession() {
  if (!('mediaSession' in navigator) || !S.khoaDangPhat) return;
  const { slug } = tachKhoa(S.khoaDangPhat);
  navigator.mediaSession.metadata = new MediaMetadata({
    title: tenChuong(S.khoaDangPhat), artist: tenCua(slug), album: 'Nghe Truyện',
    artwork: [{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' }],
  });
}
function capNhatViTriMedia() {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
  if (!isFinite(am.duration) || !am.duration) return;
  try { navigator.mediaSession.setPositionState({ duration: am.duration, playbackRate: am.playbackRate, position: Math.min(am.currentTime, am.duration) }); } catch (e) {}
}
function caiMediaSession() {
  if (!('mediaSession' in navigator)) return;
  const ms = navigator.mediaSession;
  const dat = (ten, fn) => { try { ms.setActionHandler(ten, fn); } catch (e) {} };
  dat('play', () => am.play());
  dat('pause', () => am.pause());
  dat('seekbackward', d => { am.currentTime = Math.max(0, am.currentTime - (d?.seekOffset || 15)); });
  dat('seekforward', d => { am.currentTime = Math.min(am.duration || 0, am.currentTime + (d?.seekOffset || 15)); });
  dat('seekto', d => { if (d?.seekTime != null) am.currentTime = d.seekTime; });
  dat('previoustrack', () => sangChuong(-1));
  dat('nexttrack', () => sangChuong(1));
}
async function sangChuong(buoc) {
  if (!S.khoaDangPhat) return;
  const k = chuongKe(S.khoaDangPhat, buoc);
  if (!k) { bao(buoc > 0 ? 'Chưa có chương sau trong máy.' : 'Đây là chương đầu.'); return; }
  const dangPhat = !am.paused;
  await napChuong(k, { phat: dangPhat || buoc > 0 });
  if (tuyen().ten === 'nghe') history.replaceState(null, '', duongChuong('nghe', k));
  veLai({ batBuoc: true });
}

function nhanHenGio() {
  const h = S.henGio;
  if (!h.kieu) return 'Hẹn giờ tắt';
  if (h.kieu === 'chuong') return 'Tắt khi hết chương';
  const con = Math.max(0, h.het - Date.now());
  return `Tắt sau ${Math.ceil(con / 60000)} phút`;
}

async function veNghe({ khoa }) {
  const { slug } = tachKhoa(khoa);
  const tam = S.tam && S.tam.khoa === khoa && !S.coAm.has(khoa);
  if (!S.coAm.has(khoa) && !tam) { di(duongChuong('tao', khoa)); return; }
  const phatNgay = S.phatNgay; S.phatNgay = false;
  if (S.khoaDangPhat !== khoa) await napChuong(khoa, { phat: phatNgay });
  else if (phatNgay && am.paused) { try { await am.play(); } catch (e) {} }
  if (!tam) ghiGanDay(slug);
  const ke = chuongKe(khoa, 1);
  const dangPhat = !am.paused;
  view.innerHTML = `
    <div class="hang"><button class="tron" id="thu-nho" aria-label="Thu nhỏ trình phát">${ICON.xuong}</button>
      <a href="#/truyen/${encodeURIComponent(slug)}" class="phu14" style="min-height:44px;display:flex;align-items:center">Danh sách chương</a>
      <button class="tron" id="xuat" aria-label="Lưu MP3 ra Tệp" ${tam ? 'style="visibility:hidden"' : ''}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/></svg></button></div>
    <div style="display:flex;justify-content:center">${bia(slug).replace('style="', 'style="width:176px;height:248px;border-radius:16px;padding:16px;')}</div>
    <div class="giua"><h1 class="nho">${esc(tenChuong(khoa))}</h1><div class="phu14" style="margin-top:6px">${esc(tenCua(slug))}${tam ? ' · phần đã xong' : ''}</div></div>
    <div><input type="range" class="tua" id="tua" min="0" max="1000" step="1" value="0" aria-label="Vị trí nghe">
      <div class="hang phu" style="margin-top:4px"><span id="da-nghe">0:00</span><span id="con-lai">-0:00</span></div></div>
    <div class="dieu-khien">
      <button class="dk vong" id="lui15" aria-label="Lùi 15 giây">-15</button>
      <button class="dk" id="truoc" aria-label="Chương trước">${ICON.truoc}</button>
      <button class="dk phat" id="phat" aria-label="${dangPhat ? 'Tạm dừng' : 'Phát'}">${dangPhat ? ICON.dung : ICON.phat}</button>
      <button class="dk" id="sau" aria-label="Chương sau">${ICON.sau}</button>
      <button class="dk vong" id="toi15" aria-label="Tới 15 giây">+15</button>
    </div>
    ${tam ? '' : canhBaoLap(khoa)}
    <div class="hai-nut">
      <button class="nut-nho" id="toc-do" aria-label="Chọn tốc độ đọc">Tốc độ ${String(S.tocDo).replace('.', ',')}x</button>
      <button class="nut-nho ${S.henGio.kieu ? 'bat' : ''}" id="hen-gio" aria-label="Chọn hẹn giờ tắt">${nhanHenGio()}</button>
    </div>
    <div id="dem-nguoc"></div>
    ${ke ? `<button class="tiep-theo" id="tiep-theo"><span class="phu14">Tiếp theo</span>
      <span style="font-size:15px;font-weight:600">${esc(tenChuong(ke))}${S.thoiLuongMay[ke] || S.trangThai?.chuong?.[ke]?.thoi_luong ? ' · ' + phut(S.thoiLuongMay[ke] || S.trangThai.chuong[ke].thoi_luong) : ''}</span></button>` : ''}
    ${tam ? '' : oSuaNhan(khoa) + '<button class="chan t-loi" id="xoa-nghe" style="background:none;border:0;min-height:44px;font-size:14px;margin-top:0">Xóa chương này</button>'}`;
  if (phatNgay && am.paused) bao('Bấm nút phát để nghe.');
  ganSuaNhan(khoa);
  $('#phat').onclick = () => (am.paused ? am.play() : am.pause());
  $('#lui15').onclick = () => { if (choTua != null) { choTua = Math.max(0, choTua - 15); capNhatThanhTua(); return; } am.currentTime = Math.max(0, am.currentTime - 15); };
  $('#toi15').onclick = () => { if (choTua != null) { choTua += 15; capNhatThanhTua(); return; } am.currentTime = Math.min(am.duration || 0, am.currentTime + 15); };
  $('#truoc').onclick = () => sangChuong(-1);
  $('#sau').onclick = () => sangChuong(1);
  if ($('#tiep-theo')) $('#tiep-theo').onclick = () => sangChuong(1);
  $('#thu-nho').onclick = () => { if (history.length > 1 && S.coTrangTruoc) history.back(); else di('#/'); };
  $('#toc-do').onclick = () => moBang('Tốc độ đọc', TOC_DO.map(v => ({ gt: v, nhan: `${String(v).replace('.', ',')}x${v === 1 ? '  (bình thường)' : ''}`, bat: v === S.tocDo })), v => {
    S.tocDo = v; ls.dat('tocDo', v);
    am.defaultPlaybackRate = am.playbackRate = v;
    $('#toc-do').textContent = `Tốc độ ${String(v).replace('.', ',')}x`;
    capNhatViTriMedia();
  });
  $('#hen-gio').onclick = () => moBang('Hẹn giờ tắt', HEN_GIO.map(v => ({ gt: v, nhan: v === 0 ? 'Không hẹn giờ' : v === 'chuong' ? 'Hết chương này' : v === 60 ? '1 giờ' : `${v} phút`, bat: v === S.henGio.kieu })), kieu => {
    S.henGio = { kieu, het: typeof kieu === 'number' && kieu ? Date.now() + kieu * 60000 : 0 };
    $('#hen-gio').textContent = nhanHenGio();
    $('#hen-gio').classList.toggle('bat', !!kieu);
  });
  veDemNguoc();
  const tua = $('#tua');
  tua.oninput = () => { if (am.duration) { choTua = null; am.currentTime = tua.value / 1000 * am.duration; capNhatThanhTua(); } };
  $('#xuat').onclick = () => xuatTep(khoa);
  if ($('#xoa-nghe')) $('#xoa-nghe').onclick = () => xoaChuong(khoa);
  if (!tam) chuanBiXuat(khoa);
  capNhatThanhTua();
}

function capNhatThanhTua() {
  const tua = $('#tua');
  if (!tua) return;
  const dur = am.duration || S.tienDo[S.khoaDangPhat]?.thoi_luong || 0;
  const t = choTua ?? am.currentTime;
  const p = dur ? t / dur : 0;
  if (document.activeElement !== tua) tua.value = Math.round(p * 1000);
  tua.style.setProperty('--p', (p * 100).toFixed(2) + '%');
  $('#da-nghe').textContent = phut(t);
  $('#con-lai').textContent = '-' + phut(dur - t);
}

// Chuẩn bị sẵn tệp khi mở trình phát, để nút chia sẻ gọi được ngay trong lúc bấm (Safari đòi vậy).
let tepXuat = null;
async function chuanBiXuat(khoa) {
  tepXuat = null;
  const blob = await db.lay('am_thanh', khoa);
  if (!blob) return;
  const { slug } = tachKhoa(khoa);
  const ten = `${tenCua(slug)} - ${tenChuong(khoa).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(' · ', ' - ')}.mp3`.replace(/[\\/:*?"<>|]/g, ' ');
  tepXuat = { khoa, tep: new File([blob], ten, { type: 'audio/mpeg' }) };
}
async function xuatTep(khoa) {
  if (!tepXuat || tepXuat.khoa !== khoa) await chuanBiXuat(khoa);
  if (!tepXuat) return;
  const tep = tepXuat.tep, ten = tep.name;
  if (navigator.canShare && navigator.canShare({ files: [tep] })) {
    try { await navigator.share({ files: [tep], title: ten }); } catch (e) {}
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(tep); a.download = ten; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

am.addEventListener('timeupdate', () => {
  if (tuyen().ten === 'nghe') capNhatThanhTua(); else capNhatMini();
  luuViTri(false);
  const h = S.henGio;
  if (typeof h.kieu === 'number' && h.kieu && Date.now() >= h.het) {
    am.pause(); S.henGio = { kieu: 0, het: 0 };
    if (tuyen().ten === 'nghe') veLai({ batBuoc: true });
  }
});
am.addEventListener('play', () => { capNhatViTriMedia(); if (tuyen().ten !== 'nghe') veKhung(); if (tuyen().ten === 'nghe') { const b = $('#phat'); if (b) { b.innerHTML = ICON.dung; b.setAttribute('aria-label', 'Tạm dừng'); } } });
am.addEventListener('pause', () => { luuViTri(); if (tuyen().ten !== 'nghe') veKhung(); if (tuyen().ten === 'nghe') { const b = $('#phat'); if (b) { b.innerHTML = ICON.phat; b.setAttribute('aria-label', 'Phát'); } } });
am.addEventListener('ratechange', capNhatViTriMedia);
am.addEventListener('loadedmetadata', capNhatViTriMedia);
am.addEventListener('seeked', () => { capNhatViTriMedia(); luuViTri(); });
am.addEventListener('ended', async () => {
  const k = S.khoaDangPhat;
  // Bỏ qua sự kiện kết thúc giả (iPhone đôi khi báo khi đổi tệp): phải thật sự ở gần cuối.
  if (k && !am.dataset.tam && isFinite(am.duration) && am.currentTime < am.duration - 3) return;
  if (k && !am.dataset.tam) {
    const v = { ...(S.tienDo[k] || {}), vi_tri: 0, da_nghe: true, thoi_luong: am.duration, cap_nhat: Date.now() };
    S.tienDo[k] = v;
    try { await db.dat('tien_do', k, v); } catch (e) {}
  }
  if (S.henGio.kieu === 'chuong') { S.henGio = { kieu: 0, het: 0 }; veLai({ batBuoc: true }); return; }
  const ke = k && !am.dataset.tam ? chuongKe(k, 1) : null;
  // Màn hình đang mở: đếm ngược 5 giây để bạn kịp dừng. Khóa máy: sang chương sau ngay, vì iPhone dừng hẹn giờ khi tắt tiếng.
  if (ke && document.visibilityState === 'visible') { batDemNguoc(ke); return; }
  if (ke) await sangChuongKe(ke);
  veLai({ batBuoc: true });
});
async function sangChuongKe(ke) {
  huyDemNguoc();
  await napChuong(ke, { phat: true });
  if (tuyen().ten === 'nghe') history.replaceState(null, '', duongChuong('nghe', ke));
  veLai({ batBuoc: true });
}
function batDemNguoc(ke) {
  huyDemNguoc();
  S.demNguoc = { ke, het: Date.now() + 5000, hen: setInterval(() => {
    if (!S.demNguoc) return;
    if (Date.now() >= S.demNguoc.het || document.visibilityState !== 'visible') { sangChuongKe(S.demNguoc.ke); return; }
    veDemNguoc();
  }, 250) };
  veDemNguoc();
  if (tuyen().ten !== 'nghe') bao(`${tenChuong(ke)} tự phát sau 5 giây`, 5000, { nhan: 'Thôi', lam: huyDemNguoc });
}
function huyDemNguoc() {
  if (S.demNguoc) clearInterval(S.demNguoc.hen);
  S.demNguoc = null;
  veDemNguoc();
}
function veDemNguoc() {
  const o = $('#dem-nguoc');
  if (!o) return;
  const d = S.demNguoc;
  if (!d) { o.innerHTML = ''; return; }
  const con = Math.max(1, Math.ceil((d.het - Date.now()) / 1000));
  if (o.dataset.ke === d.ke && $('#dn-giay')) { $('#dn-giay').textContent = con; return; }
  o.dataset.ke = d.ke;
  o.innerHTML = `<div class="dem-nguoc"><div style="flex:1"><div style="font-weight:600">Hết chương rồi</div>
    <div class="phu14" style="color:#cfe9df">${esc(tenChuong(d.ke))} tự phát sau <span id="dn-giay">${con}</span> giây</div></div>
    <button class="nut-nho" id="dn-thoi">Thôi</button><button class="nut" id="dn-ngay" style="width:auto;min-height:44px">Nghe luôn</button></div>`;
  $('#dn-thoi').onclick = huyDemNguoc;
  $('#dn-ngay').onclick = () => sangChuongKe(d.ke);
}

// ------------------------------------------------------------ 5. Cài đặt
async function veCaiDat() {
  const ch = S.cauHinh;
  view.innerHTML = `
    <h1>Cài đặt</h1>
    <div class="cot" style="gap:8px">
      <label class="nhan" for="token" style="margin:0">Token GitHub</label>
      <input id="token" class="o-nhap" type="password" placeholder="Dán token GitHub vào đây" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(S.token)}">
      <div class="ghi-chu">Token chỉ lưu trong máy này và chỉ gửi tới GitHub. Khóa Gemini nằm trong Secrets của repo, không nằm trên điện thoại.</div>
      <details><summary class="phu" style="min-height:32px;padding-top:6px">Repo dữ liệu</summary>
        <input id="repo" class="o-nhap" type="text" autocapitalize="off" spellcheck="false" value="${esc(S.repo)}" style="margin-top:6px"></details>
      <button class="nut" id="luu-token">Lưu và kiểm tra kết nối</button>
    </div>
    <div class="bang">
      <div class="dong"><span>Mô hình</span><input id="ch-mo-hinh" value="${esc(ch.mo_hinh)}" autocapitalize="off" spellcheck="false" style="color:var(--phu)"></div>
      <div class="dong"><span>Giọng đọc</span><input id="ch-giong" value="${esc(ch.giong)}" autocapitalize="off" spellcheck="false" style="color:var(--nhan)"></div>
      <div class="dong"><span>Độ dài mỗi lần gọi</span><input id="ch-do-dai" inputmode="numeric" value="${esc(ch.do_dai_doan)}"></div>
      <div class="dong"><span>Giới hạn mỗi ngày</span><input id="ch-gioi-han" inputmode="numeric" value="${esc(ch.gioi_han_ngay)}"></div>
    </div>
    <button class="nut rong" id="luu-cau-hinh">Lưu cài đặt giọng lên GitHub</button>
    <div class="the" style="border-radius:18px;gap:12px">
      <div class="hang" style="align-items:baseline"><span style="font-size:14px;font-weight:600">Âm thanh đã lưu</span><span class="phu" id="dung-luong">Đang tính…</span></div>
      <div class="thanh"><i id="thanh-dl" style="width:0%"></i></div>
      <button class="nut rong" id="xoa-da-nghe">Xóa các chương đã nghe</button>
      <label class="nut rong" for="nhap-mp3" style="cursor:pointer">Nhập MP3 từ Tệp (Google Drive)</label>
      <input id="nhap-mp3" type="file" accept="audio/mpeg,.mp3" multiple class="an">
      <div class="ghi-chu">Tên tệp cần có số chương, ví dụ "Chuong 12.mp3". Tệp được nhập vào truyện đang xem.</div>
    </div>
    <div class="the" style="border-radius:18px;gap:12px" id="o-drive"></div>
    <div class="dong-tinh" style="padding:0 4px"><span>Giữ dữ liệu lâu dài</span><span id="ben">…</span></div>
    <button class="nut rong" id="tai-ban-moi">Tải bản app mới nhất</button>
    <div class="ghi-chu" style="text-align:center">Phiên bản ${PHIEN_BAN_APP}</div>
    <div class="ghi-chu" style="margin-top:auto">Gói miễn phí của Gemini cho ${esc(ch.gioi_han_ngay)} lượt tạo giọng mỗi ngày. Hết lượt, GitHub giữ phần đã xong và tự làm tiếp sau 15:15 hôm sau.</div>`;

  $('#luu-token').onclick = async () => {
    S.token = $('#token').value.trim(); S.repo = $('#repo').value.trim() || REPO_MAC_DINH;
    ls.dat('token', S.token); ls.dat('repo', S.repo);
    if (!S.token) { bao('Đã xóa token khỏi máy.'); return; }
    try {
      const r = await gh().kiemTra();
      if (!r.permissions?.push && r.permissions) throw new Error('Token chỉ đọc được, cần quyền Read and write.');
      bao('Đã nối với GitHub.');
      dongBo();
    } catch (e) { bao(e.message, 6000); }
  };
  $('#luu-cau-hinh').onclick = async () => {
    if (!gh()) { bao('Dán token GitHub trước.'); return; }
    const moi = {
      ...S.cauHinh,
      mo_hinh: $('#ch-mo-hinh').value.trim() || CAU_HINH_MAC_DINH.mo_hinh,
      giong: $('#ch-giong').value.trim() || CAU_HINH_MAC_DINH.giong,
      do_dai_doan: Math.min(8000, Math.max(500, parseInt($('#ch-do-dai').value, 10) || 8000)),
      gioi_han_ngay: Math.min(1000, Math.max(1, parseInt($('#ch-gioi-han').value, 10) || 10)),
    };
    try {
      await gh().ghi('cau-hinh.json', JSON.stringify(moi, null, 1) + '\n', 'Đổi cài đặt giọng');
      S.cauHinh = moi; ls.dat('cauHinh', moi);
      bao('Đã lưu. Chương tạo sau sẽ dùng cài đặt mới.');
    } catch (e) { bao(e.message); }
  };
  $('#xoa-da-nghe').onclick = async () => {
    const ds = [...S.coAm].filter(k => S.tienDo[k]?.da_nghe && !(S.tienDo[k]?.vi_tri > 3) && k !== S.khoaDangPhat);
    if (!ds.length) { bao('Chưa có chương nào nghe xong.'); return; }
    if (!confirm(`Xóa ${ds.length} chương đã nghe khỏi máy? Bản trên Google Drive vẫn giữ.`)) return;
    for (const k of ds) { await db.xoa('am_thanh', k); S.coAm.delete(k); }
    bao(`Đã xóa ${ds.length} chương.`);
    tinhDungLuong();
  };
  $('#nhap-mp3').onchange = async e => {
    const slug = truyenHienTai();
    if (!slug) { bao('Thêm một truyện trước.'); return; }
    let n = 0;
    for (const f of e.target.files) {
      const m = f.name.match(/(\d+(?:[.,]\d+)?)(?!.*\d)/);
      if (!m) continue;
      const k = `${slug}/${m[1].replace(',', '.')}`;
      await db.dat('am_thanh', k, new Blob([f], { type: 'audio/mpeg' }));
      S.coAm.add(k); n++;
    }
    bao(n ? `Đã nhập ${n} chương vào ${tenCua(slug)}.` : 'Không thấy số chương trong tên tệp.');
    tinhDungLuong();
  };
  $('#tai-ban-moi').onclick = taiBanMoi;
  veDrive();
  tinhDungLuong();
  if (navigator.storage?.persisted) {
    const ben = await navigator.storage.persisted();
    $('#ben') && ($('#ben').textContent = ben ? 'Đã bật' : 'Chưa, nên xuất MP3 quan trọng ra Tệp');
  }
}

// Ô Google Drive: GitHub nối Drive bằng mã thiết bị; app chỉ hiện mã để bạn nhập ở trang của Google.
let choNoiDrive = 0;
function veDrive() {
  const o = $('#o-drive');
  if (!o) return;
  const d = S.trangThai?.luu_tru || {};
  const ma = d.trang_thai === 'cho_xac_nhan' && d.ma && (!d.het_han || Date.parse(d.het_han) > Date.now()) ? d.ma : null;
  const url = /^https:\/\/(www\.)?google\.com\/device$/.test(d.url || '') ? d.url : 'https://www.google.com/device';
  let dong, nut = '';
  if (d.ok) dong = '<span class="t-nhan">Đã nối, MP3 được chép vào thư mục Nghe Truyen</span>';
  else if (ma) dong = '<span class="t-canh">Đang chờ bạn nhập mã</span>';
  else if (choNoiDrive) dong = '<span class="t-canh">Đang xin mã từ Google…</span>';
  else dong = `<span class="t-canh">${esc(d.loi || 'Chưa nối')}</span>`;
  if (ma) {
    nut = `<div class="ghi-chu">Mở trang của Google, đăng nhập đúng tài khoản Drive muốn lưu, nhập mã này rồi bấm Cho phép.</div>
      <div class="so-lon" style="text-align:center;letter-spacing:2px;font-size:34px;user-select:all">${esc(ma)}</div>
      <button class="nut rong" id="chep-ma">Chép mã</button>
      <a class="nut" href="${url}" target="_blank" rel="noopener">Mở trang nhập mã của Google</a>`;
  } else if (d.trang_thai !== 'chua_cai') {
    nut = `<button class="nut ${d.ok ? 'rong' : ''}" id="noi-drive" ${choNoiDrive ? 'disabled' : ''}>${d.ok ? 'Nối lại tài khoản khác' : 'Nối Google Drive'}</button>`;
  }
  o.innerHTML = `<div class="dong-tinh"><span>Google Drive</span><span style="font-weight:600">${dong}</span></div>${nut}`;
  const c = $('#chep-ma');
  if (c) c.onclick = async () => { try { await navigator.clipboard.writeText(ma); bao('Đã chép mã.'); } catch (e) { bao('Chạm giữ vào mã để chép.'); } };
  const n = $('#noi-drive');
  if (n) n.onclick = async () => {
    if (!gh()) { bao('Dán token GitHub trước.'); return; }
    try {
      await gh().ghi('ket-noi-drive.json', JSON.stringify({ yeu_cau: new Date().toISOString() }) + '\n', 'Xin nối Google Drive');
      choNoiDrive = Date.now();
      veDrive();
      theoDoiDrive();
    } catch (e) { bao(e.message); }
  };
}
async function theoDoiDrive() {
  // GitHub cần khoảng nửa phút để nhận việc và xin mã; xem lại mỗi 5 giây trong tối đa 20 phút.
  const batDau = Date.now();
  while (Date.now() - batDau < 20 * 60000) {
    await new Promise(r => setTimeout(r, 5000));
    if (tuyen().ten !== 'caiDat') return;
    await dongBo();
    const d = S.trangThai?.luu_tru || {};
    if (d.trang_thai === 'cho_xac_nhan' || d.ok || (d.trang_thai === 'loi' && Date.now() - batDau > 60000)) choNoiDrive = 0;
    veDrive();
    if (d.ok && Date.now() - batDau > 10000) { bao('Đã nối Google Drive.'); return; }
  }
}

// Xóa bộ nhớ đệm của vỏ app rồi mở lại. Không đụng tới âm thanh và tiến độ nghe.
async function taiBanMoi() {
  bao('Đang tải bản mới…');
  try {
    const dk = await navigator.serviceWorker?.getRegistration();
    if (dk) await dk.update();
    if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
  } catch (e) {}
  location.reload();
}

async function tinhDungLuong() {
  let tong = 0;
  const tat = await db.tatCa('am_thanh');
  for (const b of Object.values(tat)) tong += b?.size || 0;
  const n = Object.keys(tat).length;
  const el = $('#dung-luong');
  if (!el) return;
  el.textContent = `${n} chương · ${(tong / 1048576).toFixed(0)} MB`;
  if (navigator.storage?.estimate) {
    const { quota } = await navigator.storage.estimate();
    if (quota) $('#thanh-dl').style.width = Math.min(100, tong / quota * 100).toFixed(1) + '%';
  }
}

// ------------------------------------------------------------ khởi động
async function batDau() {
  caiMediaSession();
  try { await navigator.storage?.persist?.(); } catch (e) {}
  await napMay();
  window.addEventListener('hashchange', () => { S.coTrangTruoc = true; const b = $('#bang'); if (b) { b.hidden = true; b.innerHTML = ''; } veLai({ batBuoc: true }); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') luuViTri();
    else dongBo();
  });
  window.addEventListener('pagehide', () => luuViTri());
  veLai({ batBuoc: true });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  await dongBo();
  henLaiDongBo();
}
batDau();

// Đo chiều cao thanh phát nhỏ + thanh dưới, để nội dung không bị che
let _rqCao = null;
function doCaoDuoi() {
  const d = document.getElementById('day-duoi');
  if (!d) return;
  const h = Math.ceil(d.getBoundingClientRect().height);
  document.documentElement.style.setProperty('--cao-duoi', h + 'px');
  if (!_rqCao && 'ResizeObserver' in window) {
    _rqCao = new ResizeObserver(() => {
      const h2 = Math.ceil(d.getBoundingClientRect().height);
      document.documentElement.style.setProperty('--cao-duoi', h2 + 'px');
    });
    _rqCao.observe(d);
  }
}
