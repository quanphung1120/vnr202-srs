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
  s.settings = Object.assign({ newPerDay: 200, chapters: [1, 2], shuffle: false, roundSize: 7 }, s.settings);
  // v2: học rush toàn bộ câu mới trong một ngày (trước đây mặc định 20/ngày)
  if (!s.settings.v) { s.settings.newPerDay = 200; s.settings.v = 2; }
  s.log = s.log || {};
  s.daily = s.daily || {};
  return s;
}
function load() { try { return normalize(JSON.parse(localStorage.getItem(KEY))); } catch { return normalize({}); } }
let S = load();
const save = () => localStorage.setItem(KEY, JSON.stringify(S));
/* daily.pool: { id: số lần cần trả lời đúng nữa } cho các câu đã gặp hôm nay.
   0 = đã thuộc hôm nay; >0 = còn phải hỏi lại trong ngày. */
function daily() {
  const t = today();
  if (S.daily.day !== t || !S.daily.pool) S.daily = { day: t, newDone: 0, extraNew: 0, pool: {}, order: [], round: null, roundNo: 0 };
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

/* ---------- Hàng đợi kiểu Quizlet: học theo vòng ---------- */
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function seededShuffle(arr, seed) {
  const a = arr.slice(); let x = seed || 1;
  for (let i = a.length - 1; i > 0; i--) { x = (x * 1103515245 + 12345) & 0x7fffffff; const j = x % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
// Đề bài: bỏ câu "Chọn ... đáp án đúng" có sẵn, thêm câu ghi rõ số đáp án cần chọn
function stemOf(q, plain) {
  let t = plain ? q.q.replace(/<\/?mark>/g, '') : q.q;
  if (q.ans.length > 1) {
    t = t.replace(/\s*Chọn (\d+|các) đáp án đúng\.?\s*/i, ' ').trim();
    t += plain ? ` (Chọn ${q.ans.length} đáp án)` : ` <span class="pick">(Chọn ${q.ans.length} đáp án)</span>`;
  }
  return t;
}
const inCh = q => S.settings.chapters.includes(q.chapter);
function queues() {
  const d = daily(), t = today();
  const learning = d.order.filter(id => d.pool[id] > 0 && inCh(byId[id]));
  const due = Q.filter(q => inCh(q) && S.cards[q.id] && S.cards[q.id].due <= t && !(q.id in d.pool))
               .sort((a, b) => S.cards[a.id].due - S.cards[b.id].due).map(q => q.id);
  let news = Q.filter(q => inCh(q) && !S.cards[q.id]);
  if (S.settings.shuffle) news = seededShuffle(news, t);
  const room = Math.max(0, S.settings.newPerDay + d.extraNew - d.newDone);
  const mastered = d.order.filter(id => d.pool[id] === 0 && inCh(byId[id]));
  return { learning, due, news: news.slice(0, room).map(q => q.id), newsLeftTotal: news.length, mastered };
}
function startRound() {
  const d = daily(), { learning, due, news } = queues();
  const size = S.settings.roundSize;
  // Ưu tiên câu đang học (đã sai), sau đó câu đến hạn, rồi câu mới
  const ids = [...learning, ...due, ...news].slice(0, size);
  if (!ids.length) { d.round = null; return; }
  // Giữ đúng thứ tự câu hỏi; chỉ xáo khi bật tuỳ chọn "Xáo trộn"
  let order = S.settings.shuffle ? shuffle(ids) : ids.slice();
  const prev = d.round && d.round.ids[d.round.ids.length - 1];
  if (order.length > 1 && order[0] === prev) order.push(order.shift()); // tránh hỏi lại liền ngay câu vừa xong
  d.roundNo += 1;
  d.round = { no: d.roundNo, ids: order, i: 0, res: [], finished: false };
  save();
}

/* ---------- Màn hình học ---------- */
let cur = null; // { q, kind, sel:Set, revealed, correct }

function renderProgress() {
  const { learning, due, news, mastered } = queues();
  const notYet = due.length + news.length;
  const total = notYet + learning.length + mastered.length || 1;
  const pct = n => (n / total * 100) + '%';
  $('#chips').innerHTML =
    `<div class="prog"><div class="track">
       <div class="c-mature" style="width:${pct(mastered.length)}"></div>
       <div class="c-learn" style="width:${pct(learning.length)}"></div>
     </div>
     <div class="legend">
       <span><i class="c-new"></i>Chưa học <b>${notYet}</b></span>
       <span><i class="c-learn"></i>Đang học <b>${learning.length}</b></span>
       <span><i class="c-mature"></i>Đã thuộc <b>${mastered.length}</b></span>
       ${daily().round && !daily().round.finished ? `<span class="rnd">Vòng ${daily().round.no} · câu ${Math.min(daily().round.i + 1, daily().round.ids.length)}/${daily().round.ids.length}</span>` : ''}
     </div></div>`;
}

function renderStudy() {
  const d = daily();
  if (!d.round || (d.round.finished && d.round.ack)) startRound();
  renderProgress();
  const el = $('#card');
  if (!d.round) { cur = null; return renderDone(el); }
  if (d.round.finished) { cur = null; return renderSummary(el); }
  const id = d.round.ids[d.round.i];
  if (!cur || cur.q.id !== id) {
    const kind = !S.cards[id] ? 'new' : (id in d.pool) ? 'relearn' : 'review';
    cur = { q: byId[id], kind, sel: new Set(), revealed: false };
  }
  const { q, kind } = cur;
  const multi = q.ans.length > 1;
  const need = d.pool[q.id];
  const kindTag = { new: '<span class="tag new">Câu mới</span>', review: '<span class="tag review">Ôn tập</span>',
    relearn: `<span class="tag relearn">Hỏi lại · cần đúng ${need} lần nữa</span>` }[kind];
  const c = S.cards[q.id];
  let html = `<div class="card"><div class="meta">${kindTag}<span class="tag">Chương ${q.chapter} · Câu ${q.num}</span>` +
    (multi ? `<span class="tag multi">Chọn ${q.ans.length} đáp án</span>` : '') +
    (c ? `<span class="tag">EF ${c.ef.toFixed(2)}</span>` : '') + `</div>` +
    `<p class="stem">${stemOf(q)}</p><div class="opts${multi ? ' multi' : ''}">`;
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
    html += `<div class="verdict ${cur.correct ? 'ok' : 'bad'}">${cur.correct ? '✓ Chính xác' : '✗ Chưa đúng — đáp án: ' + q.ans.join(', ') + '. Câu này sẽ được hỏi lại ở vòng sau.'}</div>`;
    if (q.note) html += `<div class="note">${esc(q.note)}</div>`;
    if (q.imgs.length) html += `<div class="imgs">${q.imgs.map(s => `<img src="${s}" alt="Ghi nhớ câu ${q.num}" loading="lazy">`).join('')}</div>`;
    const opts = gradeOptions();
    if (opts.length === 1) {
      html += `<div class="actions"><button class="primary grade-go" data-q="${opts[0].q}">Tiếp tục</button></div>`;
    } else {
      html += `<div class="grade-label">Bạn nhớ câu này ở mức nào?</div><div class="grades">`;
      opts.forEach((g, i) => {
        html += `<button class="grade ${g.rec ? 'rec' : ''}" data-q="${g.q}"><b>${i + 1}. ${g.label}</b><small>${g.hint}</small></button>`;
      });
      html += `</div>`;
    }
  }
  el.innerHTML = html + `</div>`;
}

function gradeOptions() {
  const id = cur.q.id, c = S.cards[id];
  // Đã chấm SM-2 hôm nay → lần hỏi lại chỉ cần "Tiếp tục"
  if (c && c.lastDay === today()) return [{ q: cur.correct ? 4 : 0, label: 'Tiếp tục', rec: true }];
  const preview = q => fmtIvl(sm2(c, q).interval) + (q < 4 ? ' · hỏi lại hôm nay' : '');
  if (!cur.correct) return [
    { q: 0, label: 'Không biết', hint: preview(0), rec: true },
    { q: 2, label: 'Suýt đúng', hint: preview(2) },
  ];
  return [
    { q: 3, label: 'Đoán mò / Khó', hint: preview(3) },
    { q: 4, label: 'Tốt', hint: preview(4), rec: true },
    { q: 5, label: 'Dễ', hint: preview(5) },
  ];
}

function renderSummary(el) {
  const r = daily().round;
  const ok = r.res.filter(x => x.ok).length;
  const wrong = r.res.filter(x => !x.ok);
  const { learning, due, news } = queues();
  const more = learning.length + due.length + news.length;
  el.innerHTML = `<div class="card summary"><h2>Xong vòng ${r.no}</h2>
    <p class="score"><b>${ok}/${r.res.length}</b> câu đúng</p>
    ${wrong.length ? `<div class="miss"><div class="grade-label">Các câu sai — sẽ hỏi lại ở vòng sau:</div>${[...new Set(wrong.map(x => x.id))].map(id => {
      const q = byId[id];
      return `<div class="missrow"><div class="mq">${stemOf(q, true)}</div><div class="a">${q.opts.filter(o => q.ans.includes(o.k)).map(o => `${o.k}. ${esc(o.t)}`).join('<br>')}</div></div>`;
    }).join('')}</div>` : '<p class="muted">Không sai câu nào 👏</p>'}
    <div class="actions">${more ? `<button class="primary" id="next-round">Tiếp tục vòng ${r.no + 1}</button>` : `<button class="primary" id="next-round">Hoàn thành</button>`}</div></div>`;
}

function renderDone(el) {
  const t = today(), { newsLeftTotal } = queues();
  const tomorrow = Q.filter(q => inCh(q) && S.cards[q.id] && S.cards[q.id].due === t + 1).length;
  const noCh = !S.settings.chapters.length;
  el.innerHTML = `<div class="card done"><h2>${noCh ? 'Chưa chọn chương nào' : 'Xong phần hôm nay 🎉'}</h2>
    <p>${noCh ? 'Vào Cài đặt để chọn chương muốn học.' : `Đã làm ${S.log[t] || 0} lượt hôm nay. Ngày mai có ${tomorrow} câu đến hạn ôn.`}</p>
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
    // Số lần cần đúng thêm trong ngày (giống Quizlet: sai thì phải đúng 2 lần mới thuộc)
    d.pool[id] = !cur.correct ? 2 : q >= 4 ? 0 : 1;
    if (!d.order.includes(id)) d.order.push(id);
  } else {
    if (!(id in d.pool)) d.order.push(id);
    d.pool[id] = cur.correct ? Math.max(0, (d.pool[id] || 1) - 1) : 2;
  }
  S.log[t] = (S.log[t] || 0) + 1;
  const r = d.round;
  r.res.push({ id, ok: cur.correct });
  r.i += 1;
  if (r.i >= r.ids.length) r.finished = true;
  save();
  cur = null;
  renderStudy();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

$('#card').addEventListener('click', e => {
  const opt = e.target.closest('.opt'), g = e.target.closest('.grade, .grade-go'), img = e.target.closest('.imgs img');
  if (opt && cur && !cur.revealed) toggle(opt.dataset.k);
  else if (e.target.id === 'check') check();
  else if (g) grade(+g.dataset.q);
  else if (e.target.id === 'next-round') nextRound();
  else if (e.target.id === 'more') { daily().extraNew += 10; save(); renderStudy(); }
  else if (img) { const lb = document.createElement('div'); lb.className = 'lightbox'; lb.innerHTML = `<img src="${img.src}">`; lb.onclick = () => lb.remove(); document.body.append(lb); }
});
function nextRound() { const d = daily(); if (d.round) d.round.ack = true; save(); renderStudy(); window.scrollTo({ top: 0 }); }
function toggle(k) {
  if (!cur.q.opts.some(o => o.k === k)) return;
  if (cur.q.ans.length > 1) cur.sel.has(k) ? cur.sel.delete(k) : cur.sel.add(k);
  else cur.sel = new Set([k]);
  renderStudy();
}
document.addEventListener('keydown', e => {
  if ($('#tab-study').hidden || e.ctrlKey || e.metaKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  const lb = $('.lightbox'); if (lb) { if (e.key === 'Escape') lb.remove(); return; }
  const k = e.key.toUpperCase();
  const r = daily().round;
  if (r && r.finished) { if (k === 'ENTER' || k === ' ') { e.preventDefault(); nextRound(); } return; }
  if (!cur) return;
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
    return `<details class="qrow"><summary><span class="num">C${q.chapter} · ${q.num}</span><span class="txt">${stemOf(q, true)}</span>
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
  $('#s-round').value = S.settings.roundSize;
}
function updateSettings() {
  S.settings.newPerDay = Math.max(0, Math.min(200, parseInt($('#s-new').value, 10) || 0));
  S.settings.chapters = [1, 2].filter(n => $('#s-c' + n).checked);
  S.settings.shuffle = $('#s-shuffle').checked;
  S.settings.roundSize = Math.max(3, Math.min(30, parseInt($('#s-round').value, 10) || 7));
  const d = daily(); if (d.round && d.round.i === 0) d.round = null; // vòng chưa bắt đầu thì tạo lại theo cài đặt mới
  save(); cur = null;
}
['#s-new', '#s-round', '#s-c1', '#s-c2', '#s-shuffle'].forEach(s => $(s).addEventListener('change', updateSettings));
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
  if (tab === 'study') renderStudy();
  if (tab === 'list') renderList();
  if (tab === 'settings') renderSettings();
}
document.querySelector('nav').addEventListener('click', e => { const b = e.target.closest('button'); if (b) show(b.dataset.tab); });

// Qua ngày mới khi tab vẫn mở
let lastDay = today();
setInterval(() => { if (today() !== lastDay) { lastDay = today(); if (!cur || !cur.revealed) { cur = null; if (!$('#tab-study').hidden) renderStudy(); } } }, 60000);
window.addEventListener('storage', e => { if (e.key === KEY) { S = load(); if (!cur || !cur.revealed) { cur = null; if (!$('#tab-study').hidden) renderStudy(); } } });

// Vòng chưa trả lời câu nào thì tạo lại khi mở trang (theo cài đặt hiện tại)
{ const d = daily(); if (d.round && d.round.i === 0 && !d.round.finished) { d.round = null; d.roundNo = Math.max(0, d.roundNo - 1); save(); } }
renderStudy();
})();
