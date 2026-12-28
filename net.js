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
 * ============================================================ */
const CGNet = (() => {
  'use strict';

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

  /* ---------- peer connection ---------- */

  /* handlers: { onMessage(obj), onOpen(), onClose(reason), onError(err) } */
  function createPeer(isHost, handlers) {
    const pc = new RTCPeerConnection({ iceServers: [] }); // LAN only
    let channel = null;
    let closed = false;

    pc.onconnectionstatechange = () => {
      if (closed) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        handlers.onClose && handlers.onClose(pc.connectionState);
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
          const blob = await pack({ type: 'offer', sdp: pc.localDescription.sdp });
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
          const blob = await pack({ type: 'answer', sdp: pc.localDescription.sdp });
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

  return { createPeer, pack, unpack };
})();