import { RoomEventBus } from '../events/room-event-bus';
import { EncryptionEngine } from '../crypto/encryption-engine';
import { PsbtUtils } from '../bitcoin/psbt-utils';
import { KeyOriginRecord, DescriptorAttestationRecord, RoomType, DescriptorPolicy } from '../types/client-events'

/**
 * Active orchestrator client responsible for full-duplex room relay communications.
 * Handles continuous symmetric data encryption pipelines, WebSocket network cycles,
 * and mapping cryptographically blinded multi-sig device hardware fingerprints.
 */
export class RelayClient {
  /** The internal WebSocket connection instance tracking active server pipelines. */
  private ws: WebSocket | null = null;
  /** Public reactive message channel bus for host frameworks (like Angular) to hook listeners. */
  public events = new RoomEventBus();

  /** The standard 256-bit symmetric key configuration utilized for encryption boundaries. */
  private encryptionKey: string | null = null;
  /** Local cache mapping blinded hex-string tokens back to physical 8-character hardware wallet fingerprints. */
  public blindFingerprintMap = new Map<string, string>();
  /** Local cache mapping blinded utxo addresses back to unblinded utxo addresses. */
  public blindAddressMap = new Map<string, string>();
  /** Cached decrypted audit log for incremental LOG_UPDATE appends (F5). */
  private decryptedAuditLogCache: any[] = [];
  /** Running SHA-256 chain head verified across audit envelopes (F5). */
  private lastVerifiedChainHash = '0'.repeat(64);
  /** Active roomId used for F6 AES-GCM Additional Authenticated Data (AAD) context binding. */
  private currentRoomId: string | null = null;
  /** Monotonic per-session sequence counter for outbound audit log entries (F6). */
  private outboundLogSeq = 0;

  /**
   * Initializes a fresh instance of the RelayClient coordination module.
   * @param crypto - The active abstraction engine executing encryption/decryption requests.
   */
  constructor(private crypto: EncryptionEngine) {}

  /**
   * Directly maps or flushes the symmetric key token applied across state parameters.
   * @param key - The base64-encoded secret passphrase or null to revoke permissions.
   */
  public setKey(key: string | null) {
    this.encryptionKey = key;
  }

  /** Local cache of the cryptographic token required to resume an existing sessionId (F4). */
  private resumeToken: string | null = null;

  public setResumeToken(token: string | null) {
    this.resumeToken = token;
  }

  public getResumeToken(): string | null {
    return this.resumeToken;
  }

  /**
   * Builds the F6 AES-GCM Additional Authenticated Data (AAD) context tag for a given room field.
   */
  private getFieldAad(field: string): string | undefined {
    return this.currentRoomId ? `room:${this.currentRoomId}|field:${field}` : undefined;
  }

  /**
   * Instantiates a live WebSocket session pointing to a target relay instance.
   * Establishes low-level hooks routing platform errors and server frames cleanly into reactive buses.
   * @param url - The absolute target location protocol string (e.g., `wss://relay...`).
   * @param protocols - Optional WebSocket subprotocol array for transmitting credentials out of the URL.
   */
  public connect(url: string, protocols?: string | string[]): void {
    this.disconnect(true);
    this.ws = protocols ? new WebSocket(url, protocols) : new WebSocket(url);

    this.ws.onopen = () => {
      this.events.dispatch('ROOM_CONNECTED');
    };
    this.ws.onclose = (e) => {
      this.events.dispatch('ROOM_DISCONNECTED', { code: e.code, reason: e.reason });

      if (e.code === 4026) {
        this.events.dispatch('PROTOCOL_ERROR', { type: 'version_mismatch', roomVersion: '1.0.0' });
      } else if (e.code === 4001) {
        this.events.dispatch('PROTOCOL_ERROR', { type: 'room_full' });
      } else if (e.code === 1006) {
        this.events.dispatch('PROTOCOL_ERROR', { type: 'access_denied' });
      } else if (e.code === 4004) {
        this.events.dispatch('PROTOCOL_ERROR', { type: 'not_found' });
      }
    };
    this.ws.onerror = (e) => this.events.dispatch('ERROR', e);

    this.ws.onmessage = async (event) => {
      try {
        const msg = JSON.parse(event.data);
        await this.routeMessage(msg);
      } catch (e) {
        console.error('RelayClient: Message parse error', e);
      }
    };
  }

  /**
   * Sanitizes key parameters, calculates access passes, and joins a targeted collaboration session.
   * Automatically normalizes percent-encoded and whitespace-padded URL fragments.
   * @param wsBaseUrl - The root protocol base target URL.
   * @param roomId - The target workspace room uuid string.
   * @param key - The raw symmetric workspace key string argument.
   * @param version - The client version identifier string checking backend compatibility.
   * @param sessionId - The client session identifier used for reconnecting in connection drop.
   * @param resumeToken - The cryptographic token required to resume an existing sessionId
   */
  public async joinRoom(
    wsBaseUrl: string,
    roomId: string,
    key: string,
    version: string,
    sessionId?: string | null,
    resumeToken?: string | null,
  ) {
    let cleanKey = key.trim();

    if (cleanKey.includes('%')) {
      try {
        cleanKey = decodeURIComponent(cleanKey);
      } catch (e) {}
    }

    if (this.currentRoomId !== roomId) {
      this.outboundLogSeq = 0;
      this.decryptedAuditLogCache = [];
      this.lastVerifiedChainHash = '0'.repeat(64);
    }
    this.currentRoomId = roomId;
    this.setKey(cleanKey);

    let targetSessionId = sessionId || null;
    let targetResumeToken = resumeToken || this.resumeToken || null;

    // Support composite "SESSION_ID:RESUME_TOKEN"
    if (targetSessionId && targetSessionId.includes(':')) {
      const [idPart, tokenPart] = targetSessionId.split(':');
      targetSessionId = idPart;
      targetResumeToken = tokenPart || targetResumeToken;
    }

    const roomPass = cleanKey ? await this.crypto.blindData(roomId, cleanKey) : '';
    const url = `${wsBaseUrl}/api/room/${roomId}/websocket?v=${encodeURIComponent(version)}`;

    // Transmit roomPass and session resumption secret via Sec-WebSocket-Protocol header
    const protocols = ['signingroom-v2'];
    if (roomPass) {
      protocols.push(`pass.${roomPass}`);
    }
    if (targetSessionId && targetResumeToken) {
      protocols.push(`resume.${targetSessionId}.${targetResumeToken}`);
    }

    this.connect(url, protocols);
  }

  /**
   * Breaks active socket tunnels cleanly and de-allocates platform state references.
   * @param clearListeners - Set to true to zero out event properties preventing execution leakage.
   */
  public disconnect(clearListeners = false): void {
    if (this.ws) {
      if (clearListeners) {
        this.ws.onclose = null;
        this.ws.onerror = null;
        this.ws.onmessage = null;
        this.ws.onopen = null;
      }
      this.ws.close();
      this.ws = null;
    }
  }

  /**
   * Serializes and writes data objects to the server socket pipeline.
   * Short-circuits completely if the underlying socket state is not explicitly open.
   * @param type - The outbound event token action header.
   * @param payload - Optional content mappings defining parameters for the requested action.
   */
  public send(type: string, payload: any = {}): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type, ...payload }));
    }
  }

  /**
   * Evaluates incoming message topics and invokes targeted structural sorting or deciphering paths.
   * Dispatches warning topics immediately down the bus line if structural payloads encounter missing context keys.
   * @param msg - The raw parsed server frame payload object.
   */
  private async routeMessage(msg: any) {
    if (
      !this.encryptionKey &&
      (msg.encryptedPsbt ||
        msg.transientPsbt ||
        msg.encryptedDescriptor ||
        msg.type === 'NEW_PARTIAL_DATA' ||
        msg.type === 'NEW_NONCE_DATA' ||
        msg.type === 'KEY_ORIGIN_UPDATED' ||
        msg.type === 'DESCRIPTOR_PUBLISHED' ||
        msg.type === 'DESCRIPTOR_ATTESTED')
    ) {
      this.events.dispatch('DECRYPTION_ERROR', 'Decryption Key Missing');
      return;
    }

    switch (msg.type) {
      case 'SESSION_CONNECTED':
        if (msg.resumeToken) {
          this.resumeToken = msg.resumeToken;
        }
        this.events.dispatch('SESSION_CONNECTED', msg.sessionId);
        break;
      case 'STATE_SYNC':
        const syncData = await this.processStateSync(msg);
        if (syncData) this.events.dispatch('STATE_SYNC_DECRYPTED', syncData);
        break;
      case 'NEW_NONCE_DATA':
        const nonceData = await this.processNewPartial(msg, 'nonce');
        if (nonceData) this.events.dispatch('NEW_NONCE_DECRYPTED' as any, nonceData);
        break;
      case 'AGGREGATE_PSBT_PUBLISHED':
        if (msg.encryptedPsbt && this.encryptionKey) {
          try {
            const dec = await this.crypto.decrypt(
              msg.encryptedPsbt,
              this.encryptionKey,
              this.getFieldAad('psbt'),
            );
            this.events.dispatch('AGGREGATE_PSBT_DECRYPTED' as any, PsbtUtils.normalize(dec));
          } catch (e) {
            console.error('Relay: Failed to decrypt aggregate PSBT', e);
          }
        }
        break;
      case 'NEW_PARTIAL_DATA':
        const partialData = await this.processNewPartial(msg, 'partial');
        if (partialData) this.events.dispatch('NEW_PARTIAL_DECRYPTED', partialData);
        break;
      case 'KEY_ORIGIN_UPDATED': {
        const keyOriginData = await this.processKeyOriginUpdate(msg);
        if (keyOriginData) this.events.dispatch('KEY_ORIGIN_DECRYPTED', keyOriginData);
        break;
      }
      case 'DESCRIPTOR_PUBLISHED': {
        if (msg.encryptedDescriptor && this.encryptionKey) {
          try {
            const descriptor = await this.crypto.decrypt(
              msg.encryptedDescriptor,
              this.encryptionKey,
              this.getFieldAad('descriptor'),
            );
            const canonicalDescriptor = msg.encryptedCanonicalDescriptor
              ? await this.crypto.decrypt(
                  msg.encryptedCanonicalDescriptor,
                  this.encryptionKey,
                  this.getFieldAad('canonical_descriptor'),
                )
              : null;
            this.events.dispatch('DESCRIPTOR_PUBLISHED_DECRYPTED', {
              descriptor,
              canonicalDescriptor,
            });
          } catch (e) {
            console.error('Relay: Failed to decrypt published descriptor', e);
          }
        }
        break;
      }
      case 'DESCRIPTOR_ATTESTED': {
        const attestationData = await this.processAttestationUpdate(msg);
        if (attestationData) this.events.dispatch('DESCRIPTOR_ATTESTED_DECRYPTED', attestationData);
        break;
      }
      case 'LABELS_UPDATED':
        this.events.dispatch('LABELS_DECRYPTED', await this.decryptLabels(msg.signerLabels));
        break;
      case 'ADDRESS_LABELS_UPDATED':
        this.events.dispatch(
          'ADDRESS_LABELS_DECRYPTED',
          await this.decryptAddressLabels(msg.addressLabels),
        );
        break;
      case 'ROOM_RENAMED':
        if (msg.encryptedName && this.encryptionKey) {
          try {
            const roomName = await this.crypto.decrypt(
              msg.encryptedName,
              this.encryptionKey,
              this.getFieldAad('room_name'),
            );
            this.events.dispatch('ROOM_RENAMED_DECRYPTED', roomName);
          } catch (e) {
            console.error('Relay: Failed to decrypt room name', e);
          }
        }
        break;
      case 'LOG_UPDATE':
        if (msg.entry) {
          const updatedLog = await this.appendIncrementalLog(msg.entry);
          this.events.dispatch('LOG_UPDATE_DECRYPTED', updatedLog);
        } else if (msg.auditLog) {
          this.decryptedAuditLogCache = await this.decryptAuditLog(msg.auditLog);
          this.events.dispatch('LOG_UPDATE_DECRYPTED', this.decryptedAuditLogCache);
        }
        break;
      case 'CONNECTIONS_UPDATE':
        this.events.dispatch('CONNECTIONS_DECRYPTED', {
          count: msg.count,
          sessions: await this.decryptSessions(msg.sessions),
        });
        break;
      case 'ROLE_UPDATE':
        this.events.dispatch('ROLE_UPDATE', msg.role);
        break;
      case 'ROOM_CLOSED':
        this.events.dispatch('ROOM_CLOSED');
        break;
      case 'WHITELIST_UPDATED':
        if (msg.encryptedWhitelist && this.encryptionKey) {
          try {
            const decW = await this.crypto.decrypt(
              msg.encryptedWhitelist,
              this.encryptionKey,
              this.getFieldAad('whitelist'),
            );
            this.events.dispatch('WHITELIST_DECRYPTED', JSON.parse(decW));
          } catch (e) {
            console.error('Relay: Failed to decrypt whitelist', e);
          }
        }
        break;
      case 'PARTICIPANTS_UPDATE':
        this.events.dispatch(
          'PARTICIPANTS_DECRYPTED',
          await this.decryptParticipants(msg.participants),
        );
        break;
      case 'LOCK_UPDATED':
        this.events.dispatch('LOCK_UPDATED', msg);
        break;
      case 'TX_FINALIZED_BROADCAST':
        if (msg.encryptedFinalTxHex && msg.encryptedFinalTxId && this.encryptionKey) {
          try {
            const finalTxHex = await this.crypto.decrypt(
              msg.encryptedFinalTxHex,
              this.encryptionKey,
              this.getFieldAad('final_hex'),
            );
            const finalTxId = await this.crypto.decrypt(
              msg.encryptedFinalTxId,
              this.encryptionKey,
              this.getFieldAad('final_txid'),
            );
            this.events.dispatch('TX_FINALIZED_DECRYPTED', { finalTxHex, finalTxId });
          } catch (e) {
            console.error('Relay: Failed to decrypt final tx', e);
          }
        }
        break;
      case 'ERROR_LOCKED':
        this.events.dispatch('PROTOCOL_ERROR', { type: 'locked' });
        break;
      case 'ERROR_NOT_FOUND':
        this.events.dispatch('PROTOCOL_ERROR', { type: 'not_found' });
        break;
      case 'ERROR_VERSION_MISMATCH':
        this.events.dispatch('PROTOCOL_ERROR', {
          type: 'version_mismatch',
          roomVersion: msg.roomVersion,
        });
        break;
      case 'ROLE_REGISTERED_SUCCESS':
        this.events.dispatch('ROLE_REGISTERED_SUCCESS', msg);
        break;
      case 'CONSTRAINT_UPDATE':
        this.events.dispatch('CONSTRAINT_UPDATE', { policyBlob: msg.policyBlob });
        break;
      case 'ERROR_POLICY_VIOLATION':
        this.events.dispatch('ERROR_POLICY_VIOLATION', msg);
        break;
      case 'ERROR':
        this.events.dispatch('ERROR', msg);
        break;

      default:
        this.events.dispatch('RAW_MESSAGE', msg);
    }
  }

  /**
   * Parses complete room history packages, combining multi-sig sign files and cleaning ledger matrices.
   * @param msg - Raw block payload mapping configuration parameters.
   * @returns A Promise resolving to structural composite state metrics or null if execution encounters errors.
   */
  private async processStateSync(msg: any): Promise<any | null> {
    if (msg.roomId && !this.currentRoomId) {
      this.currentRoomId = msg.roomId;
    }

    let masterPsbt = '';
    if (msg.encryptedPsbt) {
      try {
        masterPsbt = await this.crypto.decrypt(
          msg.encryptedPsbt,
          this.encryptionKey!,
          this.getFieldAad('psbt'),
        );
        masterPsbt = PsbtUtils.normalize(masterPsbt);
      } catch (e) {
        this.events.dispatch('DECRYPTION_ERROR', 'Failed to decrypt room PSBT');
        return null;
      }
    }

    let transientPsbt = '';
    if (msg.transientPsbt) {
      try {
        transientPsbt = await this.crypto.decrypt(
          msg.transientPsbt,
          this.encryptionKey!,
          this.getFieldAad('psbt'),
        );
        transientPsbt = PsbtUtils.normalize(transientPsbt);
      } catch (e) {
        console.error('Relay: Failed to decrypt transient PSBT');
      }
    }

    const decryptedNonces: string[] = [];
    if (msg.nonces) {
      for (const n of Object.values(msg.nonces)) {
        try {
          const encTarget = (n as any)?.encryptedData || n;
          const dec = await this.crypto.decrypt(
            encTarget,
            this.encryptionKey!,
            this.getFieldAad('nonce'),
          );
          decryptedNonces.push(PsbtUtils.normalize(dec));
        } catch (e) {
          console.error('Relay: Failed to decrypt nonce');
        }
      }
    }

    const decryptedHistory: string[] = [];

    if (msg.signatures?.length) {
      for (const sig of msg.signatures) {
        try {
          const encTarget = sig?.encryptedData || sig;
          const dec = await this.crypto.decrypt(
            encTarget,
            this.encryptionKey!,
            this.getFieldAad('partial'),
          );
          decryptedHistory.push(PsbtUtils.normalize(dec));
        } catch (e) {
          if (typeof sig === 'string') decryptedHistory.push(PsbtUtils.normalize(sig));
        }
      }
    }

    let mergedPsbt = masterPsbt;
    for (const sigData of decryptedHistory) {
      mergedPsbt = PsbtUtils.merge(mergedPsbt, sigData);
    }

    // Use mergedPsbt (Round 2 / Standard) OR transientPsbt (MuSig2 Round 1) to populate blind maps
    const targetPsbt = mergedPsbt || transientPsbt;
    if (targetPsbt) {
      await this.registerAllFingerprints(targetPsbt);

      const txDetails = PsbtUtils.parseTxDetails(targetPsbt, msg.network || 'bitcoin');
      if (txDetails) {
        const allAddresses = [
          ...(txDetails.inputsList?.map((i: any) => i.address) || []),
          ...(txDetails.outputs?.map((o: any) => o.address) || []),
        ];
        for (const addr of allAddresses) {
          if (addr) {
            const blinded = await this.crypto.blindData(addr, this.encryptionKey!);
            this.blindAddressMap.set(blinded, addr);
          }
        }
      }
    }

    const decryptedKeyOrigins: Record<string, KeyOriginRecord> = {};
    if (msg.keyOrigins && this.encryptionKey) {
      for (const [blindedFp, encryptedBlob] of Object.entries(msg.keyOrigins as Record<string, string>)) {
        try {
          const raw = await this.crypto.decrypt(
            encryptedBlob,
            this.encryptionKey,
            this.getFieldAad(`key_origin:${blindedFp}`),
          );
          const record = JSON.parse(raw) as KeyOriginRecord;
          const realFp = record.fingerprint || blindedFp;
          this.blindFingerprintMap.set(blindedFp, realFp);
          this.blindFingerprintMap.set(realFp, realFp);
          decryptedKeyOrigins[realFp] = record;
        } catch (e) {
          console.error('Relay: Failed to decrypt key origin in sync', e);
        }
      }
    }

    let decryptedDescriptor: string | null = null;
    if (msg.encryptedDescriptor && this.encryptionKey) {
      try {
        decryptedDescriptor = await this.crypto.decrypt(
          msg.encryptedDescriptor,
          this.encryptionKey,
          this.getFieldAad('descriptor'),
        );
      } catch (e) {
        this.events.dispatch('DECRYPTION_ERROR', 'Failed to decrypt room descriptor');
        return null;
      }
    }

    let decryptedDescriptorPolicy: DescriptorPolicy | null = null;
    if (msg.encryptedDescriptorPolicy && this.encryptionKey) {
      try {
        const raw = await this.crypto.decrypt(
          msg.encryptedDescriptorPolicy,
          this.encryptionKey,
          this.getFieldAad('descriptor_policy'),
        );
        decryptedDescriptorPolicy = JSON.parse(raw);
      } catch (e) {
        console.error('Relay: Failed to decrypt descriptor policy in sync', e);
      }
    }

    let decryptedCanonicalDescriptor: string | null = null;
    if (msg.encryptedCanonicalDescriptor && this.encryptionKey) {
      try {
        decryptedCanonicalDescriptor = await this.crypto.decrypt(
          msg.encryptedCanonicalDescriptor,
          this.encryptionKey,
          this.getFieldAad('canonical_descriptor'),
        );
      } catch (e) {
        console.error('Relay: Failed to decrypt canonical descriptor in sync', e);
      }
    }

    const decryptedAttestations: Record<string, DescriptorAttestationRecord> = {};
    if (msg.attestations && this.encryptionKey) {
      for (const [blindedFp, encryptedBlob] of Object.entries(msg.attestations as Record<string, string>)) {
        try {
          const raw = await this.crypto.decrypt(
            encryptedBlob,
            this.encryptionKey,
            this.getFieldAad(`descriptor_attestation:${blindedFp}`),
          );
          const attestation = JSON.parse(raw) as DescriptorAttestationRecord;
          const realFp = attestation.fingerprint || this.blindFingerprintMap.get(blindedFp) || blindedFp;
          decryptedAttestations[realFp] = attestation;
        } catch (e) {
          console.error('Relay: Failed to decrypt attestation in sync', e);
        }
      }
    }

    const decryptedLabels = await this.decryptLabels(msg.signerLabels || {});
    const decryptedAddressLabels = await this.decryptAddressLabels(msg.addressLabels || {});
    const decryptedLog = await this.decryptAuditLog(msg.auditLog || []);
    this.decryptedAuditLogCache = decryptedLog;
    const decryptedParticipants = await this.decryptParticipants(msg.participants || {});

    let decryptedWhitelist: string[] = [];
    if (msg.whitelist && typeof msg.whitelist === 'string') {
      try {
        const decW = await this.crypto.decrypt(
          msg.whitelist,
          this.encryptionKey!,
          this.getFieldAad('whitelist'),
        );
        decryptedWhitelist = JSON.parse(decW);
      } catch (e) {
        console.error('Relay: Failed to decrypt whitelist in sync');
      }
    } else if (Array.isArray(msg.whitelist)) {
      decryptedWhitelist = msg.whitelist;
    }

    let decryptedRoomName = 'Untitled Room';
    if (msg.roomName && this.encryptionKey) {
      if (msg.roomName.length >= 40) {
        try {
          decryptedRoomName = await this.crypto.decrypt(
            msg.roomName,
            this.encryptionKey,
            this.getFieldAad('room_name'),
          );
        } catch (e) {
          decryptedRoomName = msg.roomName;
        }
      } else {
        decryptedRoomName = msg.roomName;
      }
    }

    let finalTxHex = msg.finalTxHex;
    let finalTxId = msg.finalTxId;
    if (msg.encryptedFinalTxHex && msg.encryptedFinalTxId && this.encryptionKey) {
      try {
        finalTxHex = await this.crypto.decrypt(
          msg.encryptedFinalTxHex,
          this.encryptionKey,
          this.getFieldAad('final_hex'),
        );
        finalTxId = await this.crypto.decrypt(
          msg.encryptedFinalTxId,
          this.encryptionKey,
          this.getFieldAad('final_txid'),
        );
      } catch (e) {
        console.error('Relay: Failed to decrypt final TX data in sync', e);
      }
    }

    return {
      ...msg,
      psbt: mergedPsbt,
      transientPsbt: transientPsbt,
      nonces: decryptedNonces,
      signatures: decryptedHistory,
      signerLabels: Object.keys(decryptedLabels).length > 0 ? decryptedLabels : msg.signerLabels,
      addressLabels:
        Object.keys(decryptedAddressLabels).length > 0
          ? decryptedAddressLabels
          : msg.addressLabels || {},
      auditLog: decryptedLog,
      whitelist: decryptedWhitelist,
      participants:
        Object.keys(decryptedParticipants).length > 0
          ? decryptedParticipants
          : msg.participants || {},
      roomName: decryptedRoomName,
      finalTxHex: finalTxHex,
      finalTxId: finalTxId,
      roomType: msg.roomType || 'psbt',
      descriptorPolicy: decryptedDescriptorPolicy,
      keyOrigins: decryptedKeyOrigins,
      descriptor: decryptedDescriptor,
      canonicalDescriptor: decryptedCanonicalDescriptor,
      attestations: decryptedAttestations,
    };
  }

  /**
   * Decrypts individual standalone incoming user signature or nonce frames.
   * @param msg - The partial data payload container.
   * @param fieldType - The expected AAD field context ('partial' or 'nonce').
   * @returns Decoded structural mapping properties or null if empty.
   */
  private async processNewPartial(msg: any, fieldType: 'partial' | 'nonce' = 'partial') {
    if (!msg.data?.encryptedData) return null;
    const decrypted = await this.crypto.decrypt(
      msg.data.encryptedData,
      this.encryptionKey!,
      this.getFieldAad(fieldType),
    );
    const realFingerprint = this.blindFingerprintMap.get(msg.fingerprint) || msg.fingerprint;

    return {
      decryptedPsbt: PsbtUtils.normalize(decrypted),
      fingerprint: realFingerprint,
      sessionId: msg.sessionId,
    };
  }

  /**
   * Delegates PSBT signer extraction to PsbtUtils and caches blinded-to-real fingerprint mappings.
   * @param psbtData - Target unencrypted transaction base64 string.
   */
  private async registerAllFingerprints(psbtData: string) {
    if (!this.encryptionKey || !psbtData) return;
    const signers = PsbtUtils.extractSigners(psbtData);
    for (const signer of signers) {
      const fp = signer.fingerprint;
      const blinded = await this.crypto.blindData(fp, this.encryptionKey);
      this.blindFingerprintMap.set(blinded, fp);
      this.blindFingerprintMap.set(fp, fp);
    }
  }

  /**
   * Reconstructs historical audit entries, verifying the F5 SHA-256 envelope hash chain
   * and deciphering encrypted data rows sequentially.
   * @param logs - Collection of plain or encrypted tracking items.
   */
  private async decryptAuditLog(logs: any[]): Promise<any[]> {
    if (!this.encryptionKey || !logs || !Array.isArray(logs)) return [];
    const decryptedLog = [];
    let runningHash = '0'.repeat(64);

    for (let idx = 0; idx < logs.length; idx++) {
      const item = logs[idx];
      if (!item) continue;
      const encryptedBlob = typeof item === 'string' ? item : item.blob || item.encryptedLogBlob;

      // Verify relay envelope hash chain if chainHash is present (F5)
      if (typeof item === 'object' && item.chainHash && encryptedBlob) {
        const seq = item.seq !== undefined ? item.seq : idx;
        const preimage = `${runningHash}|${seq}|${item.serverTimestamp}|${item.sessionId}|${item.role}|${encryptedBlob}`;
        const expectedHash = await this.crypto.sha256(preimage);
        if (expectedHash !== item.chainHash) {
          console.error(`[Security] Audit log hash chain mismatch at seq ${seq}`);
        }
        runningHash = item.chainHash;
      }

      if (encryptedBlob) {
        try {
          const dec = await this.crypto.decrypt(
            encryptedBlob,
            this.encryptionKey,
            this.getFieldAad('audit_log'),
          );
          const entry = JSON.parse(dec);
          if (entry) {
            if (entry.roomId && this.currentRoomId && entry.roomId !== this.currentRoomId) {
              continue;
            }
            decryptedLog.push(entry);
          }
        } catch (e) {
          decryptedLog.push({
            timestamp: 0,
            event: 'Encrypted Data (Decryption Failed)',
            user: 'Unknown',
          });
        }
      } else if (item.event && item.user) {
        decryptedLog.push(item);
      }
    }

    this.lastVerifiedChainHash = runningHash;
    return decryptedLog
      .filter((e) => e !== null)
      .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  }

  /**
   * Verifies and decrypts a single newly appended audit envelope, avoiding full-array re-broadcasts.
   */
  private async appendIncrementalLog(item: any): Promise<any[]> {
    if (!this.encryptionKey || !item) return this.decryptedAuditLogCache;
    const encryptedBlob = typeof item === 'string' ? item : item.blob || item.encryptedLogBlob;

    if (typeof item === 'object' && item.chainHash && encryptedBlob) {
      const seq = item.seq !== undefined ? item.seq : this.decryptedAuditLogCache.length;
      const preimage = `${this.lastVerifiedChainHash}|${seq}|${item.serverTimestamp}|${item.sessionId}|${item.role}|${encryptedBlob}`;
      const expectedHash = await this.crypto.sha256(preimage);
      if (expectedHash !== item.chainHash) {
        console.error(`[Security] Incremental audit log hash chain mismatch at seq ${seq}`);
      }
      this.lastVerifiedChainHash = item.chainHash;
    }

    if (encryptedBlob) {
      try {
        const dec = await this.crypto.decrypt(
          encryptedBlob,
          this.encryptionKey,
          this.getFieldAad('audit_log'),
        );
        const entry = JSON.parse(dec);
        if (entry) {
          if (entry.roomId && this.currentRoomId && entry.roomId !== this.currentRoomId) {
            return this.decryptedAuditLogCache;
          }
          this.decryptedAuditLogCache = [...this.decryptedAuditLogCache, entry].sort(
            (a, b) => (a.timestamp || 0) - (b.timestamp || 0),
          );
        }
      } catch {
        // Ignore malformed entry
      }
    }
    return this.decryptedAuditLogCache;
  }

  /**
   * Re-evaluates signer tags, matching real wallet ids to readable identifiers.
   * @param encryptedLabels - Key value mapping configuration using blinded properties.
   */
  private async decryptLabels(
    encryptedLabels: Record<string, string>,
  ): Promise<Record<string, string>> {
    const decryptedLabels: Record<string, string> = {};
    if (!encryptedLabels || !this.encryptionKey) return decryptedLabels;

    for (const [blindedFp, encryptedLabel] of Object.entries(encryptedLabels)) {
      const realFp = this.blindFingerprintMap.get(blindedFp) || blindedFp;
      try {
        decryptedLabels[realFp] =
          encryptedLabel.length >= 40
            ? await this.crypto.decrypt(
                encryptedLabel,
                this.encryptionKey,
                this.getFieldAad(`signer_label:${blindedFp}`),
              )
            : encryptedLabel;
      } catch (e) {
        decryptedLabels[realFp] = encryptedLabel;
      }
    }
    return decryptedLabels;
  }

  /**
   * Re-evaluates UTXO address tags, matching real addresses to readable identifiers.
   */
  private async decryptAddressLabels(
    encryptedLabels: Record<string, string>,
  ): Promise<Record<string, string>> {
    const decryptedLabels: Record<string, string> = {};
    if (!encryptedLabels || !this.encryptionKey) return decryptedLabels;

    for (const [blindedAddr, encryptedLabel] of Object.entries(encryptedLabels)) {
      const realAddr = this.blindAddressMap.get(blindedAddr) || blindedAddr;
      try {
        decryptedLabels[realAddr] =
          encryptedLabel.length >= 40
            ? await this.crypto.decrypt(
                encryptedLabel,
                this.encryptionKey,
                this.getFieldAad(`address_label:${blindedAddr}`),
              )
            : encryptedLabel;
      } catch (e) {
        decryptedLabels[realAddr] = encryptedLabel;
      }
    }
    return decryptedLabels;
  }

  /**
   * Decodes list matrices tracking currently connected user metadata identities.
   * @param sessions - Active connection array profiles.
   */
  private async decryptSessions(sessions: any[]) {
    if (!sessions || !this.encryptionKey) return [];
    return await Promise.all(
      sessions.map(async (s: any) => {
        let plainName = undefined;
        if (s.encryptedDisplayName) {
          try {
            plainName = await this.crypto.decrypt(
              s.encryptedDisplayName,
              this.encryptionKey!,
              this.getFieldAad('display_name'),
            );
          } catch (e) {
            plainName = 'Decrypt Error';
          }
        }
        return { id: s.id, role: s.role, displayName: plainName };
      }),
    );
  }

  /**
   * Decodes explicit historical registration arrays defining structural workspace membership profiles.
   * @param participants - Map dictionary containing authorization parameters.
   */
  private async decryptParticipants(participants: any) {
    const decParts: Record<string, any> = {};
    if (!participants || !this.encryptionKey) return decParts;
    for (const [sid, pData] of Object.entries(participants)) {
      let plainName = undefined;
      const typedP = pData as any;
      if (typedP.encryptedDisplayName) {
        try {
          plainName = await this.crypto.decrypt(
            typedP.encryptedDisplayName,
            this.encryptionKey,
            this.getFieldAad('display_name'),
          );
        } catch (e) {}
      }
      decParts[sid] = { ...typedP, displayName: plainName };
    }
    return decParts;
  }

  /**
   * Packs unified auditing lines into base64 encryptions ready for platform synchronization.
   * Includes roomId and a monotonic per-session sequence counter (F6).
   * @param event - Core title representing the executed method.
   * @param detail - Informative log context statement data.
   * @param user - Human handle triggering the action task.
   */
  public async createSecureLogBlob(event: string, detail: string, user: string): Promise<string> {
    if (!this.encryptionKey) return '';
    const logEntry = {
      timestamp: Date.now(),
      seq: ++this.outboundLogSeq,
      roomId: this.currentRoomId,
      event,
      detail,
      user,
    };
    return await this.crypto.encrypt(
      JSON.stringify(logEntry),
      this.encryptionKey,
      this.getFieldAad('audit_log'),
    );
  }

  /**
   * Encrypts and transmits a live action log tracking record out to the server workspace relay.
   */
  public async logAction(event: string, detail: string, user: string) {
    const encryptedLogBlob = await this.createSecureLogBlob(event, detail, user);
    this.send('LOG_ACTION', { encryptedLogBlob });
  }

  /**
   * Prepares and uploads a multi-sig signature payload to the server pipeline.
   * @param partialPsbtBase64 - Raw signed PSBT data representation framework.
   * @param fingerprint - Core 8-character wallet string identifier.
   * @param user - Username indicator logging execution profiles.
   */
  public async uploadSignature(partialPsbtBase64: string, fingerprint: string, user: string) {
    if (!this.encryptionKey) return;
    const blindedFingerprint = await this.crypto.blindData(fingerprint, this.encryptionKey);
    const encryptedData = await this.crypto.encrypt(
      partialPsbtBase64,
      this.encryptionKey,
      this.getFieldAad('partial'),
    );
    const encryptedLogBlob = await this.createSecureLogBlob(
      'Signature Uploaded',
      `Signer: ${fingerprint}`,
      user,
    );

    this.blindFingerprintMap.set(blindedFingerprint, fingerprint);
    this.blindFingerprintMap.set(fingerprint, fingerprint);

    this.send('UPLOAD_PARTIAL', {
      fingerprint: blindedFingerprint,
      data: { encryptedData },
      encryptedLogBlob,
    });
  }

  /**
   * Validates explicit management tokens granting elevated coordinator configuration options.
   * @param secureToken - Admin passphrase payload string.
   */
  public claimCoordinator(secureToken: string) {
    if (secureToken) this.send('AUTH', { token: secureToken.trim() });
  }

  /** Submits an intentional instruction forcing the remote server instance to close completely. */
  public closeRoom() {
    this.send('CLOSE_ROOM');
  }

  /**
   * Emits trailing connection telemetry out before executing low-level WebSocket termination steps.
   * @param sessionId - Socket communication identity handle tracking ownership.
   */
  public async gracefullyDisconnect(sessionId: string | null) {
    if (sessionId && this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        const encryptedLogBlob = await this.createSecureLogBlob(
          'User Left',
          `Session ID: ${sessionId}`,
          'Guest',
        );
        this.send('LOG_ACTION', { encryptedLogBlob });
      } catch (e) {
        console.error('Failed to send disconnect log');
      }
    }
    setTimeout(() => this.disconnect(), 50);
  }

  /**
   * Mutates active room descriptions, dispatching corresponding encrypted logs out to observers.
   * @param newName - Target cleartext title string.
   */
  public async renameRoom(newName: string, user: string) {
    if (!this.encryptionKey) return;
    const encryptedName = await this.crypto.encrypt(
      newName,
      this.encryptionKey,
      this.getFieldAad('room_name'),
    );
    const encryptedLogBlob = await this.createSecureLogBlob(
      'Room Renamed',
      `Renamed: ${newName}`,
      user,
    );
    this.send('RENAME_ROOM', { encryptedName, encryptedLogBlob });
  }

  /**
   * Overwrites metadata descriptions linking specialized multi-sig hardware profiles to custom names.
   * @param fingerprint - Hardware wallet tracking reference string.
   * @param label - Custom user identification nickname mapping string.
   */
  public async updateSignerLabel(fingerprint: string, label: string, user: string) {
    if (!this.encryptionKey) return;
    const safeLabel = label ? label.substring(0, 64) : '';
    const blindedFingerprint = await this.crypto.blindData(fingerprint, this.encryptionKey);
    const encryptedLabel = await this.crypto.encrypt(
      safeLabel,
      this.encryptionKey,
      this.getFieldAad(`signer_label:${blindedFingerprint}`),
    );
    const encryptedLogBlob = await this.createSecureLogBlob(
      'Label Updated',
      `${safeLabel} (${fingerprint})`,
      user,
    );

    this.blindFingerprintMap.set(blindedFingerprint, fingerprint);
    this.send('UPDATE_LABEL', {
      fingerprint: blindedFingerprint,
      label: encryptedLabel,
      encryptedLogBlob,
    });
  }

  /**
   * Overwrites metadata descriptions linking specific UTXO addresses to custom names.
   * @param address - Raw Bitcoin address.
   * @param label - Custom user identification nickname mapping string.
   */
  public async updateAddressLabel(address: string, label: string, user: string) {
    if (!this.encryptionKey) return;
    const safeLabel = label ? label.substring(0, 64) : '';
    const blindedAddress = await this.crypto.blindData(address, this.encryptionKey);
    const encryptedLabel = await this.crypto.encrypt(
      safeLabel,
      this.encryptionKey,
      this.getFieldAad(`address_label:${blindedAddress}`),
    );

    const shortAddr =
      address.length > 8 ? `${address.slice(0, 4)}...${address.slice(-4)}` : address;
    const encryptedLogBlob = await this.createSecureLogBlob(
      'Address Label Updated',
      `${safeLabel} (${shortAddr})`,
      user,
    );

    this.blindAddressMap.set(blindedAddress, address);
    this.send('UPDATE_ADDRESS_LABEL', {
      blindedAddress,
      label: encryptedLabel,
      encryptedLogBlob,
    });
  }

  /**
   * Modifies the local session user's display name broadcast to other collaborative room peers.
   * @param name - Raw alphanumeric display nickname. Empty or clean mappings send null value indicators.
   */
  public async setDisplayName(name: string) {
    if (!this.encryptionKey) return;
    const safeName = name.trim().substring(0, 64);
    if (safeName) {
      const encryptedDisplayName = await this.crypto.encrypt(
        safeName,
        this.encryptionKey,
        this.getFieldAad('display_name'),
      );
      this.send('SET_DISPLAY_NAME', { encryptedDisplayName });
    } else {
      this.send('SET_DISPLAY_NAME', { encryptedDisplayName: null });
    }
  }

  /**
   * Updates authorization matrices controlling collaborative access lists.
   * @param newList - Plain text arrays housing verified authorization descriptors.
   * @param actionDetail - Descriptive action ledger explanation tracking the rule change.
   */
  public async updateWhitelist(newList: string[], actionDetail: string, user: string) {
    if (!this.encryptionKey) return;
    const encryptedWhitelist = await this.crypto.encrypt(
      JSON.stringify(newList),
      this.encryptionKey,
      this.getFieldAad('whitelist'),
    );
    const encryptedLogBlob = await this.createSecureLogBlob(
      'Whitelist Updated',
      actionDetail,
      user,
    );
    this.send('UPDATE_WHITELIST', { encryptedWhitelist, encryptedLogBlob });
  }

  /**
   * Controls workspace interaction constraints, preventing or permitting operations dynamically.
   * @param isLocked - Evaluation condition flag checking state locks.
   */
  public async toggleLock(isLocked: boolean, user: string) {
    if (!this.encryptionKey) return;
    const actionDetail = isLocked ? 'Coordinator locked the room' : 'Coordinator unlocked the room';
    const encryptedLogBlob = await this.createSecureLogBlob('Room Locked', actionDetail, user);
    this.send('TOGGLE_LOCK', { isLocked, encryptedLogBlob });
  }

  /**
   * Publishes complete assembled transaction profiles out to active session instances.
   * @param finalTxHex - Complete serialized ready-to-broadcast bitcoin hex matrix format.
   * @param finalTxId - Unique tracking transactional chain ID.
   */
  public async broadcastFinalization(finalTxHex: string, finalTxId: string, user: string) {
    if (!this.encryptionKey) return;
    const encryptedFinalTxHex = await this.crypto.encrypt(
      finalTxHex,
      this.encryptionKey,
      this.getFieldAad('final_hex'),
    );
    const encryptedFinalTxId = await this.crypto.encrypt(
      finalTxId,
      this.encryptionKey,
      this.getFieldAad('final_txid'),
    );
    const encryptedLogBlob = await this.createSecureLogBlob(
      'Tx Finalized',
      'Signatures merged successfully',
      user,
    );
    this.send('TX_FINALIZED', { encryptedFinalTxHex, encryptedFinalTxId, encryptedLogBlob });
  }

  /**
   * Prepares and uploads a MuSig2 public nonce payload to the server pipeline.
   */
  public async uploadNonce(noncePsbtBase64: string, fingerprint: string, user: string) {
    if (!this.encryptionKey) return;
    const blindedFingerprint = await this.crypto.blindData(fingerprint, this.encryptionKey);
    const encryptedData = await this.crypto.encrypt(
      noncePsbtBase64,
      this.encryptionKey,
      this.getFieldAad('nonce'),
    );
    const encryptedLogBlob = await this.createSecureLogBlob(
      'Public Nonce Uploaded',
      `Signer: ${fingerprint}`,
      user,
    );

    this.blindFingerprintMap.set(blindedFingerprint, fingerprint);
    this.blindFingerprintMap.set(fingerprint, fingerprint);

    this.send('UPLOAD_NONCE', {
      fingerprint: blindedFingerprint,
      data: { encryptedData },
      encryptedLogBlob,
    });
  }

  /**
   * Coordinator exclusively publishes the finalized aggregate PSBT to begin Round 2.
   */
  public async publishAggregatePsbt(aggregatePsbtBase64: string, user: string) {
    if (!this.encryptionKey) return;
    const encryptedPsbt = await this.crypto.encrypt(
      aggregatePsbtBase64,
      this.encryptionKey,
      this.getFieldAad('psbt'),
    );
    const encryptedLogBlob = await this.createSecureLogBlob(
      'Aggregate Nonce Broadcasted',
      'Coordinator transitioning room to signing phase',
      user,
    );

    this.send('PUBLISH_AGGREGATE_PSBT', {
      encryptedPsbt,
      encryptedLogBlob,
    });
  }

  private async processKeyOriginUpdate(msg: any) {
    if (!msg.data?.encryptedData || !this.encryptionKey) return null;
    const raw = await this.crypto.decrypt(
      msg.data.encryptedData,
      this.encryptionKey,
      this.getFieldAad(`key_origin:${msg.fingerprint}`),
    );
    const record = JSON.parse(raw) as KeyOriginRecord;
    const realFp = record.fingerprint || this.blindFingerprintMap.get(msg.fingerprint) || msg.fingerprint;
    this.blindFingerprintMap.set(msg.fingerprint, realFp);
    this.blindFingerprintMap.set(realFp, realFp);

    return { fingerprint: realFp, record, sessionId: msg.sessionId };
  }

  private async processAttestationUpdate(msg: any) {
    if (!msg.data?.encryptedData || !this.encryptionKey) return null;
    const raw = await this.crypto.decrypt(
      msg.data.encryptedData,
      this.encryptionKey,
      this.getFieldAad(`descriptor_attestation:${msg.fingerprint}`),
    );
    const attestation = JSON.parse(raw) as DescriptorAttestationRecord;
    const realFp = attestation.fingerprint || this.blindFingerprintMap.get(msg.fingerprint) || msg.fingerprint;

    return { fingerprint: realFp, attestation, sessionId: msg.sessionId };
  }

  public async uploadKeyOrigin(record: KeyOriginRecord, user: string) {
    if (!this.encryptionKey) return;
    const fp = record.fingerprint.toLowerCase();
    const blindedFingerprint = await this.crypto.blindData(fp, this.encryptionKey);
    const encryptedData = await this.crypto.encrypt(
      JSON.stringify({ ...record, fingerprint: fp }),
      this.encryptionKey,
      this.getFieldAad(`key_origin:${blindedFingerprint}`),
    );
    const encryptedLogBlob = await this.createSecureLogBlob(
      'Key Origin Uploaded',
      `Signer: ${fp} (${record.derivationPath})`,
      user,
    );

    this.blindFingerprintMap.set(blindedFingerprint, fp);
    this.blindFingerprintMap.set(fp, fp);

    this.send('UPLOAD_KEY_ORIGIN', {
      fingerprint: blindedFingerprint,
      data: { encryptedData },
      encryptedLogBlob,
    });
  }

  public async publishDescriptor(
    descriptor: string,
    canonicalDescriptor: string | null,
    user: string,
  ) {
    if (!this.encryptionKey) return;
    const encryptedDescriptor = await this.crypto.encrypt(
      descriptor,
      this.encryptionKey,
      this.getFieldAad('descriptor'),
    );
    const encryptedCanonicalDescriptor = canonicalDescriptor
      ? await this.crypto.encrypt(
          canonicalDescriptor,
          this.encryptionKey,
          this.getFieldAad('canonical_descriptor'),
        )
      : null;
    const encryptedLogBlob = await this.createSecureLogBlob(
      'Descriptor Published',
      'Coordinator published candidate wallet descriptor',
      user,
    );

    this.send('PUBLISH_DESCRIPTOR', {
      encryptedDescriptor,
      encryptedCanonicalDescriptor,
      encryptedLogBlob,
    });
  }

  public async attestDescriptor(attestation: DescriptorAttestationRecord, user: string) {
    if (!this.encryptionKey) return;
    const fp = attestation.fingerprint.toLowerCase();
    const blindedFingerprint = await this.crypto.blindData(fp, this.encryptionKey);
    const encryptedData = await this.crypto.encrypt(
      JSON.stringify({ ...attestation, fingerprint: fp }),
      this.encryptionKey,
      this.getFieldAad(`descriptor_attestation:${blindedFingerprint}`),
    );
    const encryptedLogBlob = await this.createSecureLogBlob(
      'Canonical Descriptor Verified',
      `Signer: ${fp} | Checksum: #${attestation.canonicalChecksum}`,
      user,
    );

    this.blindFingerprintMap.set(blindedFingerprint, fp);
    this.blindFingerprintMap.set(fp, fp);

    this.send('ATTEST_DESCRIPTOR', {
      fingerprint: blindedFingerprint,
      data: { encryptedData },
      encryptedLogBlob,
    });
  }
}