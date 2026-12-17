/**
 * Represents the exhaustive list of discrete event types emitted or consumed
 * during the lifecycle of a real-time collaborative cryptographic room.
 * Includes network connection status, participant activity, key negotiation, and decoupled decryption states.
 */
export type RoomEventType =
  | 'ROOM_CONNECTED'
  | 'ROOM_DISCONNECTED'
  | 'ROOM_CREATED'
  | 'GUEST_JOINED'
  | 'PARTICIPANT_PRESENCE'
  | 'SIGNATURE_RECEIVED'
  | 'TRANSACTION_FINALIZED'
  | 'SECURITY_ALERT'
  | 'ERROR'
  | 'RAW_MESSAGE'
  | 'STATE_SYNC_DECRYPTED'
  | 'NEW_PARTIAL_DECRYPTED'
  | 'DECRYPTION_ERROR'
  | 'SESSION_CONNECTED'
  | 'ROLE_UPDATE'
  | 'ROOM_CLOSED'
  | 'LOCK_UPDATED'
  | 'PROTOCOL_ERROR'
  | 'LABELS_DECRYPTED'
  | 'ROOM_RENAMED_DECRYPTED'
  | 'LOG_UPDATE_DECRYPTED'
  | 'CONNECTIONS_DECRYPTED'
  | 'WHITELIST_DECRYPTED'
  | 'PARTICIPANTS_DECRYPTED'
  | 'TX_FINALIZED_DECRYPTED'
  | 'STATE_CHANGED'
  | 'TOGGLE_LOCK'
  | 'UPDATE_LABEL'
  | 'UPDATE_ADDRESS_LABEL'
  | 'ADDRESS_LABELS_DECRYPTED'
  | 'THRESHOLD_MET'
  | 'REGISTER_ROLE'
  | 'AUTH_ROLE'
  | 'ROLE_REGISTERED_SUCCESS'
  | 'CONSTRAINT_UPDATE'
  | 'NEW_NONCE_DECRYPTED'
  | 'NONCE_RECEIVED'
  | 'AGGREGATE_PSBT_DECRYPTED'
  | 'NONCE_THRESHOLD_MET'
  | 'KEY_ORIGIN_DECRYPTED'
  | 'DESCRIPTOR_PUBLISHED_DECRYPTED'
  | 'DESCRIPTOR_ATTESTED_DECRYPTED'
  | 'KEY_ORIGIN_RECEIVED'
  | 'DESCRIPTOR_ATTESTED'
  | 'ERROR_POLICY_VIOLATION';

/**
 * Common environmental metadata attached to every room event.
 * Provides the localized context required to route, validate, or audit a payload.
 */
export interface BaseEventContext {
  /** Unique identifier of the specific room where the event originated, or null if out-of-room scope. */
  roomId: string | null;
  /** Unique session identifier mapping to the active client connection lifecycle. */
  sessionId: string | null;
  /** The localized administrative or access authorization tier of the event emitter. */
  role: 'coordinator' | 'guest' | 'unknown';
  /** The target cryptographic network context used to validate signatures and transactional states. */
  network: 'mainnet' | 'testnet' | 'signet' | null;
  /** High-precision Unix timestamp recorded at the exact moment the event payload was constructed. */
  timestamp: number;
  /** The room type. */
  roomType: 'psbt' | 'descriptor' | null
}

/**
 * Represents an individual event emitted inside a live collaboration room session workspace.
 */
export interface RoomEvent {
  /** The distinct string identifier classifying the event category. */
  type: RoomEventType;
  /** Optional contextual payload structure matching the unique demands of the event type. */
  payload?: any;
}

/**
 * Defines the cryptographically enforced access control flags bound to a specific URL fragment token.
 */
export interface RoleConstraints {
  /** Cryptographic nonce to prevent token collision and ensure uniqueness. */
  tokenId?: string;
  /** If false, the relay blocks uploads (signatures, nonces, key origins, attestations) from this session. */
  canContribute: boolean;
  /** If false, the client UI strips the ability to export the unencrypted PSBT or Descriptor. */
  canExportPayload: boolean;
  /** If false, the client UI strips the ability to download the unencrypted Audit Log or CSVs. */
  canExportAudit: boolean;
  canViewDetails: boolean;
  canViewSigners: boolean;
  canShareSession: boolean;
}

export type RoomType = 'psbt' | 'descriptor';

export type DescriptorScriptType =
  | 'sh-sortedmulti'       // Legacy P2SH
  | 'sh-wsh-sortedmulti'   // Nested SegWit (P2SH-P2WSH)
  | 'wsh-sortedmulti'      // Native SegWit (P2WSH)
  | 'tr-sortedmulti_a'     // Taproot Script-Path M-of-N (P2TR)
  | 'tr-musig';            // Taproot MuSig2 Key-Path N-of-N (P2TR)

export interface DescriptorPolicy {
  scriptType: DescriptorScriptType | 'custom';
  threshold: number;
  totalCosigners: number;
}

export interface KeyOriginRecord {
  /** 8-char hex master fingerprint (e.g. "af4b013d") */
  fingerprint: string;
  /** Derivation path (e.g. "m/48'/0'/0'/2'") */
  derivationPath: string;
  /** Extended public key (xpub / tpub / Zpub / etc.) */
  xpub: string;
  /** Optional label or device hint (e.g. "Coldcard Mk4") */
  label?: string;
}

export interface DescriptorAttestationRecord {
  /** 8-char hex master fingerprint of the attesting signer */
  fingerprint: string;
  /** BIP-380 checksum of the canonical descriptor verified by this signer */
  canonicalChecksum: string;
  /** Client-side verification timestamp */
  verifiedAt: number;
  /** Optional note or device confirmation method */
  note?: string;
}
