# Instant Download Manager Free — Chrome / Edge Extension (Manifest V3)

Automatically intercepts downloads in Google Chrome or Microsoft Edge and hands them off—along with filename, referrer, cookies, and User-Agent—to your local **Instant Download Manager Free** desktop app.

## Setup (Unpacked Extension)
1. Open Chrome (`chrome://extensions`) or Edge (`edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this `browser-extension` folder (`c:\Work\V\win-dm\browser-extension`).
4. In **Instant Download Manager Free**, open **Settings → Browser Extension** and copy your **Shared Token** (and confirm the port, default `45721`).
5. Click the extension toolbar icon, paste the token, and click **Save Connection**. The badge will switch to **Connected**.

## Security Notes
- The local endpoint in the desktop app binds strictly to `127.0.0.1` and rejects non-loopback peers.
- Every download submission requires the matching `X-IDM-Token` header verified in constant time.
- If the desktop app is offline or the toggle is switched off, downloads gracefully continue inside your browser.
