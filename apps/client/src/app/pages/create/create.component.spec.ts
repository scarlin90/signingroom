import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CreateComponent } from './create.component';
import { Router, ActivatedRoute } from '@angular/router';
import { Title, Meta } from '@angular/platform-browser';
import { SocketService } from '../../services/socket/socket.service';
import { UrService } from '../../services/ur/ur.service';
import { WidgetDispatcherService } from '../../services/widget-dispatcher/widget-dispatcher.service';
import { EncryptionEngine, PsbtUtils } from '@signing-room/sdk';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Html5Qrcode } from 'html5-qrcode';

// --- MOCKS ---
vi.mock('html5-qrcode', () => ({
  Html5Qrcode: vi.fn(function () {
    return {
      start: vi.fn().mockResolvedValue(undefined),
      getState: vi.fn().mockReturnValue(2), // 2 = SCANNING state
      stop: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn(),
    };
  }),
  Html5QrcodeSupportedFormats: { QR_CODE: 0 },
}));

describe('CreateComponent', () => {
  let component: CreateComponent;
  let fixture: ComponentFixture<CreateComponent>;

  let mockRouter: any;
  let mockActivatedRoute: any;
  let mockSocketService: any;
  let mockUrService: any;
  let mockDispatcherService: any;
  let mockTitle: any;
  let mockMeta: any;

  let mockEncryptionEngine: {
    encrypt: ReturnType<typeof vi.fn>;
    decrypt: ReturnType<typeof vi.fn>;
  };

  function mockWindowParent() {
    const originalParent = window.parent;
    const postMessageSpy = vi.fn();
    Object.defineProperty(window, 'parent', {
      value: { postMessage: postMessageSpy },
      writable: true,
      configurable: true,
    });
    return { originalParent, postMessageSpy };
  }

  function restoreWindowParent(originalParent: any) {
    Object.defineProperty(window, 'parent', {
      value: originalParent,
      writable: true,
      configurable: true,
    });
  }

  beforeEach(async () => {
    mockRouter = { navigate: vi.fn() };
    mockActivatedRoute = {
      snapshot: {
        queryParamMap: {
          get: vi.fn((key: string) => {
            if (key === 'view') return 'default';
            if (key === 'host') return 'https://trusted-host.com';
            return null;
          }),
        },
      },
    };

    mockEncryptionEngine = {
      encrypt: vi.fn().mockResolvedValue('encrypted-token-xyz'),
      decrypt: vi.fn(),
    };

    mockSocketService = {
      createDescriptorRoom: vi.fn(),
      sdk: {
        createRoom: vi.fn(),
      },
    };

    mockUrService = {
      resetDecoder: vi.fn(),
      processFragment: vi.fn(),
      lastScannedText: vi.fn(() => ''),
      scanError: vi.fn(() => ''),
      scanProgress: vi.fn(() => 0),
    };

    mockDispatcherService = { emitRoomCreated: vi.fn() };
    mockTitle = { setTitle: vi.fn() };
    mockMeta = { updateTag: vi.fn() };

    await TestBed.configureTestingModule({
      imports: [CreateComponent],
      providers: [
        { provide: Router, useValue: mockRouter },
        { provide: ActivatedRoute, useValue: mockActivatedRoute },
        { provide: SocketService, useValue: mockSocketService },
        { provide: UrService, useValue: mockUrService },
        { provide: WidgetDispatcherService, useValue: mockDispatcherService },
        { provide: Title, useValue: mockTitle },
        { provide: Meta, useValue: mockMeta },
      ],
    })
      .overrideComponent(CreateComponent, {
        set: { providers: [{ provide: EncryptionEngine, useValue: mockEncryptionEngine }] },
      })
      .compileComponents();

    fixture = TestBed.createComponent(CreateComponent);
    component = fixture.componentInstance;
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('Initialization and Context', () => {
    it('should detect embedded iframes and notify the host parent window', () => {
      const { originalParent, postMessageSpy } = mockWindowParent();
      fixture.detectChanges();
      expect(component.isEmbedded).toBe(true);
      expect(postMessageSpy).toHaveBeenCalledWith(
        { type: 'SIGNING_ROOM_EVENT', action: 'WIDGET_READY' },
        'https://trusted-host.com',
      );
      restoreWindowParent(originalParent);
    });

    it('should correctly set isEmbedded to false when loaded as the top-level window', () => {
      const originalParent = window.parent;
      Object.defineProperty(window, 'parent', { value: window, writable: true, configurable: true });
      component.ngOnInit();
      expect(component.isEmbedded).toBe(false);
      restoreWindowParent(originalParent);
    });
  });

  describe('PSBT File Processing and Analysis', () => {
    it('should correctly parse standard Base64 PSBT text files', async () => {
      const mockContent = 'cHNidGZha2ViYXNlNjQ=';
      const buffer = new Uint8Array(mockContent.split('').map((c) => c.charCodeAt(0))).buffer;
      const file = {
        name: 'tx.txt',
        type: 'text/plain',
        arrayBuffer: () => Promise.resolve(buffer),
      } as unknown as File;
      const event = { target: { files: [file] } };

      const analyzeSpy = vi.spyOn(component, 'analyzeRawHex').mockImplementation(() => {});

      await component.onFileSelected(event);

      expect(component.psbtFile()).toBe(file);
      expect(component.errorMessage()).toBeNull();
      expect(component.rawHex).toBe(mockContent);
      expect(analyzeSpy).toHaveBeenCalledWith(mockContent);
    });

    it('should detect and convert binary PSBT files automatically', async () => {
      const binaryContent = new Uint8Array([0x70, 0x73, 0x62, 0x74, 0xff, 0x01, 0x0a]);
      const file = {
        name: 'tx.psbt',
        type: 'application/octet-stream',
        arrayBuffer: () => Promise.resolve(binaryContent.buffer),
      } as unknown as File;
      const event = { target: { files: [file] } };

      const analyzeSpy = vi.spyOn(component, 'analyzeRawHex').mockImplementation(() => {});

      await component.onFileSelected(event);

      expect(component.rawHex).toBe('70736274ff010a');
      expect(analyzeSpy).toHaveBeenCalledWith('70736274ff010a');
    });

    it('should update analysis state when PSBT is valid', () => {
      const mockAnalysis = {
        signerCount: 2,
        amountBtc: 1.5,
        networkFeeSat: 500,
        outputCount: 2,
        detectedNetwork: 'testnet',
      };
      vi.spyOn(PsbtUtils, 'analyze').mockReturnValue(mockAnalysis as any);

      component.analyzeRawHex('valid_psbt_data');

      expect(component.psbtAnalysis()).toEqual(mockAnalysis);
      expect(component.errorMessage()).toBeNull();
    });

    it('should handle invalid PSBT payloads and emit to host if embedded', () => {
      const { originalParent, postMessageSpy } = mockWindowParent();
      component.isEmbedded = true;
      component.expectedHost = 'https://trusted-host.com';
      vi.spyOn(PsbtUtils, 'analyze').mockReturnValue(null);

      component.analyzeRawHex('invalid_data');

      expect(component.psbtAnalysis()).toBeNull();
      expect(component.errorMessage()).toContain('Invalid PSBT format');
      expect(postMessageSpy).toHaveBeenCalledWith(
        {
          type: 'SIGNING_ROOM_EVENT',
          action: 'signingError',
          payload: { code: 'PSBT_INVALID', message: 'Failed to parse PSBT data.' },
        },
        'https://trusted-host.com',
      );
      restoreWindowParent(originalParent);
    });

    it('should catch arrayBuffer errors during onFileSelected', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const file = {
        name: 'tx.txt',
        type: 'text/plain',
        arrayBuffer: () => Promise.reject(new Error('Buffer failed')),
      } as unknown as File;

      const event = { target: { files: [file] } };
      await component.onFileSelected(event);
      expect(consoleSpy).toHaveBeenCalledWith(new Error('Buffer failed'));
    });

    it('should return early from onFileSelected if no file is present', async () => {
      const event = { target: { files: [] } };
      await component.onFileSelected(event);
      expect(component.psbtFile()).toBeNull();
    });

    it('should return early from analyzeRawHex if data is missing or too short', () => {
      const analyzeSpy = vi.spyOn(PsbtUtils, 'analyze');
      component.analyzeRawHex('');
      component.analyzeRawHex('short');
      expect(analyzeSpy).not.toHaveBeenCalled();
    });
  });

  describe('Ceremony Orchestration (Rooms)', () => {
    it('should securely launch a room, store tokens, and navigate', async () => {
      const mockPayload = {
        payload: {
          localData: { roomId: 'room-123', encryptionKey: 'key-abc' },
          httpPayload: { adminToken: 'token-xyz' },
        },
        defaultRoleToken: 'role-token-abc'
      };
      
      mockSocketService.sdk.createRoom.mockResolvedValue(mockPayload);

      component.rawHex = 'psbt-data';
      component.selectedNetwork.set('testnet');

      await component.launchRoom();

      expect(mockEncryptionEngine.encrypt).toHaveBeenCalledWith('token-xyz', 'key-abc');
      expect(sessionStorage.getItem('admin_token_room-123')).toBe('encrypted-token-xyz');
      expect(mockDispatcherService.emitRoomCreated).toHaveBeenCalledWith(
        'room-123',
        'testnet',
        'psbt',
      );

      expect(mockRouter.navigate).toHaveBeenCalledWith(['/room', 'room-123'], {
        fragment: 'key-abc:role-token-abc',
        queryParamsHandling: 'preserve',
      });
      expect(component.isLoading()).toBe(false);
    });

    it('should allow manual joining and strip trailing fragments correctly', () => {
      component.manualRoomId = 'room-999';
      component.manualKey = 'hash#secret-key';
      component.joinRoom();
      expect(mockRouter.navigate).toHaveBeenCalledWith(['/room', 'room-999'], { 
        fragment: 'secret-key',
        queryParamsHandling: 'preserve',
      });
    });

    it('should catch errors during launchRoom and stop loading', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockSocketService.sdk.createRoom.mockRejectedValue(new Error('Creation failed'));
      await component.launchRoom();
      expect(consoleSpy).toHaveBeenCalledWith(new Error('Creation failed'));
      expect(component.isLoading()).toBe(false);
    });

    it('should join room correctly when manualKey has no hash fragment', () => {
      component.manualRoomId = 'room-123';
      component.manualKey = 'clean-secret';
      component.joinRoom();
      expect(mockRouter.navigate).toHaveBeenCalledWith(['/room', 'room-123'], { 
        fragment: 'clean-secret',
        queryParamsHandling: 'preserve',
      });
    });

    it('should return early from joinRoom if manualRoomId or manualKey are missing', () => {
      component.manualRoomId = '';
      component.manualKey = 'secret-key';
      component.joinRoom();
      expect(mockRouter.navigate).not.toHaveBeenCalled();

      component.manualRoomId = 'room-123';
      component.manualKey = '';
      component.joinRoom();
      expect(mockRouter.navigate).not.toHaveBeenCalled();
    });
  });

  describe('UX Validation Helpers', () => {
    it('should flag network mismatches correctly', () => {
      component.selectedNetwork.set('bitcoin');

      component.psbtAnalysis.set({ detectedNetwork: 'testnet' } as any);
      expect(component.isNetworkMismatch()).toBe(true);

      component.psbtAnalysis.set({ detectedNetwork: 'bitcoin' } as any);
      expect(component.isNetworkMismatch()).toBe(false);
    });

    it('should flag unreasonably high fees', () => {
      component.psbtAnalysis.set({
        signerCount: 2,
        outputCount: 2,
        amountBtc: 1,
        networkFeeSat: 50000,
        estimatedVBytes: 208
      } as any);

      expect(component.isHighFee()).toBe(true);

      component.psbtAnalysis.set({
        signerCount: 2,
        outputCount: 2,
        amountBtc: 1,
        networkFeeSat: 5000,
        estimatedVBytes: 208
      } as any);
      
      expect(component.isHighFee()).toBe(false);
    });

    it('should return false for UX helpers if analysis is missing or fee is 0', () => {
      component.psbtAnalysis.set(null);
      expect(component.isNetworkMismatch()).toBe(false);
      expect(component.isHighFee()).toBe(false);

      component.psbtAnalysis.set({ networkFeeSat: 0 } as any);
      expect(component.isHighFee()).toBe(false);
    });

    it('should flag high fees correctly based on total percentage even if flat rate is low', () => {
      component.psbtAnalysis.set({
        signerCount: 2,
        outputCount: 2,
        networkFeeSat: 1000,
        amountBtc: 0.0001,
        estimatedVBytes: 208
      } as any);
      expect(component.isHighFee()).toBe(true);
    });
  });

  describe('Window Event Listeners (Widget Inject Mode)', () => {
    it('should reject messages from unauthorized origins', async () => {
      component.expectedHost = 'https://trusted-host.com';
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const badEvent = new MessageEvent('message', {
        origin: 'https://evil-site.com',
        data: { type: 'SIGNING_ROOM_COMMAND', action: 'LOAD_PSBT', payload: 'data' },
      });

      await component.onMessage(badEvent);
      expect(consoleSpy).toHaveBeenCalledWith('[Security] Blocked unauthorized postMessage from: https://evil-site.com');
    });

    it('should process LOAD_PSBT messages by simulating file uploads', async () => {
      component.expectedHost = 'https://trusted-host.com';
      mockActivatedRoute.snapshot.queryParamMap.get.mockReturnValue('signet');

      const fileSpy = vi.spyOn(component, 'onFileSelected').mockImplementation(async (e: any) => {
        if (e.preventDefault) e.preventDefault();
        if (e.stopPropagation) e.stopPropagation();
      });

      const goodEvent = new MessageEvent('message', {
        origin: 'https://trusted-host.com',
        data: { type: 'SIGNING_ROOM_COMMAND', action: 'LOAD_PSBT', payload: 'raw_psbt_payload' },
      });

      await component.onMessage(goodEvent);

      expect(component.selectedNetwork()).toBe('signet');
      expect(fileSpy).toHaveBeenCalled();
      expect(component.showCreateModal()).toBe(true);
    });

    it('should fallback to simple array if DataTransfer is undefined', async () => {
      const originalDataTransfer = globalThis.DataTransfer;
      (globalThis as any).DataTransfer = undefined; 

      component.expectedHost = 'https://trusted-host.com';
      const fileSpy = vi.spyOn(component, 'onFileSelected').mockImplementation(async () => {});

      const event = new MessageEvent('message', {
        origin: 'https://trusted-host.com',
        data: { type: 'SIGNING_ROOM_COMMAND', action: 'LOAD_PSBT', payload: 'test' },
      });

      await component.onMessage(event);

      expect(fileSpy).toHaveBeenCalled();
      const mockEventArg = fileSpy.mock.calls[0][0];

      expect(Array.isArray(mockEventArg.target.files)).toBe(true);
      globalThis.DataTransfer = originalDataTransfer;
    });

    it('should ignore window messages that are not LOAD_PSBT commands', async () => {
      const fileSpy = vi.spyOn(component, 'onFileSelected');
      component.expectedHost = 'https://trusted-host.com';

      await component.onMessage(new MessageEvent('message', { origin: 'https://trusted-host.com', data: { type: 'OTHER_TYPE' } }));
      expect(fileSpy).not.toHaveBeenCalled();

      await component.onMessage(new MessageEvent('message', { origin: 'https://trusted-host.com', data: { type: 'SIGNING_ROOM_COMMAND', action: 'OTHER_ACTION', payload: 'data' } }));
      expect(fileSpy).not.toHaveBeenCalled();

      await component.onMessage(new MessageEvent('message', { origin: 'https://trusted-host.com', data: { type: 'SIGNING_ROOM_COMMAND', action: 'LOAD_PSBT', payload: '' } }));
      expect(fileSpy).not.toHaveBeenCalled();
    });
  });

  describe('Optical Scanner Features', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should initialize html5-qrcode dynamically upon startScanner', async () => {
      component.startScanner();

      expect(component.isScanning()).toBe(true);
      expect(mockUrService.resetDecoder).toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(150); 

      expect(Html5Qrcode).toHaveBeenCalledWith('reader', expect.any(Object));
      expect(component.html5QrCode?.start).toHaveBeenCalled();
    });

    it('should route UR/B$ fountain codes through UrService and trigger analysis once complete', async () => {
      const analyzeSpy = vi.spyOn(component, 'analyzeRawHex').mockImplementation(() => {});
      mockUrService.processFragment.mockReturnValue('full_reconstructed_hex'); 

      await component.handleScanResult('UR:BYTES/xyz123');

      expect(mockUrService.processFragment).toHaveBeenCalledWith('UR:BYTES/xyz123');
      expect(component.rawHex).toBe('full_reconstructed_hex');
      expect(component.isScanning()).toBe(false);
      expect(analyzeSpy).toHaveBeenCalledWith('full_reconstructed_hex');
    });

    it('should route raw base64 codes directly to analysis', async () => {
      const analyzeSpy = vi.spyOn(component, 'analyzeRawHex').mockImplementation(() => {});

      await component.handleScanResult('cHNidGJhc2U2NA==');

      expect(mockUrService.processFragment).not.toHaveBeenCalled();
      expect(component.rawHex).toBe('cHNidGJhc2U2NA==');
      expect(analyzeSpy).toHaveBeenCalledWith('cHNidGJhc2U2NA==');
    });

    it('should gracefully stop scanning and clear the camera feed', async () => {
      component.startScanner();
      await vi.advanceTimersByTimeAsync(150);

      await component.safeStopScanner();

      expect(component.html5QrCode?.stop).toHaveBeenCalled();
      expect(component.html5QrCode?.clear).toHaveBeenCalled();
      expect(component.isScanning()).toBe(false);
    });

    it('should do nothing in handleScanResult if a UR fragment is incomplete', async () => {
      const analyzeSpy = vi.spyOn(component, 'analyzeRawHex');
      component.isScanning.set(true);
      mockUrService.processFragment.mockReturnValue(null);

      await component.handleScanResult('UR:BYTES/INCOMPLETE-FRAGMENT');

      expect(mockUrService.processFragment).toHaveBeenCalledWith('UR:BYTES/INCOMPLETE-FRAGMENT');
      expect(analyzeSpy).not.toHaveBeenCalled();
      expect(component.isScanning()).toBe(true);
    });
  });

  describe('Optical Scanner Edge Cases & Error Handling', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should handle early return in handleScanResult if already processing a scan', async () => {
      (component as any).isProcessingScan = true; 
      await component.handleScanResult('some_data');
      expect(mockUrService.processFragment).not.toHaveBeenCalled();
    });

    it('should catch errors in safeStopScanner and safely log them', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      component.html5QrCode = {
        getState: () => 2,
        stop: vi.fn().mockRejectedValue(new Error('Stop failed')),
        clear: vi.fn(),
      } as any;

      await component.safeStopScanner();

      expect(consoleSpy).toHaveBeenCalledWith('Camera stop error', new Error('Stop failed'));
      expect(component.isScanning()).toBe(false);
    });

    it('should delegate stopScanner to safeStopScanner', () => {
      const safeStopSpy = vi.spyOn(component, 'safeStopScanner').mockImplementation(async () => {});
      component.stopScanner();
      expect(safeStopSpy).toHaveBeenCalledTimes(1);
    });

    it('should log a warning every 60 frames if engine fails to lock', async () => {
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      component.startScanner();
      await vi.advanceTimersByTimeAsync(150);

      const mockHtml5QrCode = vi.mocked(Html5Qrcode).mock.results[0].value;
      const startCalls = mockHtml5QrCode.start.mock.calls;
      const errorCallback = startCalls[0][3]; 

      for (let i = 0; i < 60; i++) {
        errorCallback('Engine error\ndetails');
      }

      expect(consoleSpy).toHaveBeenCalledWith(
        '[Optical Debug] Frame 60 - Engine failing to lock:',
        'Engine error',
      );
    });

    it('should trigger fallback logic if high-res camera fails', async () => {
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const localStartMock = vi
        .fn()
        .mockRejectedValueOnce(new Error('High-res failed'))
        .mockResolvedValueOnce(undefined);

      vi.mocked(Html5Qrcode).mockImplementation(function () {
        return {
          start: localStartMock,
          getState: vi.fn().mockReturnValue(2),
          stop: vi.fn().mockResolvedValue(undefined),
          clear: vi.fn(),
        } as any;
      });

      component.startScanner();
      await vi.advanceTimersByTimeAsync(150);

      expect(consoleSpy).toHaveBeenCalledWith(
        'High-res camera start failed. Falling back to standard resolution...',
        new Error('High-res failed'),
      );
      expect(localStartMock).toHaveBeenCalledTimes(2);
    });

    it('should safely shutdown scanner if fallback camera also fails', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const stopSpy = vi.spyOn(component, 'stopScanner').mockImplementation(() => {});

      const localStartMock = vi
        .fn()
        .mockRejectedValueOnce(new Error('High-res failed'))
        .mockRejectedValueOnce(new Error('Fallback failed'));

      vi.mocked(Html5Qrcode).mockImplementation(function () {
        return {
          start: localStartMock,
          getState: vi.fn().mockReturnValue(2),
          stop: vi.fn().mockResolvedValue(undefined),
          clear: vi.fn(),
        } as any;
      });

      component.startScanner();
      await vi.advanceTimersByTimeAsync(150);

      expect(consoleSpy).toHaveBeenCalledWith(
        'Fallback camera start also failed:',
        new Error('Fallback failed'),
      );
      expect(stopSpy).toHaveBeenCalledTimes(1);
    });

    it('should execute the success and error callbacks passed to the scanner engines', async () => {
      const handleScanSpy = vi.spyOn(component, 'handleScanResult').mockImplementation(async () => {});
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      component.startScanner();
      await vi.advanceTimersByTimeAsync(150);

      const mockHtml5QrCode = vi.mocked(Html5Qrcode).mock.results[0].value;
      const startCalls = mockHtml5QrCode.start.mock.calls;

      const highResSuccessCallback = startCalls[0][2];
      highResSuccessCallback('mock_high_res_scan');
      expect(handleScanSpy).toHaveBeenCalledWith('mock_high_res_scan');

      const localStartMock = vi
        .fn()
        .mockRejectedValueOnce(new Error('High-res fail'))
        .mockResolvedValueOnce(undefined);

      vi.mocked(Html5Qrcode).mockImplementation(function () {
        return { start: localStartMock, getState: vi.fn(), stop: vi.fn(), clear: vi.fn() } as any;
      });

      component.startScanner();
      await vi.advanceTimersByTimeAsync(150);

      const fallbackCalls = localStartMock.mock.calls;

      const fallbackSuccessCallback = fallbackCalls[1][2];
      fallbackSuccessCallback('mock_fallback_scan');
      expect(handleScanSpy).toHaveBeenCalledWith('mock_fallback_scan');

      const fallbackErrorCallback = fallbackCalls[1][3];
      fallbackErrorCallback('fatal error');
      expect(consoleErrorSpy).toHaveBeenCalledWith('Fallback camera failed to start.');
    });
  });

  describe('Helper Methods & State Clearing', () => {
    it('should clear PSBT state correctly via clearPsbt()', () => {
      component.psbtFile.set(new File([], 'test.psbt'));
      component.rawHex = 'dummy_hex';
      component.psbtAnalysis.set({ amountBtc: 1 } as any);
      component.errorMessage.set('Previous error');

      component.clearPsbt();

      expect(component.psbtFile()).toBeNull();
      expect(component.rawHex).toBe('');
      expect(component.psbtAnalysis()).toBeNull();
      expect(component.errorMessage()).toBeNull();
    });

    it('should delegate emitRoomCreated to the dispatcher', () => {
      component.emitRoomCreated('room-123', 'testnet');
      expect(mockDispatcherService.emitRoomCreated).toHaveBeenCalledWith('room-123', 'testnet');
    });
  });

  describe('Descriptor Room Creation & Validation', () => {
    const validXpubMain =
      'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8';
    const validXpubTest =
      'tpubDFH9dgzveyD8zTbPUFuLrGmCydNvxehyNdUXKJAQN8x4aZ4j6UZqGfnqFrD4NqyaTVGKbvEW54tsvPTK2UoSbCC1PJY8iCNiwTL3yZEHEQ2';

    const validTestnetDescriptor = `wsh(sortedmulti(2,[aabbccdd/48h/1h/0h/2h]${validXpubTest}/<0;1>/*,[11223344/48h/1h/0h/2h]${validXpubTest}/<0;1>/*))`;
    const validMainnetDescriptor = `wsh(sortedmulti(2,[aabbccdd/48h/0h/0h/2h]${validXpubMain}/<0;1>/*,[11223344/48h/0h/0h/2h]${validXpubMain}/<0;1>/*))`;
    const mixedNetworkDescriptor = `wsh(sortedmulti(2,[aabbccdd/48h/0h/0h/2h]${validXpubMain}/<0;1>/*,[11223344/48h/1h/0h/2h]${validXpubTest}/<0;1>/*))`;

    it('should manage script types, cosigner clamping, and fixed MuSig2 quorum', () => {
      // Standard wsh-sortedmulti defaults
      expect(component.selectedScriptType()).toBe('wsh-sortedmulti');
      expect(component.maxAllowedCosigners()).toBe(20);
      expect(component.isFixedQuorum()).toBe(false);

      // Exceeding max keys clamps down when switching to Legacy (max 15)
      component.updateTotalCosigners(18);
      expect(component.totalCosigners()).toBe(18);
      component.selectScriptType('sh-sortedmulti');
      expect(component.maxAllowedCosigners()).toBe(15);
      expect(component.totalCosigners()).toBe(15);

      // Clamping lower bound and threshold synchronization
      component.updateTotalCosigners(1);
      expect(component.totalCosigners()).toBe(2);
      component.updateQuorumThreshold(5);
      expect(component.quorumThreshold()).toBe(2);

      // MuSig2 enforces N-of-N fixed quorum
      component.updateTotalCosigners(4);
      component.selectScriptType('tr-musig');
      expect(component.isFixedQuorum()).toBe(true);
      expect(component.quorumThreshold()).toBe(4);
      component.updateTotalCosigners(3);
      expect(component.quorumThreshold()).toBe(3);

      // Custom mode
      component.selectScriptType('custom');
      expect(component.isCustomMode()).toBe(true);
    });

    it('should validate custom descriptors and detect mainnet, testnet, and mixed key networks', () => {
      component.selectScriptType('custom');
      expect(component.customDescriptorPreview()).toBeNull();
      expect(component.detectedDescriptorNetwork()).toBeNull();
      expect(component.isDescriptorNetworkMismatch()).toBe(false);

      // Invalid descriptor syntax
      component.customDescriptorInput.set('not-a-valid-descriptor');
      expect(component.customDescriptorPreview()?.valid).toBe(false);

      // Valid syntax but missing key origins
      component.customDescriptorInput.set('addr(tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx)');
      const noOriginPreview = component.customDescriptorPreview();
      expect(noOriginPreview?.valid).toBe(false);
      if (noOriginPreview && !noOriginPreview.valid) {
        expect(noOriginPreview.error).toContain('at least one key origin');
      }

      // Valid testnet descriptor on bitcoin mainnet -> network mismatch
      component.selectedNetwork.set('bitcoin');
      component.customDescriptorInput.set(validTestnetDescriptor);
      const validPreview = component.customDescriptorPreview();
      expect(validPreview?.valid).toBe(true);
      if (validPreview && validPreview.valid) {
        expect(validPreview.cosignerCount).toBe(2);
        expect(validPreview.checksum).toHaveLength(8);
      }
      expect(component.detectedDescriptorNetwork()).toBe('testnet');
      expect(component.isDescriptorNetworkMismatch()).toBe(true);

      // Switch to testnet -> mismatch clears
      component.selectedNetwork.set('testnet');
      expect(component.isDescriptorNetworkMismatch()).toBe(false);

      // Mainnet descriptor on signet -> mismatch
      component.selectedNetwork.set('signet');
      component.customDescriptorInput.set(validMainnetDescriptor);
      expect(component.detectedDescriptorNetwork()).toBe('bitcoin');
      expect(component.isDescriptorNetworkMismatch()).toBe(true);

      // Mixed mainnet + testnet keys -> always mismatch
      component.selectedNetwork.set('bitcoin');
      component.customDescriptorInput.set(mixedNetworkDescriptor);
      expect(component.detectedDescriptorNetwork()).toBe('mixed');
      expect(component.isDescriptorNetworkMismatch()).toBe(true);
    });

    it('should launch a standard descriptor room, store encrypted admin token, and navigate', async () => {
      mockSocketService.createDescriptorRoom.mockResolvedValue({
        payload: {
          localData: { roomId: 'desc-room-456', encryptionKey: 'desc-key-abc' },
          httpPayload: { adminToken: 'desc-admin-xyz' },
        },
        defaultRoleToken: 'desc-role-token',
      });

      component.selectedNetwork.set('signet');
      component.selectScriptType('wsh-sortedmulti');
      component.updateTotalCosigners(3);
      component.updateQuorumThreshold(2);

      await component.launchDescriptorRoom();

      expect(mockSocketService.createDescriptorRoom).toHaveBeenCalledWith(
        'signet',
        'Untitled Room',
        undefined,
        { scriptType: 'wsh-sortedmulti', threshold: 2, totalCosigners: 3 },
      );
      expect(mockEncryptionEngine.encrypt).toHaveBeenCalledWith('desc-admin-xyz', 'desc-key-abc');
      expect(sessionStorage.getItem('admin_token_desc-room-456')).toBe('encrypted-token-xyz');
      expect(mockDispatcherService.emitRoomCreated).toHaveBeenCalledWith(
        'desc-room-456',
        'signet',
        'descriptor',
      );
      expect(mockRouter.navigate).toHaveBeenCalledWith(['/room', 'desc-room-456'], {
        fragment: 'desc-key-abc:desc-role-token',
        queryParamsHandling: 'preserve',
      });
      expect(component.isLoading()).toBe(false);
    });

    it('should launch a custom descriptor room with checksummed initialDescriptor and handle errors', async () => {
      component.selectScriptType('custom');
      component.customDescriptorInput.set('');

      // Rejects launch when custom descriptor is empty/invalid
      await component.launchDescriptorRoom();
      expect(component.descriptorError()).toBeTruthy();
      expect(mockSocketService.createDescriptorRoom).not.toHaveBeenCalled();

      // Valid custom descriptor launches with #checksum appended
      component.selectedNetwork.set('testnet');
      component.customDescriptorInput.set(validTestnetDescriptor);
      mockSocketService.createDescriptorRoom.mockResolvedValueOnce({
        payload: {
          localData: { roomId: 'custom-desc-789', encryptionKey: 'key-789' },
          httpPayload: { adminToken: 'admin-789' },
        },
        defaultRoleToken: null,
      });

      await component.launchDescriptorRoom();

      expect(mockSocketService.createDescriptorRoom).toHaveBeenCalledWith(
        'testnet',
        'Untitled Room',
        expect.stringMatching(/^wsh\(sortedmulti\(2,.*\)#[a-z0-9]{8}$/),
        { scriptType: 'custom', threshold: 0, totalCosigners: 2 },
      );
      expect(mockRouter.navigate).toHaveBeenCalledWith(['/room', 'custom-desc-789'], {
        fragment: 'key-789',
        queryParamsHandling: 'preserve',
      });

      // API failure sets descriptorError and stops loading
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockSocketService.createDescriptorRoom.mockRejectedValueOnce(new Error('Network down'));
      await component.launchDescriptorRoom();
      expect(component.descriptorError()).toBe('Failed to create descriptor room. Please try again.');
      expect(component.isLoading()).toBe(false);
      consoleSpy.mockRestore();
    });

    it('should handle LOAD_DESCRIPTOR window postMessage for string, invalid string, and structured object payloads', async () => {
      const { originalParent, postMessageSpy } = mockWindowParent();
      component.expectedHost = 'https://trusted-host.com';
      mockActivatedRoute.snapshot.queryParamMap.get.mockImplementation((key: string) =>
        key === 'network' ? 'testnet' : null,
      );

      // Invalid string descriptor posts DESCRIPTOR_INVALID error to parent
      await component.onMessage(
        new MessageEvent('message', {
          origin: 'https://trusted-host.com',
          data: {
            type: 'SIGNING_ROOM_COMMAND',
            action: 'LOAD_DESCRIPTOR',
            payload: 'bad-descriptor',
          },
        }),
      );
      expect(postMessageSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'SIGNING_ROOM_EVENT',
          action: 'signingError',
          payload: expect.objectContaining({ code: 'DESCRIPTOR_INVALID' }),
        }),
        'https://trusted-host.com',
      );
      expect(component.showCreateDescriptorModal()).toBe(false);

      // Valid string descriptor switches to custom mode and opens modal
      await component.onMessage(
        new MessageEvent('message', {
          origin: 'https://trusted-host.com',
          data: {
            type: 'SIGNING_ROOM_COMMAND',
            action: 'LOAD_DESCRIPTOR',
            payload: validTestnetDescriptor,
          },
        }),
      );
      expect(component.selectedNetwork()).toBe('testnet');
      expect(component.isCustomMode()).toBe(true);
      expect(component.customDescriptorInput()).toBe(validTestnetDescriptor);
      expect(component.showCreateDescriptorModal()).toBe(true);

      // Structured object payload configures policy & opens modal
      component.showCreateDescriptorModal.set(false);
      await component.onMessage(
        new MessageEvent('message', {
          origin: 'https://trusted-host.com',
          data: {
            type: 'SIGNING_ROOM_COMMAND',
            action: 'LOAD_DESCRIPTOR',
            payload: {
              network: 'signet',
              scriptType: 'tr-sortedmulti_a',
              totalCosigners: 5,
              threshold: 3,
            },
          },
        }),
      );
      expect(component.selectedNetwork()).toBe('signet');
      expect(component.selectedScriptType()).toBe('tr-sortedmulti_a');
      expect(component.totalCosigners()).toBe(5);
      expect(component.quorumThreshold()).toBe(3);
      expect(component.showCreateDescriptorModal()).toBe(true);

      restoreWindowParent(originalParent);
    });

    it('should handle fallback query params, hidden header in iframe, and LOAD_DESCRIPTOR object with descriptor override', async () => {
      // shouldHideHeader returns true when window.self !== window.top
      const originalTop = window.top;
      Object.defineProperty(window, 'top', {
        value: {},
        writable: true,
        configurable: true,
      });
      expect(component.shouldHideHeader).toBe(true);
      Object.defineProperty(window, 'top', {
        value: originalTop,
        writable: true,
        configurable: true,
      });

      // LOAD_DESCRIPTOR object payload with explicit descriptor string switches to custom mode
      component.expectedHost = 'https://trusted-host.com';
      component.showCreateDescriptorModal.set(false);
      await component.onMessage(
        new MessageEvent('message', {
          origin: 'https://trusted-host.com',
          data: {
            type: 'SIGNING_ROOM_COMMAND',
            action: 'LOAD_DESCRIPTOR',
            payload: {
              descriptor: validMainnetDescriptor,
            },
          },
        }),
      );
      expect(component.isCustomMode()).toBe(true);
      expect(component.customDescriptorInput()).toBe(validMainnetDescriptor);
      expect(component.showCreateDescriptorModal()).toBe(true);
    });

    it('should clamp out-of-range cosigner and threshold inputs safely', () => {
      component.selectScriptType('wsh-sortedmulti');
      component.updateTotalCosigners(999);
      expect(component.totalCosigners()).toBe(20);

      component.updateQuorumThreshold(0);
      expect(component.quorumThreshold()).toBe(1);

      component.updateQuorumThreshold(50);
      expect(component.quorumThreshold()).toBe(20);
    });
  });
});