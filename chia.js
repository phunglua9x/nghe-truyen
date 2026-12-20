// Cắt chương thành đoạn giống hệt bộ tạo trên GitHub, để ước tính số lần gọi.
export function lamSach(chu) {
  return chu.replace(/\r\n?/g, '\n').replace(/[*_#~`]/g, '').split('\n')
    .map(d => d.replace(/[ \t\u00a0]+/g, ' ').trim()).filter(Boolean);
}

function catCau(dv, toiDa) {
  const kq = [];
  let con = dv;
  while (con.length > toiDa) {
    const vung = con.slice(0, toiDa);
    let cuoi = -1;
    const re = /[.!?…]+["”’»)\]]*\s/g;
    let m;
    while ((m = re.exec(vung))) cuoi = m.index + m[0].length;
    if (cuoi < Math.floor(toiDa / 3)) cuoi = vung.lastIndexOf(' ');
    if (cuoi <= 0) cuoi = toiDa;
    kq.push(con.slice(0, cuoi).trim());
    con = con.slice(cuoi).trim();
  }
  if (con) kq.push(con);
  return kq;
}

export function chiaDoan(chu, toiDa) {
  const khoi = [];
  let ht = '';
  for (const dv of lamSach(chu)) {
    for (const p of catCau(dv, toiDa)) {
      if (ht && ht.length + 1 + p.length > toiDa) { khoi.push(ht); ht = p; }
      else ht = ht ? `${ht}\n${p}` : p;
    }
  }
  if (ht) khoi.push(ht);
  return khoi;
}
