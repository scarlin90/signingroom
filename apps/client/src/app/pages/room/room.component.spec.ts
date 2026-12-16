import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RoomComponent } from './room.component';
import { ActivatedRoute, Router } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { PLATFORM_ID, signal } from '@angular/core';
import { of } from 'rxjs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { SocketService } from '../../services/socket/socket.service';
import { UrService } from '../../services/ur/ur.service';
import { WidgetDispatcherService } from '../../services/widget-dispatcher/widget-dispatcher.service';
import { EncryptionEngine, PsbtUtils, DescriptorUtils } from '@signing-room/sdk';
import { base64, hex } from '@scure/base';

let mockSocketService: any;
let mockUrService: any;
let mockDispatcher: any;
let mockRouter: any;
let mockActivatedRoute: any;
let mockTitleService: any;

const mockClipboard = { writeText: vi.fn().mockResolvedValue(undefined) };
Object.defineProperty(navigator, 'clipboard', {
  value: mockClipboard,
  writable: true,
  configurable: true,
});

describe('RoomComponent - Setup & Lifecycle', () => {
  let component: RoomComponent;
  let fixture: ComponentFixture<RoomComponent>;

  let mockEncryptionEngine: {
    encrypt: ReturnType<typeof vi.fn>;
    decrypt: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    vi.useFakeTimers();

    mockActivatedRoute = {
      snapshot: {
        fragment: 'test-key-123',
        paramMap: {
          get: vi.fn().mockReturnValue('room-123'),
        },
        queryParamMap: {
          get: (key: string) => {
            if (key === 'host') return 'http://localhost:4200';
            if (key === 'embedded') return 'true';
            return null;
          },
        },
      },
      paramMap: of({
        get: (key: string) => (key === 'id' ? 'room-123' : null),
      }),
      queryParamMap: {
        get: (key: string) => {
          if (key === 'host') return 'http://localhost:4200';
          if (key === 'embedded') return 'true';
          return null;
        },
      },
    };

    mockSocketService = {
      status: signal('disconnected'),
      isClosed: signal(false),
      roomNotFound: signal(false),
      isLockedOut: signal(false),
      isRoomFull: signal(false),
      decryptionError: signal(''),
      roomState: signal<any>({ roomId: 'room-123', network: 'bitcoin', signatures: [] }),
      txDetails: signal<any>(null),
      signers: signal<any[]>([]),
      signerCount: signal(0),
      nonceCount: signal(0),
      activeSessions: signal<any[]>([]),
      currentSessionId: signal('session-1'),
      currentConstraints: signal<any>(null),
      role: signal<'guest' | 'admin'>('guest'),
      ceremonyPhase: signal<'GATHERING_NONCES' | 'AGGREGATING_NONCES' | 'GATHERING_SIGNATURES' | 'READY_TO_BROADCAST'>('GATHERING_SIGNATURES'),
      transientPsbt: signal<string | null>(null),

      networkSignatureReceived$: of({}),
      securityAlert$: of({}),
      isCoordinator: vi.fn().mockReturnValue(false),
      getThreshold: vi.fn().mockReturnValue(2),
      signerThreshold: signal(2),
      isReadyToBroadcast: vi.fn().mockReturnValue(false),
      getRoomKey: vi.fn().mockReturnValue('test-key-123'),
      getCurrentFragment: vi.fn().mockReturnValue('test-key-123:mock-role'),
      getRoomLink: vi.fn().mockReturnValue('http://localhost/room#key'),
      getLocalLabel: vi.fn().mockReturnValue(undefined),
      getLocalLabelTtl: vi.fn().mockReturnValue(0),
      getLocalAddressLabel: vi.fn().mockReturnValue(undefined),
      getLocalAddressLabelTtl: vi.fn().mockReturnValue(0),
      logAction: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
      reset: vi.fn(),
      setRoomKey: vi.fn(),
      checkAndApplyLocalLabels: vi.fn(),
      checkAndApplyLocalAddressLabels: vi.fn(),
      claimCoordinator: vi.fn(),
      renameRoom: vi.fn(),
      uploadSignature: vi.fn().mockResolvedValue(undefined),
      uploadNonce: vi.fn().mockResolvedValue(undefined),
      getSettlementCsvData: vi.fn().mockReturnValue('csv,data'),
      getAuditLogCsv: vi.fn().mockReturnValue('audit,csv'),
      getFinalTxHex: vi.fn(),
      getFinalTxId: vi.fn(),
      finalizeTransaction: vi.fn(),
      getAuditLogPdf: vi.fn().mockResolvedValue({
        doc: {
          output: vi.fn().mockReturnValue('mock-data-uri'),
          save: vi.fn().mockResolvedValue(undefined),
        },
        filename: 'audit.pdf',
      }),
      updateWhitelist: vi.fn(),
      updateSignerLabel: vi.fn(),
      updateAddressLabel: vi.fn(),
      saveToAddressBook: vi.fn(),
      removeFromAddressBook: vi.fn(),
      saveAddressToBook: vi.fn(),
      removeAddressFromBook: vi.fn(),
      toggleLock: vi.fn(),
      closeRoom: vi.fn(),
      setDisplayName: vi.fn(),
      generateAndRegisterRole: vi.fn().mockResolvedValue('new-role-token'),
      sdk: {
        currentRoleToken: undefined,
        store: {
          getState: vi.fn().mockReturnValue({ roomId: null }),
        },
        onEvent: vi.fn().mockReturnValue({ subscribe: vi.fn() }),
        parsePsbtFile: vi.fn(),
        extractFingerprintFromSignature: vi.fn(),
        verifyOfflineIntegrity: vi.fn(),
      },
      isDescriptorRoom: signal<boolean>(false),
      descriptorPolicy: signal<any>(null),
      descriptorProgress: signal<any>({
        keyOriginsCount: 0,
        attestationsCount: 0,
        hasDescriptor: false,
        allAttested: false,
      }),
      keyOrigins: signal<any[]>([]),
      attestations: signal<Record<string, any>>({}),
      networkKeyOriginReceived$: of(),
      networkDescriptorAttested$: of(),
      publishDescriptor: vi.fn().mockResolvedValue(undefined),
      attestDescriptor: vi.fn().mockResolvedValue(undefined),
      uploadKeyOrigin: vi.fn().mockResolvedValue(undefined),
      firstReceiveAddress: signal<string | null>(null),
      getBsmsExport: vi.fn().mockReturnValue(null),
      getDescriptorChecksum: vi.fn((desc?: string) => {
        const target =
          desc ??
          mockSocketService.roomState()?.canonicalDescriptor ??
          mockSocketService.roomState()?.descriptor;
        return target ? DescriptorUtils.getChecksum(target) : null;
      }),
      getExternalDescriptorExport: vi.fn((walletName?: string) => {
        const state = mockSocketService.roomState();
        const desc = state?.canonicalDescriptor || state?.descriptor;
        return desc
          ? DescriptorUtils.toExternalDescriptorExport(
              desc,
              walletName || state?.roomName || 'SigningRoom',
            )
          : null;
      }),
    };

    mockEncryptionEngine = {
      encrypt: vi.fn().mockResolvedValue('encrypted-admin-token'),
      decrypt: vi.fn().mockResolvedValue('admin-secret-token'),
    };

    mockUrService = {
      scanProgress: signal(0),
      scanError: signal(''),
      lastScannedText: signal(''),
      resetDecoder: vi.fn(),
      generateFrames: vi.fn().mockReturnValue(['frame1', 'frame2']),
      generateBBQrFrames: vi.fn().mockReturnValue(['bbqr1']),
      generateBBQrTextFrames: vi.fn().mockReturnValue(['bbqr-text-1']),
      generateUrTextFrames: vi.fn().mockReturnValue(['ur-text-1']),
      processFragment: vi.fn(),
      processTextFragment: vi.fn(),
    };

    mockDispatcher = {
      isEmbedded: false,
      setTargetOrigin: vi.fn(),
      emitTransactionFinalized: vi.fn(),
      emitParticipantPresence: vi.fn(),
      emitParticipantLabelled: vi.fn(),
      emitAddressLabelled: vi.fn(),
      emitSignatureReceived: vi.fn(),
      emitSecurityAlert: vi.fn(),
      emitDataCopied: vi.fn(),
      emitTransactionViewChanged: vi.fn(),
      emitPsbtImported: vi.fn(),
      emitDownloadTriggered: vi.fn(),
      emitModalView: vi.fn(),
      emitRoomRenamed: vi.fn(),
      emitDestinationVerified: vi.fn(),
      emitRoomStateChanged: vi.fn(),
      emitQrStateChanged: vi.fn(),
      emitFountainFormatChanged: vi.fn(),
      emitFountainStateChanged: vi.fn(),
      emitPrivacyToggle: vi.fn(),
      emitAddressCopied: vi.fn(),
      emitRoleGenerated: vi.fn(),
      emitKeyOriginImported: vi.fn(),
      emitKeyOriginReceived: vi.fn(),
      emitDescriptorPublished: vi.fn(),
      emitDescriptorAttested: vi.fn(),
      emitDescriptorVerified: vi.fn(),
      emitDescriptorViewChanged: vi.fn(),
    };

    mockRouter = {
      navigate: vi.fn(),
    };

    mockTitleService = {
      setTitle: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [RoomComponent],
      providers: [
        { provide: ActivatedRoute, useValue: mockActivatedRoute },
        { provide: Router, useValue: mockRouter },
        { provide: Title, useValue: mockTitleService },
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: SocketService, useValue: mockSocketService },
        { provide: UrService, useValue: mockUrService },
        { provide: WidgetDispatcherService, useValue: mockDispatcher },
      ],
    })
      .overrideComponent(RoomComponent, {
        set: {
          providers: [{ provide: EncryptionEngine, useValue: mockEncryptionEngine }],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(RoomComponent);
    component = fixture.componentInstance;

    vi.clearAllMocks();
  });

  afterEach(() => {
    if (component && component['timerInterval']) {
      clearInterval(component['timerInterval']);
    }
    vi.clearAllMocks();
  });

  it('should create the component', () => {
    expect(component).toBeTruthy();
  });

  describe('ngOnInit', () => {
    it('should extract roomId and fragment, then connect to socket', async () => {
      fixture.detectChanges();

      await fixture.whenStable();
      await new Promise(process.nextTick);

      expect(component.roomId()).toBe('room-123');
      expect(mockSocketService.setRoomKey).toHaveBeenCalledWith('test-key-123');
      expect(mockSocketService.connect).toHaveBeenCalledWith('room-123', 'test-key-123');
    });

    it('should set decryption error if no fragment is present', async () => {
      mockActivatedRoute.snapshot.fragment = '';

      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise(process.nextTick);

      expect(mockSocketService.decryptionError()).toBe('Missing decryption key');
    });

    it('should navigate to clear fragment if connected and fragment exists', async () => {
      mockSocketService.status.set('connected');
      mockActivatedRoute.snapshot.fragment = 'some-key';

      fixture.detectChanges();

      expect(mockRouter.navigate).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          fragment: undefined,
        }),
      );
    });
  });

  describe('ngOnDestroy', () => {
    it('should disconnect socket, reset, and clear timer', () => {
      fixture.detectChanges();

      component['timerInterval'] = setInterval(() => {}, 10000) as any;
      const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

      component.ngOnDestroy();

      expect(mockSocketService.disconnect).toHaveBeenCalled();
      expect(mockSocketService.reset).toHaveBeenCalled();
      expect(clearIntervalSpy).toHaveBeenCalled();
    });
  });

  describe('HostListeners', () => {
    it('unloadNotification should return true if connected and not finalized', () => {
      mockSocketService.status.set('connected');
      mockSocketService.isClosed.set(false);

      const event = { returnValue: false };
      component.unloadNotification(event);

      expect(event.returnValue).toBe(true);
    });

    it('onBeforeUnload should call socket.disconnect()', () => {
      component.onBeforeUnload();
      expect(mockSocketService.disconnect).toHaveBeenCalled();
    });

    it('unloadNotification should not set returnValue if socket is disconnected', () => {
      mockSocketService.status.set('disconnected');
      const event = { returnValue: null };
      component.unloadNotification(event);
      expect(event.returnValue).toBeNull();
    });

    it('unloadNotification should NOT set returnValue if transaction is already finalized', () => {
      mockSocketService.status.set('connected');
      mockSocketService.roomState.set({ finalTxHex: '0x123' });

      const event = { returnValue: false };
      component.unloadNotification(event);

      expect(event.returnValue).toBe(false);
    });

    it('unloadNotification should not set returnValue if room is closed', () => {
      mockSocketService.status.set('connected');
      mockSocketService.isClosed.set(true);

      const event = { returnValue: false };
      component.unloadNotification(event);

      expect(event.returnValue).toBe(false);
    });
  });

  describe('Computed Properties & Getters', () => {
    describe('Timelock Signals', () => {
      it('should default to 0, false, and null when txDetails is null', () => {
        mockSocketService.txDetails.set(null);

        expect(component.absoluteTimelock()).toBe(0);
        expect(component.hasRelativeTimelock()).toBe(false);
        expect(component.relativeTimelockValue()).toBeNull();
      });

      it('should correctly derive timelock values from txDetails', () => {
        mockSocketService.txDetails.set({
          lockTime: 840000,
          hasRelativeTimelock: true,
          relativeTimelockValue: '144 Blocks',
        });

        expect(component.absoluteTimelock()).toBe(840000);
        expect(component.hasRelativeTimelock()).toBe(true);
        expect(component.relativeTimelockValue()).toBe('144 Blocks');
      });

      it('should correctly handle partial txDetails payloads without timelocks', () => {
        mockSocketService.txDetails.set({
          amount: 50000,
        });

        expect(component.absoluteTimelock()).toBe(0);
        expect(component.hasRelativeTimelock()).toBe(false);
        expect(component.relativeTimelockValue()).toBeNull();
      });
    });

    describe('filteredInputs & filteredOutputs', () => {
      beforeEach(() => {
        mockSocketService.txDetails.set({
          inputsList: [
            { address: 'bc1qabc123', amount: 1000, txId: 'tx1', vout: 0, scriptType: 'P2TR' },
            { address: '3J98t1WpEZ73', amount: 2000, txId: 'tx2', vout: 1, scriptType: 'P2SH' },
          ],
          outputs: [
            { address: 'bc1qxyz890', amount: 500, isChange: false, scriptType: 'P2WPKH' },
            { address: 'bc1qchange', amount: 2500, isChange: true, scriptType: 'P2WSH' },
          ],
        });

        mockSocketService.roomState.set({
          signatures: [],
          addressLabels: {
            bc1qabc123: 'Cold Storage Vault',
            bc1qxyz890: 'Vendor Payout',
          },
        });
        fixture.detectChanges();
      });

      it('should return all inputs when search query is empty', () => {
        component.inputSearchQuery.set('');
        expect(component.filteredInputs().length).toBe(2);
      });

      it('should filter inputs based on search query (case-insensitive address)', () => {
        component.inputSearchQuery.set('BC1Q');
        const results = component.filteredInputs();
        expect(results.length).toBe(1);
        expect(results[0].address).toBe('bc1qabc123');
      });

      it('should filter inputs based on associated address labels', () => {
        component.inputSearchQuery.set('cold storage');
        const results = component.filteredInputs();
        expect(results.length).toBe(1);
        expect(results[0].address).toBe('bc1qabc123');
      });

      it('should return all outputs when search query is empty', () => {
        component.outputSearchQuery.set('');
        expect(component.filteredOutputs().length).toBe(2);
      });

      it('should filter outputs based on search query (address)', () => {
        component.outputSearchQuery.set('xyz');
        const results = component.filteredOutputs();
        expect(results.length).toBe(1);
        expect(results[0].address).toBe('bc1qxyz890');
      });

      it('should filter outputs based on associated address labels', () => {
        component.outputSearchQuery.set('vendor');
        const results = component.filteredOutputs();
        expect(results.length).toBe(1);
        expect(results[0].address).toBe('bc1qxyz890');
      });

      it('should handle null txDetails gracefully', () => {
        mockSocketService.txDetails.set(null);
        expect(component.filteredInputs()).toEqual([]);
        expect(component.filteredOutputs()).toEqual([]);
      });

      it('should correctly filter inputs based on search query when address labels are empty', () => {
        mockSocketService.txDetails.set({
          inputsList: [{ address: 'bc1q-match', scriptType: 'P2WPKH' }, { address: '3abc-no-match', scriptType: 'P2SH' }],
        } as any);
        mockSocketService.roomState.set({ signatures: [], addressLabels: {} });

        component.inputSearchQuery.set('bc1q');
        expect(component.filteredInputs().length).toBe(1);

        component.inputSearchQuery.set('nothing-to-find');
        expect(component.filteredInputs().length).toBe(0);
      });
    });

    describe('requiredSignatures', () => {
      it('should read threshold from signerThreshold signal', () => {
        mockSocketService.signerThreshold.set(3);
        expect(component.requiredSignatures).toBe(3);
      });

      it('should return 0 when signerThreshold is 0', () => {
        mockSocketService.signerThreshold.set(0);
        expect(component.requiredSignatures).toBe(0);
      });
    });

    describe('canFinalize', () => {
      it('should return true if signed count meets or exceeds threshold', () => {
        mockSocketService.roomState.set({
          psbt: 'psbt',
          signatures: ['sig1', 'sig2'],
        });
        mockSocketService.signerThreshold.set(2);

        expect(component.canFinalize).toBe(true);
      });

      it('should return false if signed count is below threshold', () => {
        mockSocketService.roomState.set({
          psbt: 'psbt',
          signatures: ['sig1'],
        });
        mockSocketService.signerThreshold.set(2);

        expect(component.canFinalize).toBe(false);
      });

      it('should return false if room state is null', () => {
        mockSocketService.roomState.set(null);
        expect(component.canFinalize).toBe(false);
      });
    });

    describe('Helper Methods (Whitelist & Labels)', () => {
      beforeEach(() => {
        mockSocketService.roomState.set({
          signatures: [],
          whitelist: ['bc1qtrusted'],
          signerLabels: { fingerprintA: 'Alice Hardware' },
          addressLabels: { bc1qtrusted: 'Vault' },
        });
        mockSocketService.getLocalLabel.mockImplementation((fp: string) =>
          fp === 'fingerprintB' ? 'Bob Local' : undefined,
        );
      });

      it('isWhitelisted should correctly identify whitelisted addresses', () => {
        expect(component.isWhitelisted('bc1qtrusted')).toBe(true);
        expect(component.isWhitelisted('bc1qunknown')).toBe(false);
      });

      it('getSignerLabel should format known labels with fingerprints', () => {
        expect(component.getSignerLabel('fingerprintA')).toBe('Alice Hardware (fingerprintA)');
      });

      it('getSignerLabel should return just the fingerprint if no label exists', () => {
        expect(component.getSignerLabel('fingerprintUnknown')).toBe('fingerprintUnknown');
      });

      it('getLabel should return the raw label without formatting', () => {
        expect(component.getLabel('fingerprintA')).toBe('Alice Hardware');
        expect(component.getLabel('fingerprintUnknown')).toBeUndefined();
      });

      it('isSaved should return true if a local label exists in address book', () => {
        expect(component.isSaved('fingerprintB')).toBe(true);
        expect(component.isSaved('fingerprintA')).toBe(false);
      });

      it('getAddressLabel should return the mapping from state', () => {
        expect(component.getAddressLabel('bc1qtrusted')).toBe('Vault');
      });
    });

    describe('isEmbedded', () => {
      it('should return the value from WidgetDispatcherService', () => {
        mockDispatcher.isEmbedded = true;
        expect(component.isEmbedded).toBe(true);

        mockDispatcher.isEmbedded = false;
        expect(component.isEmbedded).toBe(false);
      });
    });
  });

  describe('UI State, Modals, Operations & Alerts', () => {
    describe('Unified Confirmation Modal Logic', () => {
      it('openConfirm should correctly populate confirmData with confirm type', () => {
        const testAction = vi.fn();
        component.openConfirm('Danger Zone', 'Are you sure?', testAction, true);

        expect(component.showConfirmModal()).toBe(true);
        expect(component.confirmData()).toEqual({
          title: 'Danger Zone',
          message: 'Are you sure?',
          action: testAction,
          isDestructive: true,
          type: 'confirm',
        });
      });

      it('openAlert should correctly populate confirmData with alert type', () => {
        component.openAlert('Error Happened', 'Something went south.');

        expect(component.showConfirmModal()).toBe(true);
        expect(component.confirmData().title).toBe('Error Happened');
        expect(component.confirmData().type).toBe('alert');
        expect(component.confirmData().isDestructive).toBe(false);
      });

      it('executeConfirmAction should run the callback and dismiss the modal', () => {
        const testAction = vi.fn();
        component.openConfirm('Run script', 'Proceed?', testAction);

        component.executeConfirmAction();

        expect(testAction).toHaveBeenCalled();
        expect(component.showConfirmModal()).toBe(false);
      });

      it('closeConfirmModal should dismiss and clear state values completely', () => {
        component.openConfirm('Title', 'Msg', () => {});
        component.closeConfirmModal();

        expect(component.showConfirmModal()).toBe(false);
        expect(component.confirmData().title).toBe('');
        expect(component.confirmData().type).toBe('confirm');
      });
    });

    describe('Clipboard Operations & Interaction Feedback', () => {
      beforeEach(() => {
        Object.defineProperty(globalThis.navigator, 'clipboard', {
          value: {
            writeText: vi.fn().mockResolvedValue(undefined),
          },
          configurable: true,
        });
      });

      it('doCopy should write text to clipboard and flip a feedback signal momentarily', () => {
        vi.useFakeTimers();
        const testSignal = signal(false);

        component['doCopy']('Bitcoin Sovereign Tech', testSignal);

        expect(navigator.clipboard.writeText).toHaveBeenCalledWith('Bitcoin Sovereign Tech');
        expect(testSignal()).toBe(true);

        vi.advanceTimersByTime(2000);
        expect(testSignal()).toBe(false);

        vi.useRealTimers();
      });

      it('copySessionId should concatenate strings and emitDataCopied to widget channel', () => {
        vi.useFakeTimers();
        component.copySessionId('session-xyz', 'Auditor Alice');

        expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
          'Auditor Alice (Session: session-xyz)',
        );
        expect(component.copiedSessionId()).toBe('session-xyz');
        expect(mockDispatcher.emitDataCopied).toHaveBeenCalledWith('session-id');

        vi.advanceTimersByTime(2000);
        expect(component.copiedSessionId()).toBeNull();

        vi.useRealTimers();
      });

      it('copySessionId should fall back to Anonymous Guest if displayName is missing', () => {
        component.copySessionId('session-456');
        expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
          'Anonymous Guest (Session: session-456)',
        );
      });
    });

    describe('View Mode & Layout Modifiers', () => {
      it('setViewMode should transition state from inputs to outputs and update dispatcher context', () => {
        component.setViewMode('inputs');
        expect(component.viewMode()).toBe('inputs');
        expect(mockDispatcher.emitTransactionViewChanged).toHaveBeenCalledWith('inputs');

        component.setViewMode('outputs');
        expect(component.viewMode()).toBe('outputs');
        expect(mockDispatcher.emitTransactionViewChanged).toHaveBeenCalledWith('outputs');
      });

      it('updateSearchQuery should seamlessly populate corresponding text matching filter spaces', () => {
        component.updateSearchQuery('inputs', 'bc1qabc');
        expect(component.inputSearchQuery()).toBe('bc1qabc');

        component.updateSearchQuery('outputs', 'bc1qxyz');
        expect(component.outputSearchQuery()).toBe('bc1qxyz');
      });
    });
  });

  describe('Core Actions - Files, PSBTs & QR Generations', () => {
    describe('onFileSelected Ingestion Rules', () => {
      let mockEvent: any;

      beforeEach(() => {
        mockSocketService.sdk.parsePsbtFile = vi.fn();
        mockSocketService.uploadSignature = vi.fn();
        vi.spyOn(PsbtUtils, 'inspectCeremonyPayload').mockReturnValue({
          isValidPsbt: true,
          txId: null,
          hasMuSig2PartialSig: true,
          hasStandardSig: true,
          hasMuSig2Nonce: false,
          nonceFingerprints: [],
          signedFingerprints: [],
        } as any);

        mockEvent = {
          target: {
            value: 'C:\\fakepath\\signed.psbt',
            files: [],
          },
        };
      });

      it('should block file processing if no file is present in selection array', async () => {
        mockEvent.target.files = [];
        await component.onFileSelected(mockEvent);
        expect(component.isUploading()).toBe(false);
      });

      it('should fail fast and alert user if file extension is invalid', async () => {
        const spyAlert = vi.spyOn(component, 'openAlert');
        mockEvent.target.files = [
          new File([''], 'malicious_payload.exe', { type: 'application/x-msdownload' }),
        ];

        await component.onFileSelected(mockEvent);

        expect(spyAlert).toHaveBeenCalledWith('Invalid File Type', expect.any(String));
        expect(mockEvent.target.value).toBe('');
      });

      it('should reject data sets exceeding the strict 2MB constraint boundary', async () => {
        const spyAlert = vi.spyOn(component, 'openAlert');
        const largeBlob = new Blob([new ArrayBuffer(2.1 * 1024 * 1024)]);
        mockEvent.target.files = [largeBlob as File];
        Object.defineProperty(mockEvent.target.files[0], 'name', { value: 'huge_tx.psbt' });

        await component.onFileSelected(mockEvent);

        expect(spyAlert).toHaveBeenCalledWith('File Too Large', expect.any(String));
        expect(mockEvent.target.value).toBe('');
      });

      it('should parse valid signatures, delegate to storage socket, and notify proxy channel', async () => {
        const mockFile = new File(['valid-psbt-data'], 'signer_output.psbt');
        mockEvent.target.files = [mockFile];

        mockSocketService.sdk.parsePsbtFile.mockResolvedValue('parsed_base64_psbt_string');
        mockSocketService.uploadSignature.mockResolvedValue(true);

        await component.onFileSelected(mockEvent);

        expect(component.isUploading()).toBe(false);
        expect(mockSocketService.sdk.parsePsbtFile).toHaveBeenCalledWith(mockFile);
        expect(mockSocketService.uploadSignature).toHaveBeenCalledWith('parsed_base64_psbt_string');
        expect(mockDispatcher.emitPsbtImported).toHaveBeenCalledWith('upload');
        expect(mockEvent.target.value).toBe('');
      });

      it('should return early and alert when file extension is unsupported', async () => {
        const spyAlert = vi.spyOn(component, 'openAlert');
        const event = { target: { files: [new File([''], 'data.pdf')] } };

        await component.onFileSelected(event);

        expect(spyAlert).toHaveBeenCalledWith('Invalid File Type', expect.any(String));
      });
    });

    describe('PSBT Extraction Workflows', () => {
      it('promptPsbtDownload should activate targeting viewport flag modal', () => {
        component.promptPsbtDownload();
        expect(component.showPsbtModal()).toBe(true);
      });

      it('executePsbtDownload should log transactional state audit trail and call local storage download hook', async () => {
        const downloadSpy = vi
          .spyOn(component, 'downloadUnsignedPsbt')
          .mockImplementation(() => {});

        await component.executePsbtDownload();

        expect(component.showPsbtModal()).toBe(false);
        expect(mockSocketService.logAction).toHaveBeenCalledWith(
          'PSBT Downloaded',
          expect.any(String),
        );
        expect(downloadSpy).toHaveBeenCalled();
      });

      it('downloadUnsignedPsbt should stop execution if room state holds no psbt footprint', () => {
        mockSocketService.roomState.set(null);
        const blobSpy = vi.spyOn(globalThis, 'Blob');

        component.downloadUnsignedPsbt();
        expect(blobSpy).not.toHaveBeenCalled();
      });
    });
  });

  describe('Room Management, Roles, Whitelists & Finalization', () => {
    describe('Room Control & Roles', () => {
      it('claimRole should save token to sessionStorage and escalate privileges', async () => {
        component.roomId.set('test-room');
        component.claimPassword = 'admin-secret-token';
        component.showClaimModal.set(true);

        await component.claimRole();

        expect(mockSocketService.claimCoordinator).toHaveBeenCalledWith('admin-secret-token');
        expect(mockEncryptionEngine.encrypt).toHaveBeenCalledWith(
          'admin-secret-token',
          'test-key-123',
        );
        expect(sessionStorage.getItem('admin_token_test-room')).toBe('encrypted-admin-token');
        expect(component.showClaimModal()).toBe(false);
        expect(component.claimPassword).toBe('');
      });

      it('closeRoom should emit warning modal context and stage confirmation', () => {
        component.closeRoom();

        expect(mockDispatcher.emitModalView).toHaveBeenCalledWith('Close Room Warning');
        expect(component.showConfirmModal()).toBe(true);
        expect(component.confirmData().title).toBe('Close Room');
        expect(component.confirmData().isDestructive).toBe(true);
      });

      it('saveRoomName should cap at 64 chars, emit to dispatcher, and close modal', () => {
        const overLimitName = 'A'.repeat(70);
        component.newRoomName.set(overLimitName);

        component.saveRoomName();

        expect(mockSocketService.renameRoom).toHaveBeenCalledWith('A'.repeat(64));
        expect(mockDispatcher.emitRoomRenamed).toHaveBeenCalledWith('A'.repeat(64));
        expect(component.showRenameModal()).toBe(false);
      });

      it('toggleLock should open confirmation with dynamic messaging based on current locked state', () => {
        mockSocketService.roomState.set({ isLocked: false });
        component.toggleLock();

        expect(component.confirmData().title).toBe('LOCK Room');
        expect(component.confirmData().isDestructive).toBe(true);
      });
    });

    describe('Whitelisting & Verification Sequences', () => {
      beforeEach(() => {
        mockSocketService.txDetails.set({
          inputsList: [{ address: 'in1' }, { address: 'in2' }],
          outputs: [
            { address: 'out1', isChange: false },
            { address: 'out2', isChange: false },
          ],
        });
        mockSocketService.roomState.set({ whitelist: ['in1'] });
        mockSocketService.updateWhitelist = vi.fn();
      });

      it('toggleWhitelist should prompt confirm modal to add/remove specific address', () => {
        component.toggleWhitelist('in2');
        expect(component.confirmData().title).toBe('Update Whitelist');

        component.executeConfirmAction();

        expect(mockSocketService.updateWhitelist).toHaveBeenCalledWith(['in2'], false);
        expect(mockDispatcher.emitDestinationVerified).toHaveBeenCalled();
      });

      it('verifyAllInputs should batch add all unverified inputs to whitelist', () => {
        component.verifyAllInputs();
        expect(mockSocketService.updateWhitelist).toHaveBeenCalledWith(['in2'], false);
      });

      it('verifyAllOutputs should prompt batch confirmation and add unverified outputs', () => {
        component.verifyAllOutputs();
        expect(component.showConfirmModal()).toBe(true);

        component.executeConfirmAction();
        expect(mockSocketService.updateWhitelist).toHaveBeenCalledWith(['out1', 'out2'], false);
      });
    });

    describe('Address Labelling Modal', () => {
      it('openAddressLabelModal should setup state correctly based on cache and state', () => {
        mockSocketService.roomState.set({ addressLabels: { tb1q1: 'Existing Label' } });

        component.openAddressLabelModal('tb1q1');

        expect(component.editingAddress()).toBe('tb1q1');
        expect(component.editingAddressLabel()).toBe('Existing Label');
        expect(component.showAddressLabelModal()).toBe(true);
      });

      it('saveAddressLabel should slice to 64 chars, delegate, emit, and close', () => {
        component.editingAddress.set('tb1q1');
        component.editingAddressLabel.set('A'.repeat(70));
        component.saveAddressToBook.set(true);
        component.addressBookTtlDays.set(7);

        component.saveAddressLabel();

        expect(mockSocketService.updateAddressLabel).toHaveBeenCalledWith('tb1q1', 'A'.repeat(64));
        expect(mockSocketService.saveAddressToBook).toHaveBeenCalledWith('tb1q1', 'A'.repeat(64), 7);
        expect(mockDispatcher.emitAddressLabelled).toHaveBeenCalledWith('tb1q1', 'A'.repeat(64));
        expect(component.showAddressLabelModal()).toBe(false);
      });

      it('closeAddressLabelModal should clear internal tracking values', () => {
        component.editingAddress.set('123');
        component.editingAddressLabel.set('label');
        component.showAddressLabelModal.set(true);

        component.closeAddressLabelModal();

        expect(component.editingAddress()).toBeNull();
        expect(component.editingAddressLabel()).toBe('');
        expect(component.showAddressLabelModal()).toBe(false);
      });
    });

    describe('Finalization & Broadcasting', () => {
      it('finalize should execute immediately if no unverified outputs exist', () => {
        mockSocketService.roomState.set({ whitelist: ['out1'] });
        mockSocketService.txDetails.set({ outputs: [{ address: 'out1', isChange: false }] });
        mockSocketService.getFinalTxHex = vi.fn().mockReturnValue('mock-hex');
        mockSocketService.getFinalTxId = vi.fn().mockReturnValue('mock-txid');
        mockSocketService.finalizeTransaction = vi.fn();

        component.finalize();
        expect(mockSocketService.finalizeTransaction).toHaveBeenCalled();
      });

      it('finalize should execute immediately if whitelist exists but is empty', () => {
        mockSocketService.roomState.set({ whitelist: [] });
        const confirmSpy = vi.spyOn(component, 'openConfirm');

        component.finalize();

        expect(confirmSpy).not.toHaveBeenCalled();
      });

      it('finalize should intercept and warn if unverified destinations exist', () => {
        mockSocketService.roomState.set({ whitelist: ['out1'] });
        mockSocketService.txDetails.set({
          outputs: [
            { address: 'out1', isChange: false },
            { address: 'out2', isChange: false },
          ],
        });
        mockSocketService.finalizeTransaction = vi.fn();

        component.finalize();

        expect(mockSocketService.finalizeTransaction).not.toHaveBeenCalled();
        expect(component.showConfirmModal()).toBe(true);
        expect(component.confirmData().title).toBe('Security Warning');
      });

      it('finalize should execute immediately if all outputs are whitelisted', () => {
        mockSocketService.roomState.set({
          whitelist: ['addr1', 'addr2'],
          psbt: 'data',
        });
        mockSocketService.txDetails.set({
          outputs: [
            { address: 'addr1', isChange: false },
            { address: 'addr2', isChange: false },
          ],
        });

        const spy = vi.spyOn(component, 'openConfirm');
        component.finalize();

        expect(spy).not.toHaveBeenCalled();
      });

      it('broadcastAndCopy should push raw hex to mempool block explorer depending on network', () => {
        mockSocketService.roomState.set({ finalTxHex: 'final-hex', network: 'testnet' });
        const windowSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
        Object.defineProperty(globalThis.navigator, 'clipboard', {
          value: { writeText: vi.fn() },
          configurable: true,
        });

        component.broadcastAndCopy();

        expect(windowSpy).toHaveBeenCalledWith('https://mempool.space/testnet/tx/push', '_blank');
      });

      it('broadcastAndCopy should generate correct URLs based on network', () => {
        const windowSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

        mockSocketService.roomState.set({ finalTxHex: '0000', network: 'testnet' });

        component.broadcastAndCopy();

        expect(windowSpy).toHaveBeenCalledWith('https://mempool.space/testnet/tx/push', '_blank');
      });
    });
  });

  describe('Finalize Logic Branches', () => {
    it('should call getAuditLogPdf when finalized in embedded mode', async () => {
      vi.spyOn(component, 'openConfirm');
      vi.spyOn(component as any, 'getBase64Logo').mockResolvedValue(null);

      vi.spyOn(component, 'isEmbedded', 'get').mockReturnValue(true);
      mockSocketService.isCoordinator.mockReturnValue(true);

      mockSocketService.roomState.set({
        roomId: 'room-123',
        whitelist: [],
      });

      mockSocketService.finalizeTransaction.mockImplementation(async () => {
        mockSocketService.roomState.set({
          roomId: 'room-123',
          finalTxId: 'txid_123',
          finalTxHex: 'hex_abc',
          whitelist: [],
        });
        return { hex: 'hex_abc', txId: 'txid_123' };
      });

      mockSocketService.getAuditLogPdf.mockResolvedValue({ doc: { output: () => 'mock_pdf_uri' } });
      mockSocketService.getAuditLogCsv.mockReturnValue('mock_audit_csv');
      mockSocketService.getSettlementCsvData.mockReturnValue('mock_settlement_csv');

      await component.finalize();

      expect(mockSocketService.getAuditLogPdf).toHaveBeenCalled();
      expect(mockDispatcher.emitTransactionFinalized).toHaveBeenCalled();
    });

    it('finalize() should show confirm modal if unverified outputs exist', () => {
      mockSocketService.roomState.set({
        whitelist: ['bc1q-verified'],
        psbt: 'base64',
      });
      mockSocketService.txDetails.set({
        outputs: [{ address: 'bc1q-unverified', isChange: false }],
      } as any);

      const confirmSpy = vi.spyOn(component, 'openConfirm');

      component.finalize();

      expect(confirmSpy).toHaveBeenCalledWith(
        'Security Warning',
        expect.stringContaining('unverified address'),
        expect.any(Function),
        true,
      );
    });

    it('should skip whitelist check if whitelist is null/undefined', () => {
      mockSocketService.roomState.set({ whitelist: null });
      const confirmSpy = vi.spyOn(component, 'openConfirm');

      component.finalize();
      expect(confirmSpy).not.toHaveBeenCalled();
    });

    it('should skip whitelist check if whitelist is empty array', () => {
      mockSocketService.roomState.set({ whitelist: [] });
      const confirmSpy = vi.spyOn(component, 'openConfirm');

      component.finalize();
      expect(confirmSpy).not.toHaveBeenCalled();
    });
  });

  describe('Air-Gapped Workflows & Privacy Blur', () => {
    describe('Privacy Blur Controls', () => {
      it('togglePrivacyBlur should stage section for unblur and show warning if currently blurred', () => {
        component.blurStates.set({ 'transaction-overview': true } as any);
        component.togglePrivacyBlur('transaction-overview');

        expect(component.pendingUnblurSection()).toBe('transaction-overview');
        expect(component.showPrivacyWarning()).toBe(true);
        expect(mockDispatcher.emitModalView).toHaveBeenCalledWith(
          'Toggle Privacy Warning',
          'transaction-overview',
        );
      });

      it('togglePrivacyBlur should instantly re-blur if currently revealed', () => {
        component.blurStates.set({ 'transaction-overview': false } as any);
        component.togglePrivacyBlur('transaction-overview');

        expect(component.blurStates()['transaction-overview']).toBe(true);
        expect(mockSocketService.logAction).toHaveBeenCalledWith(
          'Privacy Toggle',
          'Re-blurred transaction-overview section',
        );
        expect(mockDispatcher.emitPrivacyToggle).toHaveBeenCalledWith(
          'transaction-overview',
          'hidden',
        );
      });

      it('togglePrivacyBlur should re-blur a section if it is currently revealed', () => {
        component.blurStates.set({ 'transaction-details': false } as any);

        component.togglePrivacyBlur('transaction-details');

        expect(component.blurStates()['transaction-details']).toBe(true);
      });

      it('confirmUnblur should reveal the pending section and dismiss warning', () => {
        component.pendingUnblurSection.set('signers');
        component.confirmUnblur();

        expect(component.blurStates()['signers']).toBe(false);
        expect(component.showPrivacyWarning()).toBe(false);
        expect(component.pendingUnblurSection()).toBeNull();
        expect(mockDispatcher.emitPrivacyToggle).toHaveBeenCalledWith('signers', 'reveal-section');
      });

      it('confirmUnblurAll should reveal all sections simultaneously', () => {
        component.confirmUnblurAll();

        const states = component.blurStates();
        expect(states['transaction-overview']).toBe(false);
        expect(states['transaction-proposal']).toBe(false);
        expect(states['transaction-details']).toBe(false);
        expect(states['signers']).toBe(false);

        expect(component.showPrivacyWarning()).toBe(false);
        expect(mockDispatcher.emitPrivacyToggle).toHaveBeenCalledWith('all', 'reveal-all');
      });

      it('closePrivacyWarning should dismiss without revealing', () => {
        component.pendingUnblurSection.set('signers');
        component.closePrivacyWarning();

        expect(component.showPrivacyWarning()).toBe(false);
        expect(component.pendingUnblurSection()).toBeNull();
        expect(mockDispatcher.emitPrivacyToggle).toHaveBeenCalledWith('signers', 'blurred');
      });
    });

    describe('Fountain UR Generation (Exhale)', () => {
      it('openFountainModal should prepare frames and set initial state', () => {
        const spy = vi.spyOn(component, 'regenerateFrames');
        component.openFountainModal();

        expect(spy).toHaveBeenCalled();
        expect(component.showFountainModal()).toBe(true);
        expect(component.isFountainRevealed()).toBe(false);
      });

      it('setExportFormat should update format and regenerate frames', () => {
        const spy = vi.spyOn(component, 'regenerateFrames');
        component.showFountainModal.set(true);

        component.setExportFormat('bbqr');

        expect(component.exportFormat()).toBe('bbqr');
        expect(spy).toHaveBeenCalled();
        expect(mockDispatcher.emitFountainFormatChanged).toHaveBeenCalledWith('bbqr');
      });

      it('regenerateFrames should use appropriate UrService method based on format', () => {
        mockSocketService.roomState.set({ psbt: 'test-psbt' });

        component.exportFormat.set('ur');
        component.regenerateFrames();
        expect(mockUrService.generateFrames).toHaveBeenCalledWith('test-psbt');

        component.exportFormat.set('bbqr');
        component.regenerateFrames();
        expect(mockUrService.generateBBQrFrames).toHaveBeenCalledWith('test-psbt');
      });

      it('toggleFountainReveal should handle privacy toggle and animation lifecycle', () => {
        const startSpy = vi.spyOn(component, 'startFountainAnimation').mockImplementation(() => {});
        const stopSpy = vi.spyOn(component, 'stopFountainAnimation').mockImplementation(() => {});

        component.isFountainRevealed.set(false);
        component.toggleFountainReveal();
        expect(component.isFountainRevealed()).toBe(true);
        expect(startSpy).toHaveBeenCalled();

        component.toggleFountainReveal();
        expect(component.isFountainRevealed()).toBe(false);
        expect(stopSpy).toHaveBeenCalled();
      });

      it('updateFountainSpeed should update speed and restart animation if revealed', () => {
        const startSpy = vi.spyOn(component, 'startFountainAnimation').mockImplementation(() => {});
        component.isFountainRevealed.set(true);
        component.showFountainModal.set(true);

        component.updateFountainSpeed(500);

        expect(component.fountainSpeed()).toBe(500);
        expect(startSpy).toHaveBeenCalled();
      });
    });

    describe('Scanner Logic (Inhale)', () => {
      it('handleScanResult should process fragment and upload if full hex is decoded', () => {
        const stopSpy = vi.spyOn(component, 'stopScanner').mockImplementation(() => {});
        const processSpy = vi
          .spyOn(component, 'processScannedData')
          .mockResolvedValue(undefined);

        mockUrService.processFragment.mockReturnValue('full-hex-string');

        component.handleScanResult('ur:bytes/1-2/fragment');

        expect(mockUrService.processFragment).toHaveBeenCalledWith('ur:bytes/1-2/fragment');
        expect(stopSpy).toHaveBeenCalled();
        expect(processSpy).toHaveBeenCalledWith('full-hex-string');
      });

      it('processScannedData should normalize hex/base64 and upload signature', async () => {
        vi.spyOn(PsbtUtils, 'inspectCeremonyPayload').mockReturnValue({
          isValidPsbt: true,
          txId: null,
          hasMuSig2PartialSig: true,
          hasStandardSig: true,
          hasMuSig2Nonce: false,
          nonceFingerprints: [],
          signedFingerprints: [],
        } as any);
        mockSocketService.uploadSignature.mockResolvedValue(true);

        await component.processScannedData('deadbeef');

        expect(mockSocketService.uploadSignature).toHaveBeenCalledWith(base64.encode(hex.decode('deadbeef')));
        expect(mockDispatcher.emitPsbtImported).toHaveBeenCalledWith('scan');
      });
    });
  });

  describe('Template Rendering & DOM Interactions', () => {
    describe('Modal Visibility & @if Blocks', () => {
      it('should render PSBT modal', () => {
        component.showPsbtModal.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Download Unsigned PSBT');
      });

      it('should render Audit modal', () => {
        component.showAuditModal.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Download Audit Log');
      });

      it('should render CSV modal', () => {
        component.showCsvModal.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Download CSV Data');
      });

      it('should render Room ID modal', () => {
        component.showRoomIdModal.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Room Identifier');
      });

      it('should render Label modal', () => {
        component.showLabelModal.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Label Signer');
      });

      it('should render Address Label modal', () => {
        component.showAddressLabelModal.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Label Address');
      });

      it('should render Rename modal', () => {
        component.showRenameModal.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Rename Room');
      });

      it('should render QR modal', () => {
        component.showQrModal.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Room QR Code');
      });

      it('should render Share modal', () => {
        component.showShareModal.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Share Room Securely');
      });

      it('should render Key modal', () => {
        component.showKeyModal.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Room Access Key');
      });

      it('should render Admin Backup modal', () => {
        component.showAdminModal.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Backup Admin Token');
      });

      it('should render Fountain/Air-Gapped Export modal', () => {
        component.showFountainModal.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Air-Gapped Export PSBT');
      });

      it('should render Scanner/Air-Gapped Import modal', () => {
        component.showScannerModal.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Air-Gapped Import PSBT');
      });

      it('should render generic Confirm/Alert modal', () => {
        component.confirmData.set({
          title: 'Danger Alert',
          message: 'Warning 123',
          action: () => {},
          isDestructive: true,
          type: 'alert',
        });
        component.showConfirmModal.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Danger Alert');
        expect(fixture.nativeElement.textContent).toContain('Warning 123');
      });

      it('should render Sessions modal', () => {
        component.showSessionsModal.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Active Sessions');
      });

      it('should render Privacy OpSec Warning', () => {
        component.showPrivacyWarning.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('OpSec Warning');
      });
    });

    describe('Room Error States & Expirations', () => {
      it('should render Connection Lost banner', () => {
        component.hasEverConnected.set(true);
        mockSocketService.status.set('disconnected');
        fixture.detectChanges();
        const text = fixture.nativeElement.textContent;
        expect(text).toContain('Connection Interrupted');
        expect(text).toContain('Reconnecting to the signing relay...');
      });

      it('should render Room Not Found overlay', () => {
        mockSocketService.roomNotFound.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Room Not Found');
      });

      it('should render Room Full overlay', () => {
        mockSocketService.isRoomFull.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Room Full');
      });

      it('should render Access Denied overlay', () => {
        mockSocketService.isLockedOut.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Access Denied');
      });

      it('should render Decryption Error overlay', () => {
        mockSocketService.decryptionError.set('Invalid Key');
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Decryption Key Required');
      });

      it('should render Room Closed overlay', () => {
        mockSocketService.isClosed.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Signing Room® Closed');
      });

      it('should render Room Expired overlay', () => {
        component.isExpired.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Room Expired');
      });
    });

    describe('UI Toggles & Specific Roles', () => {
      it('should render Input and Output search placeholders based on viewMode', () => {
        component.blurStates.set({ 'transaction-details': false } as any);

        component.viewMode.set('inputs');
        fixture.detectChanges();
        expect(
          fixture.nativeElement.querySelector(
            'input[placeholder="Search inputs by address or label..."]',
          ),
        ).toBeTruthy();

        component.viewMode.set('outputs');
        fixture.detectChanges();
        expect(
          fixture.nativeElement.querySelector(
            'input[placeholder="Search outputs by address or label..."]',
          ),
        ).toBeTruthy();
      });

      it('should display specific Coordinator actions', () => {
        mockSocketService.isCoordinator.mockReturnValue(true);
        mockSocketService.roomState.set({ signatures: [], network: 'bitcoin', isLocked: false, connectedCount: 1 });
        fixture.detectChanges();

        const html = fixture.nativeElement.textContent;
        expect(html).toContain('Coordinator');
        expect(html).toContain('Lock Room');
        expect(html).toContain('Backup Admin');
      });
    });

    describe('QR & Scanner Dynamic Rendering', () => {
      it('should toggle warning UI based on qrIncludesKey status', () => {
        component.showQrModal.set(true);

        component.qrIncludesKey.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Sensitive Data');

        component.qrIncludesKey.set(false);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Maximum Security');
      });

      it('should switch descriptions between UR and BBQr formats', () => {
        component.showFountainModal.set(true);

        component.exportFormat.set('ur');
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('UR Protocol');

        component.exportFormat.set('bbqr');
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Protocol');
      });

      it('should dynamically display scanner errors and progress bars', () => {
        component.showScannerModal.set(true);
        component.isScanningSigned.set(true);

        mockUrService.scanError.set('Optical interference detected');
        mockUrService.scanProgress.set(0.45);
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).toContain('Optical interference detected');
        expect(fixture.nativeElement.textContent).toContain('45%');
      });
    });
  });

  describe('Deep Template Branch Coverage', () => {
    it('should render Active Sessions list with specific roles and you-badge', () => {
      component.showSessionsModal.set(true);
      mockSocketService.activeSessions.set([
        { id: '1', role: 'admin', displayName: 'Admin Alice' },
        { id: '2', role: 'guest', displayName: '' },
        { id: 'session-1', role: 'guest', displayName: 'Current User' },
      ]);
      fixture.detectChanges();

      const html = fixture.nativeElement.textContent;
      expect(html).toContain('Admin Alice');
      expect(html).toContain('Anonymous Guest');
      expect(html).toContain('Current User');
      expect(html).toContain('You');
    });

    it('should render dynamic text for Lock Room based on coordinator and lock state', () => {
      mockSocketService.isCoordinator.mockReturnValue(true);

      mockSocketService.roomState.set({ signatures: [], isLocked: true });
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Locked');

      mockSocketService.roomState.set({ signatures: [], isLocked: false });
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Lock Room');
    });

    it('should render both destructive and standard variants of the Confirm Modal', () => {
      component.showConfirmModal.set(true);

      component.confirmData.set({
        title: 'Nuke',
        message: 'msg',
        action: () => {},
        isDestructive: true,
        type: 'confirm',
      });
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Nuke');
      expect(fixture.nativeElement.textContent).toContain('Cancel');
      expect(fixture.nativeElement.textContent).toContain('Confirm');

      component.confirmData.set({
        title: 'Safe',
        message: 'msg',
        action: () => {},
        isDestructive: false,
        type: 'alert',
      });
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Safe');
      expect(fixture.nativeElement.textContent).not.toContain('Cancel');
      expect(fixture.nativeElement.textContent).toContain('OK');
    });

    it('should render raw optical feed fallback and reconstructing signature progress in scanner modal', () => {
      component.showScannerModal.set(true);

      mockUrService.lastScannedText.set('');
      mockUrService.scanProgress.set(0);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Waiting for QR...');

      mockUrService.lastScannedText.set('ur:bytes/1-2/payload');
      mockUrService.scanProgress.set(0.65);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('ur:bytes/1-2/payload');
      expect(fixture.nativeElement.textContent).toContain('RECONSTRUCTING SIGNATURE...');
      expect(fixture.nativeElement.textContent).toContain('65%');
    });

    it('should render ingesting signature progress in the main transaction panel', () => {
      component.isScanningSigned.set(true);
      mockUrService.scanProgress.set(0.85);
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain('Ingesting Signature...');
      expect(fixture.nativeElement.textContent).toContain('85%');
    });

    it('should render expired state in the main view and header', () => {
      component.isExpired.set(true);
      mockSocketService.isClosed.set(false);
      fixture.detectChanges();

      const html = fixture.nativeElement.textContent;
      expect(html).toContain('Room Expired');
      expect(html).toContain('Expired');
    });

    it('should conditionally render Verify All buttons if coordinator and array length > 3', () => {
      mockSocketService.isCoordinator.mockReturnValue(true);
      component.blurStates.set({ 'transaction-details': false } as any);

      const fourItems = [
        { address: 'addr1', scriptType: 'P2TR' },
        { address: 'addr2', scriptType: 'P2TR' },
        { address: 'addr3', scriptType: 'P2TR' },
        { address: 'addr4', scriptType: 'P2TR' },
      ];
      mockSocketService.txDetails.set({ inputsList: fourItems, outputs: fourItems });

      component.viewMode.set('inputs');
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Verify All Inputs');

      component.viewMode.set('outputs');
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Verify All Outputs');
    });

    it('should render the Claim Coordinator input toggle', () => {
      mockSocketService.isCoordinator.mockReturnValue(false);
      mockSocketService.isReadyToBroadcast.mockReturnValue(false);

      component.showClaimModal.set(false);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Claim Admin');

      component.openClaimModal();
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Claim Coordinator Role');
      expect(
        fixture.nativeElement.querySelector('input[placeholder="Paste Admin Token..."]'),
      ).toBeTruthy();
    });

    it('should render the Signers list with specific labels and nudge actions', () => {
      mockSocketService.isCoordinator.mockReturnValue(true);
      component.blurStates.set({ signers: false } as any);

      mockSocketService.signers.set([
        { fingerprint: 'fp-123', signed: true },
        { fingerprint: 'fp-456', signed: false },
      ]);

      mockSocketService.roomState.set({ signatures: [], signerLabels: { 'fp-123': 'Hardware Wallet' } });
      fixture.detectChanges();

      const html = fixture.nativeElement.textContent;
      expect(html).toContain('Hardware Wallet');
      expect(html).toContain('Add Label');
      expect(html).toContain('Signed');
      expect(html).toContain('Waiting for Signatures');
    });
  });

  describe('Form Inputs & Key Submissions Edge Cases', () => {
    it('claimRole should return early if claimPassword is empty', () => {
      component.claimPassword = '';
      component.claimRole();
      expect(mockSocketService.claimCoordinator).not.toHaveBeenCalled();
    });

    it('saveRoomName should return early if name is empty', () => {
      component.newRoomName.set('');
      component.saveRoomName();
      expect(mockSocketService.renameRoom).not.toHaveBeenCalled();
    });

    it('submitKey should return early if manualKey is empty', () => {
      component.manualKey = '';
      component.submitKey();
      expect(mockSocketService.connect).not.toHaveBeenCalled();
    });

    it('submitKey should extract the fragment if a full URL is pasted', () => {
      component.roomId.set('room-123');
      component.manualKey = 'https://app.signingroom.com/room/room-123#my-secret-key';

      component.submitKey();

      expect(mockSocketService.connect).toHaveBeenCalledWith('room-123', 'my-secret-key');
      expect(component.manualKey).toBe('');
    });
  });

  describe('Timers and Async Exports', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('startTimer should calculate remaining time and expire when time runs out', () => {
      const now = Date.now();
      const spyDisconnect = vi.spyOn(mockSocketService, 'disconnect');

      const expiryTime = now + 1000 * 60 * 60 + 1000 * 60 + 1000;

      component['startTimer'](expiryTime);

      vi.advanceTimersByTime(1000);
      expect(component.timeRemaining()).toBe('01 hrs 01 m 00 s');
      expect(component.isLowTime()).toBe(false);

      vi.advanceTimersByTime(expiryTime - now + 1000);

      expect(component.timeRemaining()).toBe('00 hrs 00 m 00 s');
      expect(component.isExpired()).toBe(true);
      expect(spyDisconnect).toHaveBeenCalled();
    });

    it('startTimer should set isLowTime', () => {
      vi.useFakeTimers();

      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));

      (component as any).startTimer(Date.now() + 65_000);

      vi.advanceTimersByTime(1000);

      expect(component.timeRemaining()).toContain('01 m');
      expect(component.isLowTime()).toBe(true);
    });

    it('executeCsvDownload should trigger delay and then download', async () => {
      const downloadSpy = vi.spyOn(component, 'downloadCsv').mockImplementation(() => {});

      const promise = component.executeCsvDownload();

      await vi.advanceTimersByTimeAsync(1500);
      await promise;

      expect(downloadSpy).toHaveBeenCalled();
    });

    it('downloadCsv should return early if no csv content is available', () => {
      mockSocketService.getSettlementCsvData.mockReturnValue(null);
      const createElementSpy = vi.spyOn(document, 'createElement');

      component.downloadCsv();

      expect(createElementSpy).not.toHaveBeenCalledWith('a');
    });
  });

  describe('Broadcasting & QR Engine Edge Cases', () => {
    it('broadcastAndCopy should route to correct mempool network', () => {
      const windowSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

      mockSocketService.roomState.set({ finalTxHex: 'hex', network: 'signet' });
      component.broadcastAndCopy();
      expect(windowSpy).toHaveBeenCalledWith('https://mempool.space/signet/tx/push', '_blank');

      mockSocketService.roomState.set({ finalTxHex: 'hex', network: 'invalid-network' });
      component.broadcastAndCopy();
      expect(windowSpy).toHaveBeenCalledWith('https://mempool.space/tx/push', '_blank');
    });

    it('generateQrData should safely catch and log generation errors', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      component.qrIncludesKey.set(true);
      mockSocketService.getRoomLink.mockImplementation(() => {
        throw new Error('Canvas failure');
      });

      await component['generateQrData']();

      expect(consoleSpy).toHaveBeenCalledWith('QR Generation failed', new Error('Canvas failure'));
    });
  });

  describe('Optical Scanner & Import Error Handling', () => {
    it('stopScanner should safely handle HTML5QrCode exceptions', async () => {
      component.html5QrCode = {
        getState: () => 2,
        stop: vi.fn().mockRejectedValue(new Error('Camera locked')),
        clear: vi.fn(),
      } as any;

      component.stopScanner();

      await new Promise(process.nextTick);

      expect(component.isScanningSigned()).toBe(false);
      expect(component.showScannerModal()).toBe(false);
    });

    it('processScannedData should catch malformed base64/hex data', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await component.processScannedData('not_valid_hex_or_base64!');

      expect(consoleSpy).toHaveBeenCalledWith(
        'Failed to parse scanned PSBT data',
        expect.anything(),
      );
    });

    it('handleScanResult should return early if fullHex is null (incomplete fragment)', () => {
      const stopSpy = vi.spyOn(component, 'stopScanner');
      mockUrService.processFragment.mockReturnValue(null);

      component.handleScanResult('ur:bytes/1-2/incomplete');

      expect(stopSpy).not.toHaveBeenCalled();
    });
  });

  describe('Fountain Settings', () => {
    it('updateFountainSpeed should update signal value', () => {
      component.updateFountainSpeed(150);
      expect(component.fountainSpeed()).toBe(150);
    });

    it('updateFountainSpeed should restart animation if fountain is currently active and revealed', () => {
      const animSpy = vi
        .spyOn(component as any, 'startFountainAnimation')
        .mockImplementation(() => {});

      vi.spyOn(component, 'isFountainRevealed').mockReturnValue(true);
      component.showFountainModal.set(true);

      component.updateFountainSpeed(200);

      expect(animSpy).toHaveBeenCalledTimes(1);
    });

    it('updateFountainSpeed: should NOT restart animation if fountain is NOT revealed', () => {
      const animSpy = vi.spyOn(component, 'startFountainAnimation');
      component.isFountainRevealed.set(false);
      component.showFountainModal.set(true);

      component.updateFountainSpeed(500);

      expect(animSpy).not.toHaveBeenCalled();
    });

    it('updateFountainSpeed: should NOT restart animation if modal is NOT shown', () => {
      const animSpy = vi.spyOn(component, 'startFountainAnimation');
      component.isFountainRevealed.set(true);
      component.showFountainModal.set(false);

      component.updateFountainSpeed(500);

      expect(animSpy).not.toHaveBeenCalled();
    });

    it('should restart animation only when BOTH revealed and modal shown', () => {
      const animSpy = vi.spyOn(component, 'startFountainAnimation');

      component.isFountainRevealed.set(true);
      component.showFountainModal.set(true);
      component.updateFountainSpeed(500);
      expect(animSpy).toHaveBeenCalledTimes(1);

      component.isFountainRevealed.set(true);
      component.showFountainModal.set(false);
      component.updateFountainSpeed(500);
      expect(animSpy).toHaveBeenCalledTimes(1);

      component.isFountainRevealed.set(false);
      component.showFountainModal.set(true);
      component.updateFountainSpeed(500);
      expect(animSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('Scanner Handling', () => {
    it('stopScanner: should handle falsy html5QrCode', () => {
      component.html5QrCode = null as any;
      component.isScanningSigned.set(true);

      component.stopScanner();

      expect(component.isScanningSigned()).toBe(false);
    });

    it('stopScanner: should safely clear scanner if state is not SCANNING', () => {
      component.html5QrCode = {
        getState: () => 1,
        clear: vi.fn(),
      } as any;
      component.isScanningSigned.set(true);

      component.stopScanner();

      expect(component.html5QrCode.clear).toHaveBeenCalled();
      expect(component.isScanningSigned()).toBe(false);
    });

    it('stopScanner: should execute catch block if synchronous error occurs', () => {
      component.html5QrCode = {
        getState: () => {
          throw new Error('Sync crash');
        },
        clear: vi.fn(),
      } as any;
      component.isScanningSigned.set(true);

      component.stopScanner();

      expect(component.html5QrCode.clear).toHaveBeenCalled();
      expect(component.isScanningSigned()).toBe(false);
    });

    it('handleScanResult: should process fragment and stop scanner when complete', () => {
      vi.spyOn(component.urService, 'processFragment').mockReturnValue('010203');
      vi.spyOn(component, 'stopScanner').mockImplementation(() => {});
      vi.spyOn(component, 'processScannedData').mockResolvedValue(undefined);

      component.handleScanResult('UR:CRYPTO-PSBT/1-1/MOCK');

      expect(component.stopScanner).toHaveBeenCalled();
      expect(component.processScannedData).toHaveBeenCalledWith('010203');
    });

    it('handleScanResult: should do nothing if fragment is incomplete', () => {
      vi.spyOn(component.urService, 'processFragment').mockReturnValue(null);
      vi.spyOn(component, 'stopScanner').mockImplementation(() => {});

      component.handleScanResult('UR:CRYPTO-PSBT/1-2/MOCK');

      expect(component.stopScanner).not.toHaveBeenCalled();
    });

    it('updateFountainSpeed: should update speed and restart animation if currently running', () => {
      component.isFountainRevealed.set(true);
      component.showFountainModal.set(true);
      vi.spyOn(component, 'startFountainAnimation').mockImplementation(() => {});

      component.updateFountainSpeed(250);

      expect(component.fountainSpeed()).toBe(250);
      expect(component.startFountainAnimation).toHaveBeenCalled();
    });

    it('updateFountainSpeed: should just update speed if animation is not currently running', () => {
      component.isFountainRevealed.set(false);
      vi.spyOn(component, 'startFountainAnimation').mockImplementation(() => {});

      component.updateFountainSpeed(300);

      expect(component.fountainSpeed()).toBe(300);
      expect(component.startFountainAnimation).not.toHaveBeenCalled();
    });

    it('should catch errors if uploadSignature fails in processScannedData', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(PsbtUtils, 'inspectCeremonyPayload').mockReturnValue({
        isValidPsbt: true,
        txId: null,
        hasMuSig2PartialSig: true,
        hasStandardSig: true,
        hasMuSig2Nonce: false,
        nonceFingerprints: [],
        signedFingerprints: [],
      } as any);

      vi.spyOn(component.socket, 'uploadSignature').mockRejectedValue(
        new Error('Network disconnected'),
      );

      await component.processScannedData('01020304');

      expect(console.error).toHaveBeenCalledWith(
        'Failed to parse scanned PSBT data',
        expect.any(Error),
      );
    });

    it('should safely execute the catch block if getState throws in stopScanner', () => {
      component.html5QrCode = {
        getState: () => {
          throw new Error('State crash');
        },
        clear: vi.fn(),
      } as any;

      component.stopScanner();

      expect(component.isScanningSigned()).toBe(false);
    });

    it('should safely handle errors when parsing a scanned signature fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});

      await component.processScannedData('INVALID_!!!_DATA');

      expect(console.error).toHaveBeenCalledWith(
        'Failed to parse scanned PSBT data',
        expect.anything(),
      );
    });

    it('should handle asynchronous rejection when stopping the scanner', async () => {
      component.html5QrCode = {
        getState: () => 2,
        stop: vi.fn().mockRejectedValue(new Error('Camera stuck')),
        clear: vi.fn(),
      } as any;

      component.stopScanner();
      await Promise.resolve();

      expect(component.isScanningSigned()).toBe(false);
    });

    it('should handle synchronous errors when stopping the scanner', () => {
      component.html5QrCode = {
        getState: () => {
          throw new Error('Sync crash');
        },
        clear: vi.fn(),
      } as any;

      component.stopScanner();

      expect(component.isScanningSigned()).toBe(false);
    });
  });

  describe('scanner Function (Callbacks & Edge Cases)', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      if (!document.getElementById('signer-reader')) {
        const div = document.createElement('div');
        div.id = 'signer-reader';
        document.body.appendChild(div);
      }
    });

    afterEach(() => {
      vi.clearAllTimers();
      vi.useRealTimers();
      const div = document.getElementById('signer-reader');
      if (div) div.remove();
    });

    it('should successfully resolve stopScanner and trigger .then() callback', async () => {
      component.html5QrCode = {
        getState: () => 2,
        stop: vi.fn().mockResolvedValue(undefined),
        clear: vi.fn(),
      } as any;
      component.isScanningSigned.set(true);

      component.stopScanner();
      await Promise.resolve();

      expect(component.html5QrCode.clear).toHaveBeenCalled();
      expect(component.isScanningSigned()).toBe(false);
    });

    it('should execute setTimeout callback inside doCopy()', () => {
      component.copyHex();
      expect(component.copied()).toBe(true);

      vi.advanceTimersByTime(2000);

      expect(component.copied()).toBe(false);
    });

    it('should execute interval and timeout callbacks in startFountainAnimation()', () => {
      const renderSpy = vi
        .spyOn(component, 'renderFountainFrame')
        .mockImplementation(async () => {});
      component.activeFountainFrames = ['frame1', 'frame2'];
      component.currentFrameIndex.set(0);
      component.fountainSpeed.set(400);

      component.startFountainAnimation();

      vi.advanceTimersByTime(1);
      expect(renderSpy).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(400);
      expect(renderSpy).toHaveBeenCalledTimes(2);

      component.stopFountainAnimation();
    });

    it('should start and stop animation via toggleFountainReveal()', () => {
      const startSpy = vi.spyOn(component, 'startFountainAnimation').mockImplementation(() => {});
      const stopSpy = vi.spyOn(component, 'stopFountainAnimation').mockImplementation(() => {});

      component.isFountainRevealed.set(false);
      component.exportFormat.set('ur');

      component.toggleFountainReveal();
      expect(startSpy).toHaveBeenCalled();

      component.toggleFountainReveal();
      expect(stopSpy).toHaveBeenCalled();
    });

    it('should execute fallback camera start callbacks if high-res fails', async () => {
      vi.spyOn(component, 'handleScanResult').mockImplementation(() => {});
      vi.spyOn(console, 'error').mockImplementation(() => {});

      const { Html5Qrcode } = await import('html5-qrcode');

      let callCount = 0;
      const startSpy = vi
        .spyOn(Html5Qrcode.prototype, 'start')
        .mockImplementation((camId: any, config: any, onSuccess: any, onError: any) => {
          callCount++;
          if (callCount === 1) {
            return Promise.reject(new Error('High res fail'));
          } else {
            if (onSuccess) onSuccess('UR:CRYPTO-PSBT/1-1/FALLBACK');
            if (onError) onError('Fallback error');
            return Promise.resolve();
          }
        });

      component.startScanner();
      vi.advanceTimersByTime(100);

      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      expect(component.handleScanResult).toHaveBeenCalledWith('UR:CRYPTO-PSBT/1-1/FALLBACK');
      expect(console.error).toHaveBeenCalledWith('Fallback camera failed to start.');

      startSpy.mockRestore();
    });

    it('should hit the catch block if the fallback camera ALSO fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const stopSpy = vi.spyOn(component, 'stopScanner').mockImplementation(() => {});

      const { Html5Qrcode } = await import('html5-qrcode');
      const startSpy = vi
        .spyOn(Html5Qrcode.prototype, 'start')
        .mockRejectedValue(new Error('Complete failure'));

      component.startScanner();
      vi.advanceTimersByTime(100);

      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      expect(stopSpy).toHaveBeenCalled();
      expect(console.error).toHaveBeenCalledWith(
        'Fallback camera start also failed:',
        expect.any(Error),
      );

      startSpy.mockRestore();
    });

    it('setExportFormat: should regenerate frames and restart animation if revealed', () => {
      const regenSpy = vi.spyOn(component, 'regenerateFrames').mockImplementation(() => {});
      const startSpy = vi.spyOn(component, 'startFountainAnimation').mockImplementation(() => {});

      component.showFountainModal.set(true);
      component.isFountainRevealed.set(true);

      component.setExportFormat('bbqr');

      expect(component.exportFormat()).toBe('bbqr');
      expect(regenSpy).toHaveBeenCalled();
      expect(startSpy).toHaveBeenCalled();
    });

    it('setExportFormat: should not regenerate frames if modal is closed', () => {
      const regenSpy = vi.spyOn(component, 'regenerateFrames').mockImplementation(() => {});
      component.showFountainModal.set(false);

      component.setExportFormat('ur');
      expect(regenSpy).not.toHaveBeenCalled();
    });

    it('should cover the empty reset action in closeConfirmModal', () => {
      component.closeConfirmModal();
      component.confirmData().action();
    });

    it('should cover the empty alert action in openAlert', () => {
      component.openAlert('Test', 'Test Msg');
      component.confirmData().action();
    });
  });

  describe('Modal Toggles and Platform Logic', () => {
    it('should toggle various modals and dispatch events', () => {
      const dispatcherSpy = vi.spyOn(component['dispatcher'], 'emitModalView');

      component.openRenameModal();
      expect(component.showRenameModal()).toBe(true);
      expect(dispatcherSpy).toHaveBeenCalledWith('Rename Room');

      component.closeRenameModal();
      expect(component.showRenameModal()).toBe(false);

      component.openShareModal();
      expect(component.showShareModal()).toBe(true);
      component.closeShareModal();

      component.openKeyModal();
      expect(component.showKeyModal()).toBe(true);
      component.closeKeyModal();
    });

    it('should handle confirm modal actions', () => {
      component.openAlert('Title', 'Msg');
      expect(component.showConfirmModal()).toBe(true);
      component.executeConfirmAction();
      expect(component.showConfirmModal()).toBe(false);
    });
  });

  describe('Nudge Signer', () => {
    it('nudgeSigner should copy a formatted nudge message to clipboard and show alert', async () => {
      vi.useFakeTimers();
      mockSocketService.roomState.set({
        roomId: 'room-123',
        network: 'bitcoin',
        signatures: [],
        signerLabels: { 'fp-abc123': 'Alice Hardware' },
      });
      const clipboardSpy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
      const openAlertSpy = vi.spyOn(component, 'openAlert');
      const logActionSpy = vi.spyOn(mockSocketService, 'logAction');

      const fingerprint = 'fp-abc123';
      const expectedLabel = 'Alice Hardware (fp-abc123)';

      vi.spyOn(component, 'getSignerLabel').mockReturnValue(expectedLabel);
      const linkSpy = vi.spyOn(component, 'getFullShareLink').mockReturnValue('https://example.com/room#key');

      component.nudgeSigner(fingerprint);

      await vi.advanceTimersByTimeAsync(150);

      expect(linkSpy).toHaveBeenCalledWith(false);
      expect(clipboardSpy).toHaveBeenCalled();
      const copiedText = clipboardSpy.mock.calls[0][0];
      expect(copiedText).toContain('Signature needed from: Alice Hardware (fp-abc123)');
      expect(copiedText).toContain('https://example.com/room#key');

      expect(openAlertSpy).toHaveBeenCalledWith(
        'Nudge Message Copied',
        expect.stringContaining('Alice Hardware'),
      );

      expect(logActionSpy).toHaveBeenCalledWith(
        'Nudge Sent',
        expect.stringContaining('Alice Hardware'),
      );
    });

    it('nudgeSigner should handle missing label gracefully', async () => {
      vi.useFakeTimers();
      const clipboardSpy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
      const openAlertSpy = vi.spyOn(component, 'openAlert');

      const fingerprint = 'unknown-fp-xyz';

      vi.spyOn(component, 'getSignerLabel').mockReturnValue(fingerprint);
      const linkSpy = vi.spyOn(component, 'getFullShareLink').mockReturnValue('https://example.com/room#key');

      component.nudgeSigner(fingerprint);
      await vi.advanceTimersByTimeAsync(150);

      expect(linkSpy).toHaveBeenCalledWith(false);
      expect(clipboardSpy).toHaveBeenCalled();
      const copiedText = clipboardSpy.mock.calls[0][0];
      expect(copiedText).toContain('Signature needed from: unknown-fp-xyz');
      expect(openAlertSpy).toHaveBeenCalled();
    });
  });

  describe('Helper Method Branches', () => {
    it('getSignerLabel should return fingerprint if label is missing', () => {
      mockSocketService.roomState.set({ signerLabels: { other: 'Name' } });
      const result = component.getSignerLabel('missing-fp');
      expect(result).toBe('missing-fp');
    });

    it('isSaved should return false if label is not found in address book', () => {
      mockSocketService.getLocalLabel.mockReturnValue(null);
      expect(component.isSaved('fp-123')).toBe(false);
    });
  });

  describe('getFullShareLink & QR Generation Logic', () => {
    it('getFullShareLink should include the role token if requested and available', () => {
      mockSocketService.sdk.currentRoleToken = 'mock-role-token';
      mockSocketService.getRoomLink.mockReturnValue('http://localhost/room#fbek:mock-role-token');

      const result = component.getFullShareLink(true);

      expect(mockSocketService.getRoomLink).toHaveBeenCalledWith(window.location.origin, true, 'mock-role-token');
      expect(result).toBe('http://localhost/room#fbek:mock-role-token');
    });

    it('getFullShareLink should exclude the role token if includeCurrentToken is false', () => {
      mockSocketService.sdk.currentRoleToken = 'mock-role-token';
      mockSocketService.getRoomLink.mockReturnValue('http://localhost/room#fbek');

      const result = component.getFullShareLink(false);

      expect(mockSocketService.getRoomLink).toHaveBeenCalledWith(window.location.origin, true, undefined);
      expect(result).toBe('http://localhost/room#fbek');
    });

    it('generateQrData should request the full link with the active token when qrIncludesKey is true', async () => {
      const linkSpy = vi.spyOn(component, 'getFullShareLink').mockReturnValue('http://localhost/room#fbek:token');
      component.qrIncludesKey.set(true);

      await component['generateQrData']();

      expect(linkSpy).toHaveBeenCalledWith(true);
    });
  });

  describe('RoomComponent - copyAddress', () => {
    it('should exit early and not call clipboard if address is empty', () => {
      component.copyAddress('');
      expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    });

    it('should log the action and emit addressCopied event when an address is copied', async () => {
      const mockAddress = 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh';
      const expectedShortAddress = 'bc1qxy...hx0wlh';

      const logActionSpy = vi.spyOn(component.socket, 'logAction');
      const emitAddressCopiedSpy = vi.spyOn(component['dispatcher'], 'emitAddressCopied');

      vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

      await component.copyAddress(mockAddress);
      await new Promise(process.nextTick);

      expect(logActionSpy).toHaveBeenCalledWith('Address Copied', expectedShortAddress);
      expect(emitAddressCopiedSpy).toHaveBeenCalledWith(mockAddress);
    });

    it('should copy address, update signal, and clear it after exactly 2 seconds', async () => {
      vi.useFakeTimers();
      const testAddress = 'bc1q_test_address_mock';
      vi.spyOn(component.socket, 'logAction');
      vi.spyOn(component['dispatcher'], 'emitAddressCopied');

      component.copyAddress(testAddress);

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(testAddress);

      await Promise.resolve();

      expect(component.copiedAddress()).toBe(testAddress);

      vi.advanceTimersByTime(1999);
      expect(component.copiedAddress()).toBe(testAddress);

      vi.advanceTimersByTime(1);

      expect(component.copiedAddress()).toBeNull();
      vi.useRealTimers();
    });

    it('should not clear the signal if a new address is copied during the 2-second window', async () => {
      vi.useFakeTimers();
      const address1 = 'address_1';
      const address2 = 'address_2';
      vi.spyOn(component.socket, 'logAction');
      vi.spyOn(component['dispatcher'], 'emitAddressCopied');

      component.copyAddress(address1);
      await Promise.resolve();
      expect(component.copiedAddress()).toBe(address1);

      vi.advanceTimersByTime(1000);

      component.copyAddress(address2);
      await Promise.resolve();
      expect(component.copiedAddress()).toBe(address2);

      vi.advanceTimersByTime(1000);
      expect(component.copiedAddress()).toBe(address2);

      vi.advanceTimersByTime(1000);

      expect(component.copiedAddress()).toBeNull();
      vi.useRealTimers();
    });
  });

  describe('RoomComponent - copyTxId', () => {
    it('should exit early and not call clipboard if txId is empty', () => {
      component.copyTxId('');
      expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    });

    it('should log the action and emitDataCopied event when a txId is copied', async () => {
      const mockTxId = '4111958cc9501cec306e4d0260a7be15fa4fc07245e85a028de15d31fd5d54b2';
      const expectedShortTxId = '4111958c...';

      const logActionSpy = vi.spyOn(component.socket, 'logAction');
      const emitDataCopiedSpy = vi.spyOn(component['dispatcher'], 'emitDataCopied');

      vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

      component.copyTxId(mockTxId);
      await new Promise(process.nextTick);

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(mockTxId);
      expect(logActionSpy).toHaveBeenCalledWith('TxID Copied', expectedShortTxId);
      expect(emitDataCopiedSpy).toHaveBeenCalledWith('tx-id');
    });

    it('should copy txId, update signal, and clear it after exactly 2 seconds', async () => {
      vi.useFakeTimers();
      const mockTxId = 'mock-tx-id';
      vi.spyOn(component.socket, 'logAction');
      vi.spyOn(component['dispatcher'], 'emitDataCopied');

      component.copyTxId(mockTxId);

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(mockTxId);

      await Promise.resolve();

      expect(component.copiedTxId()).toBe(true);

      vi.advanceTimersByTime(1999);
      expect(component.copiedTxId()).toBe(true);

      vi.advanceTimersByTime(1);

      expect(component.copiedTxId()).toBe(false);
      vi.useRealTimers();
    });

    it('should safely handle and log errors if clipboard write fails', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Clipboard denied'));

      component.copyTxId('mock-tx-id');
      await new Promise(process.nextTick);

      expect(consoleSpy).toHaveBeenCalledWith('Failed to copy TxID: ', expect.any(Error));
    });
  });

  describe('Missing Branch Coverage Fixes', () => {
    it('should handle SSR gracefully (isPlatformBrowser = false)', () => {
      (component as any).platformId = 'server';

      component.ngOnInit();
      component.ngOnDestroy();

      expect(mockSocketService.disconnect).not.toHaveBeenCalled();
    });

    it('verifyAllInputs should return early if no inputs', () => {
      mockSocketService.txDetails.set({ inputsList: [] });
      component.verifyAllInputs();
      expect(mockSocketService.updateWhitelist).not.toHaveBeenCalled();
    });

    it('verifyAllOutputs should return early if no outputs', () => {
      mockSocketService.txDetails.set({ outputs: [] });
      component.verifyAllOutputs();
      expect(mockSocketService.updateWhitelist).not.toHaveBeenCalled();
    });

    it('downloadUnsignedPsbt should create a blob and trigger download if psbt exists', () => {
      mockSocketService.roomState.set({ psbt: 'base64psbt' });
      const createElementSpy = vi.spyOn(document, 'createElement');
      const createObjectUrlSpy = vi
        .spyOn(window.URL, 'createObjectURL')
        .mockReturnValue('blob:url');
      const clickSpy = vi.fn();
      createElementSpy.mockReturnValue({ click: clickSpy, href: '', download: '' } as any);

      component.downloadUnsignedPsbt();

      expect(createElementSpy).toHaveBeenCalledWith('a');
      expect(createObjectUrlSpy).toHaveBeenCalled();
      expect(clickSpy).toHaveBeenCalled();
    });

    it('downloadCsv should create blob and trigger download', () => {
      mockSocketService.getSettlementCsvData.mockReturnValue('a,b,c');
      const createElementSpy = vi.spyOn(document, 'createElement');
      const clickSpy = vi.fn();
      createElementSpy.mockReturnValue({ click: clickSpy, setAttribute: vi.fn() } as any);
      vi.spyOn(document.body, 'appendChild').mockImplementation(() => null as any);
      vi.spyOn(document.body, 'removeChild').mockImplementation(() => null as any);
      const createObjectUrlSpy = vi
        .spyOn(window.URL, 'createObjectURL')
        .mockReturnValue('blob:url');

      component.downloadCsv();

      expect(createElementSpy).toHaveBeenCalledWith('a');
      expect(createObjectUrlSpy).toHaveBeenCalled();
      expect(clickSpy).toHaveBeenCalled();
    });

    it('executeAuditDownload should trigger delay and then download', async () => {
      vi.useFakeTimers();
      const downloadSpy = vi
        .spyOn(component, 'generateAuditLog')
        .mockImplementation(() => Promise.resolve());

      const promise = component.executeAuditDownload();

      await vi.advanceTimersByTimeAsync(1500);
      await promise;

      expect(downloadSpy).toHaveBeenCalled();
      vi.useRealTimers();
    });

    it('closeRoom action should generate audit log and navigate if not embedded', () => {
      vi.useFakeTimers();
      vi.spyOn(component, 'isEmbedded', 'get').mockReturnValue(false);
      const generateSpy = vi
        .spyOn(component, 'generateAuditLog')
        .mockImplementation(() => Promise.resolve());

      component.closeRoom();
      component.executeConfirmAction();

      expect(generateSpy).toHaveBeenCalled();
      vi.advanceTimersByTime(350);
      expect(mockRouter.navigate).toHaveBeenCalledWith(['/']);
      vi.useRealTimers();
    });

    it('copyRoomId should copy and log if roomId is set', () => {
      component.roomId.set('test-room-id');
      const copySpy = vi.spyOn(component as any, 'doCopy').mockImplementation(() => {});
      component.copyRoomId();
      expect(copySpy).toHaveBeenCalledWith('test-room-id', component.roomIdCopied);
      expect(mockDispatcher.emitDataCopied).toHaveBeenCalledWith('room-id');
    });

    it('copyKey should copy room key', () => {
      mockSocketService.getCurrentFragment.mockReturnValue('secret-key:mock-role');
      const copySpy = vi.spyOn(component as any, 'doCopy').mockImplementation(() => {});

      component.copyKey();

      expect(copySpy).toHaveBeenCalledWith('secret-key:mock-role', component.keyCopied);
      expect(mockDispatcher.emitDataCopied).toHaveBeenCalledWith('decryption-key');
    });

    it('ngOnInit should return early if id is missing', () => {
      mockActivatedRoute.paramMap = of({ get: () => null });
      component.ngOnInit();
      expect(mockSocketService.connect).not.toHaveBeenCalled();
    });

    it('ngOnInit should return early if already connected to correct room', () => {
      mockSocketService.status.set('connected');
      mockSocketService.sdk.store.getState.mockReturnValue({ roomId: 'room-123' });

      component.ngOnInit();

      expect(mockSocketService.connect).not.toHaveBeenCalled();
    });

    it('Effect should generate audit log if room is closed and not embedded', () => {
      vi.spyOn(component, 'isEmbedded', 'get').mockReturnValue(false);
      mockSocketService.currentConstraints.set({ canExportAudit: true });

      const generateSpy = vi
        .spyOn(component, 'generateAuditLog')
        .mockImplementation(() => Promise.resolve());

      mockSocketService.isClosed.set(true);
      fixture.detectChanges();

      expect(generateSpy).toHaveBeenCalled();
    });
  });

  describe('Private Utility Methods', () => {
    describe('hexToRgb', () => {
      it('should convert a valid 6-character hex string with a # prefix to an RGB array', () => {
        const rgb = component['hexToRgb']('#ff5c00');
        expect(rgb).toEqual([255, 92, 0]);
      });

      it('should convert a valid 6-character hex string without a # prefix to an RGB array', () => {
        const rgb = component['hexToRgb']('00ff00');
        expect(rgb).toEqual([0, 255, 0]);
      });

      it('should handle uppercase hex strings correctly', () => {
        const rgb = component['hexToRgb']('#FFFFFF');
        expect(rgb).toEqual([255, 255, 255]);
      });

      it('should return the fallback RGB array if the hex string length is invalid', () => {
        const shortHex = component['hexToRgb']('#fff');
        expect(shortHex).toEqual([16, 185, 129]);

        const longHex = component['hexToRgb']('#ff5c0011');
        expect(longHex).toEqual([16, 185, 129]);

        const invalidHex = component['hexToRgb']('invalid');
        expect(invalidHex).toEqual([16, 185, 129]);
      });
    });

    describe('getBase64Logo', () => {
      let originalImage: any;
      let mockImageInstance: any;
      let createElementSpy: any;
      let originalCreateElement: any;

      beforeEach(() => {
        originalImage = window.Image;
        originalCreateElement = document.createElement.bind(document);

        class MockImage {
          width = 100;
          height = 50;
          crossOrigin = '';
          src = '';
          onload: any = null;
          onerror: any = null;

          constructor() {
            mockImageInstance = this;
          }
        }

        window.Image = MockImage as any;
      });

      afterEach(() => {
        window.Image = originalImage;
        if (createElementSpy) {
          createElementSpy.mockRestore();
        }
      });

      it('should resolve with a base64 data URL on successful image load', async () => {
        const mockContext = { drawImage: vi.fn() };
        const mockCanvas = {
          width: 0,
          height: 0,
          getContext: vi.fn().mockReturnValue(mockContext),
          toDataURL: vi.fn().mockReturnValue('data:image/png;base64,mockdata'),
        } as any;

        createElementSpy = vi
          .spyOn(document, 'createElement')
          .mockImplementation((tagName: string) => {
            if (tagName === 'canvas') return mockCanvas;
            return originalCreateElement(tagName);
          });

        const promise = component['getBase64Logo']('http://example.com/logo.png');

        expect(mockImageInstance.crossOrigin).toBe('Anonymous');
        expect(mockImageInstance.src).toBe('http://example.com/logo.png');

        mockImageInstance.onload();

        const result = await promise;

        expect(mockCanvas.width).toBe(300);
        expect(mockCanvas.height).toBe(150);
        expect(mockContext.drawImage).toHaveBeenCalledWith(mockImageInstance, 0, 0, 300, 150);
        expect(result).toBe('data:image/png;base64,mockdata');
      });

      it('should fallback to default width (550) and height (160) if image has 0 dimensions', async () => {
        const mockContext = { drawImage: vi.fn() };
        const mockCanvas = {
          width: 0,
          height: 0,
          getContext: vi.fn().mockReturnValue(mockContext),
          toDataURL: vi.fn().mockReturnValue('data:image/png;base64,mockdata'),
        } as any;

        createElementSpy = vi
          .spyOn(document, 'createElement')
          .mockImplementation((tagName: string) => {
            if (tagName === 'canvas') return mockCanvas;
            return originalCreateElement(tagName);
          });

        const promise = component['getBase64Logo']('http://example.com/logo.png');

        mockImageInstance.width = 0;
        mockImageInstance.height = 0;

        mockImageInstance.onload();

        await promise;

        expect(mockCanvas.width).toBe(1650);
        expect(mockCanvas.height).toBe(480);
      });

      it('should resolve with null if the canvas 2d context cannot be created', async () => {
        const mockCanvas = {
          width: 0,
          height: 0,
          getContext: vi.fn().mockReturnValue(null),
        } as any;

        createElementSpy = vi
          .spyOn(document, 'createElement')
          .mockImplementation((tagName: string) => {
            if (tagName === 'canvas') return mockCanvas;
            return originalCreateElement(tagName);
          });

        const promise = component['getBase64Logo']('http://example.com/logo.png');

        mockImageInstance.onload();

        const result = await promise;
        expect(result).toBeNull();
      });

      it('should resolve with null if the image fails to load via onerror', async () => {
        const promise = component['getBase64Logo']('http://example.com/broken.png');

        mockImageInstance.onerror();

        const result = await promise;
        expect(result).toBeNull();
      });
    });
  });

  describe('Granular Role Generation & Sharing', () => {
    it('should toggle role flags correctly', () => {
      expect(component.roleFlags().canContribute).toBe(true);
      component.toggleRoleFlag('canContribute');
      expect(component.roleFlags().canContribute).toBe(false);
    });

    it('should generate a full role link and copy to clipboard', async () => {
      vi.useFakeTimers();
      const doCopySpy = vi.spyOn(component as any, 'doCopy').mockImplementation(() => {});

      Object.defineProperty(window, 'location', {
        value: { href: 'http://localhost/room' },
        writable: true,
      });

      await component.generateAndCopy('full');

      expect(mockSocketService.generateAndRegisterRole).toHaveBeenCalledWith(component.roleFlags());
      expect(mockDispatcher.emitRoleGenerated).toHaveBeenCalledWith(component.roleFlags());
      expect(doCopySpy).toHaveBeenCalledWith(
        'http://localhost/room#test-key-123:new-role-token',
        component.fullLinkCopied,
      );
      expect(mockDispatcher.emitDataCopied).toHaveBeenCalledWith('share-link-full');
      expect(component.isGeneratingRole()).toBe(false);

      vi.useRealTimers();
    });

    it('should generate a key-only role link and copy to clipboard', async () => {
      vi.useFakeTimers();
      const doCopySpy = vi.spyOn(component as any, 'doCopy').mockImplementation(() => {});

      await component.generateAndCopy('key');

      expect(doCopySpy).toHaveBeenCalledWith(
        'test-key-123:new-role-token',
        component.keyCopied,
      );
      expect(mockDispatcher.emitDataCopied).toHaveBeenCalledWith('decryption-key');

      vi.useRealTimers();
    });

    it('should handle role generation errors gracefully', async () => {
      const alertSpy = vi.spyOn(component, 'openAlert').mockImplementation(() => {});
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      mockSocketService.generateAndRegisterRole.mockRejectedValueOnce(new Error('Network drop'));

      await component.generateAndCopy('full');

      expect(consoleSpy).toHaveBeenCalledWith('Failed to generate role link', expect.any(Error));
      expect(alertSpy).toHaveBeenCalledWith('Generation Failed', expect.any(String));
      expect(component.isGeneratingRole()).toBe(false);
    });

    it('copySecureLink should copy the base URL only', () => {
      const doCopySpy = vi.spyOn(component as any, 'doCopy').mockImplementation(() => {});

      Object.defineProperty(window, 'location', {
        value: { href: 'http://localhost/room' },
        writable: true,
      });

      component.copySecureLink();

      expect(doCopySpy).toHaveBeenCalledWith('http://localhost/room', component.secureLinkCopied);
      expect(mockDispatcher.emitDataCopied).toHaveBeenCalledWith('share-link');
    });

    it('copyFullLink should copy the full share link with the current fragment', () => {
      const doCopySpy = vi.spyOn(component as any, 'doCopy').mockImplementation(() => {});

      component.copyFullLink();

      expect(doCopySpy).toHaveBeenCalledWith('http://localhost/room#key', component.fullLinkCopied);
      expect(mockDispatcher.emitDataCopied).toHaveBeenCalledWith('share-link-full');
    });
  });

  describe('getScriptTypeInfo', () => {
    it('should correctly map P2TR to Taproot label and tooltip', () => {
      const result = component.getScriptTypeInfo('P2TR');
      expect(result).toEqual({
        label: 'Taproot',
        tooltip: 'Pay-to-Taproot (P2TR)',
      });
    });

    it('should correctly map P2WSH to SegWit label and tooltip', () => {
      const result = component.getScriptTypeInfo('P2WSH');
      expect(result).toEqual({
        label: 'SegWit',
        tooltip: 'Native SegWit (P2WSH)',
      });
    });

    it('should correctly map P2WPKH to SegWit label and tooltip', () => {
      const result = component.getScriptTypeInfo('P2WPKH');
      expect(result).toEqual({
        label: 'SegWit',
        tooltip: 'Native SegWit (P2WPKH)',
      });
    });

    it('should correctly map P2SH to Nested-Segwit label and tooltip', () => {
      const result = component.getScriptTypeInfo('P2SH');
      expect(result).toEqual({
        label: 'Nested-Segwit',
        tooltip: 'Pay-to-Script-Hash / Nested SegWit (P2SH)',
      });
    });

    it('should correctly map P2PKH to Legacy label and tooltip', () => {
      const result = component.getScriptTypeInfo('P2PKH');
      expect(result).toEqual({
        label: 'Legacy',
        tooltip: 'Pay-to-Public-Key-Hash (Legacy)',
      });
    });

    it('should provide fallback Unknown mapping for unrecognized script types', () => {
      const result = component.getScriptTypeInfo('CUSTOM_SCRIPT');
      expect(result).toEqual({
        label: 'Unknown',
        tooltip: 'Standard Script (CUSTOM_SCRIPT)',
      });
    });
  });

  describe('Path Modal Interactions', () => {
    it('should open the path modal, set state, and emit a modal view event', () => {
      const emitSpy = vi.spyOn((component as any).dispatcher, 'emitModalView');
      const mockPaths = [{ path: "m/84'/0'/0'/0/0", fingerprints: ['aabbccdd'] }];

      component.openPathModal('Input #0 (Vault)', mockPaths);

      expect(component.inspectingPathsTitle()).toBe('Input #0 (Vault)');
      expect(component.inspectingPathsList()).toEqual(mockPaths);
      expect(component.showPathModal()).toBe(true);
      expect(emitSpy).toHaveBeenCalledWith('Inspect Derivation Paths');
    });

    it('should fallback to an empty array if paths are undefined when opening modal', () => {
      component.openPathModal('Empty Path', undefined as any);
      expect(component.inspectingPathsTitle()).toBe('Empty Path');
      expect(component.inspectingPathsList()).toEqual([]);
      expect(component.showPathModal()).toBe(true);
    });

    it('should close the path modal and reset the tracking signals', () => {
      component.showPathModal.set(true);
      component.inspectingPathsTitle.set('Old Title');
      component.inspectingPathsList.set([{ path: 'm/0', fingerprints: ['11223344'] }]);

      component.closePathModal();

      expect(component.showPathModal()).toBe(false);
      expect(component.inspectingPathsTitle()).toBe('');
      expect(component.inspectingPathsList()).toEqual([]);
    });
  });

  describe('Signer Label Modal Interactions', () => {
    it('should open label modal and populate with existing room state label', () => {
      mockSocketService.roomState.set({ signerLabels: { aabbccdd: 'Alice' } });
      mockSocketService.getLocalLabel.mockReturnValue('Local Bob');

      component.openLabelModal('aabbccdd');

      expect(component.editingFingerprint()).toBe('aabbccdd');
      expect(component.editingLabel()).toBe('Alice');
      expect(component.saveToBook()).toBe(true);
      expect(component.showLabelModal()).toBe(true);
    });

    it('should open label modal and fallback to local label if no room state label exists', () => {
      mockSocketService.roomState.set({ signerLabels: {} });
      mockSocketService.getLocalLabel.mockReturnValue('Local Bob');

      component.openLabelModal('eeff0011');

      expect(component.editingFingerprint()).toBe('eeff0011');
      expect(component.editingLabel()).toBe('Local Bob');
      expect(component.showLabelModal()).toBe(true);
    });

    it('should save the label to the address book, emit events, and close the modal', () => {
      const updateSpy = vi.spyOn(component.socket, 'updateSignerLabel');
      const saveBookSpy = vi.spyOn(component.socket, 'saveToAddressBook');
      const emitSpy = vi.spyOn((component as any).dispatcher, 'emitParticipantLabelled');
      const closeSpy = vi.spyOn(component, 'closeLabelModal');

      component.editingFingerprint.set('aabbccdd');
      component.editingLabel.set('  Hardware Wallet  ');
      component.saveToBook.set(true);
      component.signerBookTtlDays.set(7);

      component.saveLabel();

      expect(updateSpy).toHaveBeenCalledWith('aabbccdd', 'Hardware Wallet');
      expect(saveBookSpy).toHaveBeenCalledWith('aabbccdd', 'Hardware Wallet', 7);
      expect(emitSpy).toHaveBeenCalledWith('signer', 'Hardware Wallet', 'aabbccdd');
      expect(closeSpy).toHaveBeenCalled();
    });

    it('should remove the label from the address book if saveToBook is false', () => {
      const removeBookSpy = vi.spyOn(component.socket, 'removeFromAddressBook');
      component.editingFingerprint.set('aabbccdd');
      component.editingLabel.set('Temp Label');
      component.saveToBook.set(false);

      component.saveLabel();

      expect(removeBookSpy).toHaveBeenCalledWith('aabbccdd');
    });

    it('should close the label modal and clear editing state', () => {
      component.showLabelModal.set(true);
      component.editingFingerprint.set('aabbccdd');
      component.editingLabel.set('Test');

      component.closeLabelModal();

      expect(component.showLabelModal()).toBe(false);
      expect(component.editingFingerprint()).toBeNull();
      expect(component.editingLabel()).toBe('');
    });
  });

  describe('Sessions Modal & Personal Name', () => {
    it('should open sessions modal, fetch name from localStorage, and emit modal view', () => {
      const emitSpy = vi.spyOn((component as any).dispatcher, 'emitModalView');
      component.roomId.set('room-123');

      const getItemSpy = vi.fn().mockReturnValue('Saved Auditor');
      Object.defineProperty(window, 'localStorage', {
        value: { getItem: getItemSpy },
        configurable: true,
        writable: true,
      });

      component.openSessionsModal();

      expect(getItemSpy).toHaveBeenCalledWith('display_name_room-123');
      expect(component.personalDisplayName()).toBe('Saved Auditor');
      expect(component.showSessionsModal()).toBe(true);
      expect(emitSpy).toHaveBeenCalledWith('Active Sessions');
    });

    it('should save personal name, update socket, emit event, and close sessions modal', () => {
      const setDisplayNameSpy = vi.spyOn(component.socket, 'setDisplayName');
      const emitSpy = vi.spyOn((component as any).dispatcher, 'emitParticipantLabelled');

      component.showSessionsModal.set(true);
      component.personalDisplayName.set('  New Auditor Name  ');

      component.savePersonalName();

      expect(setDisplayNameSpy).toHaveBeenCalledWith('New Auditor Name');
      expect(emitSpy).toHaveBeenCalledWith('self', 'New Auditor Name');
      expect(component.showSessionsModal()).toBe(false);
    });
  });

  describe('QR Modal Interactions', () => {
    it('should close the QR modal and clear the data URL', () => {
      component.showQrModal.set(true);
      component.qrDataUrl.set('data:image/png;base64,mock');

      component.closeQr();

      expect(component.showQrModal()).toBe(false);
      expect(component.qrDataUrl()).toBeNull();
    });

    it('should toggle QR reveal to true, emit state, and log action for a Full Key QR', () => {
      const emitSpy = vi.spyOn((component as any).dispatcher, 'emitQrStateChanged');
      const logSpy = vi.spyOn(component.socket, 'logAction');

      component.isQrRevealed.set(false);
      component.qrIncludesKey.set(true);

      component.toggleQrReveal();

      expect(component.isQrRevealed()).toBe(true);
      expect(emitSpy).toHaveBeenCalledWith(true, true);
      expect(logSpy).toHaveBeenCalledWith('QR Code Revealed', 'Full (Link + Key) QR Code on screen');
    });

    it('should toggle QR reveal to false, emit state, and NOT log action', () => {
      const emitSpy = vi.spyOn((component as any).dispatcher, 'emitQrStateChanged');
      const logSpy = vi.spyOn(component.socket, 'logAction');

      component.isQrRevealed.set(true);
      component.qrIncludesKey.set(false);

      component.toggleQrReveal();

      expect(component.isQrRevealed()).toBe(false);
      expect(emitSpy).toHaveBeenCalledWith(false, false);
      expect(logSpy).not.toHaveBeenCalled();
    });
  });

  describe('Export Prompts & Info Modals', () => {
    it('should prompt the Audit Log download modal and emit view', () => {
      const emitSpy = vi.spyOn((component as any).dispatcher, 'emitModalView');
      component.showAuditModal.set(false);

      component.promptAuditLogDownload();

      expect(component.showAuditModal()).toBe(true);
      expect(emitSpy).toHaveBeenCalledWith('Download Audit Log');
    });

    it('should prompt the CSV download modal and emit view', () => {
      const emitSpy = vi.spyOn((component as any).dispatcher, 'emitModalView');
      component.showCsvModal.set(false);

      component.promptCsvDownload();

      expect(component.showCsvModal()).toBe(true);
      expect(emitSpy).toHaveBeenCalledWith('Download CSV Data');
    });

    it('should open the Admin Modal and emit view', () => {
      const emitSpy = vi.spyOn((component as any).dispatcher, 'emitModalView');
      component.showAdminModal.set(false);

      component.openAdminModal();

      expect(component.showAdminModal()).toBe(true);
      expect(emitSpy).toHaveBeenCalledWith('Backup Admin Token');
    });

    it('should close the Admin Modal', () => {
      component.showAdminModal.set(true);
      component.closeAdminModal();
      expect(component.showAdminModal()).toBe(false);
    });

    it('should open the Room ID Modal and emit view', () => {
      const emitSpy = vi.spyOn((component as any).dispatcher, 'emitModalView');
      component.showRoomIdModal.set(false);

      component.openRoomIdModal();

      expect(component.showRoomIdModal()).toBe(true);
      expect(emitSpy).toHaveBeenCalledWith('Room ID');
    });
  });

  describe('Address Splitter Utility', () => {
    it('should split a standard length address into prefix, body, and checksum', () => {
      const address = 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh';
      const result = component.splitAddress(address);
      expect(result.prefix).toBe('bc1q');
      expect(result.checksum).toBe('hx0wlh');
      expect(result.body).toBe('xy2kgdygjrsqtzq2n0yrf2493p83kkfj');
    });

    it('should return the full address in the body if it is too short', () => {
      const shortAddress = 'bc1qshort';
      const result = component.splitAddress(shortAddress);

      expect(result.prefix).toBe('');
      expect(result.checksum).toBe('');
      expect(result.body).toBe('bc1qshort');
    });

    it('should handle empty or null addresses safely', () => {
      const result = component.splitAddress('');
      expect(result.prefix).toBe('');
      expect(result.checksum).toBe('');
      expect(result.body).toBe('');
    });
  });

  describe('Ceremony Validation, MuSig2 & Additional Modal Coverage', () => {
    it('should validate and upload a nonce when onFileSelected is called with type "nonce"', async () => {
      const file = new File(['nonce-psbt'], 'nonce.psbt');
      const event = { target: { value: 'nonce.psbt', files: [file] } };

      mockSocketService.sdk.parsePsbtFile.mockResolvedValue('nonce_psbt_b64');
      vi.spyOn(PsbtUtils, 'inspectCeremonyPayload').mockReturnValue({
        isValidPsbt: true,
        txId: 'tx_match',
        hasMuSig2PartialSig: false,
        hasStandardSig: false,
        hasMuSig2Nonce: true,
        nonceFingerprints: ['fp_new'],
        signedFingerprints: [],
      } as any);
      mockSocketService.roomState.set({
        roomId: 'room-123',
        protocol: 'musig2',
        signatures: [],
      });
      mockSocketService.ceremonyPhase.set('GATHERING_NONCES');
      mockSocketService.txDetails.set({ txId: 'tx_match' });
      mockSocketService.signers.set([{ fingerprint: 'fp_new', hasNonce: false, signed: false }]);

      await component.onFileSelected(event, 'nonce');

      expect(mockSocketService.uploadNonce).toHaveBeenCalledWith('nonce_psbt_b64');
      expect(mockDispatcher.emitPsbtImported).toHaveBeenCalledWith('upload-nonce');
    });

    it('should alert on invalid PSBT, txId mismatch, aggregating phase, and duplicate nonce/signature', () => {
      const alertSpy = vi.spyOn(component, 'openAlert');

      // Corrupt PSBT
      vi.spyOn(PsbtUtils, 'inspectCeremonyPayload').mockReturnValueOnce({ isValidPsbt: false } as any);
      expect((component as any).validateCeremonyPayload('bad')).toBe(false);
      expect(alertSpy).toHaveBeenCalledWith('Invalid PSBT Data', expect.any(String));

      // Transaction mismatch
      mockSocketService.txDetails.set({ txId: 'expected_tx_123456' });
      vi.spyOn(PsbtUtils, 'inspectCeremonyPayload').mockReturnValueOnce({
        isValidPsbt: true,
        txId: 'different_tx_999999',
      } as any);
      expect((component as any).validateCeremonyPayload('mismatch')).toBe(false);
      expect(alertSpy).toHaveBeenCalledWith('Transaction Mismatch', expect.any(String));

      // Aggregating in progress
      mockSocketService.txDetails.set({ txId: 'expected_tx_123456' });
      mockSocketService.ceremonyPhase.set('AGGREGATING_NONCES');
      vi.spyOn(PsbtUtils, 'inspectCeremonyPayload').mockReturnValueOnce({
        isValidPsbt: true,
        txId: 'expected_tx_123456',
      } as any);
      expect((component as any).validateCeremonyPayload('agg')).toBe(false);
      expect(alertSpy).toHaveBeenCalledWith('Aggregation in Progress', expect.any(String));

      // Round 1 duplicate nonce
      mockSocketService.roomState.set({ protocol: 'musig2', signatures: [] });
      mockSocketService.ceremonyPhase.set('GATHERING_NONCES');
      mockSocketService.signers.set([{ fingerprint: 'fp1', hasNonce: true, signed: false }]);
      vi.spyOn(PsbtUtils, 'inspectCeremonyPayload').mockReturnValueOnce({
        isValidPsbt: true,
        txId: 'expected_tx_123456',
        hasMuSig2PartialSig: false,
        hasStandardSig: false,
        hasMuSig2Nonce: true,
        nonceFingerprints: ['fp1'],
        signedFingerprints: [],
      } as any);
      expect((component as any).validateCeremonyPayload('dup-nonce')).toBe(false);
      expect(alertSpy).toHaveBeenCalledWith('Duplicate Nonce', expect.any(String));

      // Round 2 missing partial sig (has nonce only)
      mockSocketService.ceremonyPhase.set('GATHERING_SIGNATURES');
      vi.spyOn(PsbtUtils, 'inspectCeremonyPayload').mockReturnValueOnce({
        isValidPsbt: true,
        txId: 'expected_tx_123456',
        hasMuSig2PartialSig: false,
        hasMuSig2Nonce: true,
        nonceFingerprints: ['fp1'],
        signedFingerprints: [],
      } as any);
      expect((component as any).validateCeremonyPayload('wrong-step-2')).toBe(false);
      expect(alertSpy).toHaveBeenCalledWith('Wrong Ceremony Step (Step 2 of 2)', expect.any(String));

      // Standard room unsigned PSBT
      mockSocketService.roomState.set({ protocol: 'standard', signatures: [] });
      vi.spyOn(PsbtUtils, 'inspectCeremonyPayload').mockReturnValueOnce({
        isValidPsbt: true,
        txId: 'expected_tx_123456',
        hasStandardSig: false,
        hasMuSig2PartialSig: false,
        signedFingerprints: [],
      } as any);
      expect((component as any).validateCeremonyPayload('unsigned')).toBe(false);
      expect(alertSpy).toHaveBeenCalledWith('No Signature Found', expect.any(String));

      // Duplicate signature
      mockSocketService.signers.set([{ fingerprint: 'fp2', signed: true }]);
      vi.spyOn(PsbtUtils, 'inspectCeremonyPayload').mockReturnValueOnce({
        isValidPsbt: true,
        txId: 'expected_tx_123456',
        hasStandardSig: true,
        hasMuSig2PartialSig: true,
        signedFingerprints: ['fp2'],
      } as any);
      expect((component as any).validateCeremonyPayload('dup-sig')).toBe(false);
      expect(alertSpy).toHaveBeenCalledWith('Duplicate Signature', expect.any(String));
    });

    it('should download transientPsbt with musig2_setup prefix in Round 1', () => {
      component.roomId.set('abcdefgh1234');
      mockSocketService.roomState.set({
        protocol: 'musig2',
        psbt: null,
        transientPsbt: 'transient_psbt_data',
      });
      const createElementSpy = vi.spyOn(document, 'createElement');
      const linkObj = { click: vi.fn(), href: '', download: '' } as any;
      createElementSpy.mockReturnValue(linkObj);
      vi.spyOn(window.URL, 'createObjectURL').mockReturnValue('blob:musig');
      vi.spyOn(window.URL, 'revokeObjectURL').mockImplementation(() => {});

      component.downloadUnsignedPsbt();

      expect(linkObj.download).toBe('musig2_setup_abcdefgh.psbt');
    });

    it('should handle copyAdminToken, copyRoomLinkOnly, toggleQrKey, and closeFountainModal', async () => {
      component.roomId.set('room-123');
      sessionStorage.setItem('admin_token_room-123', 'enc_admin_tok');
      mockEncryptionEngine.decrypt.mockResolvedValueOnce('plain_admin_tok');
      const doCopySpy = vi.spyOn(component as any, 'doCopy').mockImplementation(() => {});

      component.showAdminModal.set(true);
      await component.copyAdminToken();
      expect(doCopySpy).toHaveBeenCalledWith('plain_admin_tok', component.adminCopied);
      expect(component.showAdminModal()).toBe(false);

      component.copyRoomLinkOnly();
      expect(doCopySpy).toHaveBeenCalledWith(expect.any(String), component.roomLinkCopied);
      expect(mockDispatcher.emitDataCopied).toHaveBeenCalledWith('share-link');

      const genSpy = vi.spyOn(component as any, 'generateQrData').mockResolvedValue(undefined);
      await component.toggleQrKey(true);
      expect(component.qrIncludesKey()).toBe(true);
      expect(genSpy).toHaveBeenCalled();

      const stopAnimSpy = vi.spyOn(component, 'stopFountainAnimation').mockImplementation(() => {});
      component.showFountainModal.set(true);
      component.isFountainRevealed.set(true);
      component.closeFountainModal();
      expect(component.showFountainModal()).toBe(false);
      expect(component.isFountainRevealed()).toBe(false);
      expect(stopAnimSpy).toHaveBeenCalled();
    });

    it('should cover null fragment copyKey, transientPsbt frames, and modal closes', () => {
      mockSocketService.getCurrentFragment.mockReturnValueOnce(null);
      const copySpy = vi.spyOn(component as any, 'doCopy').mockImplementation(() => {});
      component.copyKey();
      expect(copySpy).not.toHaveBeenCalled();

      mockSocketService.roomState.set({ psbt: null, transientPsbt: 'musig_transient_b64' });
      component.exportFormat.set('ur');
      component.regenerateFrames();
      expect(mockUrService.generateFrames).toHaveBeenCalledWith('musig_transient_b64');

      component.closeLabelModal();
      expect(component.showLabelModal()).toBe(false);
      component.closeAddressLabelModal();
      expect(component.showAddressLabelModal()).toBe(false);
    });
  });

  describe('Descriptor Room Support', () => {
    const validXpubTest =
      'tpubDFH9dgzveyD8zTbPUFuLrGmCydNvxehyNdUXKJAQN8x4aZ4j6UZqGfnqFrD4NqyaTVGKbvEW54tsvPTK2UoSbCC1PJY8iCNiwTL3yZEHEQ2';
    const keyA = {
      fingerprint: 'aabbccdd',
      derivationPath: "m/48'/1'/0'/2'",
      xpub: validXpubTest,
      label: 'Vault A',
    };
    const keyB = {
      fingerprint: '11223344',
      derivationPath: "m/48'/1'/0'/2'",
      xpub: validXpubTest,
    };

    it('should update document title accurately for descriptor rooms', () => {
      mockSocketService.isDescriptorRoom.set(true);
      mockSocketService.descriptorPolicy.set({ scriptType: 'wsh-sortedmulti', threshold: 2, totalCosigners: 3 });
      mockSocketService.descriptorProgress.set({
        keyOriginsCount: 2,
        attestationsCount: 1,
        hasDescriptor: false,
        allAttested: false,
      });
      fixture.detectChanges();
      expect(mockTitleService.setTitle).toHaveBeenCalledWith(
        expect.stringContaining('2 Attestations Needed'),
      );

      mockSocketService.roomState.set({ ...mockSocketService.roomState(), isLocked: true });
      fixture.detectChanges();
      expect(mockTitleService.setTitle).toHaveBeenCalledWith(
        expect.stringContaining('Room Locked'),
      );

      mockSocketService.descriptorProgress.set({
        keyOriginsCount: 3,
        attestationsCount: 3,
        hasDescriptor: true,
        allAttested: true,
      });
      fixture.detectChanges();
      expect(mockTitleService.setTitle).toHaveBeenCalledWith(
        expect.stringContaining('Descriptor Verified'),
      );
    });

    it('should copy descriptor-specific nudge messages for missing key origins, attestations, and empty slots', async () => {
      const writeTextSpy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
      const alertSpy = vi.spyOn(component, 'openAlert');
      mockSocketService.isDescriptorRoom.set(true);

      // Before descriptor is published -> requests xpub
      mockSocketService.roomState.set({
        roomId: 'room-123',
        signerLabels: { aabbccdd: 'Alice' },
        canonicalDescriptor: null,
        descriptor: null,
      });
      component.nudgeSigner('aabbccdd');
      await Promise.resolve();
      expect(writeTextSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('Hardware key origin (xpub) needed from: Alice (aabbccdd)'),
      );
      expect(alertSpy).toHaveBeenCalledWith('Nudge Message Copied', expect.any(String));

      // Empty cosigner slot nudge (empty fingerprint)
      component.nudgeSigner('', 'Cosigner #2');
      await Promise.resolve();
      expect(writeTextSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('Hardware key origin (xpub) needed from: Cosigner #2'),
      );

      // After descriptor is published -> requests attestation
      mockSocketService.roomState.set({
        roomId: 'room-123',
        signerLabels: { aabbccdd: 'Alice' },
        canonicalDescriptor: 'wsh(sortedmulti(2,...))#12345678',
      });
      component.nudgeSigner('aabbccdd');
      await Promise.resolve();
      expect(writeTextSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('Descriptor attestation needed from: Alice (aabbccdd)'),
      );
    });

    it('should export CSV with descriptor_ prefix in descriptor rooms', () => {
      mockSocketService.isDescriptorRoom.set(true);
      mockSocketService.roomState.set({ roomId: 'desc-999' });
      mockSocketService.getSettlementCsvData.mockReturnValue('fingerprint,xpub\naabbccdd,tpub...');

      const linkObj = { click: vi.fn(), setAttribute: vi.fn() } as any;
      vi.spyOn(document, 'createElement').mockReturnValue(linkObj);
      vi.spyOn(document.body, 'appendChild').mockImplementation(() => null as any);
      vi.spyOn(document.body, 'removeChild').mockImplementation(() => null as any);
      vi.spyOn(window.URL, 'createObjectURL').mockReturnValue('blob:desc-csv');

      component.downloadCsv();

      expect(linkObj.setAttribute).toHaveBeenCalledWith(
        'download',
        expect.stringMatching(/^descriptor_desc-999_\d{4}-\d{2}-\d{2}\.csv$/),
      );
    });

    it('should prepare BBQr and UR text frames for external-json and multipath descriptor QR targets', () => {
      const built = DescriptorUtils.buildCanonicalDescriptor(2, [keyA, keyB], 'wsh-sortedmulti');
      mockSocketService.isDescriptorRoom.set(true);
      mockSocketService.roomState.set({
        roomId: 'room-123',
        roomName: 'Treasury Multisig',
        canonicalDescriptor: built.canonicalDescriptor,
      });

      // Default opens with BBQr and external-json
      component.openFountainModal();
      expect(component.exportFormat()).toBe('bbqr');
      expect(component.showFountainModal()).toBe(true);

      const expectedExternal = DescriptorUtils.toExternalDescriptorExport(
        built.canonicalDescriptor,
        'Treasury Multisig',
      ).externalDescriptor;
      expect(mockUrService.generateBBQrTextFrames).toHaveBeenCalledWith(expectedExternal, 'U');
      expect(mockDispatcher.emitModalView).toHaveBeenCalledWith('Export Descriptor (Air-Gapped)');

      // Switch to multipath target while revealed restarts animation
      const startAnimSpy = vi.spyOn(component, 'startFountainAnimation').mockImplementation(() => {});
      component.isFountainRevealed.set(true);
      component.setDescriptorQrTarget('multipath');
      expect(component.descriptorQrTarget()).toBe('multipath');
      expect(mockUrService.generateBBQrTextFrames).toHaveBeenLastCalledWith(
        built.canonicalDescriptor,
        'U',
      );
      expect(startAnimSpy).toHaveBeenCalled();

      // Switch to UR format
      component.setExportFormat('ur');
      expect(mockUrService.generateUrTextFrames).toHaveBeenCalledWith(built.canonicalDescriptor);

      // Toggle reveal logs Descriptor QR
      component.isFountainRevealed.set(false);
      component.toggleFountainReveal();
      expect(mockSocketService.logAction).toHaveBeenCalledWith(
        'Privacy Toggle',
        'Revealed UR Descriptor QR',
      );
    });

    it('should route scanned text fragments to descriptorRoomView in descriptor rooms', () => {
      mockSocketService.isDescriptorRoom.set(true);
      const stopSpy = vi.spyOn(component, 'stopScanner').mockImplementation(() => {});
      const handleImportSpy = vi.fn().mockResolvedValue(undefined);
      (component as any).descriptorRoomView = { handleImportedKeyData: handleImportSpy };

      mockUrService.processTextFragment.mockReturnValue(`[aabbccdd/48h/1h/0h/2h]${validXpubTest}`);
      component.handleScanResult('UR:BYTES/1-1/MOCK');

      expect(mockUrService.processTextFragment).toHaveBeenCalledWith('UR:BYTES/1-1/MOCK');
      expect(stopSpy).toHaveBeenCalled();
      expect(handleImportSpy).toHaveBeenCalledWith(
        `[aabbccdd/48h/1h/0h/2h]${validXpubTest}`,
        'scan',
      );
    });

    it('should emit descriptorVerified webhook once when embedded coordinator reaches full attestation', async () => {
      const built = DescriptorUtils.buildCanonicalDescriptor(2, [keyA, keyB], 'wsh-sortedmulti');
      vi.spyOn(component, 'isEmbedded', 'get').mockReturnValue(true);
      vi.spyOn(component as any, 'getBase64Logo').mockResolvedValue(null);
      mockSocketService.isCoordinator.mockReturnValue(true);
      mockSocketService.isDescriptorRoom.set(true);
      mockSocketService.descriptorPolicy.set({
        scriptType: 'wsh-sortedmulti',
        threshold: 2,
        totalCosigners: 2,
      });
      mockSocketService.keyOrigins.set([keyA, keyB]);
      mockSocketService.attestations.set({
        aabbccdd: { fingerprint: 'aabbccdd', canonicalChecksum: built.checksum },
        '11223344': { fingerprint: '11223344', canonicalChecksum: built.checksum },
      });
      mockSocketService.roomState.set({
        roomId: 'room-123',
        expectedPass: 'secret-pass',
        canonicalDescriptor: built.canonicalDescriptor,
      });
      mockSocketService.descriptorProgress.set({
        keyOriginsCount: 2,
        attestationsCount: 2,
        hasDescriptor: true,
        allAttested: true,
      });

      fixture.detectChanges();
      await Promise.resolve();
      await Promise.resolve();

      expect(mockDispatcher.emitDescriptorVerified).toHaveBeenCalledWith(
        expect.objectContaining({
          descriptor: built.canonicalDescriptor,
          checksum: built.checksum,
          auditLogCsv: 'audit,csv',
          descriptorCsv: 'csv,data',
          auditPdfUri: 'mock-data-uri',
          roomState: expect.not.objectContaining({ expectedPass: expect.anything() }),
        }),
      );
    });
  });
});