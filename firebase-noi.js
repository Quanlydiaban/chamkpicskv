/* Lớp nối app "Chấm KPI tổ CSKV" với Firebase (đăng nhập Google + Firestore),
   chạy trên GitHub Pages giống phần mềm quản lý địa bàn.
   Cung cấp window.claude.use('db' | 'user' | 'downloads') như môi trường artifact,
   nên index.html của app dùng chung được, không phải sửa logic chấm.

   Dữ liệu trên Firestore:
   canbo/{id}      hồ sơ cán bộ (không lưu uid; liên kết nằm ở quyen)
   danhsach/{id}   bản rút gọn {ten,kv,stt,uid} để tài khoản chờ duyệt chọn tên
   quyen/{uid}     {cb, email}: tài khoản đã được duyệt là cán bộ nào
   moi/{gmail}     {cb}: Gmail người tổng hợp ghi sẵn, đăng nhập là tự liên kết
   taikhoan/{uid}  {email, name, dau, cuoi, khoa}: mọi tài khoản đã đăng nhập
   congviec, baocao, kpi, cauhinh, lienket/{uid}, nhap/{uid}/bc/{ngày}: như app */
(function () {
  'use strict';
  var C = window.KPI_CAU_HINH || {};
  var ADM = (C.nguoiTongHop || []).map(function (s) { return String(s).trim().toLowerCase(); });
  var GIA_LAP = /[?&]gia-lap=1/.test(location.search);
  firebase.initializeApp(C.firebase);
  var auth = firebase.auth(), fs = firebase.firestore();
  if (GIA_LAP) { auth.useEmulator('http://127.0.0.1:9099'); fs.useEmulator('127.0.0.1', 8085); }
  // Lưu đệm trên máy: mở lại trang không phải tải lại toàn bộ, tiết kiệm lượt đọc miễn phí của Firebase
  fs.enablePersistence({ synchronizeTabs: true }).catch(function () {});
  // Báo cáo ngày chỉ tải 400 ngày gần nhất (dữ liệu cũ hơn vẫn lưu trên Firebase)
  var MOC = (function () { var d = new Date(); d.setDate(d.getDate() - 400); var p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); })();
  function gioiHan(path) {
    var q = fs.collection(path);
    if (path === 'baocao' || /^nhap\/[^/]+\/bc$/.test(path)) q = q.where(firebase.firestore.FieldPath.documentId(), '>=', MOC);
    return q;
  }
  var TS = firebase.firestore.FieldValue.serverTimestamp;

  var ME = null;           // {uid, email, name, vaiTro: th|cb|cho, cb}
  var CB = {}, QY = {}, TK = {}; // bản sao canbo, quyen, taikhoan (người tổng hợp)
  var adminReady = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* ---------- Màn hình đăng nhập ---------- */
  var CSS = '#kpiLogin[hidden]{display:none!important}#kpiLogin{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:20px;color:#fff;font:16px/1.55 "Be Vietnam Pro",system-ui,sans-serif;background:linear-gradient(0deg,rgba(10,28,18,.94),rgba(10,28,18,.62)),url(nen.jpg) center/cover no-repeat,#16301f}' +
    '#kpiLogin .card{width:100%;max-width:430px;background:rgba(17,35,25,.9);border:1px solid #2c5a40;border-top:4px solid #c8102e;box-shadow:0 18px 50px #0008,inset 0 -3px 0 #d4a017;border-radius:16px;padding:30px 26px;text-align:center}' +
    '#kpiLogin img{width:84px;height:84px;filter:drop-shadow(0 2px 4px #0008)}#kpiLogin h1{font-size:26px;line-height:1.15;margin:12px 0 4px}#kpiLogin .unit{color:#f2c230;font-weight:600;font-size:13px;letter-spacing:.03em}#kpiLogin p{color:#cfe0d5;font-size:14px;margin:10px 0 0}' +
    '#kpiLogin button{margin-top:22px;display:inline-flex;gap:10px;align-items:center;font:inherit;font-weight:600;padding:10px 22px;border-radius:999px;border:0;background:#fff;color:#1f1f1f;cursor:pointer;box-shadow:0 2px 8px #0006}#kpiLogin button:disabled{opacity:.7;cursor:wait}' +
    '#kpiLogin .msg{margin-top:16px;font-size:14px;text-align:left;border-radius:10px;padding:8px 12px;background:#ffffff14;border:1px solid #d4a01788}#kpiLogin .msg:empty{display:none}#kpiLogin .msg.loi{background:#c4161c33;border-color:#ff5a5f}#kpiLogin small{display:block;color:#9bb0a3;font-size:12px;margin-top:18px}' +
    '#mcChip{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:13px;color:#cfe0d5;justify-content:flex-end;max-width:1240px;margin:0 auto 6px}#mcChip b{color:#fff;font-weight:600}#mcChip button{font:inherit;font-size:12px;padding:3px 10px;border-radius:999px;border:1px solid #d4a017;background:transparent;color:#f2c230;cursor:pointer}#mcChip button:hover{background:#d4a01722}' +
    '#mcDlg{max-width:860px;width:calc(100% - 32px);border:1px solid var(--line,#ccc);border-radius:12px;padding:20px;background:var(--card,#fff);color:var(--ink,#111)}#mcDlg::backdrop{background:#0008}#mcDlg table{width:100%;border-collapse:collapse;font-size:14px}#mcDlg td,#mcDlg th{padding:6px 8px;border-bottom:1px solid var(--line,#ddd);text-align:left;vertical-align:top}#mcDlg button{font:inherit;font-size:13px;padding:3px 10px;border-radius:8px;border:1px solid var(--line,#ccc);background:transparent;color:inherit;cursor:pointer}';
  function onReady(f) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', f); else f(); }
  onReady(function () { var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st); });
  var G_ICON = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.6-.4-3.9z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/></svg>';
  function showLogin(msg, loi) {
    onReady(function () {
      var el = document.getElementById('kpiLogin');
      if (!el) {
        el = document.createElement('div'); el.id = 'kpiLogin';
        el.innerHTML = '<main class="card"><img src="logo.png" alt=""><div class="unit">TỔ CẢNH SÁT KHU VỰC</div><h1>Chấm KPI tổ CSKV</h1>' +
          '<p>Đăng nhập bằng Gmail của đồng chí. Lần đầu đăng nhập, tài khoản cần người tổng hợp xác nhận.</p>' +
          '<button id="kpiGoogle">' + G_ICON + '<span>Đăng nhập bằng Google</span></button><div class="msg" id="kpiMsg"></div>' +
          '<small>Dùng máy chung thì nhớ bấm Đăng xuất khi xong việc.</small></main>';
        document.body.appendChild(el);
        el.querySelector('#kpiGoogle').addEventListener('click', dangNhap);
      }
      el.hidden = false;
      var m = el.querySelector('#kpiMsg'); m.innerHTML = msg || ''; m.className = 'msg' + (loi ? ' loi' : '');
      var b = el.querySelector('#kpiGoogle'); b.disabled = false; b.querySelector('span').textContent = 'Đăng nhập bằng Google';
    });
  }
  function hideLogin() { var el = document.getElementById('kpiLogin'); if (el) el.hidden = true; }
  function dangNhap() {
    var b = document.getElementById('kpiGoogle'); b.disabled = true; b.querySelector('span').textContent = 'Đang mở cửa sổ Google...';
    var p = new firebase.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
    auth.signInWithPopup(p).catch(function (err) {
      var c = err && err.code;
      if (c === 'auth/popup-blocked' || c === 'auth/operation-not-supported-in-this-environment') return auth.signInWithRedirect(p);
      if (c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request') return showLogin('Đồng chí đã đóng cửa sổ Google. Bấm lại nút để thử lại.');
      if (c === 'auth/unauthorized-domain') return showLogin('Tên miền <b>' + esc(location.hostname) + '</b> chưa được phép đăng nhập. Người tổng hợp thêm nó ở Firebase → Authentication → Settings → Authorized domains.', true);
      if (c === 'auth/operation-not-allowed') return showLogin('Chưa bật đăng nhập Google. Người tổng hợp bật ở Firebase → Authentication → Sign-in method → Google.', true);
      showLogin('Không đăng nhập được: ' + esc(err && (err.message || err.code)), true);
    });
  }
  auth.getRedirectResult().catch(function (e) { showLogin('Không đăng nhập được: ' + esc(e.message || e.code), true); });
  /* Chỉ dùng khi chạy thử với Firebase giả lập (?gia-lap=1) */
  if (GIA_LAP) window.KPI_THU_DANG_NHAP = function (email, name) {
    return auth.signInWithCredential(firebase.auth.GoogleAuthProvider.credential(JSON.stringify({ sub: 'thu-' + email.replace(/\W/g, ''), email: email, email_verified: true, name: name || email })));
  };

  /* ---------- Xác định vai trò sau khi đăng nhập ---------- */
  function taiLai(why) { console.log('Tải lại trang: ' + why); location.reload(); }
  var meResolve; var meP = new Promise(function (r) { meResolve = r; });
  auth.onAuthStateChanged(function (u) {
    if (!u) { if (ME) taiLai('đăng xuất'); else showLogin(); return; }
    if (ME) { if (ME.uid !== u.uid) taiLai('đổi tài khoản'); return; }
    xacDinh(u).catch(function (e) { console.error(e); showLogin('Lỗi khi kiểm tra quyền: ' + esc(e.message || e.code) + '. Kiểm tra lại luật bảo mật Firestore (firestore.rules).', true); });
  });
  async function xacDinh(u) {
    var email = String(u.email || '').toLowerCase();
    if (!u.emailVerified) { await auth.signOut(); return showLogin('Gmail <b>' + esc(email) + '</b> chưa được xác minh.', true); }
    var tkRef = fs.collection('taikhoan').doc(u.uid), tk = await tkRef.get();
    if (tk.exists && tk.data().khoa) { await auth.signOut(); return showLogin('Tài khoản <b>' + esc(email) + '</b> đã bị khoá. Liên hệ người tổng hợp.', true); }
    var info = { email: email, name: u.displayName || email, cuoi: TS() };
    if (!tk.exists) info.dau = TS();
    await tkRef.set(info, { merge: true });
    var me = { uid: u.uid, email: email, name: u.displayName || email, vaiTro: 'cho', cb: null };
    if (ADM.indexOf(email) >= 0) me.vaiTro = 'th';
    else {
      var q = await fs.collection('quyen').doc(u.uid).get();
      if (q.exists) { me.vaiTro = 'cb'; me.cb = q.data().cb; }
      else {
        var m = await fs.collection('moi').doc(email).get().catch(function () { return null; });
        if (m && m.exists && m.data().cb) {
          await fs.collection('quyen').doc(u.uid).set({ cb: m.data().cb, email: email, tu: true });
          // đánh dấu tên này đã có tài khoản, để người khác không chọn trùng
          await fs.collection('danhsach').doc(m.data().cb).set({ uid: u.uid }, { merge: true }).catch(function () {});
          me.vaiTro = 'cb'; me.cb = m.data().cb;
        }
      }
      // Được duyệt, bị gỡ liên kết hoặc bị khoá: tải lại trang để áp quyền mới
      var first = true;
      fs.collection('quyen').doc(u.uid).onSnapshot(function (s) {
        if (first) { first = false; return; }
        if (s.metadata.fromCache || s.metadata.hasPendingWrites) return;
        if (s.exists !== (me.vaiTro === 'cb') || (s.exists && s.data().cb !== me.cb)) taiLai('quyền thay đổi');
      }, function () {});
      tkRef.onSnapshot(function (s) { if (s.exists && s.data().khoa) auth.signOut(); }, function () {});
    }
    ME = me;
    if (me.vaiTro === 'th') adminReady = adminWatch();
    hideLogin(); onReady(chip); meResolve(me);
  }

  /* Người tổng hợp: theo dõi canbo, quyen, taikhoan để ghép liên kết */
  function adminWatch() {
    var got = {}, done;
    var p = new Promise(function (r) { done = r; });
    function mark(k) { got[k] = 1; if (got.canbo && got.quyen && got.taikhoan) done(); }
    fs.collection('canbo').onSnapshot(function (s) { CB = {}; s.docs.forEach(function (d) { CB[d.id] = d.data(); }); mark('canbo'); emitCanbo(); }, function () { mark('canbo'); });
    fs.collection('quyen').onSnapshot(function (s) { QY = {}; s.docs.forEach(function (d) { QY[d.id] = d.data(); }); mark('quyen'); emitCanbo(); }, function () { mark('quyen'); });
    fs.collection('taikhoan').onSnapshot(function (s) { TK = {}; s.docs.forEach(function (d) { TK[d.id] = d.data(); }); mark('taikhoan'); }, function () { mark('taikhoan'); });
    return p;
  }
  var canboLis = [];
  function mergedCanbo() {
    var out = {};
    Object.keys(CB).forEach(function (id) { var x = Object.assign({}, CB[id]); delete x.uid; out[id] = x; });
    Object.keys(QY).forEach(function (uid) { var c = QY[uid] && QY[uid].cb; if (c && out[c]) out[c].uid = uid; });
    return out;
  }
  function emitCanbo() { if (!canboLis.length) return; var m = mergedCanbo(); canboLis.slice().forEach(function (f) { f(snapOf(m)); }); }

  /* ---------- Giả lập API db của artifact ---------- */
  function snapOf(map, fromCache) {
    return { docs: Object.keys(map).map(function (id) { var d = map[id]; return { id: id, data: function () { return JSON.parse(JSON.stringify(d)); } }; }), metadata: { fromCache: !!fromCache } };
  }
  function wrap(s) { var m = {}; s.docs.forEach(function (d) { m[d.id] = d.data(); }); return snapOf(m, false); }
  function col(path) {
    return {
      onSnapshot: function (cb, err) {
        var r = ME.vaiTro, off = function () {};
        err = err || function () {};
        if (r === 'th' && path === 'canbo') {
          canboLis.push(cb); adminReady.then(function () { if (canboLis.indexOf(cb) >= 0) cb(snapOf(mergedCanbo())); });
          return function () { var i = canboLis.indexOf(cb); if (i >= 0) canboLis.splice(i, 1); };
        }
        if (r !== 'th' && path === 'lienket') {
          return fs.collection('lienket').doc(ME.uid).onSnapshot(function (d) { var m = {}; if (d.exists) m[d.id] = d.data(); cb(snapOf(m, false)); }, err);
        }
        if (r === 'cho' && path === 'congviec') { setTimeout(function () { cb(snapOf({})); }, 0); return off; }
        if (r === 'cho' && path === 'canbo') path = 'danhsach';
        if (r === 'cb' && path === 'canbo') {
          return fs.collection('canbo').onSnapshot(function (s) { var x = wrap(s); x.docs.forEach(function (d) { if (d.id === ME.cb) { var o = d.data(); o.uid = ME.uid; d.data = function () { return o; }; } }); cb(x); }, err);
        }
        return gioiHan(path).onSnapshot(function (s) { cb(wrap(s)); }, err);
      }
    };
  }
  function ref(p) { var s = p.split('/'); return s.length === 2 ? fs.collection(s[0]).doc(s[1]) : fs.doc(p); }
  function luuCanbo(id, obj) {
    var b = fs.batch(), old = CB[id] || {}, uid = obj ? obj.uid : null;
    if (!obj) {
      b.delete(fs.collection('canbo').doc(id)); b.delete(fs.collection('danhsach').doc(id));
      Object.keys(QY).forEach(function (u) { if (QY[u].cb === id) b.delete(fs.collection('quyen').doc(u)); });
      if (old.email) b.delete(fs.collection('moi').doc(String(old.email).toLowerCase()));
      return b.commit();
    }
    var clean = JSON.parse(JSON.stringify(obj)); delete clean.uid;
    b.set(fs.collection('canbo').doc(id), clean);
    var ds = { ten: clean.ten || '', kv: clean.kv || '', stt: clean.stt || 99 }; if (uid) ds.uid = uid;
    b.set(fs.collection('danhsach').doc(id), ds);
    Object.keys(QY).forEach(function (u) { if (QY[u].cb === id && u !== uid) b.delete(fs.collection('quyen').doc(u)); });
    if (uid && !(QY[uid] && QY[uid].cb === id)) b.set(fs.collection('quyen').doc(uid), { cb: id, email: (TK[uid] && TK[uid].email) || '' });
    var em = clean.email ? String(clean.email).toLowerCase() : '', oem = old.email ? String(old.email).toLowerCase() : '';
    if (oem && oem !== em) b.delete(fs.collection('moi').doc(oem));
    if (em) b.set(fs.collection('moi').doc(em), { cb: id });
    // cập nhật bản sao ngay để lệnh ghi kế tiếp (cùng một thao tác) thấy đúng
    CB[id] = clean; Object.keys(QY).forEach(function (u) { if (QY[u].cb === id && u !== uid) delete QY[u]; }); if (uid) QY[uid] = { cb: id };
    return b.commit();
  }
  var db = {
    collection: col,
    doc: function (p) {
      return {
        set: function (obj) {
          if (ME.vaiTro === 'th' && /^canbo\/[^/]+$/.test(p)) return adminReady.then(function () { return luuCanbo(p.slice(6), obj); });
          return ref(p).set(obj);
        },
        delete: function () {
          if (ME.vaiTro === 'th' && /^canbo\/[^/]+$/.test(p)) return adminReady.then(function () { return luuCanbo(p.slice(6), null); });
          return ref(p).delete();
        }
      };
    }
  };
  var user = {
    isOwner: function () { return meP.then(function (m) { return m.vaiTro === 'th'; }); },
    id: function () { return meP.then(function (m) { return m.uid; }); },
    profiles: function (uids) {
      return Promise.resolve(adminReady).then(function () {
        var r = {};
        uids.forEach(function (u) { var t = TK[u] || (ME && u === ME.uid ? ME : null); if (t) r[u] = { name: (t.name || '') + ' (' + (t.email || '') + ')' }; });
        return r;
      });
    }
  };
  var downloads = {
    save: function (o) {
      var a = document.createElement('a'), u = URL.createObjectURL(o.data);
      a.href = u; a.download = o.filename || 'tai-ve'; document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(u); a.remove(); }, 2000);
      return Promise.resolve();
    }
  };
  window.claude = {
    mayChu: true,
    // App chỉ khởi động sau khi đăng nhập xong (tránh tự chuyển sang lưu trên máy khi chờ đăng nhập lâu)
    hot: { ready: function (f) { meP.then(function () { f(undefined); }); } },
    use: function (n) {
      if (n === 'db') return meP.then(function () { return db; });
      if (n === 'user') return meP.then(function () { return user; });
      if (n === 'downloads') return Promise.resolve(downloads);
      return Promise.reject(new Error('Không hỗ trợ ' + n));
    }
  };

  /* ---------- Ô tài khoản đầu trang, quản lý tài khoản ---------- */
  function chip() {
    if (!ME) return;
    var el = document.getElementById('mcChip');
    if (!el) {
      var h = document.querySelector('header'); if (!h) return;
      el = document.createElement('div'); el.id = 'mcChip'; h.insertBefore(el, h.firstChild);
      el.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return;
        if (b.dataset.mc === 'out') auth.signOut();
        if (b.dataset.mc === 'tk') accounts();
      });
    }
    var vt = { th: 'Người tổng hợp', cb: 'Cán bộ', cho: 'Chờ duyệt' }[ME.vaiTro] || '';
    el.innerHTML = '<span>' + esc(vt) + ': <b>' + esc(ME.name) + '</b> (' + esc(ME.email) + ')</span>' +
      (ME.vaiTro === 'th' ? '<button data-mc="tk">Tài khoản đăng nhập</button>' : '') + '<button data-mc="out">Đăng xuất</button>';
  }
  function fmt(t) { try { var d = t && t.toDate ? t.toDate() : null; if (!d) return ''; var p = function (n) { return String(n).padStart(2, '0'); }; return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); } catch (e) { return ''; } }
  function accounts() {
    var d = document.getElementById('mcDlg');
    if (!d) {
      d = document.createElement('dialog'); d.id = 'mcDlg'; document.body.appendChild(d);
      d.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return;
        if (b.dataset.x === 'close') return d.close();
        if (b.dataset.viec) fs.collection('taikhoan').doc(b.dataset.uid).set({ khoa: b.dataset.viec === 'khoa' }, { merge: true }).then(function () { setTimeout(accounts, 300); }).catch(function (er) { alert(er.message); });
      });
    }
    var cbs = mergedCanbo(), byUid = {};
    Object.keys(cbs).forEach(function (id) { if (cbs[id].uid) byUid[cbs[id].uid] = cbs[id].ten; });
    var ls = Object.keys(TK).map(function (u) { return Object.assign({ uid: u }, TK[u]); });
    ls.sort(function (a, b) { return ((b.cuoi && b.cuoi.seconds) || 0) - ((a.cuoi && a.cuoi.seconds) || 0); });
    d.innerHTML = '<h2 style="margin-top:0">Tài khoản đã đăng nhập</h2><p style="opacity:.75;font-size:14px">Tài khoản mới đăng nhập ở trạng thái chờ duyệt: chỉ thấy danh sách họ tên để chọn tên mình. Đồng chí xác nhận ở mục Cán bộ, hoặc ghi sẵn Gmail của cán bộ (nút Sửa) để tự liên kết. Khoá để chặn tài khoản ngay.</p>' +
      '<div style="overflow-x:auto"><table><thead><tr><th>Gmail</th><th>Tên Google</th><th>Liên kết cán bộ</th><th>Lần cuối</th><th></th></tr></thead><tbody>' +
      ls.map(function (u) {
        var th = ADM.indexOf(String(u.email).toLowerCase()) >= 0;
        return '<tr><td>' + esc(u.email) + '</td><td>' + esc(u.name) + '</td><td>' + (th ? 'Người tổng hợp' : byUid[u.uid] ? esc(byUid[u.uid]) : '<i>Chưa liên kết</i>') + '</td><td>' + esc(fmt(u.cuoi)) + '</td><td>' +
          (th ? '' : u.khoa ? '<b style="color:#c4161c">Đã khoá</b> <button data-viec="mo" data-uid="' + esc(u.uid) + '">Mở khoá</button>' : '<button data-viec="khoa" data-uid="' + esc(u.uid) + '">Khoá</button>') + '</td></tr>';
      }).join('') + '</tbody></table></div><div style="margin-top:14px;display:flex;justify-content:flex-end"><button data-x="close">Đóng</button></div>';
    if (!d.open) d.showModal();
  }
})();
