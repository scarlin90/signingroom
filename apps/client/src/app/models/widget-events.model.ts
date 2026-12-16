export interface BaseEventContext {
  roomId: string | null;
  sessionId: string | null;
  role: 'coordinator' | 'guest' | 'unknown';
  network: 'bitcoin' | 'testnet' | 'signet' | null;
  roomType: 'psbt' | 'descriptor' | null;
  timestamp: number;
}

export interface RoomCreatedPayload {
  roomId: string;
  network: string;
  roomType: 'psbt' | 'descriptor';
}

export type PrivacySection =
  | 'transaction-overview'
  | 'transaction-proposal'
  | 'signers'
  | 'transaction-details';
export type PrivacyState = 'blurred' | 'reveal-all' | 'reveal-section' | 'hidden';

export interface ModalViewedPayload {
  modalName: string;
  context?: string;
}

export interface PrivacyToggledPayload {
  section: PrivacySection;
  state: PrivacyState;
}

export interface RoomRenamedPayload {
  newName: string;
}

export interface DataCopiedPayload {
  dataType:
    | 'room-id'
    | 'session-id'
    | 'decryption-key'
    | 'admin-token'
    | 'share-link'
    | 'share-link-full'
    | 'final-hex'
    | 'tx-id'
    | 'canonical-descriptor'
    | 'key-xpub'
    | 'first-receive-address';
}

export interface DownloadTriggeredPayload {
  fileType: 'audit-log' | 'csv' | 'unsigned-psbt' | 'descriptor' | 'qr-code-image';
}

export interface RoomStateChangedPayload {
  state: 'locked' | 'unlocked' | 'closed';
}

export interface QrStateChangedPayload {
  includesKey: boolean;
  isRevealed: boolean;
}

export interface FountainFormatChangedPayload {
  format: 'ur' | 'bbqr';
}

export interface FountainStateChangedPayload {
  isRevealed: boolean;
  format: 'ur' | 'bbqr';
}

export interface PsbtImportedPayload {
  method: 'scan' | 'upload' | 'scan-nonce' | 'upload-nonce';
}

export interface TransactionViewChangedPayload {
  view: 'inputs' | 'outputs';
}

export interface DestinationVerifiedPayload {
  type: 'input' | 'output';
  address: string | 'batch';
  isVerified: boolean;
}

export interface ParticipantPresencePayload extends BaseEventContext {
  action: 'joined' | 'left';
  participantId: string;
  participantRole: string; // 'coordinator' | 'guest'
  displayName?: string;
}

export interface SignatureReceivedPayload extends BaseEventContext {
  fingerprint: string;
  signerLabel?: string;
  signerSessionId?: string;
  signerName?: string;
}

export interface ParticipantLabelledPayload extends BaseEventContext {
  target: 'self' | 'participant' | 'signer';
  label: string;
  fingerprint?: string;
  participantId?: string;
}

export interface SecurityAlertPayload extends BaseEventContext {
  alertType: 'access_denied';
  severity: 'low' | 'medium' | 'high';
  message: string;
}

export interface AddressLabelledPayload extends BaseEventContext {
  address: string;
  label: string;
}

export interface RoleGeneratedPayload extends BaseEventContext {
  constraints: Record<string, boolean>;
}

export interface PolicyViolationPayload extends BaseEventContext {
  message: string;
}

export interface NonceReceivedPayload {
  fingerprint: string;
  signerLabel?: string;
  signerSessionId?: string;
  signerName?: string;
  noncesReceived: number;
  threshold: number;
}

export interface NoncesAggregatedPayload {
  phase: 'GATHERING_SIGNATURES' | 'READY_TO_BROADCAST';
  noncesReceived: number;
  threshold: number;
}

// --- DESCRIPTOR ROOM PAYLOADS ---

export interface KeyOriginImportedPayload {
  method: 'scan' | 'upload';
  mode: 'key-origin' | 'attestation';
  fingerprint: string;
}

export interface KeyOriginReceivedPayload {
  fingerprint: string;
  derivationPath: string;
  xpub: string;
  signerLabel?: string;
  signerSessionId?: string;
  signerName?: string;
  keyOriginsCount: number;
  expectedCosigners: number;
}

export interface DescriptorPublishedPayload {
  descriptor: string;
  canonicalDescriptor: string;
  checksum: string;
  scriptType: string;
  threshold: number;
  totalCosigners: number;
  keyOriginsCount: number;
}

export interface DescriptorAttestedPayload {
  fingerprint: string;
  canonicalChecksum: string;
  signerLabel?: string;
  signerSessionId?: string;
  signerName?: string;
  attestationsCount: number;
  expectedCosigners: number;
}

export interface DescriptorVerifiedPayload {
  descriptor: string;
  checksum: string;
  policy: any;
  keyOrigins: any[];
  attestations: Record<string, any>;
  roomState: any;
  auditLogCsv: string;
  descriptorCsv: string;
  auditPdfUri: string | null;
}

export interface DescriptorViewChangedPayload {
  view: 'keys' | 'raw';
}