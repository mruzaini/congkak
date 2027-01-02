/* Congkak UI: board rendering, move animation, turn flow, AI hook-up. */
(() => {
  'use strict';
  const { P1, P2 } = CG;

  const $ = id => document.getElementById(id);
  const grid = $('grid');
  const els = {
    turn: $('turnLabel'), round: $('roundLabel'), log: $('log'), banner: $('banner'),
    mode: $('mode'),
    storeCount: { [P1]: $('storeCountP1'), [P2]: $('storeCountP2') },
    storeBox: { [P1]: $('storeP1'), [P2]: $('storeP2') },
    storeOwner: { [P1]: $('storeOwnerP1'), [P2]: $('storeOwnerP2') },
    pill: { [P1]: $('pillP1'), [P2]: $('pillP2') },
  };

  let state = CG.newGame();
  let view = null;          // copy of state used while animating
  let busy = false;
  let epoch = 0;            // bumped on newGame to cancel in-flight animations
  let openingPick = { [P1]: null, [P2]: null }; // holes chosen in the opening phase
  const holes = {};         // 'p1:3' -> button

  /* ---------- LAN 1v1 state ----------
   * Both devices run the same deterministic engine; only actions travel.
   * Host device = P1, guest device = P2. WebRTC carries JSON messages;
   * the paste-code fallback carries the same messages as short codes. */
  const lan = {
    role: null,            // 'host' | 'guest'
    connected: false,      // WebRTC open, or code-mode role assigned
    codeMode: false,       // manual paste-code transport
    peer: null,            // CGNet peer (WebRTC)
    outSeq: 0, inSeq: 0,   // per-direction sequence numbers (WebRTC)
    queue: [],             // gameplay messages received mid-animation
    myChoice: null,        // my opening pick (hole index)
    remoteChoice: null,    // opponent's opening pick (hole index)
    pending: [],           // code-mode: generated codes awaiting opponent
  };
  const isLAN = () => els.mode.value === 'lan';
  const myPlayer = () => (lan.role === 'guest' ? P2 : P1);
  const oppPlayer = () => (lan.role === 'guest' ? P1 : P2);

  /* LAN guest view: rotate the board 180° (CSS .flip-view) so the guest's
   * row sits at the bottom with their Rumah nearest. It is a rotation, not
   * a mirror, so sowing still reads clockwise on both screens. */
  function updateBoardFlip() {
    $('board').classList.toggle('flip-view', isLAN() && lan.role === 'guest');
  }

  const isAI = () => els.mode.value === 'ai';
  const DIFF_NAMES = { 1: 'Easy', 2: 'Casual', 3: 'Medium', 4: 'Strong', 5: 'Master' };
  const diffEl = $('difficulty');
  const diffLabel = $('difficultyLabel');
  const diffValue = () => Number(diffEl.value);

  function updateDifficultyUI() {
    diffLabel.textContent = 'AI: ' + DIFF_NAMES[diffValue()];
    const off = !isAI();
    diffEl.disabled = off;
    diffEl.classList.toggle('dim', off);
  }
  const clone = s => JSON.parse(JSON.stringify(s));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const playerName = p => isLAN() ? (p === myPlayer() ? 'You' : 'Opponent')
                     : isAI() ? (p === P1 ? 'You' : 'Computer')
                     : (p === P1 ? 'Player 1' : 'Player 2');
  const holeName = (p, i) => playerName(p) + "'s hole " + (i + 1);

  /* Is player p allowed to pick a hole right now (ignores burnt/empty)? */
  function canPick(p) {
    if (busy || state.over) return false;
    if (state.opening) {
      if (isLAN()) return lan.connected && p === myPlayer();
      return isAI() ? p === P1 : true;   // hot seat: both sides pick
    }
    if (isLAN()) return lan.connected && p === myPlayer() && view.turn === myPlayer();
    return view.turn === p && !(isAI() && p === P2);
  }

  /* ---------- board construction ---------- */
  function buildBoard() {
    grid.innerHTML = '';
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 7; col++) {
        const p = row === 0 ? P2 : P1;   // top row = P2, bottom row = P1 (the
                                       // guest's .flip-view rotates this in CSS)
        const b = document.createElement('button');
        b.className = 'hole';
        b.dataset.p = p;
        b.dataset.i = col;
        b.innerHTML = '<span class="seeds"></span><span class="count-badge">0</span>';
        b.addEventListener('click', () => onHoleClick(p, col));
        grid.appendChild(b);
        holes[p + ':' + col] = b;
      }
    }
  }

  /* ---------- rendering ---------- */
  function renderHole(p, i) {
    const b = holes[p + ':' + i];
    const n = view.houses[p][i];
    const burnt = view.burnt[p][i];
    b.classList.toggle('burnt', burnt);
    b.querySelector('.count-badge').textContent = n;
    const seedsEl = b.querySelector('.seeds');
    const show = Math.min(n, 10);
    if (seedsEl.childElementCount !== show) {
      seedsEl.innerHTML = '<span class="seed"></span>'.repeat(show);
    }
    const selectable = !burnt && n > 0 && canPick(p);
    b.classList.toggle('selectable', selectable);
    b.disabled = !selectable;
    b.setAttribute('aria-label', holeName(p, i) + ', ' + n + ' seeds' + (burnt ? ', burnt' : ''));
  }

  const DOT_POS = [
    [12, 6], [56, 3], [27, 15], [72, 13], [6, 30], [44, 26], [80, 34],
    [16, 48], [60, 44], [32, 60], [74, 62], [10, 74], [50, 72], [82, 80],
  ];
  function renderStore(p) {
    const n = view.stores[p];
    const cEl = els.storeCount[p];
    if (cEl.textContent !== String(n)) {
      cEl.textContent = n;
      cEl.classList.remove('pop'); void cEl.offsetWidth; cEl.classList.add('pop');
    }
    const box = els.storeBox[p];
    let wrap = box.querySelector('.store-seeds');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'store-seeds';
      box.appendChild(wrap);
    }
    const show = Math.min(n, DOT_POS.length);
    if (wrap.childElementCount !== show) {
      wrap.innerHTML = '';
      for (let k = 0; k < show; k++) {
        const s = document.createElement('span');
        s.className = 'seed';
        s.style.left = DOT_POS[k][0] + '%';
        s.style.top = DOT_POS[k][1] + '%';
        s.style.transform = 'rotate(' + ((k * 47) % 61 - 30) + 'deg)';
        wrap.appendChild(s);
      }
    }
    box.classList.toggle('active-turn', view.turn === p && !state.over);
  }

  function renderAll() {
    updateBoardFlip();
    for (const p of [P1, P2]) for (let i = 0; i < 7; i++) renderHole(p, i);
    renderStore(P1); renderStore(P2);
    els.round.textContent = 'Round ' + state.round;
    let t;
    if (state.over) t = 'Game over';
    else if (isLAN() && !lan.connected) t = 'LAN — set up the connection above to play';
    else if (state.opening) {
      if (isLAN()) {
        if (lan.myChoice != null && lan.remoteChoice == null) t = 'Opening — waiting for opponent\u2019s pick\u2026';
        else if (lan.remoteChoice != null && lan.myChoice == null) t = 'Opening \u2014 opponent chose hole ' + (lan.remoteChoice + 1) + ', choose yours';
        else t = 'Sowing\u2026';
      }
      else if (isAI()) t = 'Opening — choose any hole on your side';
      else if (openingPick[P1] == null) t = 'Simultaneous opening — Player 1, choose a hole';
      else if (openingPick[P2] == null) t = 'Player 1 chose hole ' + (openingPick[P1] + 1) +
                                            ' — Player 2, choose yours';
      else t = 'Sowing…';
    }
    else if (isLAN()) t = state.turn === myPlayer() ? 'Your turn — pick a hole' : 'Opponent\u2019s turn\u2026';
    else if (isAI()) t = state.turn === P1 ? 'Your turn — pick a hole' : 'Computer is thinking…';
    else t = (state.turn === P1 ? 'Player 1' : 'Player 2') + "'s turn";
    els.turn.textContent = t;
    els.turn.classList.toggle('p2', state.turn === P2);
    els.pill[P1].textContent = playerName(P1) + ' · rumah ' + view.stores[P1];
    els.pill[P2].textContent = playerName(P2) + ' · rumah ' + view.stores[P2];
    els.pill[P1].className = 'pill p1';
    els.pill[P2].className = 'pill p2';
    els.storeOwner[P1].textContent = playerName(P1);
    els.storeOwner[P2].textContent = playerName(P2);
  }

  /* ---------- log & banner ---------- */
  function log(msg, cls) {
    const d = document.createElement('div');
    d.className = 'entry' + (cls ? ' ' + cls : '');
    d.textContent = msg;
    els.log.prepend(d);
    while (els.log.childElementCount > 25) els.log.lastChild.remove();
  }

  let bannerTimer = null;
  function banner(msg, ms) {
    els.banner.textContent = msg;
    els.banner.classList.add('show');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => els.banner.classList.remove('show'), ms || 1700);
  }

  /* ---------- animation ---------- */
  async function animateEvent(ev, step) {
    switch (ev.type) {
      case 'scoop':
        view.houses[ev.player][ev.i] = 0;
        renderHole(ev.player, ev.i);
        await sleep(Math.round(step * 0.6));
        break;
      case 'drop':
        if (ev.store != null) {
          view.stores[ev.store]++;
          renderStore(ev.store);
        } else {
          view.houses[ev.player][ev.i]++;
          renderHole(ev.player, ev.i);
          const b = holes[ev.player + ':' + ev.i];
          b.classList.remove('last-drop'); void b.offsetWidth; b.classList.add('last-drop');
          const badge = b.querySelector('.count-badge');
          badge.classList.remove('pop'); void badge.offsetWidth; badge.classList.add('pop');
        }
        await sleep(step);
        break;
      case 'chain':
        view.houses[ev.player][ev.i] = 0;
        renderHole(ev.player, ev.i);
        log('Chain! Scoop ' + ev.seeds + ' from ' + holeName(ev.player, ev.i) + ' — keep sowing.', 'chain');
        await sleep(280);
        break;
      case 'capture': {
        const w = ev.last.player;
        view.houses[ev.from.player][ev.from.i] = 0;
        view.houses[w][ev.last.i] = 0;
        view.stores[w] += ev.total;
        renderHole(ev.from.player, ev.from.i);
        renderHole(w, ev.last.i);
        renderStore(w);
        for (const [pp, ii] of [[ev.from.player, ev.from.i], [w, ev.last.i]]) {
          const b = holes[pp + ':' + ii];
          b.classList.remove('captured'); void b.offsetWidth; b.classList.add('captured');
        }
        log(playerName(w) + ' captures ' + ev.total + ' seeds from ' + holeName(ev.from.player, ev.from.i) + '!', 'capture');
        await sleep(520);
        break;
      }
      case 'extraTurn':
        log(playerName(view.turn) + ' lands in their Rumah — extra turn!', 'capture');
        await sleep(460);
        break;
    }
  }

  /* ---------- turn flow ---------- */
  function markSelected(p, i) {
    const b = holes[p + ':' + i];
    if (b) b.classList.add('selected');
  }
  function clearSelections() {
    for (const key of Object.keys(holes)) holes[key].classList.remove('selected');
  }

  async function playOpening(h1, h2, preRes) {
    if (busy || !state.opening || state.over) return;
    const res = preRes || CG.applyOpening(state, h1, h2);
    busy = true;
    const myEpoch = epoch;
    openingPick = { [P1]: null, [P2]: null };
    view = clone(state);
    renderAll();
    log('Simultaneous opening — ' + playerName(P1) + ' sows hole ' + (h1 + 1) +
        ', ' + playerName(P2) + ' sows hole ' + (h2 + 1) + '.', 'round');
    const step = res.events.length > 36 ? 45 : 110;
    for (const ev of res.events) {
      if (myEpoch !== epoch) { clearSelections(); return; }
      await animateEvent(ev, step);
    }
    if (myEpoch !== epoch) { clearSelections(); return; }
    state = res.state;
    view = clone(state);
    busy = false;
    clearSelections();
    renderAll();
    updateCodeHint();
    handleFlow(res);
    drainLanQueue();
  }

  async function playMove(i, preRes) {
    if (busy || state.over) return;
    const res = preRes || CG.applyMove(state, i);
    busy = true;
    const myEpoch = epoch;
    view = clone(state);
    renderAll();
    const step = res.events.length > 36 ? 45 : 110;
    for (const ev of res.events) {
      if (myEpoch !== epoch) return; // board was reset mid-animation
      await animateEvent(ev, step);
    }
    if (myEpoch !== epoch) return;
    state = res.state;
    view = clone(state);
    busy = false;
    renderAll();
    updateCodeHint();
    handleFlow(res);
    drainLanQueue();
  }

  function handleFlow(res) {
    const f = res.flow;
    if (f.kind === 'round') {
      if (state.over) { showGameOver(); return; }
      log('Round ends — remaining seeds awarded. ' + playerName(f.loser) +
          ' starts round ' + state.round + '.', 'round');
      banner('Round ' + state.round + ' — ' + playerName(state.turn) + ' starts', 1800);
    }
    maybeAI();
  }

  function maybeAI() {
    // the simultaneous opening is answered by the human's pick (bestOpening),
    // never by bestMove — a round transition must not trigger the search here
    if (!isAI() || state.over || busy || state.opening || state.turn !== P2) return;
    setTimeout(() => {
      if (busy || state.over || state.opening || state.turn !== P2) return;
      const mv = CGAI.bestMove(state, diffValue());
      if (mv != null) playMove(mv);
    }, 650);
  }

  /* ---------- LAN messaging ---------- */

  function lanSend(raw) {
    if (!isLAN()) return;
    // stamp the protocol version — the receiver gates 'hello' on msg.v
    const msg = CGSync.mk(raw.t, raw);
    if (lan.codeMode) {
      if (msg.t === 'resync' || msg.t === 'resyncReq' || msg.t === 'hello') return;
      // in code mode the host resolves the opening locally, so the host's
      // own pick never needs to travel — only the guest's K code does
      if (msg.t === 'choice' && lan.role === 'host') return;
      pushPendingCode(CGSync.encodeCode(msg));
      return;
    }
    try {
      if (msg.t !== 'hello' && msg.t !== 'resync' && msg.t !== 'resyncReq') {
        msg.seq = ++lan.outSeq;
      }
      lan.peer.send(msg);
    } catch (e) {
      lanDrop('send failed');
    }
  }

  /* Entry point for everything received from the opponent.
   * viaCode = true for the paste-code transport (no seq numbers). */
  function lanReceive(msg, viaCode) {
    if (!isLAN() || !msg || typeof msg !== 'object') return;
    const t = msg.t;
    if (t === 'hello') return lanOnHello(msg);
    if (t === 'resync') return lanApplyResync(msg);
    if (t === 'resyncReq') return lanSend({ t: 'resync', s: clone(state), oq: lan.outSeq });
    if (!viaCode) {
      if (!CGSync.seqOk(lan.inSeq, msg)) return lanDesync('message out of order (seq ' + msg.seq + ')');
      lan.inSeq = msg.seq;
    }
    if (t === 'reset') {
      log('Opponent started a new game.', 'round');
      newGame();
      return;
    }
    if (busy) { lan.queue.push(msg); return; } // gameplay waits for the animation
    try { lanProcess(msg); }
    catch (e) { lanDesync('handler error: ' + e.message.split('\n')[0]); }
  }

  function lanProcess(msg) {
    switch (msg.t) {
      case 'choice': return lanOnChoice(msg);
      case 'open':   return lanOnOpen(msg);
      case 'move':   return lanOnMove(msg);
    }
  }

  function lanOnHello(msg) {
    if (msg.v !== CGSync.GAME_VERSION) {
      return lanFail('Version mismatch — opponent is page v' + msg.v +
        ', this device is v' + CGSync.GAME_VERSION +
        '. Close the tab on the older page (not just switch away — iOS keeps it alive) and reopen it, then pair again.');
    }
    if (msg.role !== 'host' && msg.role !== 'guest') {
      return lanFail('Received a malformed greeting from the opponent.');
    }
    if (msg.role === lan.role) {
      return lanFail('Both devices are set as ' + lan.role + ' — reload one of them and try again.');
    }
    lan.connected = true;
    setLanStatus('ok', lan.role === 'host' ? 'Connected — you are Player 1' : 'Connected — you are Player 2');
    log('Opponent connected — good luck!', 'round');
    updateLanPanel();
    renderAll();
  }

  function lanOnChoice(msg) {
    if (!state.opening || state.over) return lanReject('unexpected opening pick');
    const h = msg.h;
    if (!(h >= 0 && h <= 6)) return lanReject('bad pick');
    lan.remoteChoice = h;
    lanClearPending(); // opponent consumed everything we sent
    clearSelections();
    markSelected(oppPlayer(), h);
    if (lan.myChoice != null) markSelected(myPlayer(), lan.myChoice);
    if (lan.role === 'host' && lan.myChoice != null) {
      lanResolveOpening();
    } else {
      updateCodeHint();
      renderAll();
    }
  }

  /* Host only: both picks are in — resolve and broadcast. */
  function lanResolveOpening() {
    const h1 = lan.myChoice, h2 = lan.remoteChoice;
    if (h1 == null || h2 == null) return; // wait for the other pick
    lan.myChoice = null;
    lan.remoteChoice = null;
    clearSelections();
    let probe;
    try { probe = CG.applyOpening(state, h1, h2); }
    catch (e) { return lanReject('opening no longer valid'); }
    lanSend({ t: 'open', h1, h2, d: CGSync.stateDigest(probe.state) });
    playOpening(h1, h2, probe);
  }

  function lanOnOpen(msg) {
    if (!state.opening || state.over) return lanReject('unexpected opening resolution');
    const h1 = msg.h1, h2 = msg.h2;
    if (!(h1 >= 0 && h1 <= 6 && h2 >= 0 && h2 <= 6)) return lanReject('bad opening code');
    let res;
    try { res = CG.applyOpening(state, h1, h2); }
    catch (e) { return lanReject('opening no longer valid'); }
    if (!CGSync.digestMatch(CGSync.stateDigest(res.state), msg.d)) {
      return lanDesync('opening digest mismatch');
    }
    lan.myChoice = null;
    lan.remoteChoice = null;
    lanClearPending();
    clearSelections();
    playOpening(h1, h2, res);
  }

  function lanOnMove(msg) {
    if (state.opening || state.over) return lanReject('unexpected move');
    const h = msg.h;
    const opp = oppPlayer();
    if (!(h >= 0 && h <= 6)) return lanReject('bad move code');
    if (state.turn !== opp) return lanReject('not the opponent\u2019s turn yet');
    if (state.burnt[opp][h] || state.houses[opp][h] <= 0) return lanReject('that hole is not playable');
    let res;
    try { res = CG.applyMove(state, h); }
    catch (e) { return lanReject('move no longer valid'); }
    if (!CGSync.digestMatch(CGSync.stateDigest(res.state), msg.d)) {
      return lanDesync('move digest mismatch');
    }
    lanClearPending();
    playMove(h, res);
  }

  function lanReject(reason) {
    log('Rejected opponent message: ' + reason + '.', 'err');
    if (lan.codeMode) updateCodeHint('Rejected — ' + reason + '. Make sure you pasted the opponent\u2019s latest code.');
  }

  function lanDesync(reason) {
    log('Desync detected: ' + reason + '.', 'err');
    if (lan.codeMode) {
      banner('Boards diverged — both players press New Game', 3200);
      updateCodeHint('Boards diverged! Both players: press New Game to restart.');
    } else {
      lanSend({ t: 'resyncReq' });
      log('Requesting re-sync…', 'err');
    }
  }

  function lanApplyResync(msg) {
    const s = msg && msg.s;
    // resync is the only message that adopts peer state wholesale, so it
    // gets a full shape check before being trusted — a malformed state
    // (e.g. houses as a string) would corrupt or crash the board
    if (!CGSync.stateShapeOk(s)) return lanReject('malformed re-sync state');
    epoch++;               // cancel any animation in flight
    busy = false;
    lan.queue.length = 0;
    lan.myChoice = null;
    lan.remoteChoice = null;
    // realign the inbound seq counter with the sender's stream — without
    // this, a reset race (both press New Game at once) would desync forever
    if (typeof msg.oq === 'number') lan.inSeq = msg.oq;
    state = s;
    view = clone(state);
    clearSelections();
    renderAll();
    log('Re-synced with opponent.', 'round');
  }

  function lanDrop(reason) {
    if (!isLAN() || lan.codeMode) return;
    if (!lan.peer) return; // already torn down — ignore duplicate close events
    lan.connected = false;
    lan.queue.length = 0;
    lan.peer = null;
    lanHideSubBoxes();
    setLanStatus('err', 'Opponent disconnected (' + reason + ')');
    log('Opponent disconnected.', 'err');
    updateLanPanel();
    renderAll();
  }

  function lanFail(msg) {
    setLanStatus('err', 'Connection problem');
    lanShowError(msg);
  }

  /* Apply queued opponent messages once the board is idle again. */
  function drainLanQueue() {
    while (lan.queue.length && !busy && isLAN()) {
      const msg = lan.queue.shift();
      try { lanProcess(msg); }
      catch (e) { lanDesync('handler error: ' + e.message.split('\n')[0]); }
    }
  }

  /* ---------- LAN panel & paste-code transport ---------- */

  function setLanStatus(kind, text) {
    $('lanDot').className = 'dot' + (kind ? ' ' + kind : '');
    $('lanStatusText').textContent = text;
  }

  function lanShowError(msg) {
    const el = $('lanError');
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }

  function updateLanPanel() {
    const on = isLAN();
    $('lanPanel').classList.toggle('hidden', !on);
    let setup = false, codeBox = false;
    if (on) {
      if (lan.connected && !lan.codeMode) { /* live — both panels hidden */ }
      else if (lan.codeMode) codeBox = true;
      else setup = true;
    }
    $('lanSetup').classList.toggle('hidden', !setup);
    $('lanCodeBox').classList.toggle('hidden', !codeBox);
    $('lanCodeRoleBtns').classList.toggle('hidden', !(lan.codeMode && lan.role == null));
    $('lanLeaveBtn').classList.toggle('hidden', !(on && (lan.connected || lan.role != null)));
  }

  function lanHideSubBoxes() {
    $('lanHostBox').classList.add('hidden');
    $('lanJoinBox').classList.add('hidden');
    $('lanAnswerOutBox').classList.add('hidden');
  }

  function lanTeardown() {
    qrScanStop();
    if (lan.peer) { try { lan.peer.close(); } catch (e) { /* ignore */ } lan.peer = null; }
    lan.role = null;
    lan.connected = false;
    lan.codeMode = false;
    updateBoardFlip();
    lan.queue.length = 0;
    lan.pending.length = 0;
    lan.myChoice = null;
    lan.remoteChoice = null;
    lan.outSeq = 0;
    lan.inSeq = 0;
    lanHideSubBoxes();
    lanShowError('');
    setLanStatus('', 'Not connected');
    updateLanPanel();
  }

  async function copyText(text, btn) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      if (btn) {
        const old = btn.textContent;
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = old; }, 1200);
      }
    } catch (e) { /* user can still select and copy manually */ }
  }

  /* ---------- compact blob display ---------- */
  function blobFill(taId, prevId, metaId, copyId, blob) {
    $(taId).value = blob;
    $(prevId).textContent = blob.slice(0, 26) + '…';
    $(metaId).textContent = blob.length + ' characters';
    const c = $(copyId);
    if (c) c.disabled = false;
  }

  function blobReset(taId, prevId, metaId, togId, copyId) {
    const ta = $(taId);
    ta.value = '';
    ta.classList.add('hidden');
    $(prevId).textContent = '';
    $(metaId).textContent = '';
    $(togId).textContent = 'Show full code';
    const c = $(copyId);
    if (c) c.disabled = true;
  }

  function blobSetup(taId, prevId, togId) {
    const ta = $(taId), prev = $(prevId), tog = $(togId);
    const toggle = () => {
      const show = ta.classList.contains('hidden');
      ta.classList.toggle('hidden', !show);
      tog.textContent = show ? 'Hide full code' : 'Show full code';
      if (show) { ta.focus(); ta.select(); }
    };
    tog.addEventListener('click', toggle);
    prev.addEventListener('click', toggle);
  }

  /* ---------- QR pairing (display + camera scan) ---------- */
  /* QR is the primary path: codes render straight into their box, no extra tap. */
  function qrRender(canvasId, boxId, text) {
    try {
      CGQR.render($(canvasId), text);
      $(boxId).classList.remove('hidden');
    } catch (e) {
      lanShowError('Could not render QR code: ' + e.message);
    }
  }

  let qrScan = null;
  function qrScanStop() {
    if (qrScan) { qrScan.stop(); qrScan = null; }
    const video = $('qrScanVideo');
    if (video.srcObject) {
      video.srcObject.getTracks().forEach(t => t.stop());
      video.srcObject = null;
    }
    $('qrScanOverlay').classList.add('hidden');
  }

  function qrScanStart(onResult) {
    const video = $('qrScanVideo');
    $('qrScanOverlay').classList.remove('hidden');
    $('qrScanHint').textContent = 'Point the camera at the opponent\u2019s QR code\u2026';
    CGQR.openCamera(video).then(() => {
      if ($('qrScanOverlay').classList.contains('hidden')) {
        // cancelled while waiting for the camera — drop the stream
        video.srcObject.getTracks().forEach(t => t.stop());
        video.srcObject = null;
        return;
      }
      try {
        // native detector on Chromium; the bundled jsQR decoder elsewhere
        const detector = typeof BarcodeDetector !== 'undefined'
          ? new BarcodeDetector({ formats: ['qr_code'] })
          : null;
        if (!detector && typeof jsQR === 'undefined') {
          throw new Error('no QR decoder available');
        }
        const stopLoop = CGQR.scanLoop(video, detector, text => {
          qrScanStop();
          onResult(text);
        });
        qrScan = { stop: stopLoop };
      } catch (e) {
        qrScanStop();
        lanShowError('Camera scanning failed: ' + (e && e.message ? e.message : e));
      }
    }).catch(e => {
      qrScanStop();
      lanShowError(e && e.name === 'NotAllowedError'
        ? 'Camera permission denied \u2014 use the copy-paste codes instead.'
        : 'Camera unavailable: ' + (e && e.message ? e.message : e));
    });
  }

  function pushPendingCode(code) {
    lan.pending.push(code);
    renderPendingCodes();
    updateCodeHint();
  }

  function lanClearPending() {
    if (lan.codeMode && lan.pending.length) {
      lan.pending.length = 0;
      renderPendingCodes();
    }
  }

  function renderPendingCodes() {
    const list = $('codePendingList');
    list.innerHTML = '';
    $('codePendingBox').classList.toggle('hidden', lan.pending.length === 0);
    for (const code of lan.pending) {
      const row = document.createElement('div');
      row.className = 'code-item';
      const c = document.createElement('code');
      c.textContent = code;
      const btn = document.createElement('button');
      btn.className = 'btn small';
      btn.textContent = 'Copy';
      btn.addEventListener('click', () => copyText(code, btn));
      row.appendChild(c);
      row.appendChild(btn);
      list.appendChild(row);
    }
  }

  function applyCodeInput() {
    const raw = $('codeIn').value;
    const msg = CGSync.decodeCode(raw);
    if (!msg) {
      updateCodeHint('\u201C' + raw.trim() + '\u201D is not a valid code.');
      return;
    }
    $('codeIn').value = '';
    try {
      lanReceive(msg, true);
    } catch (e) {
      updateCodeHint('Error applying code: ' + e.message.split('\n')[0]);
    }
    // note: no updateCodeHint() here — success paths update the hint
    // themselves, and it must not clobber a "Rejected — …" message
  }

  function updateCodeHint(msg) {
    if (!isLAN() || !lan.codeMode) return;
    const el = $('codeHint');
    if (msg) { el.textContent = msg; return; }
    if (!lan.connected) { el.textContent = ''; return; }
    if (state.over) { el.textContent = 'Game over — press New Game (sends an R code).'; return; }
    if (state.opening) {
      if (lan.role === 'host') {
        el.textContent = lan.myChoice != null
          ? (lan.remoteChoice != null ? 'Sowing…'
             : 'Opponent chose hole ' + (lan.remoteChoice + 1) + ' — pick yours, then the O code appears above.')
          : 'Pick your opening hole — your K code appears above, then wait for the opponent\u2019s K code.';
      } else {
        el.textContent = lan.myChoice != null
          ? 'Waiting for the host to resolve the opening…'
          : 'Pick your opening hole — your K code appears above.';
      }
      return;
    }
    el.textContent = state.turn === myPlayer()
      ? 'Your turn — play a hole; your M code appears above.'
      : 'Waiting for the opponent\u2019s code…';
  }

  function startCodeMode(role) {
    if (lan.peer) { try { lan.peer.close(); } catch (e) { /* ignore */ } lan.peer = null; }
    lan.codeMode = true;
    lan.role = role;
    lan.connected = true;
    lan.queue.length = 0;
    lan.pending.length = 0;
    lan.myChoice = null;
    lan.remoteChoice = null;
    lan.outSeq = 0;
    lan.inSeq = 0;
    renderPendingCodes();
    /* Both players see their own row at the bottom: the guest's board is
     * rotated 180° (updateBoardFlip), so the row hint is the same for both. */
    $('lanCodeRole').textContent = role === 'host'
      ? 'You are the host — you play Player 1 (bottom row).'
      : 'You are the guest — you play Player 2 (bottom row).';
    setLanStatus('warn', 'Code mode — swap short codes after every turn');
    updateLanPanel();
    newGame();
    log('LAN code mode — you are ' + (role === 'host' ? 'Player 1 (host)' : 'Player 2 (guest)') +
        '. Paste each code to your opponent through any app.', 'round');
    updateCodeHint();
  }

  function onHoleClick(p, i) {
    if (busy || state.over) return;
    if (state.burnt[p][i] || state.houses[p][i] <= 0) return;

    if (isLAN()) {
      if (!lan.connected || p !== myPlayer()) return;
      if (state.opening) {
        if (lan.myChoice != null) return; // already picked this opening
        lan.myChoice = i;
        clearSelections();
        markSelected(p, i);
        if (lan.remoteChoice != null) markSelected(oppPlayer(), lan.remoteChoice);
        lanSend({ t: 'choice', h: i });
        renderAll();
        if (lan.role === 'host') lanResolveOpening();
        else updateCodeHint();
        return;
      }
      if (state.turn !== myPlayer()) return;
      let res;
      try { res = CG.applyMove(state, i); }
      catch (e) { return; }
      lanSend({ t: 'move', h: i, d: CGSync.stateDigest(res.state) });
      playMove(i, res);
      return;
    }

    if (state.opening) {
      if (isAI()) {
        // human picks, then the AI answers immediately
        if (p !== P1 || openingPick[P1] != null) return;
        openingPick[P1] = i;
        clearSelections();
        markSelected(p, i);
        renderAll();
        const aiHole = CGAI.bestOpening(state, P2, diffValue());
        if (aiHole == null) return;
        openingPick[P2] = aiHole;
        markSelected(P2, aiHole);
        const myEpoch = epoch;
        setTimeout(() => {
          if (myEpoch !== epoch || busy || !state.opening) return;
          playOpening(i, aiHole);
        }, 380);
      } else {
        // hot seat: P1 picks, then P2 picks — both resolve together
        if (openingPick[P1] != null && openingPick[P2] != null) return;
        if (p === P1) {
          if (openingPick[P2] != null) return; // P2 already locked in
          openingPick[P1] = i;
        } else {
          if (openingPick[P1] == null) return; // P1 must pick first
          openingPick[P2] = i;
        }
        clearSelections();
        if (openingPick[P1] != null) markSelected(P1, openingPick[P1]);
        if (openingPick[P2] != null) markSelected(P2, openingPick[P2]);
        renderAll();
        if (openingPick[P1] != null && openingPick[P2] != null) {
          const [a, b] = [openingPick[P1], openingPick[P2]];
          playOpening(a, b);
        }
      }
      return;
    }

    if (isAI() && p === P2) return;
    if (state.turn !== p) return;
    playMove(i);
  }

  function showGameOver() {
    const w = state.winner;
    $('overTitle').textContent = w == null ? 'Draw!' : playerName(w) + ' wins!';
    $('overText').textContent =
      'Final Rumah — ' + playerName(P1) + ': ' + state.stores[P1] +
      '  ·  ' + playerName(P2) + ': ' + state.stores[P2] + '. ' +
      (w == null ? 'Dead heat — both sides burnt out and the Rumah counts are level.'
                 : 'The game ends when a side can no longer fill a hole — the Rumah counts decide.');
    $('overOverlay').classList.remove('hidden');
    log('Game over — ' + (w == null ? 'draw.' : playerName(w) + ' wins!'), 'round');
  }

  function newGame() {
    epoch++; // any animation in flight will see the stale epoch and bail out
    state = CG.newGame();
    view = clone(state);
    busy = false;
    openingPick = { [P1]: null, [P2]: null };
    lan.outSeq = 0;
    lan.inSeq = 0;
    lan.queue.length = 0;
    lan.myChoice = null;
    lan.remoteChoice = null;
    if (lan.codeMode) {
      lan.pending.length = 0;
      renderPendingCodes();
    }
    clearTimeout(bannerTimer);
    els.banner.classList.remove('show');
    clearSelections();
    els.log.innerHTML = '';
    $('overOverlay').classList.add('hidden');
    const starter = playerName(state.turn);
    log('New game — 7 seeds per hole. ' + (starter === 'You' ? 'You start.' : starter + ' starts.'), 'round');
    renderAll();
    updateCodeHint();
    maybeAI();
  }

  /* ---------- wiring ---------- */
  function requestNewGame() {
    if (isLAN() && lan.connected) lanSend({ t: 'reset' });
    newGame();
  }
  $('newGame').addEventListener('click', requestNewGame);
  $('overNewGame').addEventListener('click', requestNewGame);
  els.mode.addEventListener('change', () => {
    lanTeardown();
    updateDifficultyUI();
    newGame();
  });

  /* --- LAN: WebRTC host / join --- */
  const peerHandlers = role => ({
    onMessage: msg => lanReceive(msg, false),
    onBlob: (blob, kind) => {
      if (role === 'host' && kind === 'invite') {
        blobFill('lanInviteOut', 'lanInvitePreview', 'lanInviteMeta', 'lanCopyInvite', blob);
        $('lanInviteWait').classList.add('hidden');
        qrRender('lanInviteQR', 'lanInviteQRBox', blob);
        setLanStatus('warn', 'Waiting for the other phone\u2019s reply…');
      } else if (kind === 'answer') {
        blobFill('lanAnswerOut', 'lanAnswerPreview', 'lanAnswerMeta', 'lanCopyAnswer', blob);
        qrRender('lanAnswerQR', 'lanAnswerQRBox', blob);
        $('lanAnswerOutBox').classList.remove('hidden');
        setLanStatus('warn', 'Reply ready — show it to the host.');
      }
    },
    onOpen: () => { lanSend({ t: 'hello', role }); },
    onClose: reason => lanDrop(reason),
    onError: err => {
      lanShowError('Connection error: ' + (err && err.message ? err.message : err));
      setLanStatus('err', 'Connection failed');
    },
  });

  $('lanJoinBtn').addEventListener('click', () => {
    lanTeardown();
    lanShowError('');
    $('lanHostBox').classList.add('hidden');
    $('lanJoinBox').classList.remove('hidden');
    $('lanAnswerOutBox').classList.add('hidden');
    $('lanJoinPasteRow').classList.add('hidden');
    updateLanPanel();
    if (CGQR.canScan()) {
      // QR-first: open the camera straight away
      $('lanScanNote').classList.remove('hidden');
      qrScanStart(text => {
        $('lanInviteIn').value = text;
        $('lanMakeAnswer').click();
      });
    } else {
      $('lanJoinPasteRow').classList.remove('hidden');
    }
  });

  $('lanHostBtn').addEventListener('click', () => {
    lanTeardown();
    blobReset('lanInviteOut', 'lanInvitePreview', 'lanInviteMeta', 'lanInviteToggle', 'lanCopyInvite');
    $('lanInviteQRBox').classList.add('hidden');
    $('lanHostInviteText').classList.add('hidden');
    $('lanHostPasteRow').classList.add('hidden');
    $('lanInviteWait').classList.remove('hidden');
    lan.role = 'host';
    lanShowError('');
    $('lanHostBox').classList.remove('hidden');
    $('lanJoinBox').classList.add('hidden');
    setLanStatus('warn', 'Generating invite code…');
    updateLanPanel();
    try {
      lan.peer = CGNet.createPeer(true, peerHandlers('host'));
    } catch (e) {
      lanFail('WebRTC is not available in this browser.');
    }
  });

  $('lanMakeAnswer').addEventListener('click', async () => {
    const blobStr = $('lanInviteIn').value.trim();
    if (!blobStr) { lanShowError('Paste the invite code from the host first.'); return; }
    if (lan.peer) { try { lan.peer.close(); } catch (e) { /* ignore */ } lan.peer = null; }
    lan.role = 'guest';
    lan.connected = false;
    updateBoardFlip();
    lanShowError('');
    blobReset('lanAnswerOut', 'lanAnswerPreview', 'lanAnswerMeta', 'lanAnswerToggle', 'lanCopyAnswer');
    $('lanJoinAnswerText').classList.add('hidden');
    $('lanAnswerOutBox').classList.add('hidden');
    setLanStatus('warn', 'Generating answer code…');
    updateLanPanel();
    try {
      lan.peer = CGNet.createPeer(false, peerHandlers('guest'));
      await lan.peer.accept(blobStr);
    } catch (e) {
      lanShowError('That doesn\u2019t look like a valid invite code.');
      setLanStatus('err', 'Invalid invite code');
    }
  });

  $('lanConnectBtn').addEventListener('click', async () => {
    const blobStr = $('lanAnswerIn').value.trim();
    if (!blobStr) { lanShowError('Paste the answer code from your opponent first.'); return; }
    if (!lan.peer) { lanShowError('Press \u201CHost game\u201D first to create an invite.'); return; }
    setLanStatus('warn', 'Connecting…');
    try {
      await lan.peer.accept(blobStr);
    } catch (e) {
      lanShowError('That doesn\u2019t look like a valid answer code.');
      setLanStatus('err', 'Invalid answer code');
    }
  });

  $('lanCopyInvite').addEventListener('click', e => copyText($('lanInviteOut').value, e.currentTarget));
  $('lanCopyAnswer').addEventListener('click', e => copyText($('lanAnswerOut').value, e.currentTarget));
  blobSetup('lanInviteOut', 'lanInvitePreview', 'lanInviteToggle');
  blobSetup('lanAnswerOut', 'lanAnswerPreview', 'lanAnswerToggle');

  /* --- LAN: QR pairing buttons (QR first, text codes as one-tap fallback) --- */
  if (CGQR.canScan()) {
    $('lanScanInviteBtn').classList.remove('hidden');
    $('lanScanAnswerBtn').classList.remove('hidden');
  } else {
    // no camera API — the text paths become the default
    $('lanHostPasteRow').classList.remove('hidden');
    $('lanJoinPasteRow').classList.remove('hidden');
  }
  $('lanScanInviteBtn').addEventListener('click', () => {
    qrScanStart(text => {
      $('lanInviteIn').value = text;
      $('lanMakeAnswer').click();
    });
  });
  $('lanScanAnswerBtn').addEventListener('click', () => {
    qrScanStart(text => {
      $('lanAnswerIn').value = text;
      $('lanConnectBtn').click();
    });
  });
  // fallback toggles: swap a QR view for its text code
  const altToggle = (btnId, rowId) =>
    $(btnId).addEventListener('click', () => $(rowId).classList.toggle('hidden'));
  altToggle('lanHostInviteAltBtn', 'lanHostInviteText');
  altToggle('lanHostPasteToggle', 'lanHostPasteRow');
  altToggle('lanJoinPasteToggle', 'lanJoinPasteRow');
  altToggle('lanJoinAnswerAltBtn', 'lanJoinAnswerText');
  $('qrScanCancel').addEventListener('click', qrScanStop);

  /* --- LAN: paste-code fallback transport --- */
  $('lanCodeModeBtn').addEventListener('click', () => {
    if (lan.peer) { try { lan.peer.close(); } catch (e) { /* ignore */ } lan.peer = null; }
    lan.role = null;
    lan.connected = false;
    lan.codeMode = true;
    updateBoardFlip();
    setLanStatus('', 'Code mode — choose your role below');
    updateLanPanel();
  });
  $('lanCodeHostBtn').addEventListener('click', () => startCodeMode('host'));
  $('lanCodeGuestBtn').addEventListener('click', () => startCodeMode('guest'));
  $('codeApply').addEventListener('click', applyCodeInput);
  $('codeIn').addEventListener('keydown', e => { if (e.key === 'Enter') applyCodeInput(); });
  $('lanCodeModeLeave').addEventListener('click', () => {
    lanTeardown();
    setLanStatus('', 'Not connected');
    newGame();
  });
  $('lanLeaveBtn').addEventListener('click', () => {
    lanTeardown();
    newGame();
  });

  diffEl.addEventListener('input', updateDifficultyUI);
  $('rulesBtn').addEventListener('click', () => $('rulesOverlay').classList.remove('hidden'));
  $('rulesClose').addEventListener('click', () => $('rulesOverlay').classList.add('hidden'));
  $('rulesOverlay').addEventListener('click', e => {
    if (e.target === $('rulesOverlay')) $('rulesOverlay').classList.add('hidden');
  });

  $('lanPageVer').textContent = 'v' + CGSync.GAME_VERSION;

  buildBoard();
  updateDifficultyUI();
  newGame();
})();