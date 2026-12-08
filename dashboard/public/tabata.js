// Tabata interval timer for the dashboard. The card opens a sheet (like the
// music block) with the settings, presets and the running timer. Settings and
// presets are kept in this panel's localStorage. While a session runs the
// dashboard's screensaver and "back to start" are held off and the screen is
// kept awake where the browser allows it (Wake Lock API, else a tiny playing
// video, which makes Chromium hold its own screen lock).
(function () {
  'use strict';

  var STORE = 'spTabata';

  var FIELDS = [
    { key: 'countdown', kind: 'time', step: 1, min: 0, color: '138, 138, 138', sv: 'Nedräkning', en: 'Initial countdown' },
    { key: 'warmup', kind: 'time', step: 5, min: 0, color: '239, 68, 68', sv: 'Uppvärmning', en: 'Warmup' },
    { key: 'work', kind: 'time', step: 5, min: 5, color: '249, 115, 22', sv: 'Arbete', en: 'Exercise' },
    { key: 'rest', kind: 'time', step: 5, min: 0, color: '132, 204, 22', sv: 'Vila', en: 'Rest' },
    { key: 'sets', kind: 'count', step: 1, min: 1, color: '249, 115, 22', sv: 'Antal set', en: 'Number of sets' },
    { key: 'recovery', kind: 'time', step: 5, min: 0, color: '59, 130, 246', sv: 'Återhämtning', en: 'Recovery' },
    { key: 'cycles', kind: 'count', step: 1, min: 1, color: '249, 115, 22', sv: 'Antal cykler', en: 'Number of cycles' },
    { key: 'cooldown', kind: 'time', step: 5, min: 0, color: '34, 211, 238', sv: 'Nedvarvning', en: 'Cooldown' }
  ];
  var DEFAULTS = { countdown: 7, warmup: 0, work: 30, rest: 20, sets: 4, recovery: 0, cycles: 1, cooldown: 0 };
  var MAX_TIME = 3600;
  var MAX_COUNT = 99;

  var TEXT = {
    sv: {
      title: 'Tabata', start: 'Starta', pause: 'Paus', resume: 'Fortsätt', skip: 'Hoppa över', stop: 'Stopp',
      total: 'Total tid', left: 'Kvar', next: 'Nästa', set: 'Set', cycle: 'Cykel', done: 'Klart!', trained: 'tränat',
      again: 'Kör igen', back: 'Tillbaka', presets: 'Förinställningar', save: 'Spara', presetName: 'Namn på förinställning',
      noPresets: 'Inga sparade än.', paused: 'Pausad', close: 'Stäng', running: 'Pågår', finish: 'Slut',
      awake: { wakelock: 'Skärmen hålls vaken', video: 'Skärmen hålls vaken (video)', none: 'Kan inte hålla skärmen vaken' }
    },
    en: {
      title: 'Tabata', start: 'Start', pause: 'Pause', resume: 'Resume', skip: 'Skip', stop: 'Stop',
      total: 'Total time', left: 'Left', next: 'Next', set: 'Set', cycle: 'Cycle', done: 'Done!', trained: 'trained',
      again: 'Run again', back: 'Back', presets: 'Presets', save: 'Save', presetName: 'Preset name',
      noPresets: 'None saved yet.', paused: 'Paused', close: 'Close', running: 'Running', finish: 'End',
      awake: { wakelock: 'Keeping the screen awake', video: 'Keeping the screen awake (video)', none: 'Cannot keep the screen awake' }
    }
  };

  function language(dashboard) {
    if (dashboard && (dashboard.language === 'sv' || dashboard.language === 'en')) return dashboard.language;
    return /^(sv|nb|no|da)/i.test(navigator.language || '') ? 'sv' : 'en';
  }

  function h(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function symbol(name, className) { return h('span', 'material-symbols-outlined' + (className ? ' ' + className : ''), name); }
  function iconButton(className, icon, label) {
    var b = h('button', className);
    b.type = 'button';
    b.appendChild(symbol(icon));
    if (label) b.appendChild(h('span', null, label));
    return b;
  }

  function fmt(seconds) {
    seconds = Math.max(0, Math.round(seconds));
    var m = Math.floor(seconds / 60), s = seconds % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }
  function fmtSetting(field, value) {
    if (field.kind === 'count') return String(value);
    return value < 60 ? value + ' s' : fmt(value);
  }

  // ---- storage ----

  function load() {
    try {
      var saved = JSON.parse(localStorage.getItem(STORE) || '{}');
      return { settings: clean(saved.settings || DEFAULTS), presets: Array.isArray(saved.presets) ? saved.presets : [] };
    } catch (e) {
      return { settings: clean(DEFAULTS), presets: [] };
    }
  }
  function save(data) {
    try { localStorage.setItem(STORE, JSON.stringify(data)); } catch (e) { /* not remembered on this panel */ }
  }
  function clean(settings) {
    var out = {};
    FIELDS.forEach(function (f) {
      var v = parseInt(settings[f.key], 10);
      if (isNaN(v)) v = DEFAULTS[f.key];
      out[f.key] = Math.min(f.kind === 'count' ? MAX_COUNT : MAX_TIME, Math.max(f.min, v));
    });
    return out;
  }

  // ---- the sequence of phases ----

  function buildPhases(s) {
    var list = [];
    var add = function (key, seconds, extra) {
      if (seconds > 0) list.push(Object.assign({ key: key, seconds: seconds }, extra || {}));
    };
    add('countdown', s.countdown);
    add('warmup', s.warmup);
    for (var c = 1; c <= s.cycles; c++) {
      for (var i = 1; i <= s.sets; i++) {
        add('work', s.work, { set: i, cycle: c });
        // No rest after the last set of a cycle: recovery or the end follows.
        if (i < s.sets) add('rest', s.rest, { set: i, cycle: c });
      }
      if (c < s.cycles) add('recovery', s.recovery, { cycle: c });
    }
    add('cooldown', s.cooldown);
    return list;
  }
  function totalSeconds(s) {
    return buildPhases(s).reduce(function (sum, p) { return sum + p.seconds; }, 0);
  }
  function fieldOf(key) { return FIELDS.find(function (f) { return f.key === key; }); }

  // ---- sound: Web Audio, else an <audio> element with a generated WAV ----

  var audioCtx = null;
  var wavCache = {};

  function unlockAudio() {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  }

  function wavUrl(freq, seconds) {
    var key = freq + ':' + seconds;
    if (wavCache[key]) return wavCache[key];
    var rate = 22050, n = Math.floor(rate * seconds);
    var buffer = new ArrayBuffer(44 + n * 2), v = new DataView(buffer);
    var str = function (o, s) { for (var i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, n * 2, true);
    for (var i = 0; i < n; i++) {
      var env = Math.min(1, i / 200, (n - i) / 1500);
      v.setInt16(44 + i * 2, Math.sin(2 * Math.PI * freq * i / rate) * 0.8 * env * 32767, true);
    }
    wavCache[key] = URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
    return wavCache[key];
  }

  function tone(freq, seconds, delay) {
    delay = delay || 0;
    if (audioCtx) {
      var t = audioCtx.currentTime + delay;
      var osc = audioCtx.createOscillator();
      var gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.9, t + 0.02);
      gain.gain.setValueAtTime(0.9, t + Math.max(0.03, seconds - 0.08));
      gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(t); osc.stop(t + seconds + 0.02);
      return;
    }
    setTimeout(function () {
      var audio = new Audio(wavUrl(freq, seconds));
      var played = audio.play();
      if (played && played.catch) played.catch(function () { /* no sound on this panel */ });
    }, delay * 1000);
  }

  var SOUND = {
    tick: function () { tone(660, 0.15); },
    work: function () { tone(1000, 0.7); },
    rest: function () { tone(520, 0.7); },
    other: function () { tone(800, 0.5); },
    finish: function () { tone(1000, 0.25); tone(1000, 0.25, 0.35); tone(1300, 0.6, 0.7); }
  };

  // ---- keep the screen awake ----

  var awake = { sentinel: null, video: null, timer: null, method: null };

  function keepAwake(on, host) {
    if (window.__spKeepAwake) window.__spKeepAwake(on);
    if (!on) {
      if (awake.sentinel) { awake.sentinel.release().catch(function () {}); awake.sentinel = null; }
      if (awake.video) { awake.video.pause(); awake.video.remove(); awake.video = null; }
      clearInterval(awake.timer);
      awake.method = null;
      return Promise.resolve(null);
    }
    if (navigator.wakeLock && window.isSecureContext) {
      return navigator.wakeLock.request('screen').then(function (sentinel) {
        awake.sentinel = sentinel;
        awake.method = 'wakelock';
        return 'wakelock';
      }).catch(function () { return videoLock(host); });
    }
    return videoLock(host);
  }

  // A 2 px canvas stream played in a visible <video>: Chromium (also Android
  // WebView) keeps the screen on while a video plays. Must start from a tap.
  function videoLock(host) {
    try {
      var canvas = document.createElement('canvas');
      canvas.width = 2; canvas.height = 2;
      if (!canvas.captureStream) return Promise.resolve('none');
      var g = canvas.getContext('2d');
      var flip = false;
      var draw = function () { flip = !flip; g.fillStyle = flip ? '#000' : '#010101'; g.fillRect(0, 0, 2, 2); };
      draw();
      var video = document.createElement('video');
      video.className = 'tabata-wake-video';
      video.setAttribute('playsinline', '');
      video.playsInline = true;
      video.muted = true;
      video.srcObject = canvas.captureStream(2);
      host.appendChild(video);
      awake.video = video;
      awake.timer = setInterval(draw, 500);
      return Promise.resolve(video.play()).then(function () {
        awake.method = 'video';
        return 'video';
      }).catch(function () { return 'none'; });
    } catch (e) {
      return Promise.resolve('none');
    }
  }

  // ---- the block ----

  function block(blockConfig, ctx) {
    var lang = language(ctx.dashboard);
    var T = TEXT[lang];
    var data = load();

    var card = h('div', 'card lighting-card tabata-summary');
    card.setAttribute('role', 'button');
    card.tabIndex = 0;
    card.appendChild(symbol('timer', 'lighting-icon'));
    var text = h('div', 'lighting-text');
    text.appendChild(h('div', 'lighting-title', blockConfig.title || T.title));
    var line = h('div', 'lighting-count', '');
    text.appendChild(line);
    card.appendChild(text);
    card.appendChild(symbol('chevron_right', 'lighting-chevron'));

    function summary() {
      var s = data.settings;
      return s.sets + ' × ' + s.work + '/' + s.rest + ' s' + (s.cycles > 1 ? ' × ' + s.cycles : '') + ' · ' + fmt(totalSeconds(s));
    }
    line.textContent = summary();

    // Session state
    var run = null; // { phases, startedAt, pausedAt, pausedTotal, lastKey, timer, awakeText }
    var view = null; // set when the sheet is built
    var kept = null;

    function elapsed() {
      if (!run) return 0;
      var now = run.pausedAt || Date.now();
      return (now - run.startedAt - run.pausedTotal) / 1000;
    }
    function position() {
      var t = elapsed(), acc = 0;
      for (var i = 0; i < run.phases.length; i++) {
        var p = run.phases[i];
        if (t < acc + p.seconds) return { index: i, phase: p, remaining: acc + p.seconds - t, start: acc };
        acc += p.seconds;
      }
      return null;
    }

    function start() {
      unlockAudio();
      var phases = buildPhases(data.settings);
      if (!phases.length) return;
      run = { phases: phases, total: totalSeconds(data.settings), startedAt: Date.now(), pausedAt: 0, pausedTotal: 0, lastKey: null, lastIndex: -1 };
      run.timer = setInterval(tick, 100);
      card.classList.add('any-on');
      keepAwake(true, view.sheet).then(function (method) {
        if (run) { run.awake = method; view.awake.textContent = T.awake[method] || T.awake.none; }
      });
      view.pauseShown = false;
      view.pauseBtn.replaceChildren(symbol('pause'), h('span', null, T.pause));
      showRunning();
      tick();
    }
    function stop() {
      if (!run) return;
      clearInterval(run.timer);
      run = null;
      keepAwake(false);
      card.classList.remove('any-on');
      line.textContent = summary();
    }
    function togglePause() {
      if (!run) return;
      unlockAudio();
      if (run.pausedAt) { run.pausedTotal += Date.now() - run.pausedAt; run.pausedAt = 0; }
      else run.pausedAt = Date.now();
      tick();
    }
    function skip() {
      if (!run) return;
      var pos = position();
      if (!pos) return;
      // Move the clock so the next phase starts now.
      var jump = pos.remaining * 1000;
      run.startedAt -= jump;
      tick();
    }

    function tick() {
      if (!run) return;
      var pos = position();
      if (!pos) { finish(); return; }
      var secs = Math.ceil(pos.remaining - 1e-6);
      var key = pos.index + ':' + secs;
      if (key !== run.lastKey && !run.pausedAt) {
        if (pos.index !== run.lastIndex && run.lastIndex >= 0) {
          var k = pos.phase.key;
          (k === 'work' ? SOUND.work : (k === 'rest' || k === 'recovery') ? SOUND.rest : SOUND.other)();
        } else if (secs <= 3 && secs >= 1 && run.lastKey !== null) {
          SOUND.tick();
        }
        run.lastKey = key;
        run.lastIndex = pos.index;
      }
      paintRunning(pos, secs);
    }

    function finish() {
      var total = run.total;
      SOUND.finish();
      stop();
      showDone(total);
    }

    // ---- sheet ----

    function openSheet() {
      if (kept) { kept.open(); return; }
      var backdrop = h('div', 'sheet-backdrop sp-kept-sheet');
      var sheet = h('div', 'sheet tabata-sheet');
      sheet.setAttribute('role', 'dialog');
      sheet.setAttribute('aria-modal', 'true');
      sheet.appendChild(h('div', 'sheet-handle'));
      var head = h('div', 'sheet-head');
      head.appendChild(symbol('timer', 'sheet-icon'));
      head.appendChild(h('h2', null, blockConfig.title || T.title));
      var closeBtn = iconButton('sheet-close', 'close');
      closeBtn.setAttribute('aria-label', T.close);
      head.appendChild(closeBtn);
      sheet.appendChild(head);
      var setup = h('div', 'tabata-setup');
      var running = h('div', 'tabata-run');
      var done = h('div', 'tabata-done');
      sheet.appendChild(setup);
      sheet.appendChild(running);
      sheet.appendChild(done);
      backdrop.appendChild(sheet);

      function close() {
        backdrop.classList.remove('open');
        setTimeout(function () { if (!backdrop.classList.contains('open')) backdrop.style.display = 'none'; }, 220);
        document.removeEventListener('keydown', onKey);
      }
      function open() {
        backdrop.style.display = '';
        sheet.style.transform = '';
        document.addEventListener('keydown', onKey);
        requestAnimationFrame(function () { requestAnimationFrame(function () { backdrop.classList.add('open'); }); });
      }
      function onKey(e) {
        if (e.key === 'Escape') close();
        if (e.key === ' ' && run) { e.preventDefault(); togglePause(); }
      }
      closeBtn.addEventListener('click', close);
      backdrop.addEventListener('click', function (e) { if (e.target === backdrop) close(); });
      // Swiping down closes the sheet only when no session runs; a stray swipe
      // mid-workout should not hide the timer.
      if (window.SpaceySheet) window.SpaceySheet.swipeToClose(sheet, function () { if (!run) close(); else sheet.style.transform = ''; });
      kept = { open: open };

      view = { sheet: sheet, setup: setup, running: running, done: done };
      buildSetup();
      buildRunning();
      showSetup();
      document.body.appendChild(backdrop);
      open();
    }

    function showOnly(which) {
      view.setup.hidden = which !== 'setup';
      view.running.hidden = which !== 'running';
      view.done.hidden = which !== 'done';
      view.sheet.classList.toggle('is-running', which === 'running');
      if (which !== 'running') view.sheet.style.removeProperty('--phase-rgb');
    }
    function showSetup() { paintSetup(); showOnly('setup'); }
    function showRunning() { showOnly('running'); }
    function showDone(total) {
      view.done.replaceChildren();
      view.done.appendChild(symbol('emoji_events', 'tabata-done-icon'));
      view.done.appendChild(h('div', 'tabata-done-title', T.done));
      view.done.appendChild(h('div', 'tabata-done-sub', fmt(total) + ' ' + T.trained));
      var row = h('div', 'tabata-controls');
      var again = iconButton('tabata-ctl primary', 'replay', T.again);
      again.addEventListener('click', start);
      var back = iconButton('tabata-ctl', 'tune', T.back);
      back.addEventListener('click', showSetup);
      row.appendChild(again); row.appendChild(back);
      view.done.appendChild(row);
      showOnly('done');
    }

    // ---- setup view ----

    var valueEls = {};
    var totalEl = null;
    var presetList = null;

    function buildSetup() {
      var grid = h('div', 'tabata-fields');
      FIELDS.forEach(function (f) {
        var row = h('div', 'tabata-field');
        row.style.setProperty('--field-rgb', f.color);
        row.appendChild(symbol(f.kind === 'count' ? 'tag' : 'schedule', 'tabata-field-icon'));
        row.appendChild(h('div', 'tabata-field-label', f[lang]));
        var minus = iconButton('tabata-step', 'remove');
        var value = h('div', 'tabata-field-value');
        var plus = iconButton('tabata-step', 'add');
        valueEls[f.key] = value;
        holdRepeat(minus, function () { change(f, -1); });
        holdRepeat(plus, function () { change(f, 1); });
        row.appendChild(minus); row.appendChild(value); row.appendChild(plus);
        grid.appendChild(row);
      });
      view.setup.appendChild(grid);

      var foot = h('div', 'tabata-foot');
      totalEl = h('div', 'tabata-total');
      foot.appendChild(totalEl);
      var startBtn = iconButton('tabata-start', 'play_arrow', T.start);
      startBtn.addEventListener('click', start);
      foot.appendChild(startBtn);
      view.setup.appendChild(foot);

      var presets = h('div', 'tabata-presets');
      presets.appendChild(h('div', 'tabata-presets-label', T.presets));
      presetList = h('div', 'tabata-preset-list');
      presets.appendChild(presetList);
      var saveRow = h('div', 'tabata-preset-save');
      var name = h('input');
      name.placeholder = T.presetName;
      name.maxLength = 30;
      var saveBtn = iconButton('tabata-ctl small', 'bookmark_add', T.save);
      saveBtn.addEventListener('click', function () {
        var label = name.value.trim();
        if (!label) { name.focus(); return; }
        data.presets = data.presets.filter(function (p) { return p.name !== label; });
        data.presets.push({ name: label, settings: clean(data.settings) });
        save(data);
        name.value = '';
        paintPresets();
      });
      saveRow.appendChild(name); saveRow.appendChild(saveBtn);
      presets.appendChild(saveRow);
      view.setup.appendChild(presets);
    }

    // Tap = one step; hold = repeat, faster after a while.
    function holdRepeat(button, fn) {
      var timer = null, count = 0;
      function stopRepeat() { clearTimeout(timer); timer = null; }
      function repeat() { fn(); count++; timer = setTimeout(repeat, count > 10 ? 50 : 120); }
      button.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        count = 0; fn();
        timer = setTimeout(repeat, 450);
      });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (n) { button.addEventListener(n, stopRepeat); });
      button.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
    }

    function change(f, dir) {
      var v = data.settings[f.key];
      var step = f.kind === 'time' && v >= 60 && f.step > 1 ? 15 : f.step;
      if (dir < 0 && f.kind === 'time' && v > 60 && v - step < 60) v = 60 + step;
      v = v + dir * step;
      var max = f.kind === 'count' ? MAX_COUNT : MAX_TIME;
      data.settings[f.key] = Math.min(max, Math.max(f.min, v));
      save(data);
      paintSetup();
    }

    function paintSetup() {
      FIELDS.forEach(function (f) { valueEls[f.key].textContent = fmtSetting(f, data.settings[f.key]); });
      totalEl.textContent = T.total + ' ' + fmt(totalSeconds(data.settings));
      line.textContent = run ? line.textContent : summary();
      paintPresets();
    }

    function paintPresets() {
      presetList.replaceChildren();
      if (!data.presets.length) { presetList.appendChild(h('span', 'hint', T.noPresets)); return; }
      data.presets.forEach(function (p, i) {
        var chip = h('div', 'tabata-chip');
        var loadBtn = h('button', 'tabata-chip-load');
        loadBtn.type = 'button';
        loadBtn.appendChild(h('strong', null, p.name));
        var s = clean(p.settings);
        loadBtn.appendChild(h('span', null, s.sets + ' × ' + s.work + '/' + s.rest + ' s · ' + fmt(totalSeconds(s))));
        loadBtn.addEventListener('click', function () { data.settings = clean(p.settings); save(data); paintSetup(); });
        var del = iconButton('tabata-chip-del', 'close');
        del.setAttribute('aria-label', 'Delete ' + p.name);
        del.addEventListener('click', function () { data.presets.splice(i, 1); save(data); paintPresets(); });
        chip.appendChild(loadBtn); chip.appendChild(del);
        presetList.appendChild(chip);
      });
    }

    // ---- running view ----

    function buildRunning() {
      var r = view.running;
      view.phase = h('div', 'tabata-phase');
      view.where = h('div', 'tabata-where');
      view.time = h('div', 'tabata-time');
      var bar = h('div', 'tabata-bar');
      view.barFill = h('div', 'tabata-bar-fill');
      bar.appendChild(view.barFill);
      view.info = h('div', 'tabata-info');
      var controls = h('div', 'tabata-controls');
      view.pauseBtn = iconButton('tabata-ctl primary', 'pause', T.pause);
      view.pauseBtn.addEventListener('click', togglePause);
      var skipBtn = iconButton('tabata-ctl', 'skip_next', T.skip);
      skipBtn.addEventListener('click', skip);
      var stopBtn = iconButton('tabata-ctl danger', 'stop', T.stop);
      stopBtn.addEventListener('click', function () { stop(); showSetup(); });
      controls.appendChild(view.pauseBtn); controls.appendChild(skipBtn); controls.appendChild(stopBtn);
      view.awake = h('div', 'tabata-awake hint', '');
      [view.phase, view.where, view.time, bar, view.info, controls, view.awake].forEach(function (n) { r.appendChild(n); });
    }

    function phaseName(p) { return fieldOf(p.key)[lang]; }

    function paintRunning(pos, secs) {
      var p = pos.phase;
      var f = fieldOf(p.key);
      view.sheet.style.setProperty('--phase-rgb', f.color);
      view.phase.textContent = run.pausedAt ? T.paused : phaseName(p);
      var where = [];
      if (p.set) where.push(T.set + ' ' + p.set + ' / ' + data.settings.sets);
      if (p.cycle && data.settings.cycles > 1) where.push(T.cycle + ' ' + p.cycle + ' / ' + data.settings.cycles);
      view.where.textContent = where.join(' · ');
      view.time.textContent = secs >= 60 ? fmt(secs) : String(secs);
      view.barFill.style.width = (100 * (1 - pos.remaining / p.seconds)).toFixed(1) + '%';
      var next = run.phases[pos.index + 1];
      view.info.textContent = T.left + ' ' + fmt(run.total - elapsed()) + ' · ' + T.next + ': ' +
        (next ? phaseName(next) + ' ' + fmtSetting(fieldOf(next.key), next.seconds) : T.finish);
      view.sheet.classList.toggle('is-paused', !!run.pausedAt);
      var paused = !!run.pausedAt;
      if (view.pauseShown !== paused) {
        view.pauseShown = paused;
        view.pauseBtn.replaceChildren(symbol(paused ? 'play_arrow' : 'pause'), h('span', null, paused ? T.resume : T.pause));
      }
      line.textContent = (run.pausedAt ? T.paused : phaseName(p)) + ' ' + fmt(secs) + (p.set ? ' · ' + T.set + ' ' + p.set + '/' + data.settings.sets : '');
    }

    card.addEventListener('click', openSheet);
    card.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSheet(); } });
    return card;
  }

  window.SpaceyTabata = { block: block, _buildPhases: buildPhases };
})();
