/* Lớp nối app "Chấm KPI tổ CSKV" với Firebase (đăng nhập Google + Firestore),
   chạy trên GitHub Pages giống phần mềm quản lý địa bàn.
   Cung cấp window.claude.use('db' | 'user' | 'downloads') như môi trường artifact,
   nên index.html của app dùng chung được, không phải sửa logic chấm.

   Dữ liệu trên Firestore:
   canbo/{id}      hồ sơ cán bộ (không lưu uid; liên kết nằm ở quyen)
   quyen/{uid}     {cb, email}: tài khoản ứng với cán bộ nào (tự tạo khi Gmail có trong moi)
   moi/{gmail}     {cb, cvu, q, sau, tuSau}: Gmail được phép vào; q = quyền theo dõi của Chỉ huy, Tổ trưởng, Tổ phó,
                   sau = quyền có hiệu lực từ thời điểm tuSau (bổ nhiệm hẹn trước). Không có ở đây (và không phải người tổng hợp) thì bị từ chối
   taikhoan/{uid}  {email, name, dau, cuoi, khoa}: mọi tài khoản đã đăng nhập
   congviec, baocao, kpi, duyet, cauhinh, lienket/{uid}, nhap/{uid}/bc/{ngày}: như app */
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

  var ME = null;           // {uid, email, name, vaiTro: th|cb, cb}
  var CB = {}, QY = {}, TK = {}; // bản sao canbo, quyen, taikhoan (người tổng hợp)
  var adminReady = null;

  /* Quyền theo bố trí của cán bộ (canbo.cvu, canbo.q, các lần đổi ở canbo.bt) → nội dung moi/{gmail}.
     Luật Firestore đọc đúng các trường này nên quyền hẹn trước tự có hiệu lực, không cần người tổng hợp mở máy */
  function homNay() { var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
  function moiCua(id, x) {
    var t = homNay(), bt = (x.bt || []).slice().sort(function (a, b) { return a.tu < b.tu ? -1 : 1; });
    var nay = bt.filter(function (b) { return b.tu <= t; }).pop() || x, sau = bt.filter(function (b) { return b.tu > t; })[0];
    var o = { cb: id, cvu: nay.cvu || '', q: nay.q || {} };
    if (sau) { var s = sau.tu.split('-'); o.cvuSau = sau.cvu || ''; o.sau = sau.q || {}; o.tuSau = firebase.firestore.Timestamp.fromDate(new Date(+s[0], s[1] - 1, +s[2])); }
    return o;
  }
  // So sánh quyền không phụ thuộc thứ tự trường, tránh tải lại trang khi quyền không đổi
  function dauQuyen(x) { return JSON.stringify([x.cvu || '', Object.keys(x.q || {}).filter(function (k) { return x.q[k]; }).sort()]); }
  function quyenNay(m) { var s = m.tuSau && m.tuSau.toMillis() <= Date.now(); return { q: (s ? m.sau : m.q) || {}, cvu: (s ? m.cvuSau : m.cvu) || '' }; }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* ---------- Màn hình đăng nhập ---------- */
  var CSS = '#kpiLogin[hidden]{display:none!important}#kpiLogin{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:20px;color:#fff;font:16px/1.55 "Be Vietnam Pro",system-ui,sans-serif;background:linear-gradient(0deg,rgba(10,28,18,.94),rgba(10,28,18,.62)),url(nen.jpg) center/cover no-repeat,#16301f}' +
    '#kpiLogin .card{width:100%;max-width:430px;background:rgba(17,35,25,.9);border:1px solid #2c5a40;border-top:4px solid #c8102e;box-shadow:0 18px 50px #0008,inset 0 -3px 0 #d4a017;border-radius:16px;padding:30px 26px;text-align:center}' +
    '#kpiLogin img{width:84px;height:84px;filter:drop-shadow(0 2px 4px #0008)}#kpiLogin h1{font-size:26px;line-height:1.15;margin:12px 0 4px}#kpiLogin .unit{color:#f2c230;font-weight:600;font-size:13px;letter-spacing:.03em}#kpiLogin p{color:#cfe0d5;font-size:14px;margin:10px 0 0}' +
    '#kpiLogin button{margin-top:22px;display:inline-flex;gap:10px;align-items:center;font:inherit;font-weight:600;padding:10px 22px;border-radius:999px;border:0;background:#fff;color:#1f1f1f;cursor:pointer;box-shadow:0 2px 8px #0006}#kpiLogin button:disabled{opacity:.7;cursor:wait}' +
    '#kpiLogin #kpiChep{margin:8px 0 2px;padding:3px 12px;font-size:13px}#kpiLogin .msg{margin-top:16px;font-size:14px;text-align:left;border-radius:10px;padding:8px 12px;background:#ffffff14;border:1px solid #d4a01788}#kpiLogin .msg:empty{display:none}#kpiLogin .msg.loi{background:#c4161c33;border-color:#ff5a5f}#kpiLogin small{display:block;color:#9bb0a3;font-size:12px;margin-top:18px}' +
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
          '<p>Chỉ Gmail đã được người tổng hợp thêm vào phần mềm mới vào được.</p>' +
          (TRONG_APP ? '<div class="msg">Đồng chí đang mở trang bên trong Zalo hoặc một ứng dụng khác. ' + (TRUC_TIEP ? 'Nếu bấm đăng nhập mà không vào được' : 'Ở đây không đăng nhập được') + ', hãy mở trang bằng Safari hoặc Chrome: bấm nút <b>⋯</b> ở góc trên bên phải rồi chọn mở bằng trình duyệt, hoặc sao chép đường dẫn rồi dán vào Safari, Chrome.<br><button type="button" id="kpiChep">Sao chép đường dẫn</button></div>' : '') +
          '<button id="kpiGoogle">' + G_ICON + '<span>Đăng nhập bằng Google</span></button><div class="msg" id="kpiMsg"></div>' +
          '<small>Dùng máy chung thì nhớ bấm Đăng xuất khi xong việc.</small></main>';
        document.body.appendChild(el);
        el.querySelector('#kpiGoogle').addEventListener('click', dangNhap);
        var ch = el.querySelector('#kpiChep'); if (ch) ch.addEventListener('click', function () { saoChep(ch); });
      }
      el.hidden = false;
      var m = el.querySelector('#kpiMsg'); m.innerHTML = msg || ''; m.className = 'msg' + (loi ? ' loi' : '');
      var b = el.querySelector('#kpiGoogle'); b.disabled = false; b.querySelector('span').textContent = 'Đăng nhập bằng Google';
    });
  }
  var UA = navigator.userAgent, IOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
  var TRONG_APP = /Zalo|FBAN|FBAV|FB_IAB|Instagram|; wv\)/i.test(UA) || (IOS && !/Safari\//.test(UA));
  var TRUC_TIEP = !!(C.maGoogle && C.diaChi && C.diaChi.indexOf(location.origin + '/') === 0);
  var KHOA_CHO = 'kpi-cho-dang-nhap', DANG_VAO = false;
  // Kết quả Google trả về nằm ở phần # của địa chỉ; đọc ngay trước khi app dùng # để chuyển mục
  var VE = /[#&](id_token|error)=/.test(location.hash) && /[#&]state=/.test(location.hash) ? new URLSearchParams(location.hash.slice(1)) : null;
  // Từ chối: đăng xuất và giữ lý do trên màn hình đăng nhập
  var LY_DO = '';
  async function tuChoi(msg) { LY_DO = msg; await auth.signOut(); showLogin(msg, true); }
  function hideLogin() { var el = document.getElementById('kpiLogin'); if (el) el.hidden = true; }
  function saoChep(nut) {
    var link = location.origin + location.pathname;
    function xong() { nut.textContent = 'Đã sao chép'; setTimeout(function () { nut.textContent = 'Sao chép đường dẫn'; }, 2500); }
    function cach2() {
      var t = document.createElement('textarea'); t.value = link; document.body.appendChild(t); t.select();
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) { }
      t.remove(); if (ok) xong(); else showLogin('Không sao chép được. Đường dẫn của trang: <b>' + esc(link) + '</b>');
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(xong, cach2); else cach2();
  }
  function dangNhap() {
    LY_DO = '';
    var b = document.getElementById('kpiGoogle'); b.disabled = true; b.querySelector('span').textContent = 'Đang mở cửa sổ Google...';
    if (TRONG_APP) return TRUC_TIEP ? sangGoogle() : showLogin('Trình duyệt trong ứng dụng này không đăng nhập được. Đồng chí mở trang bằng Safari hoặc Chrome.', true);
    var p = new firebase.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
    auth.signInWithPopup(p).catch(function (err) {
      var c = err && err.code;
      if (c === 'auth/popup-blocked' || c === 'auth/operation-not-supported-in-this-environment') {
        if (TRUC_TIEP) return sangGoogle();
        return showLogin('Trình duyệt đã chặn cửa sổ đăng nhập Google. Đồng chí cho phép cửa sổ bật lên với trang này, hoặc mở trang bằng Safari hay Chrome.', true);
      }
      if (c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request') return showLogin('Đồng chí đã đóng cửa sổ Google. Bấm lại nút để thử lại.');
      if (c === 'auth/unauthorized-domain') return showLogin('Tên miền <b>' + esc(location.hostname) + '</b> chưa được phép đăng nhập. Người tổng hợp thêm nó ở Firebase → Authentication → Settings → Authorized domains.', true);
      if (c === 'auth/operation-not-allowed') return showLogin('Chưa bật đăng nhập Google. Người tổng hợp bật ở Firebase → Authentication → Sign-in method → Google.', true);
      showLogin('Không đăng nhập được: ' + esc(err && (err.message || err.code)), true);
    });
  }
  /* Đăng nhập trong cùng trang (Zalo, hoặc khi cửa sổ bật lên bị chặn): Google trả kết quả thẳng về trang này.
     Không dùng signInWithRedirect vì nó cất kết quả ở tên miền firebaseapp.com, Safari và trình duyệt trong Zalo không cho đọc lại */
  function ngauNhien() { return Array.from(crypto.getRandomValues(new Uint8Array(24)), function (x) { return x.toString(16).padStart(2, '0'); }).join(''); }
  async function sangGoogle() {
    try {
      var st = ngauNhien(), no = ngauNhien();
      var bam = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(no)));
      localStorage.setItem(KHOA_CHO, JSON.stringify({ st: st, no: no, luc: Date.now(), hash: location.hash }));
      location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
        client_id: C.maGoogle, redirect_uri: C.diaChi, response_type: 'id_token', scope: 'openid email profile', prompt: 'select_account', state: st,
        nonce: Array.from(bam, function (x) { return x.toString(16).padStart(2, '0'); }).join('')
      }));
    } catch (e) { console.error(e); showLogin('Không mở được trang Google. Đồng chí mở trang bằng Safari hoặc Chrome.', true); }
  }
  function nhanKetQua() {
    if (!VE) return;
    var cho = null; try { cho = JSON.parse(localStorage.getItem(KHOA_CHO)); localStorage.removeItem(KHOA_CHO); } catch (e) { }
    // Bỏ mã đăng nhập khỏi thanh địa chỉ, trả lại mục đang xem
    history.replaceState(null, '', location.pathname + location.search + ((cho && cho.hash) || ''));
    if (!cho || cho.st !== VE.get('state') || Date.now() - cho.luc > 15 * 60e3) { LY_DO = 'Lượt đăng nhập đã hết hạn. Đồng chí bấm đăng nhập lại.'; return; }
    if (!VE.get('id_token')) { LY_DO = VE.get('error') === 'access_denied' ? 'Đồng chí đã huỷ đăng nhập. Bấm lại nút để thử lại.' : 'Google không cho đăng nhập: ' + esc(VE.get('error')); return; }
    DANG_VAO = true;
    auth.signInWithCredential(new firebase.auth.OAuthProvider('google.com').credential({ idToken: VE.get('id_token'), rawNonce: cho.no })).then(function () { DANG_VAO = false; }, function (e) {
      DANG_VAO = false; console.error(e); showLogin('Không đăng nhập được: ' + esc(e.message || e.code), true);
    });
  }
  /* Chỉ dùng khi chạy thử với Firebase giả lập (?gia-lap=1) */
  if (GIA_LAP) window.KPI_THU_DANG_NHAP = function (email, name) {
    return auth.signInWithCredential(firebase.auth.GoogleAuthProvider.credential(JSON.stringify({ sub: 'thu-' + email.replace(/\W/g, ''), email: email, email_verified: true, name: name || email })));
  };

  /* ---------- Xác định vai trò sau khi đăng nhập ---------- */
  function taiLai(why) { console.log('Tải lại trang: ' + why); location.reload(); }
  var meResolve; var meP = new Promise(function (r) { meResolve = r; });
  nhanKetQua();
  auth.onAuthStateChanged(function (u) {
    if (!u && DANG_VAO) return;
    if (!u) { if (ME) taiLai('đăng xuất'); else showLogin(LY_DO, !!LY_DO); return; }
    if (ME) { if (ME.uid !== u.uid) taiLai('đổi tài khoản'); return; }
    xacDinh(u).catch(function (e) { console.error(e); showLogin('Lỗi khi kiểm tra quyền: ' + esc(e.message || e.code) + '. Kiểm tra lại luật bảo mật Firestore (firestore.rules).', true); });
  });
  async function xacDinh(u) {
    var email = String(u.email || '').toLowerCase();
    if (!u.emailVerified) return tuChoi('Gmail <b>' + esc(email) + '</b> chưa được xác minh.');
    var tkRef = fs.collection('taikhoan').doc(u.uid), tk = await tkRef.get();
    if (tk.exists && tk.data().khoa) return tuChoi('Tài khoản <b>' + esc(email) + '</b> đã bị khoá. Liên hệ người tổng hợp.');
    var laTH = ADM.indexOf(email) >= 0, cbMoi = null, qn = { q: {}, cvu: '' };
    if (!laTH) {
      var m = await fs.collection('moi').doc(email).get();
      cbMoi = m.exists && m.data().cb;
      if (cbMoi) qn = quyenNay(m.data());
      if (!cbMoi) return tuChoi('Gmail <b>' + esc(email) + '</b> chưa được thêm vào phần mềm nên không vào được. Đồng chí báo người tổng hợp ghi đúng Gmail này ở mục Cán bộ, hoặc đăng nhập lại bằng Gmail đã báo.');
    }
    var info = { email: email, name: u.displayName || email, cuoi: TS() };
    if (!tk.exists) info.dau = TS();
    await tkRef.set(info, { merge: true });
    var me = { uid: u.uid, email: email, name: u.displayName || email, vaiTro: laTH ? 'th' : 'cb', cb: cbMoi, q: qn.q, cvu: qn.cvu };
    if (!laTH) {
      var q = await fs.collection('quyen').doc(u.uid).get();
      if (!q.exists || q.data().cb !== cbMoi) await fs.collection('quyen').doc(u.uid).set({ cb: cbMoi, email: email, tu: true });
      // Bị thu quyền, đổi người hoặc bị khoá: tải lại trang để áp quyền mới
      var first = true;
      fs.collection('quyen').doc(u.uid).onSnapshot(function (s) {
        if (first) { first = false; return; }
        if (s.metadata.fromCache || s.metadata.hasPendingWrites) return;
        if (!s.exists || s.data().cb !== me.cb) taiLai('quyền thay đổi');
      }, function () {});
      tkRef.onSnapshot(function (s) { if (s.exists && s.data().khoa) taiLai('tài khoản bị khoá'); }, function () {});
      // Đổi chức vụ, đổi quyền, hoặc tới ngày bổ nhiệm: tải lại trang
      var dau = dauQuyen(qn), hen = null;
      fs.collection('moi').doc(email).onSnapshot(function (s) {
        if (s.metadata.fromCache || s.metadata.hasPendingWrites || !s.exists) return;
        var m = s.data();
        if (dauQuyen(quyenNay(m)) !== dau) return taiLai('quyền thay đổi');
        clearTimeout(hen);
        var cho = m.tuSau ? m.tuSau.toMillis() - Date.now() : 0;
        if (cho > 0 && cho < 2e9) hen = setTimeout(function () { taiLai('tới ngày đổi chức vụ'); }, cho + 3000);
      }, function () {});
      // Luật cũ trên Firebase chưa cho theo dõi cả tổ: vẫn vào được như cán bộ thường
      if (me.q.xem) try { await fs.collection('duyet').limit(1).get({ source: 'server' }); } catch (e) { if (e.code === 'permission-denied') { me.q = {}; me.luatCu = true; } }
    }
    ME = me;
    if (me.vaiTro === 'th' || me.q.xem) adminReady = adminWatch(me.vaiTro === 'th');
    hideLogin(); onReady(chip); meResolve(me);
  }

  /* Người tổng hợp và người theo dõi cả tổ: ghép canbo với quyen; riêng người tổng hợp có thêm taikhoan */
  function adminWatch(th) {
    var got = {}, done;
    var p = new Promise(function (r) { done = r; });
    function mark(k) { got[k] = 1; if (got.canbo && got.quyen && got.taikhoan) { done(); if (th) bosungGmail(); } }
    fs.collection('canbo').onSnapshot(function (s) { CB = {}; s.docs.forEach(function (d) { CB[d.id] = d.data(); }); mark('canbo'); emitCanbo(); }, function () { mark('canbo'); });
    fs.collection('quyen').onSnapshot(function (s) { QY = {}; s.docs.forEach(function (d) { QY[d.id] = d.data(); }); mark('quyen'); emitCanbo(); }, function () { mark('quyen'); });
    if (!th) mark('taikhoan'); else fs.collection('taikhoan').onSnapshot(function (s) { TK = {}; s.docs.forEach(function (d) { TK[d.id] = d.data(); }); mark('taikhoan'); }, function () { mark('taikhoan'); });
    return p;
  }
  // Tài khoản được duyệt từ bản trước mà chưa ghi Gmail: ghi bổ sung để không bị chặn
  var daBoSung = false;
  function bosungGmail() {
    if (daBoSung) return; daBoSung = true;
    Object.keys(QY).forEach(function (u) {
      var id = QY[u].cb, x = CB[id], em = String((TK[u] && TK[u].email) || QY[u].email || '').toLowerCase();
      if (x && !x.email && em && !Object.keys(CB).some(function (k) { return String(CB[k].email || '').toLowerCase() === em; }))
        luuCanbo(id, Object.assign({}, x, { email: em, uid: u })).catch(function (e) { console.error(e); });
    });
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
        if ((r === 'th' || ME.q.xem) && path === 'canbo') {
          canboLis.push(cb); adminReady.then(function () { if (canboLis.indexOf(cb) >= 0) cb(snapOf(mergedCanbo())); });
          return function () { var i = canboLis.indexOf(cb); if (i >= 0) canboLis.splice(i, 1); };
        }
        if (r !== 'th' && path === 'lienket') {
          setTimeout(function () { cb(snapOf({})); }, 0); return off; // không còn bước tự chọn tên
        }
        if (r === 'cb' && path === 'canbo') {
          return fs.collection('canbo').onSnapshot(function (s) { var x = wrap(s); x.docs.forEach(function (d) { if (d.id === ME.cb) { var o = d.data(); o.uid = ME.uid; d.data = function () { return o; }; } }); cb(x); }, err);
        }
        // Cán bộ thường chỉ được đọc báo cáo nhập thay và điểm cộng, trừ của chính mình
        if (r === 'cb' && !ME.q.xem && (path === 'baocao' || path === 'kpi'))
          return fs.collection(path).where('cb', '==', ME.cb).onSnapshot(function (s) { cb(wrap(s)); }, err);
        return gioiHan(path).onSnapshot(function (s) { cb(wrap(s)); }, err);
      }
    };
  }
  function ref(p) { var s = p.split('/'); return s.length === 2 ? fs.collection(s[0]).doc(s[1]) : fs.doc(p); }
  function luuCanbo(id, obj) {
    var b = fs.batch(), old = CB[id] || {}, uid = obj ? obj.uid : null;
    if (!obj) {
      b.delete(fs.collection('canbo').doc(id));
      Object.keys(QY).forEach(function (u) { if (QY[u].cb === id) b.delete(fs.collection('quyen').doc(u)); });
      if (old.email) b.delete(fs.collection('moi').doc(String(old.email).toLowerCase()));
      return b.commit();
    }
    var clean = JSON.parse(JSON.stringify(obj)); delete clean.uid;
    b.set(fs.collection('canbo').doc(id), clean);
    Object.keys(QY).forEach(function (u) { if (QY[u].cb === id && u !== uid) b.delete(fs.collection('quyen').doc(u)); });
    if (uid && !(QY[uid] && QY[uid].cb === id)) b.set(fs.collection('quyen').doc(uid), { cb: id, email: (TK[uid] && TK[uid].email) || '' });
    var em = clean.email ? String(clean.email).toLowerCase() : '', oem = old.email ? String(old.email).toLowerCase() : '';
    if (oem && oem !== em) b.delete(fs.collection('moi').doc(oem));
    if (em) b.set(fs.collection('moi').doc(em), moiCua(id, clean));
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
    quyen: function () { return meP.then(function (m) { return m.q || {}; }); },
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
    chiMoi: true, // chỉ Gmail đã ghi ở mục Cán bộ mới vào được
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
    var vt = ME.vaiTro === 'th' ? 'Người tổng hợp' : { chihuy: 'Chỉ huy phường', totruong: 'Tổ trưởng', topho: 'Tổ phó' }[ME.cvu] || 'Cán bộ';
    el.innerHTML = '<span>' + esc(vt) + ': <b>' + esc(ME.name) + '</b> (' + esc(ME.email) + ')</span>' + (ME.luatCu ? '<span>Chưa theo dõi được cả tổ: người tổng hợp cần dán luật bảo mật mới</span>' : '') +
      (ME.vaiTro === 'th' ? '<button data-mc="tk">Tài khoản đăng nhập</button>' : '') + '<button data-mc="out">Đăng xuất</button>';
  }
  function fmt(t) { try { var d = t && t.toDate ? t.toDate() : null; if (!d) return ''; var p = function (n) { return String(n).padStart(2, '0'); }; return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); } catch (e) { return ''; } }
  /* Kiểm tra vì sao một Gmail không vào được: so với mục Cán bộ, quyền vào (moi) và lần đăng nhập đã ghi nhận */
  function gan(a, b) {
    var g = function (s) { var x = s.replace(/@googlemail\.com$/, '@gmail.com').split('@'); return x[0].replace(/\./g, '') + '@' + (x[1] || ''); };
    a = g(a); b = g(b); if (a === b) return true;
    var d = Array.from({ length: b.length + 1 }, function (_, i) { return i; });
    for (var i = 1; i <= a.length; i++) { var t = d[0]; d[0] = i; for (var j = 1; j <= b.length; j++) { var u = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, t + (a[i - 1] === b[j - 1] ? 0 : 1)); t = u; } }
    return d[b.length] <= 2;
  }
  async function kiemTra(em) {
    em = String(em || '').replace(/\s/g, '').toLowerCase();
    if (!/^[^@]+@[^@]+$/.test(em)) return 'Ghi đủ địa chỉ Gmail cần kiểm tra.';
    if (ADM.indexOf(em) >= 0) return 'Đây là Gmail người tổng hợp, luôn được vào.';
    var ten = function (id) { return '<b>' + esc(CB[id].ten) + '</b>'; }, mail = function (id) { return String(CB[id].email || '').toLowerCase(); };
    var ids = Object.keys(CB), id = ids.filter(function (k) { return mail(k) === em; })[0];
    if (!id) {
      var g = ids.filter(function (k) { return mail(k) && gan(mail(k), em); });
      return g.length ? '<b>Gmail chưa khớp.</b> Mục Cán bộ đang ghi ' + g.map(function (k) { return '<b>' + esc(mail(k)) + '</b> cho ' + ten(k); }).join(', ') + ', gần giống nhưng không trùng với ' + esc(em) + '. Sửa lại cho đúng từng ký tự, kể cả dấu chấm.'
        : '<b>Chưa được thêm.</b> Không có cán bộ nào ở mục Cán bộ ghi Gmail này.';
    }
    var m = await fs.collection('moi').doc(em).get({ source: 'server' });
    if (!m.exists || m.data().cb !== id) return '<b>Thiếu quyền vào.</b> Mục Cán bộ đã ghi Gmail này cho ' + ten(id) + ' nhưng quyền vào chưa được lưu. <button data-cap="' + esc(id) + '">Cấp lại quyền vào</button>';
    var tk = Object.keys(TK).filter(function (u) { return String(TK[u].email || '').toLowerCase() === em; }).map(function (u) { return TK[u]; });
    if (tk.some(function (x) { return x.khoa; })) return '<b>Đang bị khoá.</b> Bấm Mở khoá ở bảng bên dưới để ' + ten(id) + ' vào được.';
    var cuoi = tk.sort(function (a, b) { return ((b.cuoi && b.cuoi.seconds) || 0) - ((a.cuoi && a.cuoi.seconds) || 0); })[0];
    if (cuoi) return 'Quyền vào đúng. ' + ten(id) + ' đã vào được, lần gần nhất ' + esc(fmt(cuoi.cuoi)) + '. Nếu nay không vào được, đồng chí ấy mở trang bằng Safari hoặc Chrome và chọn đúng Gmail này.';
    return 'Quyền vào đúng, đã ghi cho ' + ten(id) + ', nhưng <b>Gmail này chưa vào được lần nào</b>. Lỗi nằm ở bước đăng nhập Google hoặc đồng chí ấy chọn Gmail khác. Nhắn đồng chí ấy mở trang bằng Safari hoặc Chrome và chọn đúng Gmail này.';
  }
  function accounts() {
    var d = document.getElementById('mcDlg');
    if (!d) {
      d = document.createElement('dialog'); d.id = 'mcDlg'; document.body.appendChild(d);
      d.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return;
        if (b.dataset.x === 'close') return d.close();
        var kq = d.querySelector('#ktKq');
        if (b.dataset.cap) { b.disabled = true; return luuCanbo(b.dataset.cap, Object.assign({}, mergedCanbo()[b.dataset.cap])).then(function () { kq.textContent = 'Đã cấp lại quyền vào. Nhắn cán bộ đăng nhập lại.'; }).catch(function (er) { b.disabled = false; alert(er.message); }); }
        if (b.dataset.x === 'kt') { kq.textContent = 'Đang kiểm tra...'; return kiemTra(d.querySelector('#ktEm').value).then(function (h) { kq.innerHTML = h; }, function (er) { kq.textContent = 'Không kiểm tra được: ' + (er.message || er.code); }); }
        if (b.dataset.viec) fs.collection('taikhoan').doc(b.dataset.uid).set({ khoa: b.dataset.viec === 'khoa' }, { merge: true }).then(function () { setTimeout(accounts, 300); }).catch(function (er) { alert(er.message); });
      });
    }
    var cbs = mergedCanbo(), byUid = {};
    Object.keys(cbs).forEach(function (id) { if (cbs[id].uid) byUid[cbs[id].uid] = cbs[id].ten; });
    var ls = Object.keys(TK).map(function (u) { return Object.assign({ uid: u }, TK[u]); });
    ls.sort(function (a, b) { return ((b.cuoi && b.cuoi.seconds) || 0) - ((a.cuoi && a.cuoi.seconds) || 0); });
    d.innerHTML = '<h2 style="margin-top:0">Tài khoản đã đăng nhập</h2><p style="opacity:.75;font-size:14px">Chỉ Gmail đã ghi ở mục Cán bộ mới vào được. Muốn thôi cho ai vào, bấm Thu quyền vào ở mục Cán bộ. Nút Khoá dùng để chặn tạm thời mà vẫn giữ Gmail.</p>' +
      '<div style="border:1px solid var(--line,#ccc);border-radius:10px;padding:10px 12px;margin-bottom:12px"><label for="ktEm" style="display:block;font-weight:600;margin-bottom:6px">Cán bộ không vào được? Kiểm tra Gmail</label><div style="display:flex;gap:8px;flex-wrap:wrap"><input id="ktEm" type="email" autocomplete="off" placeholder="VD: nguyenvana@gmail.com" style="flex:1;min-width:200px;font:inherit;padding:5px 9px"><button data-x="kt">Kiểm tra</button></div><div id="ktKq" role="status" style="margin-top:8px;font-size:14px"></div></div>' +
      '<div style="overflow-x:auto"><table><thead><tr><th>Gmail</th><th>Tên Google</th><th>Liên kết cán bộ</th><th>Lần cuối</th><th></th></tr></thead><tbody>' +
      ls.map(function (u) {
        var th = ADM.indexOf(String(u.email).toLowerCase()) >= 0;
        return '<tr><td>' + esc(u.email) + '</td><td>' + esc(u.name) + '</td><td>' + (th ? 'Người tổng hợp' : byUid[u.uid] ? esc(byUid[u.uid]) : '<i>Không được vào</i>') + '</td><td>' + esc(fmt(u.cuoi)) + '</td><td>' +
          (th ? '' : u.khoa ? '<b style="color:#c4161c">Đã khoá</b> <button data-viec="mo" data-uid="' + esc(u.uid) + '">Mở khoá</button>' : '<button data-viec="khoa" data-uid="' + esc(u.uid) + '">Khoá</button>') + '</td></tr>';
      }).join('') + '</tbody></table></div><div style="margin-top:14px;display:flex;justify-content:flex-end"><button data-x="close">Đóng</button></div>';
    if (!d.open) d.showModal();
  }
})();
