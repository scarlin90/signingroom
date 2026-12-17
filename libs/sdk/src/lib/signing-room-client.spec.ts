import { describe, it, expect, beforeEach, afterEach, vi, Mock } from 'vitest';
import { SigningRoomClient } from './signing-room-client';
import { RoomFactory } from './relay/room-factory';
import { RoomAuditor } from './bitcoin/room-auditor';
import { PsbtUtils } from './bitcoin/psbt-utils';
import { jsPDF } from 'jspdf';
import { RoomState } from './relay/room-state-store';
import { LicenseCodec } from './licensing/codec';
import { LicenseEngine } from './licensing/verifier';

// --- MOCKS ---
vi.mock('./relay/room-factory', () => ({
  RoomFactory: {
    prepareCreationPayload: vi.fn(),
    prepareDescriptorCreationPayload: vi.fn(),
  },
}));

vi.mock('./bitcoin/room-auditor', () => ({
  RoomAuditor: {
    getAuditLogCsvData: vi.fn(),
    getSettlementCsvData: vi.fn(),
    getDescriptorCsvData: vi.fn(),
    generateAuditPdf: vi.fn(),
    verifyRoomIntegrity: vi.fn(),
    calculateForensicAnchor: vi.fn(),
    getIntegrityReport: vi.fn(),
    verifyOfflineIntegrity: vi.fn(),
    extractLicenseTokenFromCsv: vi.fn(),
  },
}));

vi.mock('./bitcoin/psbt-utils', () => ({
  PsbtUtils: {
    finalizeTx: vi.fn(),
    analyze: vi.fn(),
    parseTxDetails: vi.fn(),
    getThreshold: vi.fn(),
    extractSigners: vi.fn(),
    getFingerprintFromPsbt: vi.fn(),
    detectProtocol: vi.fn(() => 'standard'),
  },
}));

vi.mock('jspdf', () => ({
  jsPDF: vi.fn(function () {
    return {};
  }),
}));

vi.mock('./licensing/codec', () => ({
  LicenseCodec: {
    unpack: vi.fn(),
    verifyChecksum: vi.fn(),
  },
  base64UrlToBytes: vi.fn().mockReturnValue(new Uint8Array(32)),
}));

vi.mock('./licensing/verifier', () => ({
  LicenseEngine: {
    resolve: vi.fn(),
  },
  STATELESS_RESEARCH_PUBKEY: 'MCowBQYDK2VwAyEAVHmMGOonAgglS98rsyHOycwc7acID4LBUXTE/b41TCY=',
}));

describe('SigningRoomClient', () => {
  let client: SigningRoomClient;
  let mockFetch: Mock;

  beforeEach(() => {
    vi.useFakeTimers();
    mockFetch = vi.fn();
    global.fetch = mockFetch;

    client = new SigningRoomClient({
      apiUrl: 'https://api.signingroom.com/',
      protocolVersion: '1.2.0',
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('Initialization and Session Context', () => {
    it('should initialize correctly with stripped trailing slashes and default roles', () => {
      // @ts-ignore - inspecting private property for test
      expect(client.apiUrl).toBe('https://api.signingroom.com');
      expect(client.userContext).toBe('Guest (Unknown)');
    });

    it('should fall back to 2.0.0 if no protocol version is provided', () => {
      const defaultClient = new SigningRoomClient({ apiUrl: 'https://api.test.com' });
      // @ts-ignore
      expect(defaultClient.protocolVersion).toBe('2.0.0');
    });

    it('should capture session IDs and handle role upgrades automatically', async () => {
      const logSpy = vi.spyOn(client, 'logParticipantAction').mockResolvedValue();

      client.relay.events.dispatch('SESSION_CONNECTED', 'session-xyz');
      expect(client.userContext).toBe('Guest (session-xyz)');

      client.relay.events.dispatch('ROLE_UPDATE', 'admin');

      await Promise.resolve();

      expect(client.userContext).toBe('Coordinator');
      expect(logSpy).toHaveBeenCalledWith(
        'Role Claimed Coordinator',
        'Session ID: session-xyz upgraded',
        'Coordinator',
      );
    });

    it('should stream state changes out to observers', () => {
      let fired = false;
      client.onStateChange().subscribe(() => (fired = true));
      client.relay.events.dispatch('STATE_CHANGED', {} as RoomState);
      expect(fired).toBe(true);
    });
  });

  describe('Licensing & Initialization', () => {
    it('should explicitly resolve license using LicenseEngine', async () => {
      const mockLicense = { tier: 'ENTERPRISE', isValid: true } as any;
      const resolveSpy = vi.mocked(LicenseEngine.resolve).mockResolvedValue(mockLicense);
      
      client.setLicenseToken('srl_test_token');
      const license = await client.init();
      
      expect(license).toEqual(mockLicense);
      expect(resolveSpy).toHaveBeenCalled();
    });

    it('should return cached license if available', () => {
      // @ts-ignore
      client._license = { tier: 'ENTERPRISE', isValid: true } as any;
      expect(client.license).toEqual({ tier: 'ENTERPRISE', isValid: true });
    });

    it('should fallback to room state tier if guest connects without a local license', () => {
      client.store.set({ tier: 'ENTERPRISE', licensee: 'Acme Corp' } as any);
      
      const license = client.license;
      expect(license?.tier).toBe('ENTERPRISE');
      expect(license?.isValid).toBe(true);
      expect(license?.payload.licensee).toBe('Acme Corp');
    });

    it('should handle undefined state tier safely and return null', () => {
      client.store.set(null);
      // @ts-ignore
      client._license = null;
      expect(client.license).toBeNull();
    });

    it('should allow setting a new license token', () => {
      client.setLicenseToken('srl_new');
      // @ts-ignore
      expect(client.licenseToken).toBe('srl_new');
      // @ts-ignore
      expect(client._license).toBeNull();
    });
  });

  describe('Event Routing', () => {
    it('should route onEvent correctly', () => {
      const onSpy = vi.spyOn(client.relay.events, 'on');
      client.onEvent('ROOM_CONNECTED');
      expect(onSpy).toHaveBeenCalledWith('ROOM_CONNECTED');
    });
  });

  describe('Room Orchestration & Network Actions', () => {
    const mockPayload = {
      localData: { roomId: 'room-1', encryptionKey: 'key', adminSecret: 'secret' },
      httpPayload: { adminToken: 'token' },
    };

    beforeEach(() => {
      vi.mocked(RoomFactory.prepareCreationPayload).mockResolvedValue(mockPayload as any);
    });

    it('should handle role authentication timeouts gracefully when joining a room', async () => {
      const joinSpy = vi.spyOn(client.relay, 'joinRoom').mockImplementation(async () => {
        client.relay.events.dispatch('ROOM_CONNECTED');
        client.relay.events.dispatch('SESSION_CONNECTED', 'sid-old');
        client.relay.events.dispatch('STATE_SYNC_DECRYPTED');
      });

      const logSpy = vi.spyOn(client, 'logParticipantAction').mockResolvedValue(undefined);

      const joinPromise = client.joinRoom('room-id', '#existing-key:custom-role');

      await vi.advanceTimersByTimeAsync(5100);

      await joinPromise;

      expect(joinSpy).toHaveBeenCalled();
      expect(logSpy).toHaveBeenCalledWith('User Joined', 'Allowed: Unknown (Error/Revoked)');
    });

    it('should handle joinRoom with explicit roleToken and URL-encoded fragments', async () => {
      const sendSpy = vi.spyOn(client.relay, 'send').mockImplementation((type) => {
        if (type === 'AUTH_ROLE') {
          client.relay.events.dispatch('CONSTRAINT_UPDATE' as any, {
            policyBlob: JSON.stringify({
              canContribute: false,
              canExportPayload: false,
              canExportAudit: false,
              canViewDetails: false,
              canViewSigners: false,
              canShareSession: false,
            }),
          });
        }
      });
      vi.spyOn(client.engine, 'decrypt').mockResolvedValueOnce(
        JSON.stringify({
          canContribute: false,
          canExportPayload: false,
          canExportAudit: false,
          canViewDetails: false,
          canViewSigners: false,
          canShareSession: false,
        }),
      );
      vi.spyOn(client.relay, 'joinRoom').mockImplementation(async () => {
        client.relay.events.dispatch('ROOM_CONNECTED');
        client.relay.events.dispatch('SESSION_CONNECTED', 'sid-exp');
        client.relay.events.dispatch('STATE_SYNC_DECRYPTED');
      });

      await client.joinRoom('room-1', '#my%20key', 'role%20tok');
      expect(sendSpy).toHaveBeenCalledWith('AUTH_ROLE', { token: 'role+tok' });
    });

    it('should handle empty/no-op whitelist updates and superseded joinRoom attempts', async () => {
      await client.updateWhitelist([]);
      client.store.set({ whitelist: ['addr1'] } as any);
      await client.updateWhitelist(['missing-addr'], true);

      let resolveFirstJoin!: () => void;
      const firstJoinGate = new Promise<void>((r) => (resolveFirstJoin = r));
      let callCount = 0;

      vi.spyOn(client.relay, 'joinRoom').mockImplementation(async () => {
        callCount++;
        if (callCount === 1) {
          await firstJoinGate;
        }
        client.relay.events.dispatch('ROOM_CONNECTED');
        client.relay.events.dispatch('SESSION_CONNECTED', `sid-${callCount}`);
        client.relay.events.dispatch('STATE_SYNC_DECRYPTED');
      });

      const p1 = client.joinRoom('room-1', 'key-1');
      const p2 = client.joinRoom('room-2', 'key-2');
      await p2;
      resolveFirstJoin();
      await p1;
      expect(callCount).toBe(2);
    });

    it('should successfully create a room and store keys including the default role token', async () => {
      mockFetch.mockResolvedValue({ ok: true });
      vi.spyOn(client.engine, 'encrypt').mockResolvedValue('mock-encrypted-blob');
      vi.spyOn(client.engine, 'sha256').mockResolvedValue('mock-hash');

      const res = await client.createRoom('psbtData', 'testnet', 'My Room');

      expect(RoomFactory.prepareCreationPayload).toHaveBeenCalled();
      expect(mockFetch).toHaveBeenCalled();
      expect(res.payload).toEqual(mockPayload);
      
      // Approach B: Assert we are yielding a pure 32-char crypto random UUID fragment key
      expect(res.defaultRoleToken).toHaveLength(32);
      expect(typeof res.defaultRoleToken).toBe('string');
      
      // @ts-ignore
      expect(client._encryptionKey).toBe('key');
    });

    it('should completely orchestrate room creation, joining, and role claiming with RBAC defaults', async () => {
      mockFetch.mockResolvedValue({ ok: true });
      vi.spyOn(client.engine, 'encrypt').mockResolvedValue('mock-encrypted-blob');
      vi.spyOn(client.engine, 'sha256').mockResolvedValue('mock-hash');

      const joinSpy = vi.spyOn(client.relay, 'joinRoom').mockImplementation(async () => {
        client.relay.events.dispatch('ROOM_CONNECTED');
        client.relay.events.dispatch('SESSION_CONNECTED', 'sid-1');
        client.relay.events.dispatch('STATE_SYNC_DECRYPTED');
      });

      const claimSpy = vi.spyOn(client.relay, 'claimCoordinator').mockImplementation(() => {
        client.relay.events.dispatch('ROLE_UPDATE', 'admin');
      });

      const res = await client.createRoomAndJoin('psbtData', 'bitcoin');

      expect(joinSpy).toHaveBeenCalled();
      expect(claimSpy).toHaveBeenCalledWith('token');
      expect(res.roomId).toBe('room-1');
      expect(res.defaultRoleToken).toHaveLength(32);
      expect(client.getConstraints()?.canContribute).toBe(true);
    });

    it('should join an existing room via legacy base key and await connections', async () => {
      const joinSpy = vi.spyOn(client.relay, 'joinRoom').mockImplementation(async () => {
        client.relay.events.dispatch('ROOM_CONNECTED');
        client.relay.events.dispatch('SESSION_CONNECTED', 'sid-2');
        client.relay.events.dispatch('STATE_SYNC_DECRYPTED');
      });

      await client.joinRoom('room-id', 'existing-key');

      expect(joinSpy).toHaveBeenCalledWith(
        'wss://api.signingroom.com',
        'room-id',
        'existing-key',
        '1.2.0',
        null,
        null,
      );
      expect(client.userContext).toContain('sid-2');
      expect(client.currentRoleToken).toBeNull();
    });

    it('should pass restored session ID and log reconnection when joining', async () => {
      const joinSpy = vi.spyOn(client.relay, 'joinRoom').mockImplementation(async () => {
        client.relay.events.dispatch('ROOM_CONNECTED');
        client.relay.events.dispatch('SESSION_CONNECTED', 'sid-old');
        client.relay.events.dispatch('STATE_SYNC_DECRYPTED');
      });

      const logSpy = vi.spyOn(client, 'logParticipantAction').mockResolvedValue(undefined);

      client.restoreSessionId('sid-old', 'resume-token-123');
      await client.joinRoom('room-id', 'existing-key');

      expect(joinSpy).toHaveBeenCalledWith(
        'wss://api.signingroom.com',
        'room-id',
        'existing-key',
        '1.2.0',
        'sid-old',
        'resume-token-123',
      );
      expect(logSpy).toHaveBeenCalledWith('Session Reconnected', 'Legacy Guest Access');
    });
  });

  describe('Relay Action Wrappers (State Modifiers)', () => {
    const testActionWrapper = async (
      method: keyof SigningRoomClient,
      args: any[],
      relayMethod: string,
      confirmEvent: string,
      expectedRelayArgs: any[],
    ) => {
      const spy = vi.spyOn(client.relay as any, relayMethod).mockImplementation(async () => {
        client.relay.events.dispatch(confirmEvent);
      });
      await (client as any)[method](...args);
      expect(spy).toHaveBeenCalledWith(...expectedRelayArgs);
    };

    it('setRoomName', () =>
      testActionWrapper('setRoomName', ['New Name'], 'renameRoom', 'ROOM_RENAMED_DECRYPTED', [
        'New Name',
        'Guest (Unknown)',
      ]));
    it('toggleLock', () =>
      testActionWrapper('toggleLock', [true], 'toggleLock', 'LOCK_UPDATED', [
        true,
        'Guest (Unknown)',
      ]));
    it('uploadSignature', () =>
      testActionWrapper(
        'uploadSignature',
        ['base64', 'fp1'],
        'uploadSignature',
        'NEW_PARTIAL_DECRYPTED',
        ['base64', 'fp1', 'Guest (Unknown)'],
      ));
    it('setSignerLabel', () =>
      testActionWrapper(
        'setSignerLabel',
        ['fp1', 'Label'],
        'updateSignerLabel',
        'LABELS_DECRYPTED',
        ['fp1', 'Label', 'Guest (Unknown)'],
      ));
    it('setAddressLabel', () =>
      testActionWrapper(
        // @ts-ignore (dynamic method cast based on implementation addition)
        'setAddressLabel',
        ['tb1q123', 'Treasury'],
        'updateAddressLabel',
        'ADDRESS_LABELS_DECRYPTED',
        ['tb1q123', 'Treasury', 'Guest (Unknown)'],
      ));
    it('closeRoom', () => testActionWrapper('closeRoom', [], 'closeRoom', 'ROOM_CLOSED', []));

    it('setDisplayName', async () => {
      const spy = vi.spyOn(client.relay, 'setDisplayName').mockImplementation(async () => {
        client.relay.events.dispatch('PARTICIPANTS_DECRYPTED');
      });
      const logSpy = vi.spyOn(client, 'logParticipantAction').mockResolvedValue(undefined);

      await client.setDisplayName('Alice');

      expect(spy).toHaveBeenCalledWith('Alice');
      expect(logSpy).toHaveBeenCalledWith('Participant Identified', "Identified as 'Alice'");
    });

    it('disconnect triggers graceful closure', () => {
      const spy = vi.spyOn(client.relay, 'gracefullyDisconnect').mockImplementation(() => {});
      
      client.disconnect();
      expect(spy).toHaveBeenCalledWith(null);
    });
  });

  describe('Whitelist Management', () => {
    it('should abort adding an address if it already exists in the whitelist', async () => {
      client.store.set({ whitelist: ['addr1'] } as any);
      const spy = vi.spyOn(client.relay, 'updateWhitelist');
      await client.updateWhitelist(['addr1']);
      expect(spy).not.toHaveBeenCalled();
    });

    it('should execute updateWhitelist for new entries', async () => {
      client.store.set({ whitelist: [] } as any);
      const spy = vi.spyOn(client.relay, 'updateWhitelist').mockImplementation(async () => {
        client.relay.events.dispatch('WHITELIST_DECRYPTED');
      });

      await client.updateWhitelist(['bc1qnewaddress']);
      expect(spy).toHaveBeenCalledWith(
        ['bc1qnewaddress'],
        'Added ...dress to whitelist',
        'Guest (Unknown)',
      );
    });

    it('should process batch updates securely (Addition)', async () => {
      client.store.set({ whitelist: ['addr1'] } as any);
      const spy = vi.spyOn(client.relay, 'updateWhitelist').mockImplementation(async () => {
        client.relay.events.dispatch('WHITELIST_DECRYPTED');
      });

      await client.updateWhitelist(['addr2', 'addr3'], false);
      expect(spy).toHaveBeenCalledWith(
        ['addr1', 'addr2', 'addr3'],
        'Verified 2 batch address(es)',
        'Guest (Unknown)',
      );
    });

    it('should process batch updates securely (Removal)', async () => {
      client.store.set({ whitelist: ['addr1', 'addr2', 'addr3'] } as any);

      const spy = vi.spyOn(client.relay, 'updateWhitelist').mockImplementation(async () => {
        client.relay.events.dispatch('WHITELIST_DECRYPTED');
      });

      await client.updateWhitelist(['addr1', 'addr2'], true);

      expect(spy).toHaveBeenCalledWith(['addr3'], 'Removed 2 batch address(es)', 'Guest (Unknown)');
    });
  });

  describe('PSBT and Synchronization Metrics', () => {
    beforeEach(() => {
      client.store.set({
        psbt: 'base64psbt',
        network: 'bitcoin',
        signatures: ['sig1', 'sig2'],
      } as any);
    });

    it('should calculate signature progress successfully', () => {
      vi.mocked(PsbtUtils.analyze).mockReturnValue({ signerCount: 3 } as any);
      const progress = client.getSignatureProgress();
      expect(progress).toEqual({ totalSigners: 3, signaturesReceived: 2 });
    });

    it('should return 0 metrics if state is missing during progress check', () => {
      client.store.set(null);
      expect(client.getSignatureProgress()).toEqual({ totalSigners: 0, signaturesReceived: 0 });
    });

    it('should calculate remaining signatures based on provided threshold', () => {
      expect(client.getSignaturesRemaining(5)).toBe(3);
      expect(client.getSignaturesRemaining(1)).toBe(0); // Ensures it doesn't drop below 0

      client.store.set(null);
      expect(client.getSignaturesRemaining(3)).toBe(3);
    });

    it('should proxy directly to PsbtUtils for threshold metrics', () => {
      vi.mocked(PsbtUtils.getThreshold).mockReturnValue(2);
      expect(client.getThreshold(client.getRoomState())).toBe(2);
    });

    it('should return signer lengths if threshold is unreadable in PsbtUtils', () => {
      vi.mocked(PsbtUtils.getThreshold).mockReturnValue(0);
      vi.mocked(PsbtUtils.extractSigners).mockReturnValue([1, 2, 3] as any);
      expect(client.getThreshold(client.getRoomState())).toBe(3);
    });

    it('should map underlying getter layers accurately for Details, Outputs, Inputs, and Fees', () => {
      const mockDetails = { fee: 5000, outputs: [{ amount: 100 }], inputsList: [{ txId: '1' }] };
      vi.mocked(PsbtUtils.parseTxDetails).mockReturnValue(mockDetails as any);

      expect(client.getTransactionDetails()).toEqual(mockDetails);
      expect(client.getOutputs()).toEqual(mockDetails.outputs);
      expect(client.getInputs()).toEqual(mockDetails.inputsList);
      expect(client.getNetworkFee()).toBe(5000);
      expect(client.getTxDetails(client.getRoomState())).toEqual(mockDetails);

      client.store.set(null);
      expect(client.getOutputs()).toEqual([]);
      expect(client.getInputs()).toEqual([]);
      expect(client.getNetworkFee()).toBe(0);
    });

    it('should correctly proxy extractFingerprintFromSignature to utils', () => {
      vi.mocked(PsbtUtils.getFingerprintFromPsbt).mockReturnValue('fp001');
      expect(client.extractFingerprintFromSignature('rawdata')).toBe('fp001');
    });
  });

  describe('Transaction Finalization & State Promises', () => {
    it('should abort finalizeTransaction if validation fails or room is missing', async () => {
      client.store.set(null);
      expect(await client.finalizeTransaction()).toBeNull();

      client.store.set({ psbt: 'xyz', signatures: [] } as any);
      vi.mocked(PsbtUtils.finalizeTx).mockReturnValue(null);
      expect(await client.finalizeTransaction()).toBeNull();
      expect(client.isThresholdMet()).toBe(false);
    });

    it('should update storage and broadcast final hex when finalized successfully', async () => {
      client.store.set({ psbt: 'xyz', signatures: ['sig1'], auditLog: [] } as any);
      vi.mocked(PsbtUtils.getThreshold).mockReturnValue(1);
      vi.mocked(PsbtUtils.finalizeTx).mockReturnValue({ hex: '0100', txId: 'txid' });

      const broadcastSpy = vi
        .spyOn(client.relay, 'broadcastFinalization')
        .mockImplementation(async () => {
          client.store.update((s) => ({
            ...s!,
            auditLog: [{ event: 'Tx Finalized', timestamp: 1, user: 'sys' }],
          }));
        });

      const res = await client.finalizeTransaction();

      expect(res).toEqual({ hex: '0100', txId: 'txid' });
      expect(client.getFinalTransactionHex()).toBe('0100');
      expect(broadcastSpy).toHaveBeenCalledWith('0100', 'txid', 'Guest (Unknown)');
      expect(client.isThresholdMet()).toBe(true);
    });
  });

  describe('Auditor & Exporter Routines', () => {
    const stateMock = { psbt: 'abc', network: 'bitcoin', signatures: [] } as unknown as RoomState;

    beforeEach(() => {
      client.store.set(stateMock);
    });

    it('should route CSV requests safely and abort if no state exists', () => {
      client.store.set(null);
      expect(client.getAuditLogCsv()).toBe('');
      expect(client.getSettlementCsvData()).toBe('');

      client.store.set(stateMock);
      vi.mocked(PsbtUtils.parseTxDetails).mockReturnValue({} as any);
      vi.mocked(RoomAuditor.getAuditLogCsvData).mockReturnValue('csv-log');
      vi.mocked(RoomAuditor.getSettlementCsvData).mockReturnValue('csv-settlement');

      expect(client.getAuditLogCsv()).toBe('csv-log');
      expect(client.getSettlementCsvData()).toBe('csv-settlement');
    });

    it('should construct Audit PDFs safely', async () => {
      vi.mocked(RoomAuditor.generateAuditPdf).mockResolvedValue({
        doc: {},
        filename: 'test.pdf',
      } as any);
      const res = await client.getAuditLogPdf();
      expect(res.filename).toBe('test.pdf');
    });

    it('should reject Audit PDFs if context state goes missing', async () => {
      client.store.set(null);
      await expect(client.getAuditLogPdf()).rejects.toThrow('No state available');
    });

    it('should delegate integrity verifications correctly', async () => {
      client.store.set(null);
      await expect(client.verifyIntegrity('anchor')).rejects.toThrow();
      await expect(client.getForensicAnchor()).rejects.toThrow();
      await expect(client.getIntegrityReport()).rejects.toThrow();

      client.store.set({ finalTxHex: 'hex', auditLog: [] } as any);
      vi.mocked(RoomAuditor.verifyRoomIntegrity).mockResolvedValue({
        anchor: 'abc',
        isValid: true,
      });
      expect(await client.verifyIntegrity('anc')).toEqual({ anchor: 'abc', isValid: true });
    });

    it('should delegate offline integrity verifications correctly', async () => {
      vi.mocked(RoomAuditor.verifyOfflineIntegrity).mockResolvedValue({
        anchor: 'offline-anchor',
        isValid: true,
      });

      const res = await SigningRoomClient.verifyOfflineIntegrity('csv-data', 'hex-data', 'offline-anchor');
      
      expect(RoomAuditor.verifyOfflineIntegrity).toHaveBeenCalledWith('csv-data', 'hex-data', 'offline-anchor');
      expect(res).toEqual({ anchor: 'offline-anchor', isValid: true });
    });
  });

  describe('Advanced Context Resolvers', () => {
    it('waitForState should resolve immediately if condition matches initially', async () => {
      client.store.set({ isLocked: true } as any);
      const promise = client.waitForState((s) => s.isLocked);
      await expect(promise).resolves.toBeUndefined();
    });

    it('waitForState should resolve dynamically when condition is met later', async () => {
      client.store.set({ isLocked: false } as any);
      const promise = client.waitForState((s) => s.isLocked);

      client.store.set({ isLocked: true } as any);

      await expect(promise).resolves.toBeUndefined();
    });

    it('waitForState should timeout and reject if condition is not met within boundary', async () => {
      client.store.set({ isLocked: false } as any);
      const promise = client.waitForState((s) => s.isLocked, 1000);

      vi.advanceTimersByTime(1100);
      await expect(promise).rejects.toThrow('waitForState condition timed out');
    });

    it('getRoomLink should compile valid dynamic route schemas', () => {
      client.store.set({ roomId: 'uuid-123' } as any);
      // @ts-ignore
      client._encryptionKey = 'secretKey';

      expect(client.getRoomLink('https://app.com/')).toBe('https://app.com/room/uuid-123');
      expect(client.getRoomLink('https://app.com', true)).toBe(
        'https://app.com/room/uuid-123#secretKey',
      );

      client.store.set(null);
      expect(client.getRoomLink('https://app.com/')).toBe('');
    });

    it('claimCoordinator should trigger relay authorization and await participant elevation', async () => {
      client.store.set({ participants: {} } as any);
      // @ts-ignore
      client._sessionId = 'my-session';
      const sendSpy = vi.spyOn(client.relay, 'send');

      const promise = client.claimCoordinator('admin-token');
      expect(sendSpy).toHaveBeenCalledWith('AUTH', { token: 'admin-token' });

      // Hits missing participants map (!state.participants)
      client.store.set({} as any);

      // Hits missing role optional chaining (undefined?.role)
      client.store.set({ participants: { 'other-session': { role: 'admin' } } } as any);

      // Resolves successfully
      client.store.set({ participants: { 'my-session': { role: 'admin' } } } as any);

      await promise;
    });

    it('claimCoordinator should handle missing session IDs gracefully', async () => {
      client.store.set({ participants: {} } as any);
      // @ts-ignore
      client._sessionId = null;

      const promise = client.claimCoordinator('admin-token');

      // Dispatch state update. _sessionId is null, so it returns false.
      client.store.set({ participants: { 'new-session': { role: 'admin' } } } as any);

      // Now fix the session ID and dispatch again to resolve it
      // @ts-ignore
      client._sessionId = 'new-session';
      client.store.set({ participants: { 'new-session': { role: 'admin' } } } as any);

      await promise;
    });

    it('claimCoordinator should throw if executed offline without local state', async () => {
      client.store.set(null);
      await expect(client.claimCoordinator('token')).rejects.toThrow(
        'Must join room before claiming',
      );
    });

    it('parsePsbtFile should interpret standard base64 files cleanly', async () => {
      const encoder = new TextEncoder();
      const mockFile = {
        arrayBuffer: () => Promise.resolve(encoder.encode('cHNidGZha2U=').buffer),
      } as File;
      expect(await client.parsePsbtFile(mockFile)).toBe('cHNidGZha2U=');
    });

    it('parsePsbtFile should interpret binary PSBTs into raw hex strings via magic bytes', async () => {
      const binArray = new Uint8Array([0x70, 0x73, 0x62, 0x74, 0xff, 0x01, 0x02]);
      const mockFile = { arrayBuffer: () => Promise.resolve(binArray.buffer) } as File;
      expect(await client.parsePsbtFile(mockFile)).toBe('70736274ff0102');
    });

    it('parsePsbtFile should evaluate all magic bytes before falling back to text parsing', async () => {
      const runTest = async (arr: number[]) => {
        const file = { arrayBuffer: () => Promise.resolve(new Uint8Array(arr).buffer) } as File;
        await client.parsePsbtFile(file);
      };

      await runTest([0x70, 0x00]); // Fails at [1]
      await runTest([0x70, 0x73, 0x00]); // Fails at [2]
      await runTest([0x70, 0x73, 0x62, 0x00]); // Fails at [3]
      await runTest([0x70, 0x73, 0x62, 0x74, 0x00]); // Fails at [4]

      expect(true).toBe(true); // Verification completes cleanly without throwing
    });

    it('parsePsbtFile should actively reject raw transaction formats', async () => {
      const encoder = new TextEncoder();
      const mockFile = {
        arrayBuffer: () => Promise.resolve(encoder.encode('01000000xyz').buffer),
      } as File;
      await expect(client.parsePsbtFile(mockFile)).rejects.toThrow(/looks like a Raw Transaction/);
    });

    it('getErrorCategory should map WebSocket close codes accurately', () => {
      expect(client.getErrorCategory(4026)).toBe('PROTOCOL_MISMATCH');
      expect(client.getErrorCategory(4001)).toBe('ROOM_FULL');
      expect(client.getErrorCategory(1006)).toBe('AUTH_FAILED');
      expect(client.getErrorCategory(9999)).toBe('UNKNOWN');
    });
  });

  describe('Zero-Trust RBAC Engine', () => {
    beforeEach(() => {
      // @ts-ignore
      client._encryptionKey = 'mock-key';
      vi.spyOn(client.engine, 'encrypt').mockResolvedValue('encrypted-token');
      vi.spyOn(client.engine, 'sha256').mockResolvedValue('hashed-token');
      vi.spyOn(client.engine, 'decrypt').mockResolvedValue(
        JSON.stringify({
          canContribute: true,
          canExportPayload: false,
          canExportAudit: false,
          canViewDetails: true,
          canViewSigners: true,
          canShareSession: false,
        }),
      );
    });

    it('should generate a restricted role token and register it with the relay', async () => {
      const sendSpy = vi.spyOn(client.relay, 'send').mockImplementation((type) => {
        if (type === 'REGISTER_ROLE') {
          client.relay.events.dispatch('ROLE_REGISTERED_SUCCESS' as any, {});
        }
      });

      const token = await client.generateAndRegisterRole({
        canContribute: true,
        canExportPayload: false,
        canExportAudit: false,
        canViewDetails: true,
        canViewSigners: true,
        canShareSession: false,
      });

      expect(token).toHaveLength(32);
      expect(sendSpy).toHaveBeenCalledWith(
        'REGISTER_ROLE',
        expect.objectContaining({
          tokenHash: 'hashed-token',
          canUpload: true,
          policyBlob: 'encrypted-token'
        }),
      );
    });

    it('should reject role generation if the relay returns an authorization error', async () => {
      vi.spyOn(client.relay, 'send').mockImplementation((type) => {
        if (type === 'REGISTER_ROLE') {
          // Pass the message directly as the payload argument
          client.relay.events.dispatch('ERROR' as any, { message: 'Unauthorized Role Generation' });
        }
      });

      const promise = client.generateAndRegisterRole({
        canContribute: false,
        canExportPayload: false,
        canExportAudit: false,
        canViewDetails: false,
        canViewSigners: false,
        canShareSession: false,
      });

      await expect(promise).rejects.toThrow('Unauthorized Role Generation');
    });

    it('should correctly parse combined URL fragments containing role tokens', () => {
      const parsed = client.parseFragment('#fbek123:role456');
      expect(parsed.fbek).toBe('fbek123');
      expect(parsed.roleToken).toBe('role456');

      const legacyParsed = client.parseFragment('#fbek123');
      expect(legacyParsed.fbek).toBe('fbek123');
      expect(legacyParsed.roleToken).toBeNull();
    });

    it('should format full share links with custom role tokens appended', () => {
      client.store.set({ roomId: 'room-1' } as any);
      const link = client.getRoomLink('https://app.com', true, 'custom-role-token');
      expect(link).toBe('https://app.com/room/room-1#mock-key:custom-role-token');
    });

    it('should dispatch AUTH_ROLE and strictly apply constraints when joining with a role fragment', async () => {
      const sendSpy = vi.spyOn(client.relay, 'send').mockImplementation((type) => {
        if (type === 'AUTH_ROLE') {
          client.relay.events.dispatch('CONSTRAINT_UPDATE' as any, { policyBlob: 'mock-policy-blob' });
        }
      });
      const joinSpy = vi.spyOn(client.relay, 'joinRoom').mockImplementation(async () => {
        client.relay.events.dispatch('ROOM_CONNECTED');
        client.relay.events.dispatch('SESSION_CONNECTED', 'sid-token');
        client.relay.events.dispatch('STATE_SYNC_DECRYPTED');
      });

      await client.joinRoom('room-1', '#mock-key:encrypted-token');

      expect(joinSpy).toHaveBeenCalled();
      expect(sendSpy).toHaveBeenCalledWith('AUTH_ROLE', { token: 'encrypted-token' });
      expect(client.getConstraints()?.canContribute).toBe(true);
      expect(client.getConstraints()?.canExportPayload).toBe(false);
    });
  });

  describe('Defensive Branches & Edge Cases', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('should log an action when role updates from guest to admin', async () => {
      const logSpy = vi.spyOn(client, 'logParticipantAction').mockResolvedValue(undefined);
      // @ts-ignore
      client._sessionId = 'sess-123'; 
      // @ts-ignore
      client._role = 'guest'; // Force initial state
      
      // Trigger the role update
      client.relay.events.dispatch('ROLE_UPDATE', 'admin');
      await new Promise(process.nextTick);
      
      expect(logSpy).toHaveBeenCalledWith(
        'Role Claimed Coordinator',
        'Session ID: sess-123 upgraded',
        'Coordinator'
      );
      // @ts-ignore
      expect(client._role).toBe('admin');
    });

    it('should dispatch THRESHOLD_MET when a new partial signature completes the threshold', () => {
      const dispatchSpy = vi.spyOn(client.relay.events, 'dispatch');
      
      // Mock the state to simulate the exact threshold being met
      vi.spyOn(client, 'getSignatureProgress').mockReturnValue({ totalSigners: 3, signaturesReceived: 3 });
      vi.spyOn(client, 'isThresholdMet').mockReturnValue(true);
      vi.spyOn(client, 'getRoomState').mockReturnValue({ psbt: 'data' } as any);
      vi.spyOn(client, 'getThreshold').mockReturnValue(3);

      // Fire the decrypted event
      client.relay.events.dispatch('NEW_PARTIAL_DECRYPTED', { fingerprint: 'fp-123' });
      
      expect(dispatchSpy).toHaveBeenCalledWith('THRESHOLD_MET', {
        signaturesReceived: 3,
        threshold: 3
      });
    });

    it('should correctly classify websocket error codes in getErrorCategory (Line 758)', () => {
      expect(client.getErrorCategory(4026)).toBe('PROTOCOL_MISMATCH');
      expect(client.getErrorCategory(4001)).toBe('ROOM_FULL');
      expect(client.getErrorCategory(1006)).toBe('AUTH_FAILED');
      expect(client.getErrorCategory(9999)).toBe('UNKNOWN');
    });

    it('should attach srl_ license token on createRoom and throw on non-ok response', async () => {
      client.setLicenseToken('srl_valid_license');
      vi.spyOn(client.engine, 'encrypt').mockResolvedValue('enc');
      vi.spyOn(client.engine, 'sha256').mockResolvedValue('hash');

      mockFetch.mockResolvedValueOnce({ ok: true });
      await client.createRoom('psbtData', 'bitcoin', 'Room');
      const bodySent = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(bodySent.licenseToken).toBe('srl_valid_license');

      mockFetch.mockResolvedValueOnce({ ok: false, text: async () => 'Server error' });
      await expect(client.createRoom('psbtData', 'bitcoin', 'Room')).rejects.toThrow(
        'Failed to create room: Server error',
      );
    });

    it('should return transaction details from getTransactionDetails when state has psbt', () => {
      client.store.set({ psbt: 'psbt-b64', network: 'signet', signatures: [] } as any);
      vi.mocked(PsbtUtils.parseTxDetails).mockReturnValue({ txId: 'tx-signet', fee: 250 } as any);
      expect(client.getTransactionDetails()).toEqual({ txId: 'tx-signet', fee: 250 });
    });
  });

  describe('Offline License Verification (Static Tools)', () => {
    
    beforeEach(() => {
      vi.stubGlobal('crypto', {
        subtle: {
          importKey: vi.fn().mockResolvedValue({}),
          verify: vi.fn(),
        },
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('verifyAuditLicense should reject missing or improperly prefixed tokens', async () => {
      const res = await SigningRoomClient.verifyAuditLicense('bad_token');
      expect(res.isValid).toBe(false);
      expect(res.tamperEvidentError).toContain('Missing or malformed');
    });

    it('verifyAuditLicense should reject corrupt binary structures', async () => {
      vi.mocked(LicenseCodec.unpack).mockReturnValueOnce(null);
      const res = await SigningRoomClient.verifyAuditLicense('srl_bad');
      expect(res.isValid).toBe(false);
      expect(res.tamperEvidentError).toContain('Token binary structure corrupted');
    });

    it('verifyAuditLicense should reject modified payload bytes (checksum mismatch)', async () => {
      vi.mocked(LicenseCodec.unpack).mockReturnValueOnce({ payload: {} } as any);
      vi.mocked(LicenseCodec.verifyChecksum).mockResolvedValueOnce(false);
      
      const res = await SigningRoomClient.verifyAuditLicense('srl_test');
      expect(res.isValid).toBe(false);
      expect(res.tamperEvidentError).toContain('Checksum mismatch');
    });

    it('verifyAuditLicense should reject forged signatures', async () => {
      vi.mocked(LicenseCodec.unpack).mockReturnValueOnce({ payload: {} } as any);
      vi.mocked(LicenseCodec.verifyChecksum).mockResolvedValueOnce(true);

      vi.mocked((globalThis as any).crypto.subtle.verify).mockResolvedValueOnce(false);
      
      const res = await SigningRoomClient.verifyAuditLicense('srl_test');
      expect(res.isValid).toBe(false);
      expect(res.tamperEvidentError).toContain('Cryptographic signature invalid');
    });

    it('verifyAuditLicense should evaluate expiration strictly', async () => {
      vi.mocked(LicenseCodec.unpack).mockReturnValueOnce({ 
        payload: { expiresAt: 1000 } // Expired in 1970
      } as any);
      vi.mocked(LicenseCodec.verifyChecksum).mockResolvedValueOnce(true);
      vi.mocked((globalThis as any).crypto.subtle.verify).mockResolvedValueOnce(true);
      
      const res = await SigningRoomClient.verifyAuditLicense('srl_test');
      expect(res.isValid).toBe(false);
      expect(res.isExpired).toBe(true);
      expect(res.tamperEvidentError).toContain('Token was expired');
    });

    it('verifyAuditLicense should accept perfectly valid, signed tokens', async () => {
      vi.mocked(LicenseCodec.unpack).mockReturnValueOnce({ 
        payload: { tier: 'ENTERPRISE', expiresAt: 0 }
      } as any);
      vi.mocked(LicenseCodec.verifyChecksum).mockResolvedValueOnce(true);
      vi.mocked((globalThis as any).crypto.subtle.verify).mockResolvedValueOnce(true);
      
      const res = await SigningRoomClient.verifyAuditLicense('srl_test');
      expect(res.isValid).toBe(true);
      expect(res.tier).toBe('ENTERPRISE');
    });

    it('verifyLicenseFromCsv should automatically extract and verify', async () => {
      const mockCsv = `# License-Token: srl_123`;
      
      vi.mocked(RoomAuditor.extractLicenseTokenFromCsv).mockReturnValueOnce('srl_123');
      
      vi.mocked(LicenseCodec.unpack).mockReturnValueOnce({ payload: {} } as any);
      vi.mocked(LicenseCodec.verifyChecksum).mockResolvedValueOnce(true);
      vi.mocked((globalThis as any).crypto.subtle.verify).mockResolvedValueOnce(true);

      const res = await SigningRoomClient.verifyLicenseFromCsv(mockCsv);
      expect(res.isValid).toBe(true);
    });

    it('verifyLicenseFromCsv should reject if no token is found', async () => {
      vi.mocked(RoomAuditor.extractLicenseTokenFromCsv).mockReturnValueOnce(null);
      const res = await SigningRoomClient.verifyLicenseFromCsv(`Timestamp,Event`);
      expect(res.isValid).toBe(false);
      expect(res.tamperEvidentError).toContain('No License-Token header found');
    });

    it('inspectLicenseToken should decode without signature verification', () => {
      vi.mocked(LicenseCodec.unpack).mockReturnValueOnce({ 
        payload: { tier: 'ENTERPRISE', expiresAt: 0 } 
      } as any);
      
      const res = SigningRoomClient.inspectLicenseToken('srl_test');
      expect(res?.tier).toBe('ENTERPRISE');
      
      // Test fail cases
      expect(SigningRoomClient.inspectLicenseToken('bad')).toBeNull();
      
      vi.mocked(LicenseCodec.unpack).mockReturnValueOnce(null);
      expect(SigningRoomClient.inspectLicenseToken('srl_bad')).toBeNull();
    });
  });

  describe('v2.0.0 MuSig2 & Session Resumption', () => {
    it('should expose and restore resumeToken across session recovery', () => {
      expect(client.getResumeToken()).toBeNull();
      client.restoreSessionId('SID1', 'resume-secret-abc');
      expect(client.getResumeToken()).toBe('resume-secret-abc');
    });

    it('should upload nonce and publish aggregate PSBT in MuSig2 ceremonies', async () => {
      const nonceSpy = vi.spyOn(client.relay, 'uploadNonce').mockImplementation(async () => {
        client.relay.events.dispatch('NEW_NONCE_DECRYPTED' as any, { fingerprint: 'fp1' });
      });
      await client.uploadNonce('nonce-b64', 'fp1');
      expect(nonceSpy).toHaveBeenCalledWith('nonce-b64', 'fp1', 'Guest (Unknown)');

      const pubSpy = vi
        .spyOn(client.relay, 'publishAggregatePsbt')
        .mockImplementation(async () => {
          client.relay.events.dispatch('AGGREGATE_PSBT_DECRYPTED' as any, 'agg-b64');
        });
      await client.publishAggregatePsbt('agg-b64');
      expect(pubSpy).toHaveBeenCalledWith('agg-b64', 'Guest (Unknown)');
    });

    it('should aggregate MuSig2 nonces and throw if transientPsbt is absent', async () => {
      client.store.set({ protocol: 'musig2', transientPsbt: null, nonces: [] } as any);
      await expect(client.aggregateMuSig2Nonces()).rejects.toThrow(
        'Cannot aggregate nonces: No transient setup PSBT found in room state.',
      );

      (PsbtUtils as any).merge = vi.fn(() => 'merged-nonce-psbt');
      const pubSpy = vi.spyOn(client, 'publishAggregatePsbt').mockResolvedValue();

      client.store.set({
        protocol: 'musig2',
        transientPsbt: 'setup-psbt',
        nonces: ['nonce-1', 'nonce-2'],
      } as any);

      const result = await client.aggregateMuSig2Nonces();
      expect(PsbtUtils.merge).toHaveBeenCalledTimes(2);
      expect(pubSpy).toHaveBeenCalledWith('merged-nonce-psbt');
      expect(result).toBe('merged-nonce-psbt');
    });

    it('should dispatch NONCE_THRESHOLD_MET when Round 1 nonces reach threshold', () => {
      const dispatchSpy = vi.spyOn(client.relay.events, 'dispatch');
      client.store.set({
        protocol: 'musig2',
        psbt: '',
        nonces: ['n1', 'n2'],
      } as any);
      vi.spyOn(client, 'getThreshold').mockReturnValue(2);

      client.relay.events.dispatch('NEW_NONCE_DECRYPTED' as any, {
        fingerprint: 'fp2',
        decryptedPsbt: 'n3',
      });

      expect(dispatchSpy).toHaveBeenCalledWith('NONCE_THRESHOLD_MET', {
        noncesReceived: 3,
        threshold: 2,
      });
    });

    it('should delegate detectProtocol on both instance and static class', () => {
      vi.mocked(PsbtUtils.detectProtocol).mockReturnValue('musig2');
      expect(client.detectProtocol('psbt-data')).toBe('musig2');
      expect(SigningRoomClient.detectProtocol('psbt-data')).toBe('musig2');
    });
  });

  describe('Descriptor Room Orchestration & Operations', () => {
    const mockDescriptorPayload = {
      localData: {
        roomId: 'desc-room-1',
        encryptionKey: 'desc-key',
        adminSecret: 'desc-secret',
      },
      httpPayload: {
        roomId: 'desc-room-1',
        roomType: 'descriptor',
        adminToken: 'desc-admin-token',
      },
    };

    beforeEach(() => {
      vi.mocked(RoomFactory.prepareDescriptorCreationPayload).mockResolvedValue(
        mockDescriptorPayload as any,
      );
    });

    it('should create a descriptor room with optional policy, initial descriptor, and license token', async () => {
      client.setLicenseToken('srl_desc_license');
      mockFetch.mockResolvedValueOnce({ ok: true });
      vi.spyOn(client.engine, 'encrypt').mockResolvedValue('mock-policy-blob');
      vi.spyOn(client.engine, 'sha256').mockResolvedValue('mock-token-hash');

      const policy = { scriptType: 'wsh-sortedmulti' as const, threshold: 2, totalCosigners: 3 };
      const res = await client.createDescriptorRoom(
        'signet',
        'Vault Setup',
        'wsh(sortedmulti(2,...))#abcd1234',
        policy,
      );

      expect(RoomFactory.prepareDescriptorCreationPayload).toHaveBeenCalledWith(
        client.engine,
        'signet',
        'Vault Setup',
        '1.2.0',
        'wsh(sortedmulti(2,...))#abcd1234',
        policy,
      );
      const bodySent = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(bodySent.licenseToken).toBe('srl_desc_license');
      expect(res.payload).toEqual(mockDescriptorPayload);
      expect(res.defaultRoleToken).toHaveLength(32);

      // Error response branch
      mockFetch.mockResolvedValueOnce({ ok: false, text: async () => 'Bad descriptor payload' });
      await expect(client.createDescriptorRoom('signet')).rejects.toThrow(
        'Failed to create descriptor room: Bad descriptor payload',
      );
    });

    it('should create a descriptor room and join as coordinator via createDescriptorRoomAndJoin', async () => {
      mockFetch.mockResolvedValueOnce({ ok: true });
      vi.spyOn(client.engine, 'encrypt').mockResolvedValue('mock-policy-blob');
      vi.spyOn(client.engine, 'sha256').mockResolvedValue('mock-token-hash');

      const joinSpy = vi.spyOn(client.relay, 'joinRoom').mockImplementation(async () => {
        client.relay.events.dispatch('ROOM_CONNECTED');
        client.relay.events.dispatch('SESSION_CONNECTED', 'sid-desc-1');
        client.relay.events.dispatch('STATE_SYNC_DECRYPTED');
      });

      const claimSpy = vi.spyOn(client.relay, 'claimCoordinator').mockImplementation(() => {
        client.relay.events.dispatch('ROLE_UPDATE', 'admin');
      });

      const res = await client.createDescriptorRoomAndJoin('testnet');

      expect(joinSpy).toHaveBeenCalled();
      expect(claimSpy).toHaveBeenCalledWith('desc-admin-token');
      expect(res.roomId).toBe('desc-room-1');
      expect(res.encryptionKey).toBe('desc-key');
      expect(res.adminSecret).toBe('desc-secret');
      expect(res.defaultRoleToken).toHaveLength(32);
      expect(client.getConstraints()?.canContribute).toBe(true);
    });

    it('should format descriptor room capability labels when joining with a role token', async () => {
      client.store.set({ roomType: 'descriptor' } as any);
      vi.spyOn(client.relay, 'joinRoom').mockImplementation(async () => {
        // Re-set roomType after store.init() inside joinRoom
        client.store.set({ roomType: 'descriptor' } as any);
        client.relay.events.dispatch('ROOM_CONNECTED');
        client.relay.events.dispatch('SESSION_CONNECTED', 'sid-desc-role');
        client.relay.events.dispatch('STATE_SYNC_DECRYPTED');
      });
      vi.spyOn(client.relay, 'send').mockImplementation((type) => {
        if (type === 'AUTH_ROLE') {
          client.relay.events.dispatch('CONSTRAINT_UPDATE' as any, {
            policyBlob: 'enc-desc-constraints',
          });
        }
      });
      vi.spyOn(client.engine, 'decrypt').mockResolvedValueOnce(
        JSON.stringify({
          canContribute: true,
          canExportPayload: true,
          canExportAudit: true,
          canViewDetails: true,
          canViewSigners: true,
          canShareSession: true,
        }),
      );
      const logSpy = vi.spyOn(client, 'logParticipantAction').mockResolvedValue(undefined);

      await client.joinRoom('desc-room-1', '#desc-key:desc-role-token');

      expect(logSpy).toHaveBeenCalledWith(
        'User Joined',
        'Allowed: Contribute, Descriptor, Audit, Details, Signers, Share',
      );
    });

    it('should relay KEY_ORIGIN_DECRYPTED and DESCRIPTOR_ATTESTED_DECRYPTED into SDK events', () => {
      const dispatched: any[] = [];
      client.relay.events.on('KEY_ORIGIN_RECEIVED').subscribe((e) => dispatched.push(e));
      client.relay.events.on('DESCRIPTOR_ATTESTED').subscribe((e) => dispatched.push(e));

      client.store.set({
        keyOrigins: { aabbccdd: { fingerprint: 'aabbccdd' } },
        attestations: { aabbccdd: { fingerprint: 'aabbccdd' } },
      } as any);

      client.relay.events.dispatch('KEY_ORIGIN_DECRYPTED', {
        fingerprint: 'aabbccdd',
        record: { fingerprint: 'aabbccdd', derivationPath: "48'/1'/0'/2'", xpub: 'tpub1' },
      });

      client.relay.events.dispatch('DESCRIPTOR_ATTESTED_DECRYPTED', {
        fingerprint: 'aabbccdd',
        attestation: { fingerprint: 'aabbccdd', canonicalChecksum: 'abcd1234', verifiedAt: 1000 },
      });

      expect(dispatched).toHaveLength(2);
      expect(dispatched[0].payload.keyOriginsCount).toBe(1);
      expect(dispatched[1].payload.attestationsCount).toBe(1);
    });

    it('should execute uploadKeyOrigin, publishDescriptor, and attestDescriptor wrappers', async () => {
      const record = {
        fingerprint: 'aabbccdd',
        derivationPath: "48'/1'/0'/2'",
        xpub: 'tpubD6NzVbkrYhZ4XgiXtGrdW5h1SplitterTest11111111111111111111111111111111111111111111111111111111111111111',
      };
      const uploadSpy = vi.spyOn(client.relay, 'uploadKeyOrigin').mockImplementation(async () => {
        client.relay.events.dispatch('KEY_ORIGIN_DECRYPTED');
      });
      await client.uploadKeyOrigin(record);
      expect(uploadSpy).toHaveBeenCalledWith(record, 'Guest (Unknown)');

      // Publish with auto-calculated checksum when canonicalDescriptor is omitted
      const rawDesc = `wsh(sortedmulti(2,[${record.fingerprint}/48h/1h/0h/2h]${record.xpub}/<0;1>/*))`;
      const publishSpy = vi
        .spyOn(client.relay, 'publishDescriptor')
        .mockImplementation(async () => {
          client.relay.events.dispatch('DESCRIPTOR_PUBLISHED_DECRYPTED');
        });
      await client.publishDescriptor(rawDesc);
      expect(publishSpy).toHaveBeenCalledWith(
        rawDesc,
        expect.stringMatching(/^wsh\(sortedmulti\(2,.*\)#[a-z0-9]{8}$/),
        'Guest (Unknown)',
      );

      // attestDescriptor throws when no descriptor is published yet
      client.store.set({ roomType: 'descriptor', descriptor: null, canonicalDescriptor: null } as any);
      await expect(client.attestDescriptor('aabbccdd')).rejects.toThrow(
        'Cannot attest: No descriptor has been published in this room.',
      );

      // attestDescriptor derives checksum from room state when canonicalChecksum is omitted
      const publishedCanonical = publishSpy.mock.calls[0][1]!;
      client.store.set({
        roomType: 'descriptor',
        canonicalDescriptor: publishedCanonical,
      } as any);
      const attestSpy = vi.spyOn(client.relay, 'attestDescriptor').mockImplementation(async () => {
        client.relay.events.dispatch('DESCRIPTOR_ATTESTED_DECRYPTED');
      });
      await client.attestDescriptor('AABBCCDD', undefined, 'Verified on device');
      expect(attestSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          fingerprint: 'aabbccdd',
          canonicalChecksum: publishedCanonical.split('#')[1],
          note: 'Verified on device',
        }),
        'Guest (Unknown)',
      );
    });

    it('should compute getDescriptorProgress across key origins, descriptor keys, and attestations', () => {
      // Empty / uninitialized state
      client.store.set(null);
      expect(client.getDescriptorProgress()).toEqual({
        keyOriginsCount: 0,
        attestationsCount: 0,
        hasDescriptor: false,
        allAttested: false,
      });

      const xpub =
        'tpubDFH9dgzveyD8zTbPUFuLrGmCydNvxehyNdUXKJAQN8x4aZ4j6UZqGfnqFrD4NqyaTVGKbvEW54tsvPTK2UoSbCC1PJY8iCNiwTL3yZEHEQ2';
      const descWithTwoKeys = `wsh(sortedmulti(2,[11111111/48h/1h/0h/2h]${xpub}/<0;1>/*,[22222222/48h/1h/0h/2h]${xpub}/<0;1>/*))`;

      // Partial attestations (1 of 2)
      client.store.set({
        roomType: 'descriptor',
        descriptor: descWithTwoKeys,
        keyOrigins: { '11111111': { fingerprint: '11111111' } },
        attestations: { '11111111': { fingerprint: '11111111' } },
      } as any);

      expect(client.getDescriptorProgress()).toEqual({
        keyOriginsCount: 2,
        attestationsCount: 1,
        hasDescriptor: true,
        allAttested: false,
      });

      // All attested (2 of 2)
      client.store.set({
        roomType: 'descriptor',
        descriptor: descWithTwoKeys,
        keyOrigins: { '11111111': { fingerprint: '11111111' } },
        attestations: {
          '11111111': { fingerprint: '11111111' },
          '22222222': { fingerprint: '22222222' },
        },
      } as any);

      expect(client.getDescriptorProgress()).toEqual({
        keyOriginsCount: 2,
        attestationsCount: 2,
        hasDescriptor: true,
        allAttested: true,
      });
    });

    it('should route getSettlementCsvData to RoomAuditor.getDescriptorCsvData for descriptor rooms', () => {
      const descState = { roomType: 'descriptor', roomId: 'desc-1' } as any;
      client.store.set(descState);
      vi.mocked(RoomAuditor.getDescriptorCsvData).mockReturnValue('descriptor-csv-output');

      expect(client.getSettlementCsvData()).toBe('descriptor-csv-output');
      expect(RoomAuditor.getDescriptorCsvData).toHaveBeenCalledWith(descState);
    });
  });

   describe('Descriptor Utility Wrappers', () => {
    const keyExpr1 =
      "[e9787f86/48'/1'/0'/2']tpubDF623xUaFUQiZyxPrDxKVUezkmNbm6RZBKdkHZpA1oe3ntFhDX3mdxJQnduhpeJGXpE7TFMwm3kyAx3nbjbb1myQTbtc6TnMKZYNwgDycRy";
    const keyExpr2 =
      "[2cb5e3b5/48'/1'/0'/2']tpubDDxUpyvdCNDA2kzQGDu11QDBtNpwvFv79Mb82n8MfkJkS8iwT7hRDtQfK2877x2ZHLwDpcM2yAC3VSybRXLHrdaLFsNj4pCgaxJcCeYpMCM";

    it('should parse key origins and key exports with explicit or state-derived scriptType', async () => {
      const parsed1 = client.parseKeyOrigin(keyExpr1);
      expect(parsed1?.fingerprint).toBe('e9787f86');
      expect(client.parseKeyOrigin('invalid-key')).toBeNull();

      // Explicit scriptType
      const exportedExplicit = await client.parseKeyExport(keyExpr1, 'wsh-sortedmulti');
      expect(exportedExplicit?.fingerprint).toBe('e9787f86');

      // Fallback to room state descriptorPolicy.scriptType
      client.store.set({
        roomType: 'descriptor',
        descriptorPolicy: { scriptType: 'wsh-sortedmulti', threshold: 2, totalCosigners: 2 },
      } as any);
      const exportedFromState = await client.parseKeyExport(keyExpr2);
      expect(exportedFromState?.fingerprint).toBe('2cb5e3b5');
    });

    it('should build canonical descriptors using explicit args, room policy defaults, and tr-musig N-of-N', () => {
      const rec1 = client.parseKeyOrigin(keyExpr1)!;
      const rec2 = client.parseKeyOrigin(keyExpr2)!;

      // Explicit arguments
      const explicitBuilt = client.buildCanonicalDescriptor(2, 'sh-sortedmulti', [rec1, rec2]);
      expect(explicitBuilt.canonicalDescriptor).toMatch(/^sh\(sortedmulti\(2,.*\)#[a-z0-9]{8}$/);

      // Room policy defaults (wsh-sortedmulti)
      client.store.set({
        roomType: 'descriptor',
        descriptorPolicy: { scriptType: 'wsh-sortedmulti', threshold: 2, totalCosigners: 2 },
        keyOrigins: { [rec1.fingerprint]: rec1, [rec2.fingerprint]: rec2 },
      } as any);
      const fromState = client.buildCanonicalDescriptor();
      expect(fromState.canonicalDescriptor).toMatch(/^wsh\(sortedmulti\(2,.*\)#[a-z0-9]{8}$/);

      // Room policy tr-musig (threshold defaults to records.length)
      client.store.set({
        roomType: 'descriptor',
        descriptorPolicy: { scriptType: 'tr-musig', threshold: 1, totalCosigners: 2 },
        keyOrigins: { [rec1.fingerprint]: rec1, [rec2.fingerprint]: rec2 },
      } as any);
      const musigBuilt = client.buildCanonicalDescriptor();
      expect(musigBuilt.canonicalDescriptor).toMatch(/^tr\(musig\(.*\)#[a-z0-9]{8}$/);

      // Custom/missing policy fallback to wsh-sortedmulti and threshold 2
      client.store.set({
        roomType: 'descriptor',
        descriptorPolicy: { scriptType: 'custom', threshold: 0, totalCosigners: 2 },
        keyOrigins: { [rec1.fingerprint]: rec1, [rec2.fingerprint]: rec2 },
      } as any);
      const fallbackBuilt = client.buildCanonicalDescriptor();
      expect(fallbackBuilt.canonicalDescriptor).toMatch(/^wsh\(sortedmulti\(2,.*\)#[a-z0-9]{8}$/);
    });

    it('should verify descriptor checksums and key membership against explicit or active room descriptors', () => {
      const rec1 = client.parseKeyOrigin(keyExpr1)!;
      const rec2 = client.parseKeyOrigin(keyExpr2)!;
      const built = client.buildCanonicalDescriptor(2, 'wsh-sortedmulti', [rec1, rec2]);

      // Empty state returns false
      client.store.set(null);
      expect(client.verifyDescriptorChecksum()).toBe(false);
      expect(client.verifyKeyInDescriptor(rec1)).toBe(false);

      // Explicit descriptor
      expect(client.verifyDescriptorChecksum(built.canonicalDescriptor)).toBe(true);
      expect(client.verifyKeyInDescriptor(rec1, built.canonicalDescriptor)).toBe(true);

      // Active canonicalDescriptor from room state
      client.store.set({
        roomType: 'descriptor',
        canonicalDescriptor: built.canonicalDescriptor,
      } as any);
      expect(client.verifyDescriptorChecksum()).toBe(true);
      expect(client.verifyKeyInDescriptor(rec2)).toBe(true);

      // Fallback to state.descriptor when canonicalDescriptor is absent
      client.store.set({
        roomType: 'descriptor',
        descriptor: built.canonicalDescriptor,
      } as any);
      expect(client.verifyDescriptorChecksum()).toBe(true);
      expect(client.verifyKeyInDescriptor(rec1)).toBe(true);
    });

    it('should derive first receive address (/0/0) and BSMS export across valid and guard branches', () => {
      const rec1 = client.parseKeyOrigin(keyExpr1)!;
      const rec2 = client.parseKeyOrigin(keyExpr2)!;
      const built = client.buildCanonicalDescriptor(2, 'wsh-sortedmulti', [rec1, rec2]);

      // Null state
      client.store.set(null);
      expect(client.getFirstReceiveAddress()).toBeNull();
      expect(client.getBsmsExport()).toBeNull();

      // Custom policy or missing keys -> null
      client.store.set({
        roomType: 'descriptor',
        canonicalDescriptor: built.canonicalDescriptor,
        descriptorPolicy: { scriptType: 'custom', threshold: 0, totalCosigners: 2 },
        keyOrigins: { [rec1.fingerprint]: rec1 },
      } as any);
      expect(client.getFirstReceiveAddress()).toBeNull();
      expect(client.getBsmsExport()).toBeNull();

      // Valid Signet room state
      client.store.set({
        roomType: 'descriptor',
        network: 'signet',
        canonicalDescriptor: built.canonicalDescriptor,
        descriptorPolicy: { scriptType: 'wsh-sortedmulti', threshold: 2, totalCosigners: 2 },
        keyOrigins: { [rec1.fingerprint]: rec1, [rec2.fingerprint]: rec2 },
      } as any);

      const firstAddr = client.getFirstReceiveAddress();
      expect(firstAddr).toMatch(/^tb1q[0-9a-z]{38,58}$/);

      const bsms = client.getBsmsExport();
      expect(bsms).toContain('BSMS 1.0');
      expect(bsms).toContain(firstAddr!);

      // Fallback to state.descriptor and default 'bitcoin' network when network is omitted
      client.store.set({
        roomType: 'descriptor',
        descriptor: built.canonicalDescriptor,
        descriptorPolicy: { scriptType: 'wsh-sortedmulti', threshold: 2, totalCosigners: 2 },
        keyOrigins: { [rec1.fingerprint]: rec1, [rec2.fingerprint]: rec2 },
      } as any);
      expect(client.getFirstReceiveAddress()).toBeNull(); // tpub on default mainnet returns null
    });

    it('should expose static descriptor helpers and instance checksum/external export wrappers', () => {
      const rec1 = client.parseKeyOrigin(keyExpr1)!;
      const rec2 = client.parseKeyOrigin(keyExpr2)!;
      const built = client.buildCanonicalDescriptor(2, 'wsh-sortedmulti', [rec1, rec2]);

      // Static helpers
      const validation = SigningRoomClient.validateDescriptor(built.canonicalDescriptor);
      expect(validation.valid).toBe(true);
      expect(SigningRoomClient.extractKeyOrigins(built.canonicalDescriptor)).toHaveLength(2);
      expect(SigningRoomClient.addDescriptorChecksum(built.descriptor)).toBe(
        built.canonicalDescriptor,
      );
      expect(SigningRoomClient.formatKeyExpression(rec1)).toContain('/<0;1>/*');
      expect(SigningRoomClient.formatKeyExpression(rec1, false)).toContain('/0/*');

      // getDescriptorChecksum: null state, explicit valid, active state, and invalid catch branch
      client.store.set(null);
      expect(client.getDescriptorChecksum()).toBeNull();
      expect(client.getDescriptorChecksum(built.canonicalDescriptor)).toBe(built.checksum);
      expect(client.getDescriptorChecksum('invalid\u0000descriptor')).toBeNull();

      // getExternalDescriptorExport: null state, explicit walletName, roomName, and default fallback
      expect(client.getExternalDescriptorExport()).toBeNull();

      client.store.set({
        roomType: 'descriptor',
        roomName: 'Treasury Vault',
        canonicalDescriptor: built.canonicalDescriptor,
      } as any);
      expect(client.getDescriptorChecksum()).toBe(built.checksum);

      const extDefault = client.getExternalDescriptorExport();
      expect(extDefault?.externalDescriptor).toContain('/0/*');
      expect(extDefault?.namedJson).toContain('Treasury Vault');

      const extCustom = client.getExternalDescriptorExport('Custom Wallet');
      expect(extCustom?.namedJson).toContain('Custom Wallet');

      client.store.set({
        roomType: 'descriptor',
        descriptor: built.canonicalDescriptor,
      } as any);
      const extFallbackName = client.getExternalDescriptorExport();
      expect(extFallbackName?.namedJson).toContain('SigningRoom');
    });
  });
});