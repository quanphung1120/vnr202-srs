(() => {
'use strict';
const KEY = 'vnr202-srs-v1';
const Q = window.QUESTIONS;
const byId = Object.fromEntries(Q.map(q => [q.id, q]));
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* ---------- Ngày (theo giờ địa phương) ---------- */
const today = () => { const d = new Date(); return Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000); };
const dayStr = n => new Date(n * 86400000).toLocaleDateString('vi-VN', { timeZone: 'UTC', day: '2-digit', month: '2-digit' });
const fmtIvl = d => d < 1 ? 'hôm nay' : d === 1 ? '1 ngày' : d < 30 ? d + ' ngày' : d < 365 ? (d / 30).toFixed(1).replace('.0', '') + ' tháng' : (d / 365).toFixed(1) + ' năm';

/* ---------- Lưu trữ ---------- */
function normalize(s) {
  s = s && typeof s === 'object' ? s : {};
  s.cards = s.cards || {};
  s.settings = Object.assign({ newPerDay: 200, chapters: [1, 2], shuffle: false }, s.settings);
  // v2: học rush toàn bộ câu mới trong một ngày (trước đây mặc định 20/ngày)
  if (!s.settings.v) { s.settings.newPerDay = 200; s.settings.v = 2; }
  s.log = s.log || {};
  s.daily = s.daily || {};
  return s;
}
function load() { try { return normalize(JSON.parse(localStorage.getItem(KEY))); } catch { return normalize({}); } }
let S = load();
const save = () => localStorage.setItem(KEY, JSON.stringify(S));
function daily() {
  const t = today();
  if (S.daily.day !== t) S.daily = { day: t, newDone: 0, extraNew: 0, count: 0, relearn: [] };
  return S.daily;
}

/* ---------- SM-2 ----------
   q: 0..5. q>=3: I(1)=1, I(2)=6, I(n)=I(n-1)*EF, rồi cập nhật EF.
   q<3: bắt đầu lại (reps=0, I=1), giữ nguyên EF (đúng theo SM-2 gốc). */
function sm2(card, q) {
  const c = Object.assign({ ef: 2.5, reps: 0, interval: 0, lapses: 0, seen: 0 }, card);
  if (q >= 3) {
    c.interval = c.reps === 0 ? 1 : c.reps === 1 ? 6 : Math.round(c.interval * c.ef);
    c.reps += 1;
    c.ef = Math.max(1.3, c.ef + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
  } else {
    c.reps = 0; c.interval = 1; c.lapses += card ? 1 : 0;
  }
  c.ef = Math.round(c.ef * 1000) / 1000;
  c.due = today() + c.interval;
  return c;
}

/* ---------- Trạng thái thẻ ---------- */
function stateOf(id) {
  const c = S.cards[id];
  if (!c) return 'new';
  if (c.due <= today()) return 'due';
  if (c.reps < 2) return 'learn';
  return c.interval >= 21 ? 'mature' : 'young';
}
const STATE_LABEL = { new: 'Chưa học', learn: 'Đang học', due: 'Đến hạn', young: 'Đang nhớ', mature: 'Đã thuộc' };
const STATE_COLOR = { new: '#9b988f', learn: '#d98a4a', due: '#b23a32', young: '#5fa58c', mature: '#2f5d50' };

/* ---------- Hàng đợi ---------- */
function seededShuffle(arr, seed) {
  const a = arr.slice(); let x = seed || 1;
  for (let i = a.length - 1; i > 0; i--) { x = (x * 1103515245 + 12345) & 0x7fffffff; const j = x % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function queues() {
  const d = daily(), t = today();
  const inCh = q => S.settings.chapters.includes(q.chapter);
  const relearnIds = new Set(d.relearn.map(r => r.id));
  const due = Q.filter(q => inCh(q) && S.cards[q.id] && S.cards[q.id].due <= t && !relearnIds.has(q.id))
               .sort((a, b) => S.cards[a.id].due - S.cards[b.id].due);
  let news = Q.filter(q => inCh(q) && !S.cards[q.id]);
  if (S.settings.shuffle) news = seededShuffle(news, t);
  const room = Math.max(0, S.settings.newPerDay + d.extraNew - d.newDone);
  const relearn = d.relearn.filter(r => byId[r.id] && inCh(byId[r.id]));
  return { due, news: news.slice(0, room), newsLeftTotal: news.length, relearn };
}
function pickNext() {
  const d = daily(); const { due, news, relearn } = queues();
  const ready = relearn.filter(r => r.after <= d.count).sort((a, b) => a.after - b.after);
  if (ready.length) return { q: byId[ready[0].id], kind: 'relearn' };
  if (due.length) return { q: due[0], kind: 'review' };
  if (news.length) return { q: news[0], kind: 'new' };
  if (relearn.length) return { q: byId[relearn.slice().sort((a, b) => a.after - b.after)[0].id], kind: 'relearn' };
  return null;
}

/* ---------- Màn hình học ---------- */
let cur = null; // { q, kind, sel:Set, revealed, correct }

function renderChips() {
  const { due, news, relearn } = queues();
  $('#chips').innerHTML =
    `<span class="chip new">Mới <b>${news.length}</b></span>` +
    `<span class="chip relearn">Học lại <b>${relearn.length}</b></span>` +
    `<span class="chip due">Đến hạn <b>${due.length}</b></span>` +
    `<span class="chip">Hôm nay đã làm <b>${S.log[today()] || 0}</b></span>`;
}

function renderStudy() {
  renderChips();
  if (!cur) {
    const n = pickNext();
    cur = n ? { ...n, sel: new Set(), revealed: false } : null;
  }
  const el = $('#card');
  if (!cur) return renderDone(el);
  const { q, kind } = cur;
  const multi = q.ans.length > 1;
  const kindTag = { new: '<span class="tag new">Câu mới</span>', review: '<span class="tag review">Ôn tập</span>', relearn: '<span class="tag relearn">Học lại</span>' }[kind];
  const c = S.cards[q.id];
  let html = `<div class="card"><div class="meta">${kindTag}<span class="tag">Chương ${q.chapter} · Câu ${q.num}</span>` +
    (multi ? `<span class="tag multi">Chọn ${q.ans.length} đáp án</span>` : '') +
    (c ? `<span class="tag">EF ${c.ef.toFixed(2)} · lần ${c.seen}</span>` : '') + `</div>` +
    `<p class="stem">${q.q}</p><div class="opts">`;
  for (const o of q.opts) {
    let cls = cur.sel.has(o.k) ? 'sel' : '';
    if (cur.revealed) {
      const isAns = q.ans.includes(o.k), picked = cur.sel.has(o.k);
      cls = isAns && picked ? 'right' : isAns ? 'right missed' : picked ? 'wrong' : '';
    }
    html += `<button class="opt ${cls}" data-k="${o.k}" ${cur.revealed ? 'disabled' : ''}><span class="k">${o.k}</span><span>${esc(o.t)}</span></button>`;
  }
  html += `</div>`;
  if (!cur.revealed) {
    html += `<div class="actions"><button class="primary" id="check" ${cur.sel.size ? '' : 'disabled'}>Kiểm tra</button></div>`;
  } else {
    html += `<div class="verdict ${cur.correct ? 'ok' : 'bad'}">${cur.correct ? '✓ Chính xác' : '✗ Chưa đúng — đáp án: ' + q.ans.join(', ')}</div>`;
    if (q.note) html += `<div class="note">${esc(q.note)}</div>`;
    if (q.imgs.length) html += `<div class="imgs">${q.imgs.map(s => `<img src="${s}" alt="Ghi nhớ câu ${q.num}" loading="lazy">`).join('')}</div>`;
    html += `<div class="grade-label">Bạn nhớ câu này ở mức nào?</div><div class="grades">`;
    gradeOptions().forEach((g, i) => {
      html += `<button class="grade ${g.rec ? 'rec' : ''}" data-q="${g.q}"><b>${i + 1}. ${g.label}</b><small>${g.hint}</small></button>`;
    });
    html += `</div>`;
  }
  el.innerHTML = html + `</div>`;
}

function gradeOptions() {
  const id = cur.q.id, c = S.cards[id];
  const reviewedToday = c && c.lastDay === today();
  const preview = q => {
    if (reviewedToday) return q >= 4 ? 'xong hôm nay' : 'hỏi lại';
    const n = sm2(c, q);
    return q < 4 ? `hỏi lại · rồi ${fmtIvl(n.interval)}` : fmtIvl(n.interval);
  };
  if (!cur.correct) return [
    { q: 0, label: 'Không biết', hint: preview(0), rec: true },
    { q: 2, label: 'Suýt đúng', hint: preview(2) },
  ];
  return [
    { q: 2, label: 'Đoán mò', hint: preview(2) },
    { q: 3, label: 'Khó', hint: preview(3) },
    { q: 4, label: 'Tốt', hint: preview(4), rec: true },
    { q: 5, label: 'Dễ', hint: preview(5) },
  ];
}

function renderDone(el) {
  const t = today(), { newsLeftTotal } = queues();
  const tomorrow = Q.filter(q => S.settings.chapters.includes(q.chapter) && S.cards[q.id] && S.cards[q.id].due === t + 1).length;
  const noCh = !S.settings.chapters.length;
  el.innerHTML = `<div class="card done"><h2>${noCh ? 'Chưa chọn chương nào' : 'Xong phần hôm nay 🎉'}</h2>
    <p>${noCh ? 'Vào Cài đặt để chọn chương muốn học.' : `Đã làm ${S.log[t] || 0} lượt hôm nay. Ngày mai có ${tomorrow} câu đến hạn.`}</p>
    ${newsLeftTotal && !noCh ? `<p>Còn ${newsLeftTotal} câu chưa học.</p><button class="primary" id="more">Học thêm 10 câu mới</button>` : ''}</div>`;
}

function check() {
  if (!cur || cur.revealed || !cur.sel.size) return;
  const a = cur.q.ans;
  cur.correct = cur.sel.size === a.length && a.every(k => cur.sel.has(k));
  cur.revealed = true;
  renderStudy();
}

function grade(q) {
  const d = daily(), t = today(), id = cur.q.id;
  const old = S.cards[id];
  if (!old || old.lastDay !== t) {
    // Lần chấm đầu tiên trong ngày: cập nhật lịch SM-2
    const n = sm2(old, q);
    n.seen = (old ? old.seen : 0) + 1;
    n.lastDay = t; n.lastQ = q;
    S.cards[id] = n;
    if (!old) d.newDone++;
    S.log[t] = (S.log[t] || 0) + 1;
  } else {
    S.log[t] = (S.log[t] || 0) + 1;
  }
  d.count++;
  d.relearn = d.relearn.filter(r => r.id !== id);
  if (q < 4) d.relearn.push({ id, after: d.count + 3 }); // SM-2: lặp lại trong ngày các câu < 4
  save();
  cur = null;
  renderStudy();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

$('#card').addEventListener('click', e => {
  const opt = e.target.closest('.opt'), g = e.target.closest('.grade'), img = e.target.closest('.imgs img');
  if (opt && !cur.revealed) toggle(opt.dataset.k);
  else if (e.target.id === 'check') check();
  else if (g) grade(+g.dataset.q);
  else if (e.target.id === 'more') { daily().extraNew += 10; save(); cur = null; renderStudy(); }
  else if (img) { const lb = document.createElement('div'); lb.className = 'lightbox'; lb.innerHTML = `<img src="${img.src}">`; lb.onclick = () => lb.remove(); document.body.append(lb); }
});
function toggle(k) {
  if (!cur.q.opts.some(o => o.k === k)) return;
  if (cur.q.ans.length > 1) cur.sel.has(k) ? cur.sel.delete(k) : cur.sel.add(k);
  else cur.sel = new Set([k]);
  renderStudy();
}
document.addEventListener('keydown', e => {
  if ($('#tab-study').hidden || !cur || e.ctrlKey || e.metaKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  const lb = $('.lightbox'); if (lb) { if (e.key === 'Escape') lb.remove(); return; }
  const k = e.key.toUpperCase();
  if (!cur.revealed) {
    if (/^[A-E]$/.test(k)) toggle(k);
    else if (/^[1-5]$/.test(k)) toggle('ABCDE'[+k - 1]);
    else if (k === 'ENTER' || k === ' ') { e.preventDefault(); check(); }
  } else {
    const opts = gradeOptions();
    if (/^[1-4]$/.test(k) && opts[+k - 1]) grade(opts[+k - 1].q);
    else if (k === 'ENTER' || k === ' ') { e.preventDefault(); grade(opts.find(o => o.rec).q); }
  }
});

/* ---------- Tab tiến độ ---------- */
function renderList() {
  const counts = { new: 0, learn: 0, due: 0, young: 0, mature: 0 };
  Q.forEach(q => counts[stateOf(q.id)]++);
  const learned = Q.length - counts.new;
  const t = today();
  const days = Array.from({ length: 30 }, (_, i) => t - 29 + i);
  const max = Math.max(1, ...days.map(d => S.log[d] || 0));
  const seg = (k, cls) => `<div class="${cls}" style="width:${counts[k] / Q.length * 100}%" title="${STATE_LABEL[k]}: ${counts[k]}"></div>`;
  $('#overview').innerHTML =
    `<div class="stat"><div class="n">${learned}/${Q.length}</div><div class="l">Câu đã học</div></div>` +
    `<div class="stat"><div class="n">${counts.due}</div><div class="l">Đến hạn hôm nay</div></div>` +
    `<div class="stat"><div class="n">${counts.mature}</div><div class="l">Đã thuộc (≥ 21 ngày)</div></div>` +
    `<div class="stat"><div class="n">${Object.values(S.log).reduce((a, b) => a + b, 0)}</div><div class="l">Tổng lượt trả lời</div></div>` +
    `<div class="bar"><div class="track">${seg('mature', 'c-mature')}${seg('young', 'c-young')}${seg('learn', 'c-learn')}${seg('due', 'c-learn')}${seg('new', 'c-new')}</div>
      <div class="legend"><span><i class="c-mature"></i>Đã thuộc ${counts.mature}</span><span><i class="c-young"></i>Đang nhớ ${counts.young}</span>
      <span><i class="c-learn"></i>Đang học / đến hạn ${counts.learn + counts.due}</span><span><i class="c-new"></i>Chưa học ${counts.new}</span></div>
      <div class="chart" title="Số lượt trả lời 30 ngày qua">${days.map(d => { const v = S.log[d] || 0; return `<div class="${v ? '' : 'zero'}" style="height:${v / max * 100}%" title="${dayStr(d)}: ${v} lượt"></div>`; }).join('')}</div>
      <div class="legend"><span>Số lượt trả lời trong 30 ngày qua</span></div></div>`;
  renderRows();
}
function renderRows() {
  const ch = $('#f-chap').value, st = $('#f-state').value, term = $('#f-q').value.trim().toLowerCase();
  const rows = Q.filter(q => (!ch || q.chapter == ch) && (!st || stateOf(q.id) === st) &&
    (!term || (q.q + ' ' + q.opts.map(o => o.t).join(' ')).toLowerCase().includes(term)));
  $('#qlist').innerHTML = rows.map(q => {
    const s = stateOf(q.id), c = S.cards[q.id];
    const ans = q.opts.filter(o => q.ans.includes(o.k)).map(o => `${o.k}. ${esc(o.t)}`).join('<br>');
    return `<details class="qrow"><summary><span class="num">C${q.chapter} · ${q.num}</span><span class="txt">${q.q.replace(/<\/?mark>/g, '')}</span>
      <span class="st" style="background:${STATE_COLOR[s]}">${STATE_LABEL[s]}</span></summary>
      <div class="body"><div class="a">${ans}</div>
      ${c ? `<div class="m">EF ${c.ef.toFixed(2)} · khoảng ${fmtIvl(c.interval)} · lặp ${c.reps} · quên ${c.lapses} lần · ôn tiếp ${dayStr(c.due)}</div>` : ''}</div></details>`;
  }).join('') || '<p class="muted">Không có câu nào khớp.</p>';
}
['#f-chap', '#f-state'].forEach(s => $(s).addEventListener('change', renderRows));
$('#f-q').addEventListener('input', renderRows);

/* ---------- Cài đặt ---------- */
function renderSettings() {
  $('#s-new').value = S.settings.newPerDay;
  $('#s-c1').checked = S.settings.chapters.includes(1);
  $('#s-c2').checked = S.settings.chapters.includes(2);
  $('#s-shuffle').checked = S.settings.shuffle;
}
function updateSettings() {
  S.settings.newPerDay = Math.max(0, Math.min(200, parseInt($('#s-new').value, 10) || 0));
  S.settings.chapters = [1, 2].filter(n => $('#s-c' + n).checked);
  S.settings.shuffle = $('#s-shuffle').checked;
  save(); cur = null;
}
['#s-new', '#s-c1', '#s-c2', '#s-shuffle'].forEach(s => $(s).addEventListener('change', updateSettings));
$('#b-export').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' }));
  a.download = `vnr202-srs-${new Date().toISOString().slice(0, 10)}.json`; a.click();
};
$('#b-import').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!data || typeof data.cards !== 'object') throw 0;
    if (!confirm('Thay tiến trình hiện tại bằng file này?')) return;
    S = normalize(data); save(); cur = null; renderSettings(); alert('Đã nhập tiến trình.');
  } catch { alert('File không hợp lệ.'); }
  e.target.value = '';
};
$('#b-reset').onclick = () => {
  if (!confirm('Xoá toàn bộ tiến trình học? Không thể hoàn tác.')) return;
  S = normalize({ settings: S.settings }); save(); cur = null; alert('Đã xoá tiến trình.');
};

/* ---------- Tabs ---------- */
function show(tab) {
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  ['study', 'list', 'settings'].forEach(t => $('#tab-' + t).hidden = t !== tab);
  if (tab === 'study') { if (cur && !cur.revealed && cur.kind === 'new' && S.cards[cur.q.id]) cur = null; renderStudy(); }
  if (tab === 'list') renderList();
  if (tab === 'settings') renderSettings();
}
document.querySelector('nav').addEventListener('click', e => { const b = e.target.closest('button'); if (b) show(b.dataset.tab); });

// Qua ngày mới khi tab vẫn mở
let lastDay = today();
setInterval(() => { if (today() !== lastDay) { lastDay = today(); if (!cur || !cur.revealed) { cur = null; if (!$('#tab-study').hidden) renderStudy(); } } }, 60000);
window.addEventListener('storage', e => { if (e.key === KEY) { S = load(); if (!cur || !cur.revealed) cur = null; } });

renderStudy();
})();
