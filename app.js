/* Đơn vệ sinh - Web App (chạy trên GitHub Pages, gọi Google Apps Script) */
(function () {
  'use strict';

  // PHIÊN BẢN APP: mỗi lần sửa app thì tăng số này và thêm 1 dòng vào đầu danh sách (mới nhất ở trên)
  const VERSION = '1.4';
  const CHANGELOG = [
    ['1.4', '22/12/2026', 'Thêm dòng hướng dẫn ở đầu trang Tạo đơn của công ty'],
    ['1.3', '22/12/2026', 'Hiện số phiên bản của app'],
    ['1.2', '22/12/2026', 'Xóa hẳn đơn hủy ngay trên app'],
    ['1.1', '22/12/2026', 'Công ty tạo đơn báo "Phạm Lâm đã nhận đơn"; hết bị phóng to khi bấm vào ô nhập'],
    ['1.0', '21/12/2026', 'Bản đầu tiên'],
  ];

  const API = (window.APP_CONFIG || {}).API_URL;
  const LS = { pin: 'dvs_pin', cache: 'dvs_cache', seen: 'dvs_seen' };
  const TT = { CHO: 'Chờ làm', XONG: 'Đã xong', HUY: 'Hủy' };

  const state = {
    pin: localStorage.getItem(LS.pin) || '',
    role: '',
    pctDefault: 30,
    orders: [],
    tab: TT.CHO,
    view: 'orders',
    reportMode: 'week',
    openPeriods: new Set(),
    seen: new Set(JSON.parse(localStorage.getItem(LS.seen) || '[]')),
  };

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));

  /* ---------- Tiện ích ---------- */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => (n == null || n === '' || isNaN(n) ? '–' : Math.round(n).toLocaleString('vi-VN') + ' đ');
  const parseMoney = (s) => {
    const d = String(s == null ? '' : s).replace(/\D/g, '');
    return d === '' ? null : Number(d);
  };
  const fmtInputMoney = (el) => {
    const n = parseMoney(el.value);
    el.value = n == null ? '' : n.toLocaleString('vi-VN');
  };
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const ymdToDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const dateToYmd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const dmy = (s) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '');
  const THU = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const thu = (s) => THU[ymdToDate(s).getUTCDay()];
  const addDays = (s, n) => { const d = ymdToDate(s); d.setUTCDate(d.getUTCDate() + n); return dateToYmd(d); };

  // Tuần ISO (Thứ 2 → Chủ nhật)
  function weekInfo(s) {
    const d = ymdToDate(s);
    const dow = (d.getUTCDay() + 6) % 7; // 0 = Thứ 2
    const monday = addDays(s, -dow);
    const sunday = addDays(monday, 6);
    const th = ymdToDate(addDays(monday, 3));
    const jan1 = Date.UTC(th.getUTCFullYear(), 0, 1);
    const wk = Math.ceil(((th - jan1) / 864e5 + 1) / 7);
    return { key: monday, label: `Tuần ${wk} (${dmy(monday).slice(0, 5)} – ${dmy(sunday)})` };
  }
  function monthInfo(s) {
    return { key: s.slice(0, 7), label: `Tháng ${s.slice(5, 7)}/${s.slice(0, 4)}` };
  }

  let toastTimer;
  function toast(msg, isErr) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (isErr ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), isErr ? 4000 : 2500);
  }
  const loading = (on) => $('#loading').classList.toggle('hidden', !on);

  /* ---------- Gọi API ---------- */
  async function api(action, data = {}, opts = {}) {
    if (!API || API.indexOf('http') !== 0) throw new Error('Chưa cấu hình API_URL trong config.js');
    if (!opts.silent) loading(true);
    try {
      const res = await fetch(API, {
        method: 'POST',
        body: JSON.stringify(Object.assign({ action, pin: state.pin }, data)),
      });
      const j = await res.json();
      if (!j.ok) throw new Error(j.error || 'Lỗi không xác định');
      return j;
    } finally {
      if (!opts.silent) loading(false);
    }
  }

  /* ---------- Đăng nhập ---------- */
  async function login(pin) {
    state.pin = pin;
    const j = await api('login');
    state.role = j.role;
    state.pctDefault = j.phanTram;
    localStorage.setItem(LS.pin, pin);
  }

  function showLogin(msg) {
    $('#app').classList.add('hidden');
    $('#login').classList.remove('hidden');
    $('#loginErr').textContent = msg || '';
    $('#pin').value = '';
  }

  function showApp() {
    $('#login').classList.add('hidden');
    $('#app').classList.remove('hidden');
    $('#roleLabel').textContent = (state.role === 'congty' ? 'Công ty' : 'Nhân viên') + ' · v' + VERSION;
  }

  function showVersion() {
    $('#modalBody').innerHTML = `
      <h2>Đơn vệ sinh – phiên bản ${esc(VERSION)}</h2>
      <div class="changelog">${CHANGELOG.map(([v, d, t]) => `
        <div class="cl-row"><b>v${esc(v)}</b> <span class="muted">${esc(d)}</span><div>${esc(t)}</div></div>`).join('')}</div>`;
    $('#modal').classList.remove('hidden');
  }

  /* ---------- Dữ liệu ---------- */
  async function loadOrders(silent) {
    const j = await api('list', {}, { silent });
    state.role = j.role;
    state.pctDefault = j.phanTram;
    state.orders = j.orders;
    localStorage.setItem(LS.cache, JSON.stringify({ orders: j.orders, role: j.role, pct: j.phanTram }));
    // Lần đầu dùng: coi tất cả đơn hiện có là đã xem
    if (!localStorage.getItem(LS.seen)) markSeen(j.orders.map((o) => o.id));
    render();
  }

  function markSeen(ids) {
    ids.forEach((id) => state.seen.add(id));
    localStorage.setItem(LS.seen, JSON.stringify(Array.from(state.seen)));
  }

  function upsert(o) {
    const i = state.orders.findIndex((x) => x.id === o.id);
    if (i >= 0) state.orders[i] = o; else state.orders.push(o);
  }

  /* ---------- Điều hướng ---------- */
  const TITLES = { orders: 'Đơn hàng', create: 'Tạo đơn mới', report: 'Báo cáo' };
  function go(view) {
    state.view = view;
    $$('.view').forEach((v) => v.classList.add('hidden'));
    $('#view-' + view).classList.remove('hidden');
    $$('.bottomnav button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    $('#viewTitle').textContent = view === 'create' && $('#orderForm').maDon.value ? 'Sửa đơn' : TITLES[view];
    // Dòng hướng dẫn chỉ hiện cho công ty khi tạo đơn mới (không hiện lúc sửa đơn)
    $('#createGuide').classList.toggle('hidden', !(state.role === 'congty' && !$('#orderForm').maDon.value));
    window.scrollTo(0, 0);
    render();
  }

  function render() {
    renderCounts();
    if (state.view === 'orders') renderOrders();
    if (state.view === 'report') renderReport();
  }

  /* ---------- Danh sách đơn ---------- */
  function renderCounts() {
    const cho = state.orders.filter((o) => o.trangThai === TT.CHO).length;
    $('#cnt-cho').textContent = cho || '';
    const unpaid = state.orders.filter((o) => o.trangThai === TT.XONG && !o.rieng && !o.daNop).length;
    $('#cnt-xong').textContent = unpaid ? unpaid : '';
  }

  function renderOrders() {
    const q = $('#search').value.trim().toLowerCase();
    let list = state.orders.filter((o) => o.trangThai === state.tab);
    if (q) list = list.filter((o) => [o.tenKhach, o.sdt, o.diaChi, o.dichVu, o.ghiChu].join(' ').toLowerCase().includes(q));
    const byTime = (a, b) => (a.ngayLam + (a.gioHen || '')).localeCompare(b.ngayLam + (b.gioHen || ''));
    list.sort(state.tab === TT.CHO ? byTime : (a, b) => byTime(b, a));

    const el = $('#orderList');
    if (!list.length) {
      el.innerHTML = `<div class="empty">${state.tab === TT.CHO ? 'Không có đơn chờ làm 🎉' : 'Chưa có đơn nào'}</div>`;
      return;
    }
    const today = todayStr();
    let html = state.tab === TT.HUY
      ? `<button class="btn danger block del-all" data-delall>🗑️ Xóa hẳn ${list.length > 1 ? 'tất cả ' + list.length + ' đơn hủy' : 'đơn hủy'}${q ? ' đang lọc' : ''}</button>`
      : '';
    let lastGroup = '';
    list.forEach((o) => {
      const g = o.ngayLam === today ? 'Hôm nay' : o.ngayLam === addDays(today, 1) ? 'Ngày mai'
        : `${thu(o.ngayLam)}, ${dmy(o.ngayLam)}`;
      if (g !== lastGroup) { html += `<div class="group-title">${g}</div>`; lastGroup = g; }
      html += orderCard(o, today);
    });
    el.innerHTML = html;
  }

  function orderCard(o, today) {
    const badges = [];
    if (!state.seen.has(o.id)) badges.push('<span class="badge new">MỚI</span>');
    if (o.trangThai === TT.CHO && o.ngayLam < today) badges.push('<span class="badge late">Quá ngày</span>');
    if (o.rieng) badges.push('<span class="badge rieng">Riêng</span>');
    else if (o.trangThai === TT.XONG) badges.push(o.daNop ? '<span class="badge paid">Đã nộp</span>' : '<span class="badge unpaid">Chưa nộp</span>');
    if (o.trangThai === TT.HUY) badges.push('<span class="badge cancel">Hủy</span>');
    const tel = o.sdt ? o.sdt.split(/[\/,;]/)[0].replace(/[^\d+]/g, '') : '';
    return `
      <div class="card order" data-id="${esc(o.id)}">
        <div class="head">
          <div>
            <div class="name">${esc(o.tenKhach)}</div>
            <div class="when">${o.gioHen ? '🕒 ' + esc(o.gioHen) + ' · ' : ''}${thu(o.ngayLam)} ${dmy(o.ngayLam)}</div>
          </div>
          <div>${badges.join(' ')}</div>
        </div>
        ${o.dichVu ? `<div class="line">🧹 ${esc(o.dichVu)}</div>` : ''}
        ${o.diaChi ? `<div class="line addr">📍 ${esc(o.diaChi)}</div>` : ''}
        ${o.trangThai === TT.XONG && o.rieng ? `
          <div class="money-row"><span>Thu: <b>${money(o.tienThu)}</b></span><span class="muted">Đơn riêng – giữ 100%</span></div>` : ''}
        ${o.trangThai === TT.XONG && !o.rieng ? `
          <div class="money-row"><span>Thu: <b>${money(o.tienThu)}</b></span>
          <span>TGN ${o.phanTram}%: <b>${money(o.tgn)}</b></span><span>Giữ: <b>${money(o.nvGiu)}</b></span></div>` : ''}
        ${o.trangThai === TT.CHO ? `
          <div class="actions">
            ${tel ? `<a class="btn small" href="tel:${esc(tel)}" data-stop>📞 Gọi</a>` : ''}
            ${o.diaChi ? `<a class="btn small" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.diaChi)}" data-stop>🗺️ Bản đồ</a>` : ''}
            <button class="btn small primary">💰 Nhập tiền</button>
          </div>` : ''}
      </div>`;
  }

  /* ---------- Chi tiết đơn + nhập tiền ---------- */
  function openOrder(id) {
    const o = state.orders.find((x) => x.id === id);
    if (!o) return toast('Không tìm thấy đơn', true);
    markSeen([id]);
    const tel = o.sdt ? o.sdt.split(/[\/,;]/)[0].replace(/[^\d+]/g, '') : '';
    const done = o.trangThai === TT.XONG;
    const pct = done ? o.phanTram : state.pctDefault;
    const startMoney = done ? o.tienThu : o.giaBao;

    $('#modalBody').innerHTML = `
      <h2>${esc(o.tenKhach)}</h2>
      <div class="muted">${esc(o.id)} · ${esc(o.trangThai)} ${o.rieng ? '<span class="badge rieng">Đơn riêng – công ty không thấy</span>' : ''}</div>
      <div class="kv">
        <div class="k">Ngày làm</div><div>${thu(o.ngayLam)} ${dmy(o.ngayLam)} ${o.gioHen ? '· ' + esc(o.gioHen) : ''}</div>
        <div class="k">SĐT</div><div>${tel ? `<a href="tel:${esc(tel)}">${esc(o.sdt)}</a>` : '–'}</div>
        <div class="k">Địa chỉ</div><div>${o.diaChi ? `<a target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.diaChi)}">${esc(o.diaChi)}</a>` : '–'}</div>
        <div class="k">Dịch vụ</div><div>${esc(o.dichVu) || '–'}</div>
        <div class="k">Giá báo</div><div>${o.giaBao ? money(o.giaBao) : '–'}</div>
        ${o.ghiChu ? `<div class="k">Ghi chú</div><div>${esc(o.ghiChu)}</div>` : ''}
        ${done ? `<div class="k">Hoàn thành</div><div>${dmy(o.ngayXong)} ${o.ngayXong ? o.ngayXong.slice(11, 16) : ''}</div>` : ''}
        ${o.daNop ? `<div class="k">Đã nộp</div><div>${dmy(o.ngayNop)}</div>` : ''}
      </div>

      ${o.trangThai !== TT.HUY ? `
      <form class="pay" id="payForm">
        <label class="big"><span class="muted" style="font-size:13px;font-weight:600">Tiền thu thực tế của khách</span>
          <input id="pTien" type="text" inputmode="numeric" placeholder="0" value="${startMoney ? Number(startMoney).toLocaleString('vi-VN') : ''}" ${o.daNop ? 'disabled' : ''}></label>
        <div class="pct-row${o.rieng ? ' hidden' : ''}" id="pctRow">
          TGN công ty <input id="pPct" type="number" inputmode="decimal" step="0.5" min="0" max="100" value="${pct}" ${o.daNop ? 'disabled' : ''}> %
        </div>
        <label class="switch${o.rieng ? ' hidden' : ''}"><input type="checkbox" id="pManual" ${o.daNop ? 'disabled' : ''}> Nhập tay số tiền TGN (khi tính lẫn nhiều mức %)</label>
        <input id="pTgn" type="text" inputmode="numeric" class="hidden" placeholder="Số tiền TGN" value="${done ? Number(o.tgn).toLocaleString('vi-VN') : ''}">
        <div class="result">
          <div class="cty"><div class="k">${o.rieng ? 'Công ty (đơn riêng)' : 'Công ty nhận (TGN)'}</div><div class="v" id="rTgn">–</div></div>
          <div><div class="k">Bạn giữ lại</div><div class="v" id="rNv">–</div></div>
        </div>
        ${o.daNop ? '<div class="muted" style="font-size:13px">Đơn đã nộp tiền cho công ty nên không sửa được số tiền. Bỏ đánh dấu "đã nộp" nếu cần sửa.</div>'
          : `<button class="btn primary block" type="submit">${done ? '💾 Lưu số tiền' : '✅ Hoàn thành đơn'}</button>`}
      </form>` : ''}

      <div class="btn-row">
        ${done && !o.rieng ? `<button class="btn" id="bPaid">${o.daNop ? '↩️ Bỏ đánh dấu đã nộp' : '✔️ Đánh dấu đã nộp cty'}</button>` : ''}
        ${o.trangThai !== TT.XONG ? '<button class="btn" id="bEdit">✏️ Sửa thông tin</button>' : ''}
        ${o.trangThai === TT.CHO ? '<button class="btn danger" id="bCancel">🚫 Hủy đơn</button>' : ''}
        ${o.trangThai !== TT.CHO && !o.daNop ? '<button class="btn" id="bReopen">↺ Chuyển lại Chờ làm</button>' : ''}
        ${o.trangThai === TT.HUY ? '<button class="btn danger" id="bDelete">🗑️ Xóa hẳn đơn</button>' : ''}
      </div>`;

    $('#modal').classList.remove('hidden');
    render();

    const form = $('#payForm');
    if (form) {
      const tien = $('#pTien'), pctEl = $('#pPct'), manual = $('#pManual'), tgnEl = $('#pTgn');
      // Đơn cũ có % lẻ (do nhập tay TGN) → bật sẵn chế độ nhập tay
      if (done && Math.round((o.tienThu * o.phanTram) / 100) !== o.tgn) manual.checked = true;
      const calc = () => {
        const t = parseMoney(tien.value);
        let g = null;
        if (o.rieng) g = t != null ? 0 : null;
        else if (manual.checked) g = parseMoney(tgnEl.value);
        else if (t != null) g = Math.round((t * Number(pctEl.value || 0)) / 100);
        $('#rTgn').textContent = money(g);
        $('#rNv').textContent = t != null && g != null ? money(t - g) : '–';
        tgnEl.classList.toggle('hidden', o.rieng || !manual.checked);
        $('#pctRow').classList.toggle('hidden', o.rieng || manual.checked);
      };
      tien.addEventListener('input', () => { fmtInputMoney(tien); calc(); });
      tgnEl.addEventListener('input', () => { fmtInputMoney(tgnEl); calc(); });
      pctEl.addEventListener('input', calc);
      manual.addEventListener('change', calc);
      calc();
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const t = parseMoney(tien.value);
        if (t == null) return toast('Nhập tiền thu thực tế', true);
        const data = { id: o.id, tienThu: t };
        if (o.rieng) data.phanTram = 0;
        else if (manual.checked) {
          const g = parseMoney(tgnEl.value);
          if (g == null) return toast('Nhập số tiền TGN', true);
          if (g > t) return toast('TGN lớn hơn tiền thu', true);
          data.tgn = g;
        } else data.phanTram = Number(pctEl.value);
        try {
          const j = await api('complete', data);
          upsert(j.order);
          closeModal();
          toast(j.order.rieng ? `Đã lưu đơn riêng: bạn giữ ${money(j.order.nvGiu)}`
            : `Đã lưu: công ty ${money(j.order.tgn)}, bạn giữ ${money(j.order.nvGiu)}`);
        } catch (err) { toast(err.message, true); }
      });
    }

    const on = (sel, fn) => { const b = $(sel); if (b) b.addEventListener('click', fn); };
    on('#bPaid', () => markPaid([o.id], !o.daNop));
    on('#bEdit', () => { closeModal(); editOrder(o); });
    on('#bCancel', () => setStatus(o, TT.HUY, 'Hủy đơn của ' + o.tenKhach + '?'));
    on('#bReopen', () => setStatus(o, TT.CHO, 'Chuyển đơn về "Chờ làm"? Số tiền đã nhập sẽ bị xóa.'));
    on('#bDelete', () => deleteOrders([o.id], `Xóa hẳn đơn của ${o.tenKhach}?\nĐơn sẽ bị xóa khỏi Google Sheet, không khôi phục được.`));
  }

  async function deleteOrders(ids, question) {
    if (!ids.length || !confirm(question)) return;
    try {
      const j = await api('delete', { ids });
      const gone = new Set(j.ids);
      state.orders = state.orders.filter((o) => !gone.has(o.id));
      closeModal();
      toast(`Đã xóa ${gone.size} đơn`);
    } catch (err) { toast(err.message, true); }
  }

  async function setStatus(o, tt, question) {
    if (!confirm(question)) return;
    try {
      const j = await api('setStatus', { id: o.id, trangThai: tt });
      upsert(j.order);
      closeModal();
      toast('Đã cập nhật');
    } catch (err) { toast(err.message, true); }
  }

  async function markPaid(ids, paid) {
    if (!ids.length) return toast('Không có đơn nào cần đánh dấu', true);
    try {
      await api('markPaid', { ids, paid });
      const day = todayStr();
      state.orders.forEach((o) => {
        if (ids.includes(o.id) && o.trangThai === TT.XONG) { o.daNop = paid; o.ngayNop = paid ? day : ''; }
      });
      closeModal();
      toast(paid ? `Đã đánh dấu ${ids.length} đơn đã nộp` : 'Đã bỏ đánh dấu');
      render();
    } catch (err) { toast(err.message, true); }
  }

  function closeModal() {
    $('#modal').classList.add('hidden');
    render();
  }

  /* ---------- Tạo / sửa đơn ---------- */
  // Ô "Đơn riêng" chỉ hiện với nhân viên, và khi sửa thì chỉ đổi được lúc đơn chưa hoàn thành
  function showRieng(show) {
    $('#riengWrap').classList.toggle('hidden', !(show && state.role === 'nhanvien'));
  }

  function resetForm() {
    const f = $('#orderForm');
    f.reset();
    f.maDon.value = '';
    f.ngayLam.value = todayStr();
    f.rieng.checked = true;
    showRieng(true);
    $('#btnSaveOrder').textContent = 'Tạo đơn';
  }

  function editOrder(o) {
    const f = $('#orderForm');
    f.reset();
    ['ngayLam', 'gioHen', 'tenKhach', 'sdt', 'diaChi', 'dichVu', 'ghiChu'].forEach((k) => (f[k].value = o[k] || ''));
    f.maDon.value = o.id;
    f.giaBao.value = o.giaBao ? Number(o.giaBao).toLocaleString('vi-VN') : '';
    f.rieng.checked = !!o.rieng;
    showRieng(o.trangThai !== TT.XONG);
    $('#btnSaveOrder').textContent = 'Lưu thay đổi';
    go('create');
  }

  async function submitOrder(e) {
    e.preventDefault();
    const f = e.target;
    const order = {};
    ['ngayLam', 'gioHen', 'tenKhach', 'sdt', 'diaChi', 'dichVu', 'ghiChu'].forEach((k) => (order[k] = f[k].value.trim()));
    order.giaBao = parseMoney(f.giaBao.value);
    if (order.giaBao == null) order.giaBao = '';
    if (state.role === 'nhanvien' && !$('#riengWrap').classList.contains('hidden')) order.rieng = f.rieng.checked;
    try {
      if (f.maDon.value) {
        const j = await api('update', { id: f.maDon.value, order });
        upsert(j.order);
        toast('Đã lưu thay đổi');
      } else {
        const j = await api('create', { order });
        upsert(j.order);
        markSeen([j.order.id]); // người tạo không cần thấy nhãn MỚI
        toast(j.order.rieng ? 'Đã tạo đơn riêng (công ty không thấy)'
          : state.role === 'congty' ? 'Thành công. Phạm Lâm đã nhận đơn' : 'Đã tạo đơn và gửi email thông báo');
      }
      resetForm();
      state.tab = TT.CHO;
      $$('#orderTabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === TT.CHO));
      go('orders');
    } catch (err) { toast(err.message, true); }
  }

  /* ---------- Báo cáo ---------- */
  // Đơn công ty: tính TGN, nộp tiền. Đơn riêng (chỉ nhân viên thấy): bạn giữ 100%, tách dòng riêng.
  function renderReport() {
    const done = state.orders.filter((o) => o.trangThai === TT.XONG);
    const sum = (arr, k) => arr.reduce((s, o) => s + (Number(o[k]) || 0), 0);
    const cty = done.filter((o) => !o.rieng);
    const unpaid = cty.filter((o) => !o.daNop);
    const thisMonth = todayStr().slice(0, 7);
    const mCty = cty.filter((o) => o.ngayLam.slice(0, 7) === thisMonth);
    const mRieng = done.filter((o) => o.rieng && o.ngayLam.slice(0, 7) === thisMonth);
    const isNV = state.role === 'nhanvien';

    $('#reportTotals').innerHTML = `
      <div class="stat hl"><div class="k">TGN chưa nộp công ty</div><div class="v">${money(sum(unpaid, 'tgn'))}</div><div class="k">${unpaid.length} đơn</div></div>
      <div class="stat"><div class="k">Đơn chờ làm</div><div class="v">${state.orders.filter((o) => o.trangThai === TT.CHO && (!o.rieng || isNV)).length}</div></div>
      <div class="stat"><div class="k">Tháng này: tổng thu${isNV ? ' (đơn cty)' : ''}</div><div class="v">${money(sum(mCty, 'tienThu'))}</div><div class="k">${mCty.length} đơn</div></div>
      <div class="stat"><div class="k">Tháng này: TGN công ty</div><div class="v">${money(sum(mCty, 'tgn'))}</div></div>
      ${isNV ? `
      <div class="stat"><div class="k">Tháng này: thu đơn riêng</div><div class="v" style="color:var(--purple)">${money(sum(mRieng, 'tienThu'))}</div><div class="k">${mRieng.length} đơn</div></div>
      <div class="stat"><div class="k">Tháng này: bạn giữ (tất cả)</div><div class="v">${money(sum(mCty, 'nvGiu') + sum(mRieng, 'nvGiu'))}</div></div>` : ''}`;

    const fn = state.reportMode === 'week' ? weekInfo : monthInfo;
    const groups = new Map();
    done.forEach((o) => {
      const p = fn(o.ngayLam);
      if (!groups.has(p.key)) groups.set(p.key, { label: p.label, items: [] });
      groups.get(p.key).items.push(o);
    });
    const keys = Array.from(groups.keys()).sort().reverse();
    if (!keys.length) { $('#reportList').innerHTML = '<div class="empty">Chưa có đơn hoàn thành</div>'; return; }

    $('#reportList').innerHTML = keys.map((k) => {
      const g = groups.get(k);
      const all = g.items.sort((a, b) => (a.ngayLam + a.gioHen).localeCompare(b.ngayLam + b.gioHen));
      const it = all.filter((o) => !o.rieng);
      const rg = all.filter((o) => o.rieng);
      const up = it.filter((o) => !o.daNop);
      const open = state.openPeriods.has(state.reportMode + k);
      const status = !it.length ? '' : up.length === 0 ? '<span class="badge paid">Đã nộp đủ</span>'
        : `<span class="badge unpaid">Chưa nộp ${money(sum(up, 'tgn'))}</span>`;
      return `
        <div class="card period" data-key="${esc(k)}">
          <div class="head"><div class="ptitle">${esc(g.label)}</div>${status}</div>
          <table>
            <tr><td>Số đơn${rg.length ? ' công ty' : ''}</td><td class="r">${it.length}</td></tr>
            <tr><td>Tổng tiền thu khách</td><td class="r">${money(sum(it, 'tienThu'))}</td></tr>
            <tr><td>TGN công ty</td><td class="r" style="color:var(--pri)">${money(sum(it, 'tgn'))}</td></tr>
            <tr><td>Nhân viên giữ lại</td><td class="r">${money(sum(it, 'nvGiu'))}</td></tr>
            ${rg.length ? `
            <tr><td style="color:var(--purple)">Đơn riêng (${rg.length} đơn)</td><td class="r" style="color:var(--purple)">${money(sum(rg, 'tienThu'))}</td></tr>
            <tr><td><b>Bạn giữ tổng cộng</b></td><td class="r">${money(sum(it, 'nvGiu') + sum(rg, 'nvGiu'))}</td></tr>` : ''}
          </table>
          <div class="pact">
            <button class="btn small" data-act="toggle">${open ? 'Ẩn chi tiết' : 'Xem chi tiết'}</button>
            ${up.length ? `<button class="btn small primary" data-act="pay">Đánh dấu đã nộp (${up.length})</button>` : ''}
          </div>
          ${open ? `<div class="detail">${all.map((o) => `
            <div class="drow" data-id="${esc(o.id)}">
              <div class="l"><b>${thu(o.ngayLam)} ${dmy(o.ngayLam).slice(0, 5)}</b> · ${esc(o.tenKhach)}<br>
                <span class="muted">${esc(o.dichVu)}</span></div>
              <div class="r">${money(o.tienThu)}<br>${o.rieng ? '<span class="badge rieng">Riêng</span>'
                : `<span style="color:var(--pri)">TGN ${money(o.tgn)}</span> ${o.daNop ? '✔️' : '<span class="badge unpaid">chưa nộp</span>'}`}</div>
            </div>`).join('')}</div>` : ''}
        </div>`;
    }).join('');
  }

  /* ---------- Sự kiện ---------- */
  function bind() {
    $('#roleLabel').addEventListener('click', showVersion);
    $('#loginVersion').textContent = 'Phiên bản ' + VERSION;
    $('#loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await login($('#pin').value.trim());
        showApp();
        await loadOrders();
        go(homeView());
        openFromLink();
      } catch (err) { showLogin(err.message); }
    });

    $('#btnLogout').addEventListener('click', () => {
      if (!confirm('Đăng xuất?')) return;
      localStorage.removeItem(LS.pin);
      localStorage.removeItem(LS.cache);
      state.pin = ''; state.orders = [];
      showLogin();
    });
    $('#btnRefresh').addEventListener('click', () => loadOrders().then(() => toast('Đã cập nhật')).catch((e) => toast(e.message, true)));

    $$('.bottomnav button').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.view === 'create' && state.view !== 'create') resetForm();
      go(b.dataset.view);
    }));
    $$('#orderTabs button').forEach((b) => b.addEventListener('click', () => {
      state.tab = b.dataset.tab;
      $$('#orderTabs button').forEach((x) => x.classList.toggle('active', x === b));
      renderOrders();
    }));
    $$('#reportTabs button').forEach((b) => b.addEventListener('click', () => {
      state.reportMode = b.dataset.mode;
      $$('#reportTabs button').forEach((x) => x.classList.toggle('active', x === b));
      renderReport();
    }));
    $('#search').addEventListener('input', renderOrders);

    $('#orderList').addEventListener('click', (e) => {
      if (e.target.closest('[data-stop]')) return;
      if (e.target.closest('[data-delall]')) {
        const ids = $$('#orderList .order').map((c) => c.dataset.id);
        return deleteOrders(ids, `Xóa hẳn ${ids.length} đơn hủy đang hiện?\nCác đơn sẽ bị xóa khỏi Google Sheet, không khôi phục được.`);
      }
      const c = e.target.closest('.order');
      if (c) openOrder(c.dataset.id);
    });

    $('#reportList').addEventListener('click', (e) => {
      const row = e.target.closest('.drow');
      if (row) return openOrder(row.dataset.id);
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const key = btn.closest('.period').dataset.key;
      const fn = state.reportMode === 'week' ? weekInfo : monthInfo;
      if (btn.dataset.act === 'toggle') {
        const id = state.reportMode + key;
        state.openPeriods.has(id) ? state.openPeriods.delete(id) : state.openPeriods.add(id);
        renderReport();
      } else {
        const ids = state.orders.filter((o) => o.trangThai === TT.XONG && !o.rieng && !o.daNop && fn(o.ngayLam).key === key).map((o) => o.id);
        const total = state.orders.filter((o) => ids.includes(o.id)).reduce((s, o) => s + o.tgn, 0);
        if (confirm(`Đánh dấu ${ids.length} đơn đã nộp cho công ty, tổng TGN ${money(total)}?`)) markPaid(ids, true);
      }
    });

    $('#orderForm').addEventListener('submit', submitOrder);
    $('#btnCancelEdit').addEventListener('click', () => { resetForm(); go('orders'); });
    $$('.money').forEach((el) => el.addEventListener('input', () => fmtInputMoney(el)));

    $('#modalClose').addEventListener('click', closeModal);
    $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

    // Tự cập nhật khi mở lại app hoặc mỗi 2 phút
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.role) loadOrders(true).catch(() => {});
    });
    setInterval(() => {
      if (document.visibilityState === 'visible' && state.role && $('#modal').classList.contains('hidden')) loadOrders(true).catch(() => {});
    }, 120000);
  }

  /* ---------- Nút "Cài app" (Chrome / Edge trên máy tính và Android) ---------- */
  let installEvt = null;
  function setupInstall() {
    const btn = $('#btnInstall');
    // Trên điện thoại thì đổi chữ "máy tính" thành "điện thoại" cho đúng
    if (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) {
      $('#installText').textContent = 'Cài app ra màn hình điện thoại để truy cập nhanh';
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      installEvt = e;
      btn.classList.remove('hidden');
    });
    btn.addEventListener('click', async () => {
      if (!installEvt) return;
      installEvt.prompt();
      await installEvt.userChoice;
      installEvt = null;
      btn.classList.add('hidden');
    });
    window.addEventListener('appinstalled', () => {
      btn.classList.add('hidden');
      toast('Đã cài app. Mở bằng biểu tượng trên màn hình / Desktop.');
    });
  }

  // Trang mở đầu: công ty vào thẳng Tạo đơn, nhân viên vào Danh sách đơn
  const homeView = () => (state.role === 'congty' ? 'create' : 'orders');

  /* ---------- Khởi động ---------- */
  async function start() {
    bind();
    setupInstall();
    resetForm();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

    if (!state.pin) return showLogin();

    // Hiện dữ liệu cũ ngay cho nhanh, rồi tải mới
    const cache = JSON.parse(localStorage.getItem(LS.cache) || 'null');
    if (cache) {
      state.orders = cache.orders; state.role = cache.role; state.pctDefault = cache.pct;
      showApp();
      go(homeView());
    }
    try {
      await loadOrders(!!cache);
      if (!cache) { showApp(); go(homeView()); }
    } catch (err) {
      if (/PIN/.test(err.message)) { localStorage.removeItem(LS.pin); return showLogin(err.message); }
      if (!cache) return showLogin(err.message);
      toast('Không tải được dữ liệu mới: ' + err.message, true);
    }

    openFromLink();
  }

  // Mở đơn từ link trong email: ?don=DH...
  function openFromLink() {
    const don = new URLSearchParams(location.search).get('don');
    if (!don) return;
    history.replaceState(null, '', location.pathname);
    go('orders');
    openOrder(don);
  }

  start();
})();
