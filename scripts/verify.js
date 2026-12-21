import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';
import { createSha256 } from '../client/src/lib/sha256.js';
import { makeNearbyRoomId } from '../server/services/roomStore.js';
import { SIGNALING_EVENTS } from '../shared/constants.js';

const TEST_PORT = 3461;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForServer(url, timeoutMs = 10_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return true;
    } catch {
      // Retry
    }
    await sleep(150);
  }
  throw new Error('Signaling server did not become ready in time.');
}

function connectSocket(url) {
  return new Promise((resolve, reject) => {
    const s = ioClient(url, { transports: ['websocket'], timeout: 5000 });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

function emitAck(socket, event, payload = {}) {
  return new Promise((resolve) => {
    socket.emit(event, payload, resolve);
  });
}

async function testIncrementalSha256() {
  const cases = [
    Buffer.alloc(0),
    Buffer.from('abc'),
    crypto.randomBytes(55),
    crypto.randomBytes(56),
    crypto.randomBytes(64),
    crypto.randomBytes(65),
    crypto.randomBytes(100 * 1024 + 37),
    crypto.randomBytes(3 * 1024 * 1024 + 19),
  ];

  for (const buf of cases) {
    const expected = crypto.createHash('sha256').update(buf).digest('hex');
    const hasher = createSha256();
    // Feed in awkward unaligned chunks to test buffering thoroughly
    const step = 17_321;
    for (let i = 0; i < buf.length; i += step) {
      hasher.update(buf.subarray(i, Math.min(i + step, buf.length)));
    }
    const actual = hasher.digestHex();
    assert.equal(actual, expected, `SHA-256 mismatch for length ${buf.length}`);
  }
}

async function run() {
  const passed = [];
  const pass = (name, detail = '') => {
    console.log(`  [PASS] ${name}${detail ? ` — ${detail}` : ''}`);
    passed.push(name);
  };

  console.log('\nRunning LocalDrop v2.0 WebRTC Signaling & Integrity Verification...\n');

  // 1. Verify zero-dependency incremental SHA-256 implementation against Node crypto
  await testIncrementalSha256();
  pass('Incremental SHA-256 (client/src/lib/sha256.js) matches Node crypto across 8 edge cases');

  // 1b. Verify Nearby room grouping for local LAN/localhost vs separate public WAN IPs
  assert.equal(makeNearbyRoomId('127.0.0.1'), makeNearbyRoomId('172.20.10.1'));
  assert.equal(makeNearbyRoomId('127.0.0.1'), makeNearbyRoomId('192.168.1.42'));
  assert.equal(makeNearbyRoomId('203.0.113.10'), makeNearbyRoomId('203.0.113.10'));
  assert.notEqual(makeNearbyRoomId('203.0.113.10'), makeNearbyRoomId('198.51.100.20'));
  pass('Nearby room groups localhost + LAN/hotspot IPs together while separating different public IPs');

  // 2. Verify production frontend build exists & has no external CDN dependencies
  const distIndex = path.resolve('dist/index.html');
  assert.ok(fs.existsSync(distIndex), 'dist/index.html missing — run npm run build first');
  const html = fs.readFileSync(distIndex, 'utf8');
  assert.ok(html.includes('LocalDrop'));
  assert.ok(!html.includes('fonts.googleapis.com'));
  pass('Static frontend build verified (ready for Cloudflare Pages)');

  // 3. Spawn signaling server
  const child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: String(TEST_PORT), CORS_ORIGINS: '*' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d.toString()));

  try {
    await waitForServer(BASE_URL);
    const health = await (await fetch(`${BASE_URL}/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.mode, 'webrtc-signaling-only');
    assert.equal(health.fileRelay, false);
    assert.equal(health.fileStorage, false);
    pass('Signaling server online with fileRelay=false & fileStorage=false');

    // 4. Verify ICE config endpoint returns STUN servers
    const iceRes = await (await fetch(`${BASE_URL}/api/ice-config`)).json();
    assert.ok(Array.isArray(iceRes.iceServers) && iceRes.iceServers.length > 0);
    pass('ICE config endpoint serves STUN configuration', `turnEnabled=${iceRes.turnEnabled}`);

    // 5. Confirm server refuses file upload routes (404)
    const uploadTry = await fetch(`${BASE_URL}/api/upload`, {
      method: 'POST',
      body: Buffer.from('not-allowed'),
    });
    assert.equal(uploadTry.status, 404);
    pass('Legacy /api/upload rejected (404) — server never stores files');

    // 6. Connect 3 signaling peers: A, B (same room/nearby), C (different room)
    const [a, b, c] = await Promise.all([
      connectSocket(BASE_URL),
      connectSocket(BASE_URL),
      connectSocket(BASE_URL),
    ]);

    const regA = await emitAck(a, SIGNALING_EVENTS.SESSION_REGISTER, { name: 'iPhone 15' });
    const regB = await emitAck(b, SIGNALING_EVENTS.SESSION_REGISTER, { name: 'Windows Laptop' });
    const regC = await emitAck(c, SIGNALING_EVENTS.SESSION_REGISTER, { name: 'Stranger Tab' });
    assert.ok(regA.ok && regB.ok && regC.ok);
    assert.ok(!('ip' in regA.peer), 'Public peer payload must NOT leak IP address');
    pass('Three peers registered with no IP leakage in public payloads');

    // 7. Nearby auto-discovery
    const nearA = await emitAck(a, SIGNALING_EVENTS.ROOM_JOIN_NEARBY);
    const nearB = await emitAck(b, SIGNALING_EVENTS.ROOM_JOIN_NEARBY);
    assert.equal(nearA.ok, true);
    assert.equal(nearB.ok, true);
    assert.equal(nearA.roomId, nearB.roomId);
    assert.ok(nearB.peers.some((p) => p.name === 'iPhone 15'));
    assert.ok(nearB.peers.some((p) => p.name === 'Windows Laptop'));
    pass('Nearby auto-discovery groups devices on the same network');

    // 8. Private room creation, valid join, and invalid code rejection
    const created = await emitAck(a, SIGNALING_EVENTS.ROOM_CREATE);
    assert.equal(created.ok, true);
    assert.equal(created.roomCode.length, 6);

    const badJoin = await emitAck(b, SIGNALING_EVENTS.ROOM_JOIN, { code: 'ZZZZZZ' });
    assert.equal(badJoin.ok, false);
    assert.equal(badJoin.code, 'ROOM_NOT_FOUND');

    const goodJoin = await emitAck(b, SIGNALING_EVENTS.ROOM_JOIN, { code: created.roomCode });
    assert.equal(goodJoin.ok, true);
    assert.equal(goodJoin.roomId, created.roomId);
    pass('Private room create/join & invalid code rejection verified', `code=${created.roomCode}`);

    // 9. Cross-room authorization guard: C is NOT in A/B's room so SDP/pair MUST be blocked
    const cRoom = await emitAck(c, SIGNALING_EVENTS.ROOM_CREATE);
    assert.notEqual(cRoom.roomId, created.roomId);
    const blockedOffer = await emitAck(c, SIGNALING_EVENTS.WEBRTC_OFFER, {
      targetPeerId: regB.peer.id,
      sdp: { type: 'offer', sdp: 'v=0\r\nfake-sdp' },
    });
    assert.equal(blockedOffer.ok, false);
    const blockedPair = await emitAck(c, SIGNALING_EVENTS.PAIR_REQUEST, {
      targetPeerId: regB.peer.id,
      batchId: 'b-unauth',
      files: [{ id: 'f1', name: 'x.bin', size: 10 }],
    });
    assert.equal(blockedPair.ok, false);
    pass('Cross-room unauthorized SDP offer & pairing request blocked');

    // 10. Binary payloads MUST be rejected on signaling channel
    let binaryRejected = false;
    await new Promise((resolve) => {
      a.once('error', () => {
        binaryRejected = true;
        resolve();
      });
      a.emit(SIGNALING_EVENTS.WEBRTC_ICE_CANDIDATE, Buffer.alloc(1024));
      setTimeout(resolve, 400);
    });
    // Server stayed alive even after rejecting binary packet
    const aliveCheck = await (await fetch(`${BASE_URL}/health`)).json();
    assert.equal(aliveCheck.ok, true);
    pass(
      'Signaling server rejects/ignores binary packets without crashing',
      binaryRejected ? 'error emitted' : 'packet dropped safely'
    );

    // 11. Full pairing approval + lane-tagged SDP offer/answer + ICE relay handshake between A and B
    const reqReceived = new Promise((resolve) => b.once(SIGNALING_EVENTS.PAIR_REQUEST, resolve));
    const pairAck = await emitAck(a, SIGNALING_EVENTS.PAIR_REQUEST, {
      targetPeerId: regB.peer.id,
      batchId: 'batch-1',
      laneCount: 4,
      forceLanOnly: true,
      files: [{ id: 'file-1', name: 'movie.mp4', size: 1024 * 1024 * 120, mimeType: 'video/mp4' }],
    });
    assert.equal(pairAck.ok, true);
    const reqData = await reqReceived;
    assert.equal(reqData.fromPeer.name, 'iPhone 15');
    assert.equal(reqData.files[0].name, 'movie.mp4');
    assert.equal(reqData.laneCount, 4);
    assert.equal(reqData.forceLanOnly, true);

    const respReceived = new Promise((resolve) => a.once(SIGNALING_EVENTS.PAIR_RESPONSE, resolve));
    await emitAck(b, SIGNALING_EVENTS.PAIR_RESPONSE, {
      targetPeerId: regA.peer.id,
      batchId: 'batch-1',
      accepted: true,
    });
    assert.equal((await respReceived).accepted, true);

    const offerReceived = new Promise((resolve) => b.once(SIGNALING_EVENTS.WEBRTC_OFFER, resolve));
    const offerAck = await emitAck(a, SIGNALING_EVENTS.WEBRTC_OFFER, {
      targetPeerId: regB.peer.id,
      lane: 3,
      sdp: { type: 'offer', sdp: 'v=0\r\no=- 123 2 IN IP4 127.0.0.1\r\n' },
      transferId: 'batch-1',
    });
    assert.equal(offerAck.ok, true);
    const offerData = await offerReceived;
    assert.equal(offerData.transferId, 'batch-1');
    assert.equal(offerData.lane, 3);

    const answerReceived = new Promise((resolve) => a.once(SIGNALING_EVENTS.WEBRTC_ANSWER, resolve));
    const ansAck = await emitAck(b, SIGNALING_EVENTS.WEBRTC_ANSWER, {
      targetPeerId: regA.peer.id,
      lane: 3,
      sdp: { type: 'answer', sdp: 'v=0\r\no=- 456 2 IN IP4 127.0.0.1\r\n' },
      transferId: 'batch-1',
    });
    assert.equal(ansAck.ok, true);
    const ansData = await answerReceived;
    assert.equal(ansData.fromPeerId, regB.peer.id);
    assert.equal(ansData.lane, 3);

    const iceReceived = new Promise((resolve) =>
      b.once(SIGNALING_EVENTS.WEBRTC_ICE_CANDIDATE, resolve)
    );
    a.emit(SIGNALING_EVENTS.WEBRTC_ICE_CANDIDATE, {
      targetPeerId: regB.peer.id,
      lane: 2,
      candidate: { candidate: 'candidate:1 1 UDP 2122260223 192.168.1.5 50000 typ host', sdpMid: '0', sdpMLineIndex: 0 },
    });
    const iceData = await iceReceived;
    assert.ok(iceData.candidate.candidate.includes('typ host'));
    assert.equal(iceData.lane, 2);
    pass('Full pairing approval + 4-lane SDP Offer/Answer + ICE candidate handshake verified');

    // 12. Disconnected peer removed automatically
    const leftEvent = new Promise((resolve) => {
      const check = ({ peers }) => {
        if (!peers.some((p) => p.id === regB.peer.id)) {
          a.off(SIGNALING_EVENTS.ROOM_PEERS, check);
          resolve(peers);
        }
      };
      a.on(SIGNALING_EVENTS.ROOM_PEERS, check);
    });
    b.disconnect();
    const afterLeave = await leftEvent;
    assert.equal(afterLeave.length, 1);
    pass('Disconnected peer automatically removed from room');

    a.close();
    c.close();

    console.log(`\nAll ${passed.length} signaling & integrity checks PASSED.\n`);
  } catch (err) {
    console.error('\n[FAIL] Verification failed:', err);
    if (stderr) console.error('--- SERVER STDERR ---\n', stderr);
    process.exitCode = 1;
  } finally {
    child.kill('SIGTERM');
    await sleep(300);
  }
}

run();
