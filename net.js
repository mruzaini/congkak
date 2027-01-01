/* ============================================================
 * Congkak LAN transport — WebRTC data channel (pure LAN).
 *
 * No STUN/TURN servers at all: only host candidates are exchanged,
 * so traffic never leaves the local network. Pairing is a one-time
 * copy-paste (invite blob from the host, answer blob from the
 * guest); after that the DataChannel carries messages automatically.
 *
 * Non-trickle ICE: each blob is produced once ICE gathering is
 * complete, so exactly one blob travels in each direction.
 *
 * Blob formats:
 *   'C' — compact pairing record: just the ICE ufrag/pwd, DTLS
 *         fingerprint, host candidates and setup role, packed as
 *         binary; the other side rebuilds a minimal SDP from it
 *         (see buildSdp). ~130-390 chars in practice, depending on
 *         how many candidates the browser gathered (mDNS hostname
 *         candidates cost more); the legacy blob is ~600+.
 *   'G'/'P' — legacy fallback: gzipped (or plain) JSON of the
 *         whole SDP. Still readable, and used automatically if an
 *         SDP doesn't fit the compact format.
 * ============================================================ */
const CGNet = (() => {
  'use strict';

  /* How long to wait for ICE recovery after a transient 'disconnected'
   * state before tearing the game down (WebRTC spec: 'disconnected' is
   * recoverable, 'failed' is terminal). */
  const DROP_GRACE_MS = 4000;

  /* ---------- blob packing (gzip when available, base64url) ---------- */

  const b64url = {
    encode(buf) {
      const bytes = new Uint8Array(buf);
      let s = '';
      const CH = 0x8000;
      for (let i = 0; i < bytes.length; i += CH) {
        s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
      }
      return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    },
    decode(str) {
      let s = str.replace(/-/g, '+').replace(/_/g, '/');
      while (s.length % 4) s += '=';
      const bin = atob(s);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    },
  };

  async function pack(obj) {
    const json = new TextEncoder().encode(JSON.stringify(obj));
    if (typeof CompressionStream === 'function') {
      try {
        const cs = new CompressionStream('gzip');
        const writer = cs.writable.getWriter();
        writer.write(json); writer.close();
        const buf = await new Response(cs.readable).arrayBuffer();
        return 'G' + b64url.encode(buf);
      } catch (e) { /* fall through to plain */ }
    }
    return 'P' + b64url.encode(json);
  }

  async function unpack(str) {
    const tag = str[0];
    if (tag === 'C') {
      // compact record — rebuild the minimal SDP from the packed fields
      const rec = b64url.decode(str.slice(1));
      return { type: rec[1] === 0 ? 'offer' : 'answer', sdp: buildSdp(rec) };
    }
    const body = b64url.decode(str.slice(1));
    if (tag === 'G' && typeof DecompressionStream === 'function') {
      const ds = new DecompressionStream('gzip');
      const writer = ds.writable.getWriter();
      writer.write(body); writer.close();
      const buf = await new Response(ds.readable).arrayBuffer();
      return JSON.parse(new TextDecoder().decode(buf));
    }
    if (tag === 'P') return JSON.parse(new TextDecoder().decode(body));
    throw new Error('unknown blob format');
  }

  /* ---------- compact pairing records ('C' blobs) ----------
   * A pairing blob only needs a handful of values from the SDP:
   * the ICE ufrag/pwd, the DTLS fingerprint, the host candidates
   * and the DTLS setup role. Packing just those into a small
   * binary record gives ~130-390 base64url characters in practice
   * (vs ~600+ for the whole gzipped SDP); the other side rebuilds
   * a minimal SDP from the record. Anything unexpected (unknown
   * hash, non-host candidate, malformed address) makes
   * extractRecord throw, and the caller falls back to shipping
   * the full SDP ('G'/'P' blobs) as before.
   *
   * Record layout (v1), integers big-endian:
   *   u8   format version (1)
   *   u8   kind (0 = offer, 1 = answer)
   *   u8   ufrag length + ASCII bytes
   *   u8   pwd length + ASCII bytes
   *   u8   fingerprint hash id (0=sha-1, 1=sha-256, 2=sha-384, 3=sha-512)
   *        + raw digest bytes
   *   u8   setup role (0=actpass, 1=active, 2=passive, 3=client, 4=server)
   *   u8   candidate count, then per candidate:
   *     u8   component id
   *     u8   transport (0=udp, 1=tcp)
   *     u32  priority
   *     u8   address family (4=IPv4, 6=IPv6, 7=opaque ASCII token)
   *     4|16 address bytes, or u8 length + ASCII bytes when 7
   *     u16  port
   */

  const HASH_IDS = { 'sha-1': 0, 'sha-256': 1, 'sha-384': 2, 'sha-512': 3 };
  const HASH_NAMES = ['sha-1', 'sha-256', 'sha-384', 'sha-512'];
  const HASH_SIZES = [20, 32, 48, 64];
  const ROLE_IDS = { actpass: 0, active: 1, passive: 2, client: 3, server: 4 };
  const ROLE_NAMES = ['actpass', 'active', 'passive', 'client', 'server'];

  function ipv4Bytes(addr) {
    const p = addr.split('.').map(Number);
    if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) {
      throw new Error('bad IPv4 address: ' + addr);
    }
    return p;
  }

  /* Plain IPv6 without brackets/zones/embedded IPv4 — anything fancier
   * throws so the caller falls back to the full-SDP format. */
  function ipv6Bytes(addr) {
    if (addr.indexOf('.') >= 0 || addr.indexOf('[') >= 0 || addr.indexOf('%') >= 0) {
      throw new Error('unsupported IPv6 form: ' + addr);
    }
    const groups = [];
    const dbl = addr.indexOf('::');
    if (dbl >= 0) {
      const head = addr.slice(0, dbl).split(':').filter(Boolean);
      const tail = addr.slice(dbl + 2).split(':').filter(Boolean);
      groups.push(...head);
      groups.push(...Array(8 - head.length - tail.length).fill('0'));
      groups.push(...tail);
    } else {
      groups.push(...addr.split(':'));
    }
    if (groups.length !== 8) throw new Error('bad IPv6 address: ' + addr);
    const out = [];
    for (const g of groups) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) throw new Error('bad IPv6 group: ' + g);
      const v = parseInt(g, 16);
      out.push((v >> 8) & 0xff, v & 0xff);
    }
    return out;
  }

  function extractRecord(sdp, kind) {
    const ufrag = (sdp.match(/a=ice-ufrag:(\S+)/) || [])[1];
    const pwd = (sdp.match(/a=ice-pwd:(\S+)/) || [])[1];
    const fp = sdp.match(/a=fingerprint:(sha-\d+)\s+([0-9A-Fa-f:]+)/);
    const setup = (sdp.match(/a=setup:(\w+)/) || [])[1];
    if (!ufrag || !pwd || !fp || !(setup in ROLE_IDS)) {
      throw new Error('SDP missing required fields');
    }
    if (ufrag.length > 255 || pwd.length > 255) throw new Error('ufrag/pwd too long for record');
    const hashId = HASH_IDS[fp[1]];
    if (hashId === undefined) throw new Error('unsupported fingerprint hash: ' + fp[1]);
    const fpBytes = fp[2].split(':').map(h => parseInt(h, 16));
    if (fpBytes.length !== HASH_SIZES[hashId] || fpBytes.some(isNaN)) {
      throw new Error('bad fingerprint length');
    }

    const cands = [];
    const re = /a=candidate:(\S+) (\d+) (\S+) (\d+) (\S+) (\d+) typ host/g;
    let m;
    while ((m = re.exec(sdp)) !== null) {
      const transport = m[3].toLowerCase() === 'udp' ? 0
                    : m[3].toLowerCase() === 'tcp' ? 1 : -1;
      if (transport < 0) continue; // only udp/tcp host candidates
      const addr = m[5];
      // family 4 = IPv4, 6 = IPv6, 7 = opaque ASCII token (Chrome mDNS
      // host candidates carry a hostname, not a numeric address)
      let fam, bytes = null, token = null;
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(addr)) {
        fam = 4; bytes = ipv4Bytes(addr);
      } else {
        // ipv6Bytes throws on dotted/bracketed forms, leaving fam=7
        try { fam = 6; bytes = ipv6Bytes(addr); } catch (e) { fam = 7; }
      }
      if (fam === 7) {
        if (addr.length > 255) throw new Error('candidate address too long');
        token = Array.from(addr, c => c.charCodeAt(0));
      }
      cands.push({
        comp: Number(m[2]) & 0xff,
        transport,
        prio: Number(m[4]) >>> 0,
        fam, bytes, token,
        port: Number(m[6]) & 0xffff,
      });
    }
    if (!cands.length || cands.length > 255) throw new Error('no usable host candidates');

    // serialize
    const out = [];
    const push = (...vals) => out.push(...vals);
    push(1, kind);
    push(ufrag.length, ...Array.from(ufrag, c => c.charCodeAt(0)));
    push(pwd.length, ...Array.from(pwd, c => c.charCodeAt(0)));
    push(hashId, ...fpBytes);
    push(ROLE_IDS[setup]);
    push(cands.length);
    for (const c of cands) {
      push(c.comp, c.transport,
           (c.prio >>> 24) & 0xff, (c.prio >>> 16) & 0xff, (c.prio >>> 8) & 0xff, c.prio & 0xff,
           c.fam);
      if (c.fam === 7) push(c.token.length, ...c.token);
      else push(...c.bytes);
      push((c.port >> 8) & 0xff, c.port & 0xff);
    }
    return new Uint8Array(out);
  }

  function buildSdp(rec) {
    let o = 0;
    const u8 = () => {
      if (o >= rec.length) throw new Error('record truncated');
      return rec[o++];
    };
    const u32 = () => (u8() << 24) | (u8() << 16) | (u8() << 8) | u8();
    const take = n => {
      if (o + n > rec.length) throw new Error('record truncated');
      const s = rec.subarray(o, o + n); o += n;
      return s;
    };
    const str = n => String.fromCharCode(...take(n));

    if (u8() !== 1) throw new Error('unknown record version');
    const kind = u8();
    const ufrag = str(u8());
    const pwd = str(u8());
    const hashId = u8();
    if (!(hashId in HASH_SIZES)) throw new Error('unknown fingerprint hash');
    const fpBytes = take(HASH_SIZES[hashId]);
    const setup = ROLE_NAMES[u8()];
    if (setup === undefined) throw new Error('unknown setup role');
    const n = u8();
    if (n === 0) throw new Error('record has no candidates');

    const fpHex = Array.from(fpBytes, b => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
    const lines = [
      'v=0',
      'o=- 8942754321 8942754321 IN IP4 127.0.0.1',
      's=-',
      't=0 0',
      'a=group:BUNDLE 0',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
      'c=IN IP4 0.0.0.0',
      'a=ice-ufrag:' + ufrag,
      'a=ice-pwd:' + pwd,
      'a=fingerprint:' + HASH_NAMES[hashId] + ' ' + fpHex,
      'a=setup:' + setup,
      'a=mid:0',
      'a=sctp-port:5000',
    ];
    for (let i = 0; i < n; i++) {
      const comp = u8();
      const transport = u8() === 0 ? 'udp' : 'tcp';
      const prio = u32();
      const fam = u8();
      let ip;
      if (fam === 7) {
        ip = str(u8()); // opaque token (mDNS hostname) — forwarded verbatim
      } else {
        if (fam !== 4 && fam !== 6) throw new Error('unknown address family');
        const bytes = take(fam === 4 ? 4 : 16);
        ip = fam === 4
          ? Array.from(bytes).join('.')
          : Array.from({ length: 8 }, (_, j) =>
              ((bytes[j * 2] << 8) | bytes[j * 2 + 1]).toString(16)).join(':');
      }
      const port = (u8() << 8) | u8();
      lines.push('a=candidate:' + (i + 1) + ' ' + comp + ' ' + transport + ' ' + prio +
                 ' ' + ip + ' ' + port + ' typ host generation 0');
    }
    lines.push('a=end-of-candidates');
    // RFC 4566: every line, including the last, is CRLF-terminated —
    // an unterminated final line makes browsers reject the whole SDP
    return lines.join('\r\n') + '\r\n';
  }

  /* ---------- peer connection ---------- */

  /* handlers: { onMessage(obj), onOpen(), onClose(reason), onError(err) } */
  function createPeer(isHost, handlers, opts) {
    const pc = new RTCPeerConnection({ iceServers: [] }); // LAN only
    let channel = null;
    let closed = false;

    // 'failed' is terminal, but 'disconnected' is transient per the WebRTC
    // spec — ICE can recover after a Wi-Fi blip or adapter switch. Give it a
    // grace period before tearing the game down, so brief hiccups don't kill
    // a live game.
    let dropTimer = null;
    const clearDropTimer = () => { if (dropTimer) { clearTimeout(dropTimer); dropTimer = null; } };
    pc.onconnectionstatechange = () => {
      if (closed) return;
      const st = pc.connectionState;
      if (st === 'failed') {
        clearDropTimer();
        handlers.onClose && handlers.onClose('failed');
      } else if (st === 'disconnected') {
        if (!dropTimer) {
          dropTimer = setTimeout(() => {
            dropTimer = null;
            if (!closed && pc.connectionState !== 'connected') {
              handlers.onClose && handlers.onClose('disconnected');
            }
          }, (opts && opts.dropGraceMs) || DROP_GRACE_MS);
        }
      } else if (st === 'connected') {
        clearDropTimer();
      }
    };

    function attachChannel(ch) {
      channel = ch;
      ch.onopen = () => handlers.onOpen && handlers.onOpen();
      ch.onclose = () => { if (!closed) handlers.onClose && handlers.onClose('closed'); };
      ch.onmessage = e => {
        let msg;
        try { msg = JSON.parse(e.data); } catch (err) { return; }
        handlers.onMessage && handlers.onMessage(msg);
      };
    }

    const gathered = new Promise(resolve => {
      pc.addEventListener('icegatheringstatechange', () => {
        if (pc.iceGatheringState === 'complete') resolve();
      });
      // safety net: some browsers finish "complete" without the event firing
      setTimeout(resolve, 4000);
    });

    async function send(obj) {
      if (!channel || channel.readyState !== 'open') throw new Error('channel not open');
      channel.send(JSON.stringify(obj));
    }

    function close() {
      closed = true;
      clearDropTimer();
      try { channel && channel.close(); } catch (e) { /* ignore */ }
      try { pc.close(); } catch (e) { /* ignore */ }
    }

    if (isHost) {
      attachChannel(pc.createDataChannel('cg', { ordered: true }));
      (async () => {
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await gathered;
          const sdp = pc.localDescription.sdp;
          let blob;
          try {
            blob = 'C' + b64url.encode(extractRecord(sdp, 0)); // compact pairing record
          } catch (e) {
            handlers.onFallback && handlers.onFallback(e.message, sdp);
            blob = await pack({ type: 'offer', sdp }); // unexpected SDP -> ship it whole
          }
          handlers.onBlob && handlers.onBlob(blob, 'invite');
        } catch (err) { handlers.onError && handlers.onError(err); }
      })();
    } else {
      pc.ondatachannel = e => attachChannel(e.channel);
      return {
        send, close,
        async accept(blobStr) {
          const { type, sdp } = await unpack(blobStr);
          if (type !== 'offer') throw new Error('expected an invite blob');
          await pc.setRemoteDescription({ type: 'offer', sdp });
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await gathered;
          const aSdp = pc.localDescription.sdp;
          let blob;
          try {
            blob = 'C' + b64url.encode(extractRecord(aSdp, 1)); // compact pairing record
          } catch (e) {
            handlers.onFallback && handlers.onFallback(e.message, aSdp);
            blob = await pack({ type: 'answer', sdp: aSdp }); // unexpected SDP -> ship it whole
          }
          handlers.onBlob && handlers.onBlob(blob, 'answer');
        },
      };
    }

    return {
      send, close,
      async accept(blobStr) {
        const { type, sdp } = await unpack(blobStr);
        if (type !== 'answer') throw new Error('expected an answer blob');
        await pc.setRemoteDescription({ type: 'answer', sdp });
      },
    };
  }

  return { createPeer, pack, unpack, extractRecord, buildSdp, DROP_GRACE_MS };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = CGNet;