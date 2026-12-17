# @signing-room/embed

A framework-agnostic Web Component for integrating the [SigningRoom.io](https://signingroom.io/) Multisig, MuSig2, and Descriptor Coordination Dashboard directly into your web app.

![NPM Version](https://img.shields.io/npm/v/@signing-room/embed)
![License](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)

The Signing Room widget provides an ephemeral, non-custodial, real-time interface for coordinating:
- **PSBT Signing Rooms:** Standard Bitcoin multisig and 2-round MuSig2 Taproot ceremonies (BIP-327 / BIP-373).
- **Descriptor Rooms:** Collaborative remote multisig wallet setup with private hardware xpub collection, canonical BIP-380 checksums, and cryptographic cosigner attestation.

It requires zero framework dependencies and works seamlessly with React, Vue, Angular, or Vanilla JS.

**👉 [View the Live Demo & API Documentation](https://signingroom.io/webcomponent-demo.html)**

## 🚀 Installation

Install via package manager to use with modern build tools like Vite, Webpack, or Next.js:

```bash
# npm
npm install @signing-room/embed

# yarn
yarn add @signing-room/embed
```

Alternatively, you can drop the Web Component bundle directly into your HTML via CDN:

```
<script type="module" src="[https://cdn.jsdelivr.net/npm/@signing-room/embed/index.js](https://cdn.jsdelivr.net/npm/@signing-room/embed/index.js)"></script>
```

## 💻 Usage
Once imported, use the <signing-room> custom element anywhere in your DOM. The same component automatically handles both PSBT Signing Rooms and Descriptor Rooms.
```
<div style="min-height: 650px;">
  <signing-room 
    network="signet" 
    relay-endpoint="https://signingroom.io">
  </signing-room>
</div>
```

**Layout Tip:** The widget is fully responsive but requires a parent container with a minimum height of 600px to properly display the signer dashboard.

### Component Attributes

| Attribute        | Description |
|------------------|-------------|
| `network`        | Sets the Bitcoin network. Options: `bitcoin`, `testnet`, `signet`. (Default: `bitcoin`) |
| `relay-endpoint` | (Required) Sets the relay server URL (also useful for local/self-hosted deployments). |
| `room-type`      | (Optional) Selects the creation context when starting a new room: `psbt` or `descriptor`. (Default: `psbt`). Automatically detected when joining an existing room via `room-id`. |
| `view`           | (Optional) Set to inject to wait for programmatic `loadPsbt()` or `loadDescriptor()` injection from the host app. |
| `room-id`        | (Optional) The public ID of an existing PSBT or Descriptor room to join automatically. |
| `decryption-key` | (Optional) The private decryption key required to unlock the room. |
| `license-token` | (Optional) Signed Ed25519 commercial license token (`srl_...`) to enable white-label mode and remove Community Edition badges/watermarks. |

> **Edition Badge:** Unlicensed / Community Edition deployments automatically display a compact `"Powered by Signing Room® Community Edition"` footer badge in embedded mode. Commercial deployments licensed via the host client configuration omit this badge.

## ⚡ Coordinator Injection API

Commands called before the iframe finishes bootstrapping are queued automatically and flushed once WIDGET_READY fires.

### PSBT Signing Room (loadPsbt)
If your application already holds an Unsigned PSBT in memory, inject it directly to start a signing ceremony without file uploads:

```javascript
// 1. Target the element
const widget = document.querySelector('signing-room');

// 2. Inject the PSBT (Base64)
const base64Psbt = "cHNidP8BAFICAAAA...";
widget.loadPsbt(base64Psbt);
```

### Descriptor Room (loadDescriptor)
Launch a remote multisig wallet setup room with either a structured quorum policy (Standard mode) or a pre-built BIP-380 / Miniscript descriptor string (Custom mode):

```javascript
const widget = document.querySelector('signing-room');

// Standard multisig or MuSig2 policy
widget.loadDescriptor({
  scriptType: 'wsh-sortedmulti', // 'sh-sortedmulti' | 'sh-wsh-sortedmulti' | 'wsh-sortedmulti' | 'tr-sortedmulti_a' | 'tr-musig' | 'custom'
  threshold: 2,
  totalCosigners: 3,
});

// Or Custom Miniscript / pre-built descriptor
widget.loadDescriptor('wsh(sortedmulti(2,[fp1/48h/1h/0h/2h]tpub.../<0;1>/*,[fp2/48h/1h/0h/2h]tpub.../<0;1>/*))#checksum');
```

## 🎧 Webhook Events (Output)

The component emits standard DOM `CustomEvent` objects with payload data attached to event.detail.

```javascript
const widget = document.querySelector('signing-room');

// PSBT Room: Capture final signed transaction & forensic audit artifacts
widget.addEventListener('transactionFinalized', (e) => {
  const data = e.detail;
  console.log('Fully Signed Hex:', data.txHex);
  console.log('Transaction ID:', data.txId);
  console.log('Audit Log (CSV):\n', data.auditLogCsv);
  console.log('PDF Document Data URI:', data.auditPdfUri);
});

// Descriptor Room: Capture fully attested canonical descriptor & audit artifacts
widget.addEventListener('descriptorVerified', (e) => {
  const data = e.detail;
  console.log('Canonical Descriptor:', data.descriptor);
  console.log('BIP-380 Checksum:', data.checksum);
  console.log('Descriptor CSV:\n', data.descriptorCsv);
  console.log('PDF Document Data URI:', data.auditPdfUri);
});

// Catch errors (parsing issues, network mismatches, missing config)
widget.addEventListener('signingError', (e) => {
  console.error('Room Failed:', e.detail.code, e.detail.message);
});

// Track 2-Round MuSig2 ceremonies
widget.addEventListener('nonceReceived', (e) => {
  const { fingerprint, noncesReceived, threshold } = e.detail;
  console.log(`MuSig2 Nonce received from ${fingerprint} (${noncesReceived}/${threshold})`);
});

widget.addEventListener('noncesAggregated', (e) => {
  const { phase, noncesReceived, threshold } = e.detail;
  console.log(`All nonces aggregated (${noncesReceived}/${threshold}) -> Phase: ${phase}`);
});
```

### Universal Event Context
Every event payload (except `signingError`) implicitly includes a `BaseEventContext` object so your host application always knows who triggered the event, in which room, and for which room type:
```
export interface BaseEventContext {
  roomId: string | null;
  sessionId: string | null;
  role: 'coordinator' | 'guest' | 'unknown';
  network: 'bitcoin' | 'testnet' | 'signet' | null;
  roomType: 'psbt' | 'descriptor' | null;
  timestamp: number;
}
```

### Event List
All properties listed below are attached directly to `event.detail` alongside `BaseEventContext`.

#### Core Lifecycle & Security
```
roomCreated: { roomId: string; network: string; roomType: 'psbt' | 'descriptor' }
roleGenerated: { constraints: { canContribute: boolean; canExportPayload: boolean; canExportAudit: boolean; canViewDetails: boolean; canViewSigners: boolean; canShareSession: boolean } }
transactionFinalized: { txId: string; txHex: string; auditPdfUri: string | null; auditLogCsv: string; settlementCsv: string; roomState: RoomState }
descriptorVerified: { descriptor: string; checksum: string; policy: DescriptorPolicy | null; keyOrigins: KeyOriginRecord[]; attestations: Record<string, DescriptorAttestationRecord>; auditPdfUri: string | null; auditLogCsv: string; descriptorCsv: string; roomState: RoomState }
roomStateChanged: { state: 'locked' | 'unlocked' | 'closed' }
participantPresence: { action: 'joined' | 'left'; participantId: string; participantRole: string; displayName?: string }
destinationVerified: { type: 'inputs' | 'outputs'; address: string | 'batch'; isVerified: boolean }
policyViolation: { message: string }
securityAlert: { alertType: 'access_denied'; severity: 'low' | 'medium' | 'high'; message: string }
```

#### PSBT & MuSig2 Ceremony Events
```
nonceReceived: { fingerprint: string; noncesReceived: number; threshold: number; signerLabel?: string; signerSessionId?: string; signerName?: string }
noncesAggregated: { phase: 'GATHERING_SIGNATURES' | 'READY_TO_BROADCAST'; noncesReceived: number; threshold: number }
signatureReceived: { fingerprint: string; signerLabel?: string; signerSessionId?: string; signerName?: string }
psbtImported: { method: 'scan' | 'upload' | 'scan-nonce' | 'upload-nonce' }
addressLabelled: { address: string; label: string }
```

#### Descriptor Room Ceremony Events
```
keyOriginImported: { method: 'scan' | 'upload'; mode: 'key-origin' | 'attestation'; fingerprint: string }
keyOriginReceived: { fingerprint: string; derivationPath: string; xpub: string; signerLabel?: string; signerSessionId?: string; signerName?: string; keyOriginsCount: number; expectedCosigners: number }
descriptorPublished: { descriptor: string; canonicalDescriptor: string; checksum: string; scriptType: string; threshold: number; totalCosigners: number; keyOriginsCount: number }
descriptorAttested: { fingerprint: string; canonicalChecksum: string; signerLabel?: string; signerSessionId?: string; signerName?: string; attestationsCount: number; expectedCosigners: number }
descriptorViewChanged: { view: 'keys' | 'raw' }
```

#### Hardware QR, User Actions & Data Management
```
qrStateChanged: { includesKey: boolean; isRevealed: boolean }
fountainFormatChanged: { format: 'ur' | 'bbqr' }
fountainStateChanged: { isRevealed: boolean; format: 'ur' | 'bbqr' }
addressCopied: { address: string }
dataCopied: { dataType: 'room-id' | 'session-id' | 'decryption-key' | 'admin-token' | 'share-link' | 'share-link-full' | 'final-hex' | 'tx-id' | 'canonical-descriptor' | 'key-xpub' }
downloadTriggered: { fileType: 'audit-log' | 'csv' | 'unsigned-psbt' | 'descriptor' | 'qr-code-image' }
roomRenamed: { newName: string }
participantLabelled: { target: 'self' | 'participant' | 'signer'; label: string; fingerprint?: string; participantId?: string }
```

#### Privacy & UI Telemetry
```
privacyToggled: { section: 'transaction-overview' | 'transaction-proposal' | 'transaction-details' | 'signers' | 'all'; state: 'blurred' | 'reveal-all' | 'reveal-section' | 'hidden' }
modalViewed: { modalName: string; context?: string }
transactionViewChanged: { view: 'inputs' | 'outputs' }
```

## 🏢 Enterprise & Commercial Licensing

[SigningRoom.io](https://signingroom.io/) is fully open-source under the **AGPLv3 License**.

- **Community Use**: Free for everyone. If you modify the code and host it publicly, you must open-source your changes.
- **Commercial Use**: Institutions requiring a Commercial License (AGPL Waiver) to integrate this technology into proprietary, closed-source infrastructure (e.g., internal banking systems, custodial platforms) must contact [Stateless Research Ltd](https://statelessresearch.com/).

### 🔗 Contact Stateless Research for Licensing

Distributed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**.  
If you modify this code and run it over a network, you must release your source code. See `LICENSE` for more information.