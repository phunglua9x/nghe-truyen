// Nói chuyện với repo riêng tư trên GitHub bằng token của người dùng (chỉ lưu trong máy).
const API = 'https://api.github.com';

export class LoiGH extends Error {
  constructor(maTrangThai, thongDiep) { super(thongDiep); this.ma = maTrangThai; }
}

function base64Utf8(chu) {
  const bytes = new TextEncoder().encode(chu);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function maHoaDuongDan(p) { return p.split('/').map(encodeURIComponent).join('/'); }

export class GH {
  constructor(token, repo) { this.token = token; this.repo = repo; }

  async goi(duongDan, { method = 'GET', body, accept = 'application/vnd.github+json' } = {}) {
    let r;
    try {
      r = await fetch(`${API}/repos/${this.repo}${duongDan}`, {
        method, cache: 'no-store',
        headers: {
          Authorization: `Bearer ${this.token}`, Accept: accept,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new LoiGH(0, 'Không kết nối được GitHub. Kiểm tra mạng.');
    }
    if (!r.ok) {
      let tin = '';
      try { tin = (await r.json()).message || ''; } catch (e) {}
      const viet = r.status === 401 ? 'Token GitHub sai hoặc đã hết hạn.'
        : r.status === 403 ? 'Token không có quyền với repo này (cần Contents: Read and write).'
        : r.status === 404 ? 'Không thấy.' : `GitHub lỗi ${r.status}: ${tin}`;
      throw new LoiGH(r.status, viet);
    }
    return r;
  }

  async kiemTra() { return (await this.goi('')).json(); }

  async cayMain() {
    const r = await this.goi('/git/trees/main?recursive=1');
    return (await r.json()).tree.filter(t => t.type === 'blob').map(t => t.path);
  }

  async thongTinTep(duong, ref = 'main') {
    try {
      const r = await this.goi(`/contents/${maHoaDuongDan(duong)}?ref=${ref}`);
      return await r.json();
    } catch (e) { if (e.ma === 404) return null; throw e; }
  }

  async docChu(duong, ref = 'main') {
    try {
      const r = await this.goi(`/contents/${maHoaDuongDan(duong)}?ref=${ref}`, { accept: 'application/vnd.github.raw+json' });
      return await r.text();
    } catch (e) { if (e.ma === 404) return null; throw e; }
  }

  async docJson(duong, ref = 'main') {
    const t = await this.docChu(duong, ref);
    if (t == null) return null;
    try { return JSON.parse(t); } catch (e) { return null; }
  }

  async docBlob(duong, ref, kieu = 'audio/mpeg') {
    const r = await this.goi(`/contents/${maHoaDuongDan(duong)}?ref=${ref}`, { accept: 'application/vnd.github.raw+json' });
    const b = await r.blob();
    return new Blob([b], { type: kieu });
  }

  async ghi(duong, chu, tinNhan) {
    for (let lan = 0; lan < 3; lan++) {
      const cu = await this.thongTinTep(duong);
      try {
        await this.goi(`/contents/${maHoaDuongDan(duong)}`, {
          method: 'PUT',
          body: { message: tinNhan, content: base64Utf8(chu), branch: 'main', ...(cu ? { sha: cu.sha } : {}) },
        });
        return;
      } catch (e) {
        if ((e.ma === 409 || e.ma === 422) && lan < 2) continue;
        throw e;
      }
    }
  }

  async xoa(duong, tinNhan) {
    const cu = await this.thongTinTep(duong);
    if (!cu) return;
    await this.goi(`/contents/${maHoaDuongDan(duong)}`, {
      method: 'DELETE', body: { message: tinNhan, sha: cu.sha, branch: 'main' },
    });
  }
}
