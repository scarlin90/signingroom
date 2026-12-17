import { EncryptionEngine } from './crypto/encryption-engine';
import { RelayClient } from './relay/relay-client';
import { RoomStateStore, RoomState } from './relay/room-state-store';
import { RoomFactory, RoomCreationPayload } from './relay/room-factory';
import { RoleConstraints, RoomEvent, RoomEventType, KeyOriginRecord, DescriptorAttestationRecord, DescriptorPolicy, DescriptorScriptType } from './types/client-events';
import { AuditLogOptions, RoomAuditor } from './bitcoin/room-auditor';
import { PsbtUtils, TxDetails, SignerStatus } from './bitcoin/psbt-utils';
import { DescriptorUtils } from './bitcoin/descriptor-utils';
import { Observable, firstValueFrom } from 'rxjs';
import { jsPDF } from 'jspdf';
import { LicenseEngine, STATELESS_RESEARCH_PUBKEY } from './licensing/verifier';
import { VerifiedLicense, LicenseAuditReport } from './licensing/types';
import { LicenseCodec, base64UrlToBytes } from './licensing/codec';

/**
 * Configuration schema for initializing the SigningRoom SDK client.
 */
export interface SigningRoomConfig {
  /** The base URL of the SigningRoom signaling API. */
  apiUrl: string;
  /** Optional version tag to ensure compatibility with backend protocol updates. */
  protocolVersion?: string;
  /** Optional signed Ed25519 binary license token. If omitted or invalid, defaults to Community Edition. */
  licenseToken?: string;

  host?: string;
}

/**
 * The primary entry point for the SigningRoom SDK.
 * Facilitates room orchestration, cryptographic key management, relay coordination,
 * automated state synchronization, and tamper-evident license enforcement.
 */
export class SigningRoomClient {
  public readonly engine: EncryptionEngine;
  public readonly relay: RelayClient;
  public readonly store: RoomStateStore;

  private apiUrl: string;
  private protocolVersion: string;
  private licenseToken?: string;
  private host?: string;
  private _license: VerifiedLicense | null = null;
  private _sessionId: string | null = null;
  private _resumeToken: string | null = null;
  private _role: 'admin' | 'guest' = 'guest';
  private _encryptionKey: string | null = null;
  private _roleToken: string | null = null;
  private _constraints: RoleConstraints | null = null;
  private _joinAttemptId = 0;

  /**
   * Initializes a new SigningRoom client.
   * @param config - The API configuration, license token, and optional protocol versioning.
   */
  constructor(config: SigningRoomConfig) {
    this.apiUrl = config.apiUrl.replace(/\/$/, '');
    this.protocolVersion = config.protocolVersion || '2.0.0';
    this.licenseToken = config.licenseToken;
    this.host = config.host;

    this.engine = new EncryptionEngine();
    this.relay = new RelayClient(this.engine);
    this.store = new RoomStateStore(this.relay.events);

    this.relay.events.on('SESSION_CONNECTED').subscribe((e) => {
      this._sessionId = e.payload;
      this._resumeToken = this.relay.getResumeToken();
    });

    this.relay.events.on('ROLE_UPDATE').subscribe(async (e) => {
      const newRole = e.payload;
      if (this._role === 'guest' && newRole === 'admin') {
        await this.logParticipantAction(
          'Role Claimed Coordinator',
          `Session ID: ${this._sessionId} upgraded`,
          'Coordinator',
        );
      }
      this._role = newRole;
    });

    this.relay.events.on('NEW_PARTIAL_DECRYPTED').subscribe((e) => {
      const progress = this.getSignatureProgress();
      const threshold = this.getThreshold(this.getRoomState());

      this.relay.events.dispatch('SIGNATURE_RECEIVED', {
        fingerprint: e.payload?.fingerprint,
        signaturesReceived: progress.signaturesReceived,
        totalSigners: progress.totalSigners,
      });

      if (this.isThresholdMet()) {
        this.relay.events.dispatch('THRESHOLD_MET', {
          signaturesReceived: progress.signaturesReceived,
          threshold: threshold,
        });
      }
    });

    this.relay.events.on('NEW_NONCE_DECRYPTED' as any).subscribe((e) => {
      const state = this.getRoomState();
      const threshold = this.getThreshold(state);
      const noncesReceived = state?.nonces?.length || 0;

      this.relay.events.dispatch('NONCE_RECEIVED' as any, {
        fingerprint: e.payload?.fingerprint,
        noncesReceived,
        threshold,
      });

      if (
        state?.protocol === 'musig2' &&
        (!state.psbt || state.psbt === '') &&
        threshold > 0 &&
        noncesReceived >= threshold
      ) {
        this.relay.events.dispatch('NONCE_THRESHOLD_MET' as any, {
          noncesReceived,
          threshold,
        });
      }
    });

    this.relay.events.on('KEY_ORIGIN_DECRYPTED').subscribe((e) => {
      const state = this.getRoomState();
      this.relay.events.dispatch('KEY_ORIGIN_RECEIVED', {
        fingerprint: e.payload?.fingerprint,
        record: e.payload?.record,
        keyOriginsCount: Object.keys(state?.keyOrigins || {}).length,
      });
    });

    this.relay.events.on('DESCRIPTOR_ATTESTED_DECRYPTED').subscribe((e) => {
      const state = this.getRoomState();
      this.relay.events.dispatch('DESCRIPTOR_ATTESTED', {
        fingerprint: e.payload?.fingerprint,
        attestation: e.payload?.attestation,
        attestationsCount: Object.keys(state?.attestations || {}).length,
      });
    });
  }

  /**
   * Explicitly resolves and cryptographically validates the license token against the active domain.
   * Called during application bootstrap or lazily executed before room creation/joining.
   */
  public async init(): Promise<VerifiedLicense> {
    return await this.ensureLicense();
  }

  /**
   * Internal lazy resolver to guarantee verified licensing state before any network operation.
   */
  private async ensureLicense(): Promise<VerifiedLicense> {
    if (this._license) {
      return this._license;
    }

    const host =
      this.host ??
      (typeof window !== 'undefined' ? window.location.host : 'localhost');

    this._license = await LicenseEngine.resolve(this.licenseToken, host);
    return this._license;
  }

  /**
   * Retrieves the active license status. Falls back to room-level server-attested tier
   * if connecting as a guest without a local license token.
   */
  public get license(): VerifiedLicense | null {
    if (this._license && this._license.tier !== 'COMMUNITY') {
      return this._license;
    }

    const state = this.getRoomState();
    if (state && (state as any).tier) {
      const roomTier = (state as any).tier;
      return {
        tier: roomTier,
        isValid: roomTier !== 'COMMUNITY',
        payload: {
          tier: roomTier,
          licensee: (state as any).licensee || 'Signing Room Community Edition',
          domain: '*',
          issuedAt: 0,
          expiresAt: 0,
          features: {
            whiteLabel: roomTier !== 'COMMUNITY',
            auditWatermarkRemoved: roomTier !== 'COMMUNITY',
          },
        },
        rawToken: '',
      };
    }

    return this._license;
  }

  public setLicenseToken(token: string) {
    this.licenseToken = token;
    this._license = null;
  }

  /**
   * Retrieves the current role token actively authenticating this session.
   */
  public get currentRoleToken(): string | null {
    return this._roleToken;
  }

  /**
   * Returns a human-readable identifier for the current user's session and role.
   */
  public get userContext(): string {
    return this._role === 'admin' ? 'Coordinator' : `Guest (${this._sessionId || 'Unknown'})`;
  }

  /**
   * Provides an observable stream of room state changes for UI reactivity.
   */
  public onStateChange(): Observable<RoomEvent> {
    return this.relay.events.on('STATE_CHANGED');
  }

  /**
   * Subscribes to specific room events triggered by network operations.
   * @param eventType - The specific event type to listen to (e.g., 'SIGNATURE_RECEIVED')
   * @returns An RxJS Observable yielding the target events.
   */
  public onEvent(eventType: RoomEventType): Observable<RoomEvent> {
    return this.relay.events.on(eventType);
  }

  /**
   * Retrieves the current, synchronized state of the room.
   */
  public getRoomState(): RoomState | null {
    return this.store.getState();
  }

  /**
   * Orchestrates the creation of a new collaborative cryptographic room.
   * Passes the optional signed Ed25519 license token to the server for edge attestation.
   * @param psbtBase64 - The initial, unsigned PSBT string.
   * @param network - The target Bitcoin network (mainnet, testnet, or signet).
   * @param roomName - The display name for the room.
   * @returns The room's access credentials and the default role token.
   */
  public async createRoom(
    psbtBase64: string,
    network: 'bitcoin' | 'testnet' | 'signet',
    roomName = 'Untitled Room',
    protocol?: string
  ) {
    await this.ensureLicense();

    const resolvedProtocol = protocol || this.detectProtocol(psbtBase64);

    const payload = await RoomFactory.prepareCreationPayload(
      this.engine,
      psbtBase64,
      network,
      roomName,
      this.protocolVersion,
      resolvedProtocol,
    );

    this._encryptionKey = payload.localData.encryptionKey;
    const httpBody: any = { 
      ...payload.httpPayload,
    };

    const tokenToSend = this.licenseToken || this._license?.rawToken;
    if (tokenToSend && tokenToSend.startsWith('srl_')) {
      httpBody.licenseToken = tokenToSend;
    }

    const roleToken = crypto.randomUUID().replace(/-/g, '');
    const constraints: RoleConstraints = {
      tokenId: roleToken.substring(0, 8),
      canContribute: true,
      canExportPayload: true,
      canExportAudit: true,
      canViewDetails: true,
      canViewSigners: true,
      canShareSession: true,
    };

    const policyBlob = await this.engine.encrypt(JSON.stringify(constraints), this._encryptionKey);
    const tokenHash = await this.engine.sha256(roleToken);

    httpBody.roleTokens = {
      [tokenHash]: { canUpload: true, policyBlob },
    };

    const res = await fetch(`${this.apiUrl}/api/room`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(httpBody),
    });

    if (!res.ok) throw new Error(`Failed to create room: ${await res.text()}`);

    return { payload, defaultRoleToken: roleToken };
  }

  /**
   * Orchestrates the creation of a new collaborative cryptographic room and joins as coordinator.
   * @param psbtBase64 - The initial, unsigned PSBT string.
   * @param network - The target Bitcoin network (mainnet, testnet, or signet).
   * @param roomName - The display name for the room.
   * @returns The room's access credentials including the admin secret and default role token.
   */
  public async createRoomAndJoin(
    psbtBase64: string,
    network: 'bitcoin' | 'testnet' | 'signet',
    roomName = 'Untitled Room',
    protocol?: string
  ) {
    await this.ensureLicense();
    const { payload, defaultRoleToken } = await this.createRoom(psbtBase64, network, roomName, protocol);

    const connectionEvent = firstValueFrom(this.relay.events.on('ROOM_CONNECTED'));
    const sessionEvent = firstValueFrom(this.relay.events.on('SESSION_CONNECTED'));
    const stateSyncEvent = firstValueFrom(this.relay.events.on('STATE_SYNC_DECRYPTED'));

    const wsUrl = this.apiUrl.replace(/^http/, 'ws');
    this.store.init(payload.localData.roomId, this.protocolVersion);
    await this.relay.joinRoom(
      wsUrl,
      payload.localData.roomId,
      payload.localData.encryptionKey,
      this.protocolVersion,
    );

    await connectionEvent;
    await sessionEvent;
    await stateSyncEvent;

    this._roleToken = defaultRoleToken;
    this._constraints = {
      canContribute: true,
      canExportPayload: true,
      canExportAudit: true,
      canViewDetails: true,
      canViewSigners: true,
      canShareSession: true,
    };

    const detailText = 'Allowed: Sign, PSBT, Audit, TxDetails, Signers, Share';
    await this.logParticipantAction('User Joined', detailText);

    const roleEvent = firstValueFrom(this.relay.events.on('ROLE_UPDATE'));
    this.relay.claimCoordinator(payload.httpPayload.adminToken);
    await roleEvent;

    return {
      roomId: payload.localData.roomId,
      encryptionKey: payload.localData.encryptionKey,
      adminSecret: payload.localData.adminSecret,
      encryptedAdminToken: payload.httpPayload.adminToken,
      defaultRoleToken,
    };
  }

  /**
   * Connects to an existing collaborative room and authenticates the session.
   * @param roomId - The public ID of the room.
   * @param encryptionKeyOrFragment - The base encryption key, OR a full URL fragment (e.g., '#key:role').
   * @param explicitRoleToken - (Optional) The specific role token. Use this for clean programmatic integration.
   */
  public async joinRoom(
    roomId: string,
    encryptionKeyOrFragment: string,
    explicitRoleToken?: string,
  ) {
    await this.ensureLicense();

    let fbek = encryptionKeyOrFragment;
    let roleToken = explicitRoleToken || null;

    if (!explicitRoleToken && encryptionKeyOrFragment.includes(':')) {
      const parsed = this.parseFragment(encryptionKeyOrFragment);
      fbek = parsed.fbek;
      roleToken = parsed.roleToken;
    } else {
      fbek = decodeURIComponent(fbek.replace(/^#/, '')).replace(/ /g, '+');
      if (roleToken) {
        roleToken = decodeURIComponent(roleToken).replace(/ /g, '+');
      }
    }

    this._encryptionKey = fbek;
    this._roleToken = roleToken;

    const attemptId = ++this._joinAttemptId;

    const connectionEvent = firstValueFrom(this.relay.events.on('ROOM_CONNECTED'));
    const sessionEvent = firstValueFrom(this.relay.events.on('SESSION_CONNECTED'));
    const stateSyncEvent = firstValueFrom(this.relay.events.on('STATE_SYNC_DECRYPTED'));

    const wsUrl = this.apiUrl.replace(/^http/, 'ws');
    this.store.init(roomId, this.protocolVersion);

    const isReconnecting = this._sessionId !== null && (this._resumeToken !== null || this._sessionId.includes(':'));
    await this.relay.joinRoom(
      wsUrl,
      roomId,
      this._encryptionKey,
      this.protocolVersion,
      this._sessionId,
      this._resumeToken,
    );

    await connectionEvent;
    await sessionEvent;
    await stateSyncEvent;

    // Discard stale suspended joinRoom() calls from earlier failed reconnect attempts
    if (attemptId !== this._joinAttemptId) {
      return;
    }

    let detailText = '';

    if (this._roleToken) {
      const constraintPromise = firstValueFrom(this.relay.events.on('CONSTRAINT_UPDATE' as any));
      
      this.relay.send('AUTH_ROLE', { token: this._roleToken });

      try {
        const cUpdate = await Promise.race([
          constraintPromise,
          new Promise<any>((_, reject) => setTimeout(() => reject(new Error('Auth Timeout')), 5000))
        ]);

        const policyBlob = cUpdate.payload?.policyBlob || (typeof cUpdate.payload === 'string' ? cUpdate.payload : null);

        if (policyBlob) {
          const decryptedRole = await this.engine.decrypt(policyBlob, this._encryptionKey);
          const constraints: RoleConstraints = JSON.parse(decryptedRole);
          this._constraints = constraints;

          detailText = this.formatAllowedCapabilities(constraints);
        } 
      } catch (e) {
        console.error('[SDK] Failed to authenticate role token during join', e);
        detailText = 'Allowed: Unknown (Error/Revoked)';
      }
    } else {
      detailText = 'Legacy Guest Access';
    }

    const logAction = isReconnecting ? 'Session Reconnected' : 'User Joined';
    await this.logParticipantAction(logAction, detailText);
  }

  public async createDescriptorRoom(
    network: 'bitcoin' | 'testnet' | 'signet',
    roomName = 'Untitled Wallet Setup',
    initialDescriptor?: string,
    descriptorPolicy?: DescriptorPolicy,
  ) {
    await this.ensureLicense();

    const payload = await RoomFactory.prepareDescriptorCreationPayload(
      this.engine,
      network,
      roomName,
      this.protocolVersion,
      initialDescriptor,
      descriptorPolicy,
    );

    this._encryptionKey = payload.localData.encryptionKey;
    const httpBody: any = { ...payload.httpPayload };

    const tokenToSend = this.licenseToken || this._license?.rawToken;
    if (tokenToSend && tokenToSend.startsWith('srl_')) {
      httpBody.licenseToken = tokenToSend;
    }

    const roleToken = crypto.randomUUID().replace(/-/g, '');
    const constraints: RoleConstraints = {
      tokenId: roleToken.substring(0, 8),
      canContribute: true,
      canExportPayload: true,
      canExportAudit: true,
      canViewDetails: true,
      canViewSigners: true,
      canShareSession: true,
    };

    const policyBlob = await this.engine.encrypt(JSON.stringify(constraints), this._encryptionKey);
    const tokenHash = await this.engine.sha256(roleToken);

    httpBody.roleTokens = {
      [tokenHash]: { canUpload: true, policyBlob },
    };

    const res = await fetch(`${this.apiUrl}/api/room`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(httpBody),
    });

    if (!res.ok) throw new Error(`Failed to create descriptor room: ${await res.text()}`);

    return { payload, defaultRoleToken: roleToken };
  }

  public async createDescriptorRoomAndJoin(
    network: 'bitcoin' | 'testnet' | 'signet',
    roomName = 'Untitled Wallet Setup',
    initialDescriptor?: string,
    descriptorPolicy?: DescriptorPolicy,
  ) {
    await this.ensureLicense();
    const { payload, defaultRoleToken } = await this.createDescriptorRoom(
      network,
      roomName,
      initialDescriptor,
      descriptorPolicy,
    );

    const connectionEvent = firstValueFrom(this.relay.events.on('ROOM_CONNECTED'));
    const sessionEvent = firstValueFrom(this.relay.events.on('SESSION_CONNECTED'));
    const stateSyncEvent = firstValueFrom(this.relay.events.on('STATE_SYNC_DECRYPTED'));

    const wsUrl = this.apiUrl.replace(/^http/, 'ws');
    this.store.init(payload.localData.roomId, this.protocolVersion);
    await this.relay.joinRoom(
      wsUrl,
      payload.localData.roomId,
      payload.localData.encryptionKey,
      this.protocolVersion,
    );

    await connectionEvent;
    await sessionEvent;
    await stateSyncEvent;

    this._roleToken = defaultRoleToken;
    this._constraints = {
      canContribute: true,
      canExportPayload: true,
      canExportAudit: true,
      canViewDetails: true,
      canViewSigners: true,
      canShareSession: true,
    };

    await this.logParticipantAction('User Joined', 'Coordinator initialized Descriptor Room');

    const roleEvent = firstValueFrom(this.relay.events.on('ROLE_UPDATE'));
    this.relay.claimCoordinator(payload.httpPayload.adminToken);
    await roleEvent;

    return {
      roomId: payload.localData.roomId,
      encryptionKey: payload.localData.encryptionKey,
      adminSecret: payload.localData.adminSecret,
      encryptedAdminToken: payload.httpPayload.adminToken,
      defaultRoleToken,
    };
  }

   /**
    * Manually restores a session ID and its cryptographic resumption token
    * (useful for recovering identity across hard page reloads or network drops).
    * Must be called prior to joinRoom().
    * @param sessionId - The 4-character session ID to restore (or a composite "ID:TOKEN" string).
    * @param resumeToken - The secret resumption token issued on initial connection.
    * */
  public restoreSessionId(sessionId: string, resumeToken?: string | null) {
    if (sessionId.includes(':')) {
      const [idPart, tokenPart] = sessionId.split(':');
      this._sessionId = idPart;
      this._resumeToken = tokenPart || resumeToken || null;
    } else {
      this._sessionId = sessionId;
      if (resumeToken !== undefined) {
        this._resumeToken = resumeToken;
      }
    }
    this.relay.setResumeToken(this._resumeToken);
  }

  /**
   * Returns the cryptographic session resumption token issued by the relay for the active session (F4).
  */
  public getResumeToken(): string | null {
    return this._resumeToken || this.relay.getResumeToken();
  }

  /**
   * Updates the display name of the room.
   * @param name - The new room name.
   */
  public async setRoomName(name: string) {
    const confirmation = this.waitForEvent('ROOM_RENAMED_DECRYPTED');
    await this.relay.renameRoom(name, this.userContext);
    await confirmation;
  }

  /**
   * Toggles the room's locked status to restrict participant access.
   * @param isLocked - Boolean toggle for room lock.
   */
  public async toggleLock(isLocked: boolean) {
    const confirmation = this.waitForEvent('LOCK_UPDATED');
    await this.relay.toggleLock(isLocked, this.userContext);
    await confirmation;
  }

  /**
   * Uploads a public nonce (Round 1) to the room for the specified hardware wallet.
   * @param noncePsbtBase64 - The PSBT payload containing the 0x1b proprietary fields.
   * @param fingerprint - The hardware device's master key fingerprint.
   */
  public async uploadNonce(noncePsbtBase64: string, fingerprint: string) {
    const confirmation = this.waitForEvent('NEW_NONCE_DECRYPTED');
    await this.relay.uploadNonce(noncePsbtBase64, fingerprint, this.userContext);
    await confirmation;
  }

  /**
   * Overwrites the room's Base PSBT with a newly aggregated transaction.
   * Only the Coordinator can execute this to transition the room to Round 2.
   * @param aggregatePsbtBase64 - The PSBT containing the aggregated 0x1b nonce.
   */
  public async publishAggregatePsbt(aggregatePsbtBase64: string) {
    const confirmation = this.waitForEvent('AGGREGATE_PSBT_DECRYPTED');
    await this.relay.publishAggregatePsbt(aggregatePsbtBase64, this.userContext);
    await confirmation;
  }

  /**
   * Merges all collected Round 1 public nonces into the room's transient setup PSBT
   * and publishes the aggregated PSBT to transition the room into Round 2 (signing phase).
   * Only the Coordinator can execute this.
   * @returns The normalized Base64 aggregate PSBT published to the room.
   */
  public async aggregateMuSig2Nonces(): Promise<string> {
    const state = this.getRoomState();
    if (!state || !state.transientPsbt) {
      throw new Error('Cannot aggregate nonces: No transient setup PSBT found in room state.');
    }

    let mergedNoncePsbt = state.transientPsbt;
    for (const noncePsbt of state.nonces || []) {
      mergedNoncePsbt = PsbtUtils.merge(mergedNoncePsbt, noncePsbt);
    }

    await this.publishAggregatePsbt(mergedNoncePsbt);
    return mergedNoncePsbt;
  }

  /**
   * Uploads a partial signature to the room for the specified hardware wallet.
   * @param psbtBase64 - The partial PSBT payload.
   * @param fingerprint - The hardware device's master key fingerprint.
   */
  public async uploadSignature(psbtBase64: string, fingerprint: string) {
    const confirmation = this.waitForEvent('NEW_PARTIAL_DECRYPTED');
    await this.relay.uploadSignature(psbtBase64, fingerprint, this.userContext);
    await confirmation;
  }

  /**
   * Records a secure audit trail event for the current room state.
   * @param action - Human-readable label of the action.
   * @param detail - Supplementary information about the action.
   * @param overrideRole - Optional role override for audit reporting.
   */
  public async logParticipantAction(action: string, detail: string, overrideRole?: string) {
    const roleContext = overrideRole || this.userContext;

    const blob = await this.relay.createSecureLogBlob(action, detail, roleContext);
    this.relay.send('LOG_ACTION', { encryptedLogBlob: blob });
  }

  /**
   * Updates the display name for the current participant session.
   * @param name - The new display name.
   */
  public async setDisplayName(name: string) {
    const confirmation = this.waitForEvent('PARTICIPANTS_DECRYPTED');
    await this.relay.setDisplayName(name);
    await this.logParticipantAction('Participant Identified', `Identified as '${name}'`);
    await confirmation;
  }

  /**
   * Assigns a human-readable label to a UTXO address.
   * @param address - The raw Bitcoin address.
   * @param label - The label to apply.
   */
  public async setAddressLabel(address: string, label: string) {
    const confirmation = this.waitForEvent('ADDRESS_LABELS_DECRYPTED');
    await this.relay.updateAddressLabel(address, label, this.userContext);
    await confirmation;
  }

  /**
   * Assigns a human-readable label to a hardware device fingerprint.
   * @param fingerprint - The master key fingerprint.
   * @param label - The label to apply.
   */
  public async setSignerLabel(fingerprint: string, label: string) {
    const confirmation = this.waitForEvent('LABELS_DECRYPTED');
    await this.relay.updateSignerLabel(fingerprint, label, this.userContext);
    await confirmation;
  }

  /**
   * Closes the room session, ejecting all participants and wiping temporary relay state.
   * Only the Coordinator can execute this.
   */
  public async closeRoom() {
    const confirmation = this.waitForEvent('ROOM_CLOSED');
    this.relay.closeRoom();
    await confirmation;
  }

  /**
   * Generates a CSV-formatted export of the current audit trail.
   * @returns A CSV string containing the room's event history.
   */
  public getAuditLogCsv(): string {
    const state = this.getRoomState();
    if (!state) return '';
    return RoomAuditor.getAuditLogCsvData(state);
  }

  public getSettlementCsvData(): string {
    const state = this.getRoomState();
    if (!state) return '';

    if (state.roomType === 'descriptor') {
      return RoomAuditor.getDescriptorCsvData(state);
    }

    const tx = this.getTxDetails(state);
    const signers = this.getSignersStatus(state);
    if (!tx) return '';

    return RoomAuditor.getSettlementCsvData(state, tx, signers);
  }

  public async getAuditLogPdf(options?: AuditLogOptions): Promise<{ doc: any; filename: string }> {
    const state = this.getRoomState();
    const tx = this.getTxDetails(state);
    const signers = this.getSignersStatus(state);
    const finalHex = this.getFinalTransactionHex();

    if (!state) throw new Error('No state available for audit report.');

    return await RoomAuditor.generateAuditPdf(
      new jsPDF(), 
      state, 
      tx, 
      signers, 
      finalHex, 
      {
        ...options,
        license: this.license,
      }
    );
  }

  /**
   * Updates the whitelist allowlist. Handles both single addresses and batches,
   * automatically formatting the audit log appropriately.
   * @param addresses - Array of addresses to add or remove.
   * @param remove - Toggle to either add (false) or remove (true) addresses.
   */
  public async updateWhitelist(addresses: string[], remove: boolean = false) {
    if (!addresses || addresses.length === 0) return;

    const state = this.getRoomState();
    const currentList = state?.whitelist || [];
    let newList: string[] = [];

    if (remove) {
      newList = currentList.filter((a) => !addresses.includes(a));
    } else {
      newList = Array.from(new Set([...currentList, ...addresses]));
    }

    if (currentList.length === newList.length) return;

    let detail = '';
    if (addresses.length === 1) {
      const address = addresses[0];
      const shortAddr = address.length > 5 ? address.slice(-5) : address;
      const actionWord = remove ? 'Removed' : 'Added';
      detail = `${actionWord} ...${shortAddr} to whitelist`;
    } else {
      const actionWord = remove ? 'Removed' : 'Verified';
      detail = `${actionWord} ${addresses.length} batch address(es)`;
    }

    const confirmation = this.waitForEvent('WHITELIST_DECRYPTED');
    await this.relay.updateWhitelist(newList, detail, this.userContext);
    await confirmation;
  }

  /**
   * Finalizes the PSBT, updates local state, and automatically broadcasts
   * the finalized transaction to the room so all participants sync.
   * Guarantees the forensic audit log is sealed before resolving.
   * @returns A Promise resolving to the finalized hex and transaction ID, or null if the PSBT is invalid.
   */
  public async finalizeTransaction(): Promise<{ hex: string; txId: string } | null> {
    const state = this.getRoomState();
    if (!state) return null;

    const result = PsbtUtils.finalizeTx(state.psbt);

    if (result) {
      this.store.update((s) => ({ ...s!, finalTxHex: result.hex, finalTxId: result.txId }));

      const confirmation = this.waitForState((s) =>
        s.auditLog.some((log) => log.event === 'Tx Finalized'),
      );

      await this.relay.broadcastFinalization(result.hex, result.txId, this.userContext);
      await confirmation;
    }

    return result;
  }

  /**
   * Returns the finalized transaction hex if the threshold has been reached.
   */
  public getFinalTransactionHex(): string | null {
    const state = this.store.getState();
    return state?.finalTxHex || null;
  }

  public async uploadKeyOrigin(record: KeyOriginRecord) {
    const confirmation = this.waitForEvent('KEY_ORIGIN_DECRYPTED');
    await this.relay.uploadKeyOrigin(record, this.userContext);
    await confirmation;
  }

  public async publishDescriptor(descriptor: string, canonicalDescriptor?: string | null) {
    const resolvedCanonical =
      canonicalDescriptor ?? DescriptorUtils.addChecksum(descriptor);
    const confirmation = this.waitForEvent('DESCRIPTOR_PUBLISHED_DECRYPTED');
    await this.relay.publishDescriptor(descriptor, resolvedCanonical, this.userContext);
    await confirmation;
  }

  public async attestDescriptor(fingerprint: string, canonicalChecksum?: string, note?: string) {
    const state = this.getRoomState();
    const targetDescriptor = state?.canonicalDescriptor || state?.descriptor;
    if (!targetDescriptor) {
      throw new Error('Cannot attest: No descriptor has been published in this room.');
    }

    const checksum = canonicalChecksum || DescriptorUtils.getChecksum(targetDescriptor);
    const attestation: DescriptorAttestationRecord = {
      fingerprint: fingerprint.toLowerCase(),
      canonicalChecksum: checksum,
      verifiedAt: Date.now(),
      note,
    };

    const confirmation = this.waitForEvent('DESCRIPTOR_ATTESTED_DECRYPTED');
    await this.relay.attestDescriptor(attestation, this.userContext);
    await confirmation;
  }

  public getDescriptorProgress(): {
    keyOriginsCount: number;
    attestationsCount: number;
    hasDescriptor: boolean;
    allAttested: boolean;
  } {
    const state = this.getRoomState();
    const targetDescriptor = state?.canonicalDescriptor || state?.descriptor || null;
    const hasDescriptor = Boolean(targetDescriptor);

    const fpSet = new Set<string>(Object.keys(state?.keyOrigins || {}));
    if (targetDescriptor) {
      for (const extracted of DescriptorUtils.extractKeyOrigins(targetDescriptor)) {
        fpSet.add(extracted.fingerprint);
      }
    }

    const keyFps = Array.from(fpSet);
    const attFps = Object.keys(state?.attestations || {});
    const allAttested =
      hasDescriptor && keyFps.length > 0 && keyFps.every((fp) => attFps.includes(fp));

    return {
      keyOriginsCount: keyFps.length,
      attestationsCount: attFps.length,
      hasDescriptor,
      allAttested,
    };
  }

  /**
   * Gracefully closes the connection to the relay server.
   */
  public disconnect() {
    this.relay.gracefullyDisconnect(null);
  }

  /**
   * Returns the current progress of the signing ceremony.
   * Extracts the total hardware signers from the PSBT script and compares to received signatures.
   * @returns Signature progress metrics.
   */
  public getSignatureProgress(): { totalSigners: number; signaturesReceived: number } {
    const state = this.getRoomState();
    if (!state || !state.psbt) return { totalSigners: 0, signaturesReceived: 0 };

    const analysis = PsbtUtils.analyze(state.psbt);

    return {
      totalSigners: analysis?.signerCount || 0,
      signaturesReceived: state.signatures.length,
    };
  }

  /**
   * Dynamically evaluates if the aggregated PSBT has met the required script threshold.
   * @returns True if the transaction can be finalized.
   */
  public isThresholdMet(): boolean {
    const state = this.getRoomState();
    if (!state || !state.psbt) return false;

    const threshold = this.getThreshold(state);
    if (threshold > 0 && state.signatures.length < threshold) {
      return false;
    }

    return PsbtUtils.finalizeTx(state.psbt) !== null;
  }

  /**
   * Calculates how many signatures are still required to finalize the transaction.
   * @param threshold The mathematical threshold of the script (e.g., 3 for a 3-of-5).
   * @returns The number of remaining signatures needed (minimum 0).
   */
  public getSignaturesRemaining(threshold: number): number {
    const state = this.getRoomState();
    if (!state) return threshold;

    const remaining = threshold - state.signatures.length;
    return Math.max(0, remaining);
  }

  /**
   * Returns full parsed transaction details (Inputs, Outputs, Fees).
   */
  public getTransactionDetails() {
    const state = this.getRoomState();
    if (!state || !state.psbt) return null;
    return PsbtUtils.parseTxDetails(state.psbt, state.network);
  }

  /** Returns the list of outputs for the current PSBT. */
  public getOutputs() {
    return this.getTransactionDetails()?.outputs || [];
  }

  /** Returns the list of inputs for the current PSBT. */
  public getInputs() {
    return this.getTransactionDetails()?.inputsList || [];
  }

  /** Returns the calculated network fee for the current transaction in satoshis. */
  public getNetworkFee(): number {
    return this.getTransactionDetails()?.fee || 0;
  }

  /**
   * Returns a list of all required hardware fingerprints for this transaction,
   * and a boolean indicating if their signature or nonce has been provided yet.
   */
  public getSignersStatus(state: RoomState | null): SignerStatus[] {
    if (!state) return [];
    let targetPsbt = state.psbt || state.transientPsbt;
    if (!targetPsbt) return [];

    // During Round 1 of MuSig2, fold in uploaded nonces so extractSigners sees live status
    if (!state.psbt && state.nonces && state.nonces.length > 0) {
      for (const noncePsbt of state.nonces) {
        targetPsbt = PsbtUtils.merge(targetPsbt, noncePsbt);
      }
    }

    return PsbtUtils.extractSigners(targetPsbt);
  }

  public getTxDetails(state: RoomState | null): TxDetails | null {
    if (!state) return null;
    const targetPsbt = state.psbt || state.transientPsbt;
    return targetPsbt ? PsbtUtils.parseTxDetails(targetPsbt, state.network) : null;
  }

  public getThreshold(state: RoomState | null): number {
    if (!state) return 0;
    const targetPsbt = state.psbt || state.transientPsbt;
    if (!targetPsbt) return 0;
    
    const threshold = PsbtUtils.getThreshold(targetPsbt);
    return threshold > 0 ? threshold : this.getSignersStatus(state).length;
  }

  /**
   * Extracts the hardware fingerprint from a signed PSBT before uploading it to the room.
   * @param signedPsbtBase64 - The signed PSBT payload.
   */
  public extractFingerprintFromSignature(signedPsbtBase64: string): string | null {
    return PsbtUtils.getFingerprintFromPsbt(signedPsbtBase64);
  }

  /**
   * Internal helper to wait for a specific server response event before resolving.
   * @param eventType - The event key to listen for.
   */
  private waitForEvent(eventType: any): Promise<void> {
    return new Promise((resolve) => {
      const sub = this.relay.events.on(eventType).subscribe(() => {
        sub.unsubscribe();
        resolve();
      });
    });
  }

  /**
   * Pauses execution until the RoomState satisfies a provided condition.
   * Excellent for UI transitions and integration testing.
   * @param condition A function that evaluates the current RoomState.
   * @param timeoutMs Max time to wait before rejecting (default 10s).
   */
  public waitForState(condition: (state: RoomState) => boolean, timeoutMs = 10000): Promise<void> {
    return new Promise((resolve, reject) => {
      const currentState = this.getRoomState();
      if (currentState && condition(currentState)) return resolve();

      const timer = setTimeout(() => {
        sub.unsubscribe();
        reject(new Error('waitForState condition timed out'));
      }, timeoutMs);

      const sub = this.onStateChange().subscribe(() => {
        const state = this.getRoomState();
        if (state && condition(state)) {
          clearTimeout(timer);
          sub.unsubscribe();
          resolve();
        }
      });
    });
  }

  /**
   * Extracts the FBEK and optional role token from a URL hash.
   */
  public parseFragment(hash: string): { fbek: string; roleToken: string | null } {
    const cleanHash = hash.replace(/^#/, '');
    if (!cleanHash.includes(':')) {
      return {
        fbek: decodeURIComponent(cleanHash).replace(/ /g, '+'),
        roleToken: null,
      };
    }
    const [fbek, roleToken] = cleanHash.split(':');
    return {
      fbek: decodeURIComponent(fbek).replace(/ /g, '+'),
      roleToken: decodeURIComponent(roleToken).replace(/ /g, '+'),
    };
  }

  /**
   * Generates a sharing link for the room.
   * @param appBaseUrl The base URL of your web UI.
   * @param includeKey Whether to include the decryption key in the URL hash.
   * @param customRoleToken Optional restricted capability token.
   */
  public getRoomLink(
    appBaseUrl: string,
    includeKey: boolean = false,
    customRoleToken?: string,
  ): string {
    const state = this.getRoomState();
    if (!state || !state.roomId) return '';

    let link = `${appBaseUrl.replace(/\/$/, '')}/room/${state.roomId}`;
    if (includeKey && this._encryptionKey) {
      link += `#${encodeURIComponent(this._encryptionKey)}`;
      if (customRoleToken) {
        link += `:${encodeURIComponent(customRoleToken)}`;
      }
    }
    return link;
  }

  /**
   * Returns the current enforced constraints on this session.
   */
  public getConstraints(): RoleConstraints | null {
    return this._constraints;
  }

  /**
   * Generates a restricted, cryptographically secure role link and registers it with the relay.
   * @param flags The granular feature flags governing access.
   * @returns The raw encrypted base64 token to be appended to the URL fragment.
   */
  public async generateAndRegisterRole(flags: {
    canContribute: boolean;
    canExportPayload: boolean;
    canExportAudit: boolean;
    canViewDetails: boolean;
    canViewSigners: boolean;
    canShareSession: boolean;
  }): Promise<string> {
    if (!this._encryptionKey) throw new Error('Encryption key required to generate role links.');

    const roleToken = crypto.randomUUID().replace(/-/g, '');
    const tokenId = roleToken.substring(0, 8);
    const payload: RoleConstraints = { tokenId, ...flags };

    const policyBlob = await this.engine.encrypt(JSON.stringify(payload), this._encryptionKey);
    const tokenHash = await this.engine.sha256(roleToken);

    const confirmation = new Promise<void>((resolve, reject) => {
      const sub1 = this.relay.events.on('ROLE_REGISTERED_SUCCESS' as any).subscribe(() => {
        cleanup();
        resolve();
      });

      const sub2 = this.relay.events.on('ERROR').subscribe((e) => {
        cleanup();
        reject(new Error(e.payload?.message || 'Unauthorized'));
      });

      const cleanup = () => {
        sub1.unsubscribe();
        sub2.unsubscribe();
      };
    });

    this.relay.send('REGISTER_ROLE', {
      tokenHash,
      canUpload: flags.canContribute,
      policyBlob,
    });

    await confirmation;

    await this.logParticipantAction('Role Link Generated', this.formatAllowedCapabilities(payload));

    return roleToken;
  }

  /**
   * Validates the forensic integrity of the room.
   * @param expectedAnchor The forensic anchor broadcasted at finalization.
   */
  public async verifyIntegrity(
    expectedAnchor: string,
  ): Promise<{ anchor: string; isValid: boolean }> {
    const state = this.getRoomState();
    if (!state) throw new Error('No room state available to verify.');
    return await RoomAuditor.verifyRoomIntegrity(state, expectedAnchor);
  }

  /**
   * Helper to derive the room's forensic anchor from the current state.
   */
  public async getForensicAnchor(): Promise<string> {
    const state = this.getRoomState();
    if (!state || !state.finalTxHex || !state.auditLog) {
      throw new Error('Cannot generate anchor: Room not finalized.');
    }
    return await RoomAuditor.calculateForensicAnchor(state.auditLog, state.finalTxHex);
  }

  /**
   * Retrieves a full cryptographic integrity report for the current room state.
   */
  public async getIntegrityReport() {
    const state = this.getRoomState();
    if (!state) throw new Error('No state');
    return await RoomAuditor.getIntegrityReport(state);
  }

  /**
   * Promotes the current session to Coordinator role using the admin secret.
   * This is used for session recovery after re-joining a room.
   */
  public async claimCoordinator(adminSecret: string): Promise<void> {
    if (this.store.getState() === null) {
      throw new Error('Must join room before claiming coordinator role.');
    }
    this.relay.send('AUTH', { token: adminSecret });

    await this.waitForState((state) => {
      if (!this._sessionId || !state.participants) return false;
      return state.participants[this._sessionId]?.role === 'admin';
    }, 15000);
  }

  public async parsePsbtFile(file: File): Promise<string> {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    const isBinary =
      bytes[0] === 0x70 &&
      bytes[1] === 0x73 &&
      bytes[2] === 0x62 &&
      bytes[3] === 0x74 &&
      bytes[4] === 0xff;

    const content = isBinary
      ? Array.from(bytes)
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')
      : new TextDecoder().decode(bytes).trim();

    if (content.startsWith('010000') || content.startsWith('020000')) {
      throw new Error('This looks like a Raw Transaction. Please export as PSBT from your wallet.');
    }

    return content;
  }

  public getErrorCategory(
    code: number,
  ): 'ROOM_FULL' | 'AUTH_FAILED' | 'PROTOCOL_MISMATCH' | 'UNKNOWN' {
    if (code === 4026) return 'PROTOCOL_MISMATCH';
    if (code === 4001) return 'ROOM_FULL';
    if (code === 1006) return 'AUTH_FAILED';
    return 'UNKNOWN';
  }

  /**
   * Parses a BIP-380 key-origin expression (`[fp/path]xpub`) into a KeyOriginRecord.
   */
  public parseKeyOrigin(input: string): KeyOriginRecord | null {
    return DescriptorUtils.parseKeyOrigin(input);
  }

  /**
   * Parses a key-origin expression or JSON keystore export, normalizing SLIP-132 keys.
   */
  public parseKeyExport(
    rawInput: string,
    scriptType?: DescriptorScriptType | 'custom',
  ): Promise<KeyOriginRecord | null> {
    const targetType = scriptType ?? this.getRoomState()?.descriptorPolicy?.scriptType;
    return DescriptorUtils.parseKeyExport(rawInput, targetType);
  }

  /**
   * Builds a canonical, checksummed multisig descriptor.
   * Defaults to the room's collected key origins and configured policy if omitted.
   */
  public buildCanonicalDescriptor(
    threshold?: number,
    scriptType?: DescriptorScriptType,
    records?: KeyOriginRecord[],
  ): { descriptor: string; canonicalDescriptor: string; checksum: string } {
    const state = this.getRoomState();
    const policy = state?.descriptorPolicy;
    const targetRecords = records ?? Object.values(state?.keyOrigins || {});
    const targetScript: DescriptorScriptType =
      scriptType ??
      (policy?.scriptType && policy.scriptType !== 'custom'
        ? policy.scriptType
        : 'wsh-sortedmulti');
    const targetThreshold =
      threshold ?? (targetScript === 'tr-musig' ? targetRecords.length : policy?.threshold || 2);

    return DescriptorUtils.buildCanonicalDescriptor(targetThreshold, targetRecords, targetScript);
  }

  /**
   * Validates the BIP-380 checksum of a descriptor (defaults to the room's active descriptor).
   */
  public verifyDescriptorChecksum(descriptor?: string): boolean {
    const target =
      descriptor ?? this.getRoomState()?.canonicalDescriptor ?? this.getRoomState()?.descriptor;
    if (!target) return false;
    return DescriptorUtils.verifyChecksum(target);
  }

  /**
   * Verifies that a signer's key origin is present in the descriptor with a valid checksum.
   * Defaults to the room's active canonical descriptor if omitted.
   */
  public verifyKeyInDescriptor(record: KeyOriginRecord, descriptor?: string): boolean {
    const target =
      descriptor ?? this.getRoomState()?.canonicalDescriptor ?? this.getRoomState()?.descriptor;
    if (!target) return false;
    return DescriptorUtils.verifyKeyInDescriptor(target, record);
  }

  /**
   * Derives the `/0/0` first receive address for the active descriptor room,
   * or returns `null` if the descriptor is unpublished, custom, or invalid.
   */
  public getFirstReceiveAddress(): string | null {
    const state = this.store.getState();
    if (!state) return null;

    const desc = state.canonicalDescriptor || state.descriptor;
    const policy = state.descriptorPolicy;
    const keys = Object.values(state.keyOrigins || {});

    if (!desc || !policy || policy.scriptType === 'custom' || keys.length === 0) {
      return null;
    }

    return DescriptorUtils.deriveFirstReceiveAddress(
      policy,
      keys,
      state.network || 'bitcoin',
    );
  }

  /**
   * Builds a BIP-129 BSMS 1.0 plain-text backup for the active descriptor room.
   */
  public getBsmsExport(): string | null {
    const state = this.store.getState();
    if (!state) return null;
    
    const desc = state.canonicalDescriptor || state.descriptor;
    const firstAddr = this.getFirstReceiveAddress();
    if (!desc || !firstAddr) return null;
    return DescriptorUtils.toBsmsExport(desc, firstAddr);
  }

  public static validateDescriptor(input: string) {
    return DescriptorUtils.validateDescriptor(input);
  }

  public static extractKeyOrigins(descriptor: string): KeyOriginRecord[] {
    return DescriptorUtils.extractKeyOrigins(descriptor);
  }

  public static addDescriptorChecksum(descriptor: string): string {
    return DescriptorUtils.addChecksum(descriptor);
  }

  public static formatKeyExpression(record: KeyOriginRecord, multipath = true): string {
    return DescriptorUtils.formatKeyExpression(record, multipath);
  }

  public getDescriptorChecksum(descriptor?: string): string | null {
    const target =
      descriptor ?? this.getRoomState()?.canonicalDescriptor ?? this.getRoomState()?.descriptor;
    if (!target) return null;
    try {
      return DescriptorUtils.getChecksum(target);
    } catch {
      return null;
    }
  }

  public getExternalDescriptorExport(
    walletName?: string,
  ): { externalDescriptor: string; namedJson: string } | null {
    const state = this.getRoomState();
    const desc = state?.canonicalDescriptor || state?.descriptor;
    if (!desc) return null;
    return DescriptorUtils.toExternalDescriptorExport(desc, walletName || state?.roomName || 'SigningRoom');
  }

  /**
   * Validates the forensic integrity of a signing ceremony completely offline.
   * Allows independent auditors to verify the cryptographic seal using only
   * the exported artifacts (CSV and Hex), without joining the live room session.
   * 
   * @param auditLogCsv - The complete exported CSV audit log string.
   * @param finalTxHex - The finalized transaction hex.
   * @param expectedAnchor - The expected SHA-256 anchor to verify against.
   */
  public static async verifyOfflineIntegrity(
    auditLogCsv: string,
    finalTxHex: string,
    expectedAnchor: string,
  ): Promise<{ anchor: string; isValid: boolean }> {
    return await RoomAuditor.verifyOfflineIntegrity(auditLogCsv, finalTxHex, expectedAnchor);
  }

  /**
   * Helper utility to extract an embedded license token from a CSV audit log.
   * @param auditLogCsv - The CSV string exported from a room.
   */
  public static extractLicenseTokenFromCsv(auditLogCsv: string): string | null {
    return RoomAuditor.extractLicenseTokenFromCsv(auditLogCsv);
  }

  /**
   * Cryptographically verifies an audit trail's license token offline.
   * Enables auditors to independently assert licensing validity and institutional provenance.
   * 
   * @param token - The raw 'srl_...' token string extracted from the audit record header.
   * @param ceremonyTimestamp - Optional timestamp of the ceremony to verify validity at time of signing.
   */
  public static async verifyAuditLicense(
    token: string, 
    ceremonyTimestamp?: number
  ): Promise<LicenseAuditReport> {
    if (!token || !token.startsWith('srl_')) {
      return {
        isValid: false,
        tier: 'COMMUNITY',
        licensee: 'Uncertified Community Deployment',
        domain: '*',
        issuedAt: null,
        expiresAt: null,
        isExpired: false,
        tamperEvidentError: 'Missing or malformed license token.',
      };
    }

    const unpacked = LicenseCodec.unpack(token);
    if (!unpacked) {
      return {
        isValid: false,
        tier: 'COMMUNITY',
        licensee: 'Invalid Token',
        domain: '*',
        issuedAt: null,
        expiresAt: null,
        isExpired: false,
        tamperEvidentError: 'Token binary structure corrupted.',
      };
    }

    const isChecksumValid = await LicenseCodec.verifyChecksum(unpacked.checksum, unpacked.payloadBytes);
    if (!isChecksumValid) {
      return {
        isValid: false,
        tier: 'COMMUNITY',
        licensee: unpacked.payload.licensee,
        domain: unpacked.payload.domain,
        issuedAt: new Date(unpacked.payload.issuedAt),
        expiresAt: unpacked.payload.expiresAt ? new Date(unpacked.payload.expiresAt) : null,
        isExpired: false,
        tamperEvidentError: 'Checksum mismatch: Token payload has been modified.',
      };
    }

    // Verify Ed25519 signature against Stateless Research public key
    const cryptoApi = typeof window !== 'undefined' ? window.crypto : (globalThis as any).crypto;
    const keyBytes = base64UrlToBytes(STATELESS_RESEARCH_PUBKEY);
    const pubKey = await cryptoApi.subtle.importKey(
      'spki',
      keyBytes,
      { name: 'Ed25519' },
      false,
      ['verify'],
    );

    const isSignatureValid = await cryptoApi.subtle.verify(
      'Ed25519',
      pubKey,
      unpacked.signature,
      unpacked.payloadBytes,
    );

    if (!isSignatureValid) {
      return {
        isValid: false,
        tier: 'COMMUNITY',
        licensee: unpacked.payload.licensee,
        domain: unpacked.payload.domain,
        issuedAt: new Date(unpacked.payload.issuedAt),
        expiresAt: unpacked.payload.expiresAt ? new Date(unpacked.payload.expiresAt) : null,
        isExpired: false,
        tamperEvidentError: 'Cryptographic signature invalid. Not minted by Stateless Research Ltd.',
      };
    }

    const checkTime = ceremonyTimestamp || Date.now();
    const isExpired = unpacked.payload.expiresAt !== 0 && checkTime > unpacked.payload.expiresAt;

    return {
      isValid: !isExpired,
      tier: unpacked.payload.tier,
      licensee: unpacked.payload.licensee,
      domain: unpacked.payload.domain,
      issuedAt: new Date(unpacked.payload.issuedAt),
      expiresAt: unpacked.payload.expiresAt ? new Date(unpacked.payload.expiresAt) : null,
      isExpired,
      tamperEvidentError: isExpired ? `Token was expired at execution time (${new Date(checkTime).toISOString()}).` : undefined,
    };
  }

  /**
   * Convenience method to extract and cryptographically verify the license 
   * directly from a raw CSV audit log string in a single step.
   * 
   * @param auditLogCsv - The raw CSV string exported from a room.
   * @param ceremonyTimestamp - Optional timestamp to verify validity at time of signing.
   */
  public static async verifyLicenseFromCsv(
    auditLogCsv: string, 
    ceremonyTimestamp?: number
  ): Promise<LicenseAuditReport> {
    const token = this.extractLicenseTokenFromCsv(auditLogCsv);
    
    if (!token) {
      return {
        isValid: false,
        tier: 'COMMUNITY',
        licensee: 'Uncertified Community Deployment',
        domain: '*',
        issuedAt: null,
        expiresAt: null,
        isExpired: false,
        tamperEvidentError: 'No License-Token header found in the provided CSV.',
      };
    }

    return await this.verifyAuditLicense(token, ceremonyTimestamp);
  }

  /**
   * Synchronously decodes a license token to inspect its contents 
   * without performing cryptographic signature validation.
   * 
   * @param token - The raw 'srl_...' token string.
   */
  public static inspectLicenseToken(token: string): Partial<LicenseAuditReport> | null {
    if (!token || !token.startsWith('srl_')) return null;

    const unpacked = LicenseCodec.unpack(token);
    if (!unpacked) return null;

    return {
      tier: unpacked.payload.tier,
      licensee: unpacked.payload.licensee,
      domain: unpacked.payload.domain,
      issuedAt: new Date(unpacked.payload.issuedAt),
      expiresAt: unpacked.payload.expiresAt ? new Date(unpacked.payload.expiresAt) : null,
      isExpired: unpacked.payload.expiresAt !== 0 && Date.now() > unpacked.payload.expiresAt,
    };
  }

  /**
   * Auto-detects whether a PSBT uses standard signing or BIP-373 MuSig2 fields (0x1a / 0x1b / 0x1c).
   * @param psbtBase64 - The Base64 or Hex encoded PSBT string.
   * @returns 'musig2' if BIP-373 MuSig2 fields are present, otherwise 'standard'.
   */
  public detectProtocol(psbtBase64: string): 'standard' | 'musig2' {
    return PsbtUtils.detectProtocol(psbtBase64);
  }

  /**
   * Static helper to auto-detect PSBT protocol without instantiating a client.
   */
  public static detectProtocol(psbtBase64: string): 'standard' | 'musig2' {
    return PsbtUtils.detectProtocol(psbtBase64);
  }

  private formatAllowedCapabilities(flags: RoleConstraints): string {
    const isDescriptor = this.getRoomState()?.roomType === 'descriptor';
    const allowed: string[] = [];

    if (flags.canContribute) allowed.push(isDescriptor ? 'Contribute' : 'Sign');
    if (flags.canExportPayload) allowed.push(isDescriptor ? 'Descriptor' : 'PSBT');
    if (flags.canExportAudit) allowed.push('Audit');
    if (flags.canViewDetails) allowed.push(isDescriptor ? 'Details' : 'TxDetails');
    if (flags.canViewSigners) allowed.push('Signers');
    if (flags.canShareSession) allowed.push('Share');

    return `Allowed: ${allowed.length > 0 ? allowed.join(', ') : 'None (Blind Read-Only)'}`;
  }
}