# LocalDrop v2.0 — Free-Hosted WebRTC Peer-to-Peer File Sharing

**LocalDrop** is an open, zero-cloud-storage peer-to-peer file-sharing web application powered by **WebRTC `RTCDataChannel`** and a tiny **Node.js + Express + Socket.IO signaling server**.

Host it once for free. Whenever you need to share files, open the same HTTPS URL on your **iPhone, Android phone, Windows laptop, or MacBook** — no local Node.js server required on any user device, and **no file bytes ever pass through or get stored on any server**.

---

## Architecture Overview

```text
  [ Device A (Chrome / Safari) ]             [ Device B (Chrome / Safari) ]
        │   ▲                                        │   ▲
        │   │ 1. SDP Offer/Answer & ICE ONLY         │   │
        ▼   │    (JSON metadata over WSS)            ▼   │
      ┌────────────────────────────────────────────────────┐
      │   Signaling Server (Render / Koyeb / Railway)      │
      │   • ZERO file storage • ZERO file relay            │
      │   • Rejects binary payloads & upload routes        │
      └────────────────────────────────────────────────────┘

        ════════════════════════════════════════════════
        2. Encrypted Direct WebRTC RTCDataChannel (P2P)
           Binary ArrayBuffer chunks + backpressure
           + O(1)-RAM incremental SHA-256 verification
        ════════════════════════════════════════════════
```

---

## Key Features

- **True Direct P2P Transfers:** Encrypted WebRTC `RTCDataChannel` sending raw binary `ArrayBuffer` chunks directly between devices.
- **Zero Cloud Storage / Zero Relay on Signaling:** The signaling server rejects binary payloads and only relays presence, room pairing, approval requests, SDP offers/answers, and ICE candidates.
- **Automatic Nearby Discovery + Private Room Codes:**
  - **Nearby (Same Network):** Groups devices sharing the same Wi-Fi/hotspot using an ephemerally salted one-way hash (raw IPs are never leaked to peers).
  - **Private Room (QR or 6-char code):** Works on the same network **or** across different networks (e.g., `K7M-4QP` or scan the client-side QR code).
- **Receiver Approval Required:** Recipient sees sender name, device type, file list, and total size before accepting.
- **Backpressure & Large File Support:**
  - Uses `file.slice()` (only 1 chunk in sender RAM at a time) + `bufferedAmount` / `bufferedAmountLowThreshold`.
  - Configurable chunk sizes (`16 KB`, `64 KB`, `128 KB`, `256 KB`).
  - **Direct Disk Streaming** via the File System Access API on supported browsers (Chrome / Edge desktop) for multi-GB files with minimal RAM.
  - **Honest Fallback:** Browsers without File System Access API (such as **iPhone Safari** and **Firefox**) use a guarded memory fallback (capped at `500 MB` by default) and refuse oversized files rather than crashing the tab.
- **Incremental SHA-256 Verification:** Zero-dependency FIPS 180-4 hasher in O(1) RAM computes checksums on both sender and receiver and verifies via `file-ack` after every file.
- **Real Connection-Type Indicator:** Reads WebRTC `getStats()` to show **`Direct LAN P2P`**, **`Direct P2P (STUN)`**, or **`Relayed (TURN)`**.
- **Optional TURN Support:** STUN is enabled by default for free direct P2P. TURN is optional and disabled unless you configure credentials.

---

## Free-Tier Hosting Options & Real Limitations

### Frontend: **Cloudflare Pages** (Recommended)
- **Bandwidth & Requests:** Unlimited/unmetered for pure static assets (`dist/`).
- **Limits:** 500 builds/month, 20,000 files max, 25 MiB per file (LocalDrop's built bundle is `< 1 MB`).
- **HTTPS:** Automatic global TLS.

### Signaling Server: Choose One (Current Free-Tier Realities)

| Provider | Free Resources | Sleep / Cold Start | WebSocket Notes |
| --- | --- | --- | --- |
| **Render** *(easiest blueprint)* | 512 MB RAM, <1 vCPU, 5 GB/mo bandwidth | Sleeps after **15 min** of inbound HTTP idle (**30–60s cold start**) | Supports `wss://`. First user after sleep waits ~30–60s while client auto-reconnects. |
| **Koyeb** | 512 MB RAM, 0.1 vCPU, 100 GB/mo outbound | Scales to zero after idle | Supports `wss://`. Max **12-hour** continuous WebSocket connection limit. |
| **Railway** | Small monthly free credit (~$1–$5 depending on plan/trial) | Sleeps after **5–10 min** of *outbound* idle | Active WebSocket frames keep it awake — watch credit burn if left open 24/7. |

> **Important:** Because WebRTC transfers bytes directly peer-to-peer, signaling uses **tiny JSON packets (a few KB per transfer)** — so even very small free bandwidth limits easily handle thousands of transfers.

---

## Step-by-Step Free Deployment Guide

### Step 1 — Push this repository to GitHub

```bash
git init
git add .
git commit -m "LocalDrop v2.0 WebRTC P2P"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/localdrop.git
git push -u origin main
```

### Step 2 — Deploy the Signaling Server (Render Free Tier)

1. Go to [render.com](https://render.com) → **New → Blueprint** (or **New → Web Service**).
2. Connect your GitHub repository. If using Blueprint, Render automatically reads [render.yaml](render.yaml).
3. If configuring manually:
   - **Runtime:** Node
   - **Build Command:** `npm install --omit=dev`
   - **Start Command:** `node server/index.js`
   - **Health Check Path:** `/health`
   - **Environment Variables:**
     - `NODE_ENV` = `production`
     - `TRUST_PROXY` = `true`
     - `CORS_ORIGINS` = `*` (lock this down to your Cloudflare Pages URL in Step 4!)
4. Deploy and copy your signaling URL, e.g.:
   `https://localdrop-signaling.onrender.com`
5. Verify it responds by opening `https://localdrop-signaling.onrender.com/health`. You should see `"mode": "webrtc-signaling-only"` and `"fileStorage": false`.

### Step 3 — Deploy the Frontend (Cloudflare Pages Free Tier)

1. Go to [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages → Create → Pages → Connect to Git**.
2. Select your repository and configure:
   - **Framework preset:** `Vite`
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
   - **Environment variable:**
     - `VITE_SIGNALING_SERVER_URL` = `https://localdrop-signaling.onrender.com` *(your URL from Step 2, no trailing slash)*
     - *(Optional)* `VITE_STUN_SERVERS` = `stun:stun.cloudflare.com:3478,stun:stun.l.google.com:19302`
     - *(Optional, only for strict cross-network NATs)* `VITE_TURN_URL`, `VITE_TURN_USERNAME`, `VITE_TURN_CREDENTIAL`
3. Deploy and copy your public URL, e.g.:
   `https://localdrop.pages.dev`

*(Note: `client/public/_redirects` is already included for SPA routing on Cloudflare Pages.)*

### Step 4 — Lock Down CORS (Recommended Security Step)

Go back to Render → your signaling service → **Environment** and change:
```text
CORS_ORIGINS=https://localdrop.pages.dev
```
Save & redeploy.

---

## Local Development & Verification

```bash
npm install
npm run dev      # Signaling server on :3000 + Vite frontend on :5173
```

Run the production build:

```bash
npm run build
```

Run automated verification (SHA-256 math, signaling security, room isolation, binary rejection, disconnect cleanup):

```bash
npm run verify
```

---

## Real-World Network & Browser Caveats

- **iPhone Personal Hotspot (client isolation):** Some iOS versions/carriers isolate *two other* devices connected to the same hotspot. If `Direct LAN P2P` fails to connect between Android and laptop on an iPhone hotspot, try hosting **Windows Mobile Hotspot** on the laptop or connecting to the same Wi-Fi router.
- **Different networks (strict NAT):** STUN enables direct P2P on many home Wi-Fi networks, **but not all** symmetric NATs or mobile carrier networks. If a cross-network transfer times out, configure an optional TURN server (note: TURN relays file bytes and uses relay bandwidth).
- **iPhone Safari & Firefox file size limit:** Neither browser currently exposes the File System Access API (`showSaveFilePicker`), so receiving files is limited by a safe in-memory fallback (`500 MB`). Use Chrome or Edge on desktop for multi-GB streaming straight to disk.
- **Free-tier cold starts:** On Render/Koyeb free plans, the first visitor after idle may see `Connecting…` for 30–60 seconds while the signaling container wakes up. Once connected, file transfers run directly P2P without relying on the server's speed.
- **Optional Privacy Notice:** Nearby auto-discovery groups clients by an ephemerally salted hash of their public IP. If two strangers sit behind the same carrier NAT or office Wi-Fi, use a **Private Room** code and always verify the sender's name before clicking **Accept**.
