import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DescriptorRoomViewComponent } from './descriptor-room-view.component';
import { SocketService } from '../../services/socket/socket.service';
import { ConfigService } from '../../services/config/config.service';
import { WidgetDispatcherService } from '../../services/widget-dispatcher/widget-dispatcher.service';
import { DescriptorUtils, KeyOriginRecord } from '@signing-room/sdk';

describe('DescriptorRoomViewComponent', () => {
  let component: DescriptorRoomViewComponent;
  let fixture: ComponentFixture<DescriptorRoomViewComponent>;

  let mockSocket: any;
  let mockConfigService: any;
  let mockDispatcher: any;

  const xpubTest =
    'tpubDFH9dgzveyD8zTbPUFuLrGmCydNvxehyNdUXKJAQN8x4aZ4j6UZqGfnqFrD4NqyaTVGKbvEW54tsvPTK2UoSbCC1PJY8iCNiwTL3yZEHEQ2';
  const xpubMain =
    'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8';

  const keyA: KeyOriginRecord = {
    fingerprint: 'aabbccdd',
    derivationPath: "m/48'/1'/0'/2'",
    xpub: xpubTest,
    label: 'Coldcard A',
  };

  const keyB: KeyOriginRecord = {
    fingerprint: '11223344',
    derivationPath: "m/48'/1'/0'/2'",
    xpub: xpubTest,
  };

  beforeEach(async () => {
    sessionStorage.clear();

    mockSocket = {
      roomState: signal<any>({
        roomId: 'desc-room-1',
        roomType: 'descriptor',
        network: 'testnet',
        signerLabels: { aabbccdd: 'Vault Key A' },
        keyOrigins: { aabbccdd: keyA },
        attestations: {},
        descriptor: null,
        canonicalDescriptor: null,
      }),
      descriptorPolicy: signal<any>({
        scriptType: 'wsh-sortedmulti',
        threshold: 2,
        totalCosigners: 2,
      }),
      descriptorProgress: signal<any>({
        keyOriginsCount: 1,
        attestationsCount: 0,
        hasDescriptor: false,
        allAttested: false,
      }),
      keyOrigins: signal<KeyOriginRecord[]>([keyA]),
      attestations: signal<Record<string, any>>({}),
      isCoordinator: signal<boolean>(false),
      isClosed: signal<boolean>(false),
      status: signal<string>('connected'),
      currentConstraints: signal<any>(null),
      publishDescriptor: vi.fn().mockResolvedValue(undefined),
      attestDescriptor: vi.fn().mockResolvedValue(undefined),
      uploadKeyOrigin: vi.fn().mockResolvedValue(undefined),
      firstReceiveAddress: signal<string | null>(null),
      getBsmsExport: vi.fn().mockReturnValue(null),
      getDescriptorChecksum: vi.fn((desc?: string) =>
        desc ? DescriptorUtils.getChecksum(desc) : null,
      ),
      buildCanonicalDescriptor: vi.fn((threshold: number, scriptType: any, records: any) =>
        DescriptorUtils.buildCanonicalDescriptor(threshold, records, scriptType),
      ),
      verifyKeyInDescriptor: vi.fn((record: any, desc?: string) =>
        desc ? DescriptorUtils.verifyKeyInDescriptor(desc, record) : false,
      ),
      parseKeyExport: vi.fn((rawText: string, scriptType?: any) =>
        DescriptorUtils.parseKeyExport(rawText, scriptType),
      ),
    };

    mockConfigService = {
      config: signal<any>({
        explorerUrl: 'https://mempool.space',
        features: {
          enableQrScanner: true,
        },
      }),
    };

    mockDispatcher = {
      emitDataCopied: vi.fn(),
      emitDownloadTriggered: vi.fn(),
      emitKeyOriginImported: vi.fn(),
      emitDescriptorViewChanged: vi.fn(),
      emitRoomCreated: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [DescriptorRoomViewComponent],
      providers: [
        { provide: SocketService, useValue: mockSocket },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: WidgetDispatcherService, useValue: mockDispatcher },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DescriptorRoomViewComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  describe('Initialization & Computed State', () => {
    it('should create and hydrate saved fingerprints from sessionStorage', async () => {
      sessionStorage.setItem('my_fps_desc-room-1', JSON.stringify(['aabbccdd']));

      const freshFixture = TestBed.createComponent(DescriptorRoomViewComponent);
      const freshComp = freshFixture.componentInstance;
      freshFixture.detectChanges();

      expect(freshComp).toBeTruthy();
      expect(freshComp.myFingerprints()).toEqual(['aabbccdd']);
    });

    it('should return expected script labels, badges, empty slots, and permissions', () => {
      expect(component.scriptTypeLabel()).toBe('Native SegWit · wsh(sortedmulti)');
      expect(component.scriptTypeBadge()).toBe('SEGWIT');
      expect(component.expectedCosigners()).toBe(2);
      expect(component.isRoomFullOfKeys()).toBe(false);
      expect(component.emptySlots()).toEqual([2]);
      expect(component.canUpload()).toBe(true);
      expect(component.canExport()).toBe(true);
      expect(component.canViewDetails()).toBe(true);

      mockSocket.descriptorPolicy.set({ scriptType: 'sh-wsh-sortedmulti' });
      expect(component.scriptTypeLabel()).toBe('Nested SegWit · sh(wsh(sortedmulti))');
      expect(component.scriptTypeBadge()).toBe('NESTED-SEGWIT');

      mockSocket.descriptorPolicy.set({ scriptType: 'sh-sortedmulti' });
      expect(component.scriptTypeLabel()).toBe('Legacy · sh(sortedmulti)');
      expect(component.scriptTypeBadge()).toBe('LEGACY');

      mockSocket.descriptorPolicy.set({ scriptType: 'tr-sortedmulti_a' });
      expect(component.scriptTypeLabel()).toBe('Taproot · tr(sortedmulti_a)');
      expect(component.scriptTypeBadge()).toBe('TAPROOT');

      mockSocket.descriptorPolicy.set({ scriptType: 'tr-musig' });
      expect(component.scriptTypeLabel()).toBe('Taproot MuSig2 · tr(musig)');
      expect(component.scriptTypeBadge()).toBe('MUSIG2');

      mockSocket.descriptorPolicy.set({ scriptType: 'custom' });
      expect(component.isCustomMode()).toBe(true);
      expect(component.scriptTypeLabel()).toBe('Custom Miniscript / Output Descriptor');
      expect(component.scriptTypeBadge()).toBe('CUSTOM');

      mockSocket.descriptorPolicy.set(null);
      expect(component.scriptTypeLabel()).toBe('Multisig Descriptor');
      expect(component.scriptTypeBadge()).toBe('BIP-380');

      // Restricted guest constraints
      mockSocket.currentConstraints.set({
        canContribute: false,
        canExportPayload: false,
        canViewDetails: false,
      });
      expect(component.canUpload()).toBe(false);
      expect(component.canExport()).toBe(false);
      expect(component.canViewDetails()).toBe(false);

      // Coordinator overrides restricted guest constraints
      mockSocket.isCoordinator.set(true);
      expect(component.canUpload()).toBe(true);
      expect(component.canExport()).toBe(true);
      expect(component.canViewDetails()).toBe(true);
    });

    it('should filter key origins by search query and format signer cards', () => {
      mockSocket.keyOrigins.set([keyA, keyB]);
      mockSocket.attestations.set({
        aabbccdd: { fingerprint: 'aabbccdd', canonicalChecksum: '12345678', verifiedAt: 100 },
      });

      expect(component.filteredKeyOrigins()).toHaveLength(2);

      component.keySearchQuery.set('vault key a');
      expect(component.filteredKeyOrigins()).toEqual([keyA]);

      component.keySearchQuery.set('11223344');
      expect(component.filteredKeyOrigins()).toEqual([keyB]);

      component.keySearchQuery.set('');
      const cards = component.descriptorSignerItems();
      expect(cards).toEqual([
        {
          fingerprint: 'aabbccdd',
          label: 'Vault Key A',
          isComplete: true,
          statusText: 'Attested',
          canNudge: false,
        },
        {
          fingerprint: '11223344',
          label: undefined,
          isComplete: false,
          statusText: 'Pending',
          canNudge: true,
        },
      ]);
    });

    it('should split xpubs and handle short xpubs safely', () => {
      expect(component.splitXpub('short')).toEqual({ prefix: '', body: 'short', suffix: '' });
      const parts = component.splitXpub(xpubTest);
      expect(parts.prefix).toBe(xpubTest.slice(0, 6));
      expect(parts.suffix).toBe(xpubTest.slice(-6));
      expect(`${parts.prefix}${parts.body}${parts.suffix}`).toBe(xpubTest);
    });
  });

  describe('Panel Interactions & Publishing', () => {
    it('should emit editLabel only when coordinator and emit nudge events', () => {
      const labelSpy = vi.fn();
      const nudgeSpy = vi.fn();
      const slotSpy = vi.fn();
      component.openLabelModal.subscribe(labelSpy);
      component.openNudgeModal.subscribe(nudgeSpy);
      component.openNudgeModal.subscribe(slotSpy);

      const item: SignerCardItem = { fingerprint: 'AABBCCDD', label: 'Key A', isComplete: false };

      // Non-coordinator ignored
      component.onEditSignerLabel(item);
      expect(labelSpy).not.toHaveBeenCalled();

      // Coordinator emits
      mockSocket.isCoordinator.set(true);
      component.onEditSignerLabel(item);
      expect(labelSpy).toHaveBeenCalledWith({ fingerprint: 'aabbccdd', currentLabel: 'Key A' });

      component.onNudgeSigner(item);
      expect(nudgeSpy).toHaveBeenCalledWith({ fingerprint: 'aabbccdd', label: 'Key A' });

      component.onNudgeEmptySlot(3);
      expect(slotSpy).toHaveBeenCalledWith({ fingerprint: '', label: 'Cosigner #3' });
    });

    it('should publish canonical descriptor when keys are collected and prompt before republishing if attested', async () => {
      mockSocket.keyOrigins.set([keyA, keyB]);
      expect(component.readyToPublish()).toBe(true);

      await component.publishFromCollectedKeys();
      expect(mockSocket.publishDescriptor).toHaveBeenCalledWith(
        expect.stringContaining('wsh(sortedmulti(2,'),
        expect.stringContaining('#'),
      );
      expect(component.isPublishing()).toBe(false);

      // Republish confirmation when attestations already exist
      const confirmSpy = vi.fn();
      component.openConfirm.subscribe(confirmSpy);
      mockSocket.attestations.set({ aabbccdd: { fingerprint: 'aabbccdd' } });

      await component.publishFromCollectedKeys();
      expect(confirmSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Republish Descriptor?',
          isDestructive: true,
        }),
      );

      // Execute the confirm action callback
      await confirmSpy.mock.calls[0][0].action();
      expect(mockSocket.publishDescriptor).toHaveBeenCalledTimes(2);
    });

    it('should show alert if building canonical descriptor fails', async () => {
      const alertSpy = vi.fn();
      component.openAlert.subscribe(alertSpy);
      mockSocket.keyOrigins.set([keyA]);
      mockSocket.descriptorPolicy.set({ scriptType: 'wsh-sortedmulti', threshold: 5, totalCosigners: 5 });
      vi.spyOn(DescriptorUtils, 'buildCanonicalDescriptor').mockImplementationOnce(() => {
        throw new Error('Bad threshold');
      });

      await component.publishFromCollectedKeys();
      expect(alertSpy).toHaveBeenCalledWith({
        title: 'Publish Failed',
        message: 'Bad threshold',
      });
    });
  });

  describe('Attestation, Copy, Download & Tabs', () => {
    it('should attest a valid key in the published descriptor and compute activeChecksum', async () => {
      const built = DescriptorUtils.buildCanonicalDescriptor(2, [keyA, keyB], 'wsh-sortedmulti');
      mockSocket.roomState.set({
        ...mockSocket.roomState(),
        canonicalDescriptor: built.canonicalDescriptor,
        keyOrigins: { aabbccdd: keyA, '11223344': keyB },
      });
      mockSocket.keyOrigins.set([keyA, keyB]);
      component.myFingerprints.set(['aabbccdd']);

      expect(component.activeDescriptor()).toBe(built.canonicalDescriptor);
      expect(component.activeChecksum()).toBe(built.checksum);
      expect(component.myAttestableKeys()).toEqual([keyA]);
      expect(component.unpublishedKeys()).toEqual([]);

      await component.attestKey('AABBCCDD');
      expect(mockSocket.attestDescriptor).toHaveBeenCalledWith(
        'aabbccdd',
        built.checksum,
        'Verified locally',
      );
      expect(component.isAttesting()).toBe(false);
    });

    it('should alert when verifying a key fails or attestDescriptor throws', async () => {
      const alertSpy = vi.fn();
      component.openAlert.subscribe(alertSpy);
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const built = DescriptorUtils.buildCanonicalDescriptor(2, [keyA, keyB], 'wsh-sortedmulti');
      mockSocket.roomState.set({
        ...mockSocket.roomState(),
        canonicalDescriptor: built.canonicalDescriptor,
        keyOrigins: { aabbccdd: { ...keyA, xpub: xpubMain } },
      });

      await component.attestKey('aabbccdd');
      expect(alertSpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Verification Failed' }),
      );

      // Valid key but socket throws
      mockSocket.roomState.set({
        ...mockSocket.roomState(),
        canonicalDescriptor: built.canonicalDescriptor,
        keyOrigins: { aabbccdd: keyA },
      });
      mockSocket.attestDescriptor.mockRejectedValueOnce(new Error('Attest error'));

      await component.attestKey('aabbccdd');
      expect(alertSpy).toHaveBeenCalledWith({
        title: 'Attestation Failed',
        message: 'Could not submit attestation.',
      });

      errSpy.mockRestore();
    });

    it('should copy descriptor and xpub to clipboard, trigger download, and switch details tabs', async () => {
      vi.useFakeTimers();
      const writeTextSpy = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: writeTextSpy },
        configurable: true,
      });

      const createUrlSpy = vi.fn().mockReturnValue('blob:mock-url');
      const revokeUrlSpy = vi.fn();
      window.URL.createObjectURL = createUrlSpy;
      window.URL.revokeObjectURL = revokeUrlSpy;

      const built = DescriptorUtils.buildCanonicalDescriptor(2, [keyA, keyB], 'wsh-sortedmulti');
      mockSocket.roomState.set({
        ...mockSocket.roomState(),
        canonicalDescriptor: built.canonicalDescriptor,
      });

      component.copyDescriptor();
      expect(writeTextSpy).toHaveBeenCalledWith(built.canonicalDescriptor);
      expect(component.copiedDescriptor()).toBe(true);
      expect(mockDispatcher.emitDataCopied).toHaveBeenCalledWith('canonical-descriptor');

      component.downloadDescriptor();
      expect(createUrlSpy).toHaveBeenCalled();
      expect(revokeUrlSpy).toHaveBeenCalledWith('blob:mock-url');
      expect(mockDispatcher.emitDownloadTriggered).toHaveBeenCalledWith('descriptor');

      component.copyXpub(keyA);
      expect(writeTextSpy).toHaveBeenCalledWith(`[aabbccdd/48h/1h/0h/2h]${xpubTest}`);
      expect(component.copiedXpub()).toBe('aabbccdd');
      expect(mockDispatcher.emitDataCopied).toHaveBeenCalledWith('key-xpub');

      vi.advanceTimersByTime(2100);
      expect(component.copiedDescriptor()).toBe(false);
      expect(component.copiedXpub()).toBeNull();

      component.setDetailsTab('raw');
      expect(component.detailsTab()).toBe('raw');
      expect(mockDispatcher.emitDescriptorViewChanged).toHaveBeenCalledWith('raw');

      vi.useRealTimers();
    });

    it('should derive firstReceiveAddress, copy it, and trigger BSMS download', () => {
      vi.useFakeTimers();
      const writeTextSpy = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: writeTextSpy },
        configurable: true,
      });

      const createUrlSpy = vi.fn().mockReturnValue('blob:mock-bsms-url');
      const revokeUrlSpy = vi.fn();
      window.URL.createObjectURL = createUrlSpy;
      window.URL.revokeObjectURL = revokeUrlSpy;

      const mockAddr = 'tb1qmockfirstreceiveaddress000000000000000000';
      const built = DescriptorUtils.buildCanonicalDescriptor(2, [keyA, keyB], 'wsh-sortedmulti');
      mockSocket.roomState.set({
        ...mockSocket.roomState(),
        canonicalDescriptor: built.canonicalDescriptor,
      });
      mockSocket.keyOrigins.set([keyA, keyB]);
      mockSocket.firstReceiveAddress.set(mockAddr);
      mockSocket.getBsmsExport.mockReturnValue(
        DescriptorUtils.toBsmsExport(built.canonicalDescriptor, mockAddr),
      );

      expect(component.firstReceiveAddress()).toBe(mockAddr);

      component.copyFirstAddress();
      expect(mockDispatcher.emitDataCopied).toHaveBeenCalledWith('first-receive-address');
      expect(writeTextSpy).toHaveBeenCalledWith(mockAddr);
      expect(component.copiedFirstAddress()).toBe(true);

      vi.advanceTimersByTime(2100);
      expect(component.copiedFirstAddress()).toBe(false);

      component.downloadBsms();
      expect(createUrlSpy).toHaveBeenCalled();
      expect(revokeUrlSpy).toHaveBeenCalledWith('blob:mock-bsms-url');
      expect(mockDispatcher.emitDownloadTriggered).toHaveBeenCalledWith('descriptor');

      // When firstReceiveAddress is null (e.g. custom mode)
      mockSocket.firstReceiveAddress.set(null);
      expect(component.firstReceiveAddress()).toBeNull();

      vi.useRealTimers();
    });
  });

  describe('Key Origin Import & Custom Descriptor Attestation', () => {
    it('should read keystore file via onKeyOriginFileSelected and upload parsed key origin', async () => {
      const inputEl = { value: 'file-path' };
      const file = {
        text: vi.fn().mockResolvedValue(`[11223344/48h/1h/0h/2h]${xpubTest}`),
      };

      await component.onKeyOriginFileSelected({ target: { files: [file], get value() { return inputEl.value; }, set value(v: string) { inputEl.value = v; } } });

      expect(inputEl.value).toBe('');
      expect(mockSocket.uploadKeyOrigin).toHaveBeenCalledWith({
        fingerprint: '11223344',
        derivationPath: "m/48'/1'/0'/2'",
        xpub: xpubTest,
      });
      expect(mockDispatcher.emitKeyOriginImported).toHaveBeenCalledWith(
        'upload',
        'key-origin',
        '11223344',
      );
      expect(component.myFingerprints()).toContain('11223344');
    });

    it('should handle unrecognized key exports, network mismatches, capacity limits, and duplicates', async () => {
      const alertSpy = vi.fn();
      component.openAlert.subscribe(alertSpy);

      await component.handleImportedKeyData('not-a-key');
      expect(alertSpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Unrecognized Key Export' }),
      );

      // Testnet key in bitcoin mainnet room
      mockSocket.roomState.set({ ...mockSocket.roomState(), network: 'bitcoin' });
      await component.handleImportedKeyData(`[11223344/48h/1h/0h/2h]${xpubTest}`);
      expect(alertSpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Network Mismatch' }),
      );

      // Mainnet key in testnet room
      mockSocket.roomState.set({ ...mockSocket.roomState(), network: 'testnet' });
      await component.handleImportedKeyData(`[11223344/48h/0h/0h/2h]${xpubMain}`);
      expect(alertSpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Network Mismatch' }),
      );

      // Duplicate fingerprint
      await component.handleImportedKeyData(`[aabbccdd/48h/1h/0h/2h]${xpubTest}`);
      expect(alertSpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Duplicate Fingerprint' }),
      );

      // Capacity reached
      mockSocket.keyOrigins.set([keyA, keyB]);
      await component.handleImportedKeyData(`[99887766/48h/1h/0h/2h]${xpubTest}`);
      expect(alertSpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Key Capacity Reached' }),
      );
    });

    it('should upload and attest key origin in custom descriptor mode', async () => {
      const alertSpy = vi.fn();
      component.openAlert.subscribe(alertSpy);

      const built = DescriptorUtils.buildCanonicalDescriptor(2, [keyA, keyB], 'wsh-sortedmulti');
      mockSocket.descriptorPolicy.set({ scriptType: 'custom' });
      mockSocket.roomState.set({
        ...mockSocket.roomState(),
        canonicalDescriptor: built.canonicalDescriptor,
      });

      await component.handleImportedKeyData(`[11223344/48h/1h/0h/2h]${xpubTest}`, 'scan');
      expect(mockSocket.uploadKeyOrigin).toHaveBeenCalled();
      expect(mockSocket.attestDescriptor).toHaveBeenCalledWith(
        '11223344',
        built.checksum,
        'Verified own key origin against custom descriptor',
      );
      expect(mockDispatcher.emitKeyOriginImported).toHaveBeenCalledWith(
        'scan',
        'attestation',
        '11223344',
      );

      // Already attested alert
      mockSocket.attestations.set({ '11223344': { fingerprint: '11223344' } });
      await component.handleImportedKeyData(`[11223344/48h/1h/0h/2h]${xpubTest}`, 'scan');
      expect(alertSpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Already Attested' }),
      );

      // Key mismatch alert
      mockSocket.attestations.set({});
      await component.handleImportedKeyData(`[99887766/48h/1h/0h/2h]${xpubTest}`, 'upload');
      expect(alertSpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Key Mismatch' }),
      );
    });
  });
});