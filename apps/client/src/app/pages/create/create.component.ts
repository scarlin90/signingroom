/*
 * Copyright (C) 2026 Stateless Research Ltd
 * Licensed under the GNU Affero General Public License v3.0
 */

import { Component, OnInit, signal, inject, HostListener, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterModule, ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import {
  PsbtUtils,
  PsbtAnalysis,
  EncryptionEngine,
  DescriptorScriptType,
  SigningRoomClient
} from '@signing-room/sdk';
import { ConfigService } from '../../services/config/config.service';

import {
  LucideCheck,
  LucideLoader2,
  LucideX,
  LucideUploadCloud,
  LucideFileJson,
  LucideAlertTriangle,
  LucideShield,
  LucideKey,
  LucideEye,
  LucideEyeOff,
  LucideQrCode,
  LucideEdit2,
} from '@lucide/angular';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { UrService } from '../../services/ur/ur.service';
import { WidgetDispatcherService } from '../../services/widget-dispatcher/widget-dispatcher.service';
import { SocketService } from '../../services/socket/socket.service';

const NETWORKS = ['bitcoin', 'testnet', 'signet'] as const;
type Network = (typeof NETWORKS)[number];

export type CreateScriptSelection = DescriptorScriptType | 'custom';

@Component({
  selector: 'app-create',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    FormsModule,
    LucideCheck,
    LucideLoader2,
    LucideX,
    LucideUploadCloud,
    LucideFileJson,
    LucideAlertTriangle,
    LucideShield,
    LucideEye,
    LucideEyeOff,
    LucideQrCode,
    LucideEdit2,
    LucideKey,
  ],
  templateUrl: './create.component.html',
  providers: [EncryptionEngine],
})
export class CreateComponent implements OnInit {
  public viewMode: 'default' | 'inject' | 'join' = 'default';
  public showManualRoomId = false;
  public showManualKey = false;
  public expectedHost = '';

  private socket = inject(SocketService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  public urService = inject(UrService);
  private dispatcher = inject(WidgetDispatcherService);
  private encryptionEngine = inject(EncryptionEngine);
  public readonly configService = inject(ConfigService);

  readonly networks = NETWORKS;

  public selectedNetwork = signal<Network>('bitcoin');
  public psbtFile = signal<File | null>(null);
  public psbtAnalysis = signal<PsbtAnalysis | null>(null);
  public rawHex = '';
  public showCreateModal = signal(false);
  public isLoading = signal(false);
  public errorMessage = signal<string | null>(null);

  // --- Descriptor Room ---
  public showCreateDescriptorModal = signal(false);
  public selectedScriptType = signal<CreateScriptSelection>('wsh-sortedmulti');
  public quorumThreshold = signal(2);
  public totalCosigners = signal(3);
  public customDescriptorInput = signal('');
  public descriptorError = signal<string | null>(null);

  public readonly scriptTypes: {
    value: CreateScriptSelection;
    label: string;
    hint: string;
    maxKeys: number;
    fixedQuorum?: boolean;
  }[] = [
    { value: 'sh-sortedmulti', label: 'Legacy', hint: 'sh(sortedmulti) · Max 15 keys', maxKeys: 15 },
    { value: 'sh-wsh-sortedmulti', label: 'Nested SegWit', hint: 'sh(wsh(sortedmulti)) · Max 15 keys', maxKeys: 15 },
    { value: 'wsh-sortedmulti', label: 'SegWit', hint: 'wsh(sortedmulti) · Max 20 keys', maxKeys: 20 },
    { value: 'tr-sortedmulti_a', label: 'Taproot', hint: 'tr(sortedmulti_a) · M-of-N (Max 100)', maxKeys: 100 },
    { value: 'tr-musig', label: 'Taproot MuSig2', hint: 'tr(musig) · N-of-N (Max 100)', maxKeys: 100, fixedQuorum: true },
    { value: 'custom', label: 'Custom', hint: 'Miniscript / Hybrid / Import', maxKeys: 100 },
  ];

  public isCustomMode = computed(() => this.selectedScriptType() === 'custom');

  public isFixedQuorum = computed(() => {
    const selected = this.scriptTypes.find((s) => s.value === this.selectedScriptType());
    return Boolean(selected?.fixedQuorum);
  });

  public maxAllowedCosigners = computed(() => {
    const selected = this.scriptTypes.find((s) => s.value === this.selectedScriptType());
    return selected?.maxKeys || 20;
  });

  public customDescriptorPreview = computed(() => {
    const raw = this.customDescriptorInput().trim();
    if (!raw) return null;
    const validation = SigningRoomClient.validateDescriptor(raw);
    if (!validation.valid) {
      return { valid: false as const, error: validation.error || 'Invalid descriptor.' };
    }
    const keys = SigningRoomClient.extractKeyOrigins(raw);
    if (keys.length === 0) {
      return {
        valid: false as const,
        error: 'Descriptor must include at least one key origin ([fingerprint/path]xpub) so cosigners can attest.',
      };
    }
    return {
      valid: true as const,
      checksum: validation.checksum!,
      cosignerCount: keys.length,
    };
  });

  // --- EMBED PROPERTIES ---
  public isEmbedded = false;
  public manualRoomId = '';
  public manualKey = '';

  isScanning = signal<boolean>(false);
  public html5QrCode: Html5Qrcode | null = null;

  @HostListener('window:message', ['$event'])
  async onMessage(event: MessageEvent) {
    if (this.expectedHost && event.origin !== this.expectedHost) {
      console.warn(`[Security] Blocked unauthorized postMessage from: ${event.origin}`);
      return;
    }

    if (event.data?.type === 'SIGNING_ROOM_COMMAND') {
      if (event.data.action === 'LOAD_DESCRIPTOR' && event.data.payload !== undefined) {
        const hostNetwork = this.route.snapshot.queryParamMap.get('network');
        const payload = event.data.payload;

        if (typeof payload === 'string') {
          if (hostNetwork) this.selectedNetwork.set(hostNetwork as any);
          this.selectScriptType('custom');
          this.customDescriptorInput.set(payload.trim());

          const preview = this.customDescriptorPreview();
          if (!preview?.valid) {
            window.parent.postMessage(
              {
                type: 'SIGNING_ROOM_EVENT',
                action: 'signingError',
                payload: {
                  code: 'DESCRIPTOR_INVALID',
                  message: preview?.error || 'Failed to parse output descriptor.',
                },
              },
              this.expectedHost,
            );
            return;
          }
        } else if (typeof payload === 'object' && payload !== null) {
          const targetNet = payload.network || hostNetwork;
          if (targetNet) this.selectedNetwork.set(targetNet as any);

          if (payload.scriptType) {
            this.selectScriptType(payload.scriptType);
          }
          if (payload.totalCosigners) {
            this.updateTotalCosigners(payload.totalCosigners);
          }
          if (payload.threshold) {
            this.updateQuorumThreshold(payload.threshold);
          }
          if (payload.descriptor) {
            this.selectScriptType('custom');
            this.customDescriptorInput.set(String(payload.descriptor).trim());
          }
        }

        this.showCreateDescriptorModal.set(true);
      }

      if (event.data.action === 'LOAD_PSBT' && event.data.payload) {
        const hostNetwork = this.route.snapshot.queryParamMap.get('network');
        if (hostNetwork) {
          this.selectedNetwork.set(hostNetwork as any);
        }

        const payloadString = event.data.payload.trim();

        const dummyFile = new File([payloadString], 'loaded_transaction.psbt.txt', {
          type: 'text/plain',
        });

        let files: any = [dummyFile];
        if (typeof DataTransfer !== 'undefined') {
          const dataTransfer = new DataTransfer();
          dataTransfer.items.add(dummyFile);
          files = dataTransfer.files;
        }

        const mockEvent = {
          target: { files: files },
          preventDefault: () => {},
          stopPropagation: () => {},
        };

        await this.onFileSelected(mockEvent as any);
        this.showCreateModal.set(true);
      }
    }
  }

  get shouldHideHeader(): boolean {
    if (typeof window !== 'undefined' && window.self !== window.top) {
      return true;
    }
    const params = this.route.snapshot.queryParamMap;
    return params.get('hideHeader') === 'true' || params.get('embedded') === 'true';
  }

  ngOnInit() {
    this.viewMode = (this.route.snapshot.queryParamMap.get('view') as any) || 'default';
    this.expectedHost = this.route.snapshot.queryParamMap.get('host') || '';

    if (typeof window !== 'undefined') {
      if (!this.expectedHost) {
        this.expectedHost = window.location.origin;
      }

      this.isEmbedded = window !== window.parent || window !== window.top;

      if (this.isEmbedded) {
        window.parent.postMessage(
          {
            type: 'SIGNING_ROOM_EVENT',
            action: 'WIDGET_READY',
          },
          this.expectedHost,
        );
      }
    }
  }

  clearPsbt() {
    this.psbtFile.set(null);
    this.rawHex = '';
    this.psbtAnalysis.set(null);
    this.errorMessage.set(null);
  }

  async launchRoom() {
    this.isLoading.set(true);
    try {
      const detectedProtocol = PsbtUtils.detectProtocol(this.rawHex);

      const { payload: createRoomPayload, defaultRoleToken } = await this.socket.sdk.createRoom(
        this.rawHex,
        this.selectedNetwork(),
        'Untitled Room',
        detectedProtocol,
      );

      const encryptedToken = await this.encryptionEngine.encrypt(
        createRoomPayload.httpPayload.adminToken,
        createRoomPayload.localData.encryptionKey,
      );

      sessionStorage.setItem(`admin_token_${createRoomPayload.localData.roomId}`, encryptedToken);
      this.dispatcher.emitRoomCreated(createRoomPayload.localData.roomId, this.selectedNetwork(), 'psbt');

      let fullFragment = encodeURIComponent(createRoomPayload.localData.encryptionKey);
      if (defaultRoleToken) {
        fullFragment += `:${encodeURIComponent(defaultRoleToken)}`;
      }

      this.router.navigate(['/room', createRoomPayload.localData.roomId], {
        fragment: fullFragment,
        queryParamsHandling: 'preserve',
      });
    } catch (e) {
      console.error(e);
    } finally {
      this.isLoading.set(false);
    }
  }

  selectScriptType(type: CreateScriptSelection) {
    this.selectedScriptType.set(type);
    this.descriptorError.set(null);
    if (type === 'custom') return;

    const max = this.maxAllowedCosigners();
    if (this.totalCosigners() > max) {
      this.totalCosigners.set(max);
    }
    if (type === 'tr-musig') {
      this.quorumThreshold.set(this.totalCosigners());
    }
  }

  updateTotalCosigners(n: number) {
    const max = this.maxAllowedCosigners();
    const clamped = Math.min(max, Math.max(2, Number(n) || 2));
    this.totalCosigners.set(clamped);
    if (this.selectedScriptType() === 'tr-musig' || this.quorumThreshold() > clamped) {
      this.quorumThreshold.set(clamped);
    }
  }

  updateQuorumThreshold(m: number) {
    const clamped = Math.min(this.totalCosigners(), Math.max(1, Number(m) || 1));
    this.quorumThreshold.set(clamped);
  }

  async launchDescriptorRoom() {
    this.descriptorError.set(null);

    let initialDescriptor: string | undefined;
    let total = this.totalCosigners();
    let threshold =
      this.selectedScriptType() === 'tr-musig'
        ? total
        : Math.min(Math.max(1, this.quorumThreshold()), total);

    if (this.isCustomMode()) {
      const preview = this.customDescriptorPreview();
      if (!preview || !preview.valid) {
        this.descriptorError.set(
          preview?.error || 'Paste a valid Bitcoin output descriptor with key origins.',
        );
        return;
      }
      initialDescriptor = SigningRoomClient.addDescriptorChecksum(this.customDescriptorInput().trim());
      total = preview.cosignerCount;
      threshold = 0;
    }

    this.isLoading.set(true);
    try {
      const { payload: createRoomPayload, defaultRoleToken } =
        await this.socket.createDescriptorRoom(
          this.selectedNetwork(),
          'Untitled Room',
          initialDescriptor,
          { scriptType: this.selectedScriptType(), threshold, totalCosigners: total },
        );

      const encryptedToken = await this.encryptionEngine.encrypt(
        createRoomPayload.httpPayload.adminToken,
        createRoomPayload.localData.encryptionKey,
      );

      sessionStorage.setItem(`admin_token_${createRoomPayload.localData.roomId}`, encryptedToken);
      this.dispatcher.emitRoomCreated(createRoomPayload.localData.roomId, this.selectedNetwork(), 'descriptor');

      let fullFragment = encodeURIComponent(createRoomPayload.localData.encryptionKey);
      if (defaultRoleToken) {
        fullFragment += `:${encodeURIComponent(defaultRoleToken)}`;
      }

      this.router.navigate(['/room', createRoomPayload.localData.roomId], {
        fragment: fullFragment,
        queryParamsHandling: 'preserve',
      });
    } catch (e) {
      console.error(e);
      this.descriptorError.set('Failed to create descriptor room. Please try again.');
    } finally {
      this.isLoading.set(false);
    }
  }

  joinRoom() {
    if (this.manualRoomId && this.manualKey) {
      const cleanKey = this.manualKey.includes('#') ? this.manualKey.split('#')[1] : this.manualKey;

      this.router.navigate(['/room', this.manualRoomId.trim()], {
        fragment: cleanKey.trim(),
        queryParamsHandling: 'preserve',
      });
    }
  }

  async onFileSelected(event: any) {
    const file = event.target.files[0];
    if (!file) return;

    this.psbtFile.set(file);
    this.errorMessage.set(null);

    try {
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

      this.rawHex = content;
      this.analyzeRawHex(content);
    } catch (e) {
      console.error(e);
    }
  }

  analyzeRawHex(data: string) {
    if (!data || data.length < 10) return;

    const analysis = PsbtUtils.analyze(data);

    if (analysis) {
      this.psbtAnalysis.set(analysis);
      this.errorMessage.set(null);
    } else {
      this.psbtAnalysis.set(null);
      this.errorMessage.set(
        'Invalid PSBT format. Please ensure you are providing a valid Base64 or Hex encoded Partially Signed Bitcoin Transaction.',
      );

      if (this.isEmbedded) {
        window.parent.postMessage(
          {
            type: 'SIGNING_ROOM_EVENT',
            action: 'signingError',
            payload: {
              code: 'PSBT_INVALID',
              message: 'Failed to parse PSBT data.',
            },
          },
          this.expectedHost,
        );
      }
    }
  }

  emitRoomCreated(roomId: string, network: string): void {
    this.dispatcher.emitRoomCreated(roomId, network);
  }

  isNetworkMismatch(): boolean {
    const analysis = this.psbtAnalysis();
    if (!analysis) return false;
    return (
      (analysis.detectedNetwork === 'bitcoin' && this.selectedNetwork() !== 'bitcoin') ||
      (analysis.detectedNetwork === 'testnet' && this.selectedNetwork() === 'bitcoin')
    );
  }

  public detectedDescriptorNetwork = computed<'bitcoin' | 'testnet' | 'mixed' | null>(() => {
    const raw = this.customDescriptorInput().trim();
    if (!raw || !this.isCustomMode()) return null;

    const keys = SigningRoomClient.extractKeyOrigins(raw);
    if (keys.length === 0) return null;

    const hasTestnetKey = keys.some((k) => /^[tuvUV]pub/.test(k.xpub));
    const hasMainnetKey = keys.some((k) => /^[xyzYZ]pub/.test(k.xpub));

    if (hasTestnetKey && hasMainnetKey) return 'mixed';
    if (hasTestnetKey) return 'testnet';
    if (hasMainnetKey) return 'bitcoin';
    return null;
  });

  public isDescriptorNetworkMismatch = computed(() => {
    const detected = this.detectedDescriptorNetwork();
    if (!detected) return false;
    if (detected === 'mixed') return true;

    return (
      (detected === 'bitcoin' && this.selectedNetwork() !== 'bitcoin') ||
      (detected === 'testnet' && this.selectedNetwork() === 'bitcoin')
    );
  });

  isHighFee(): boolean {
    const analysis = this.psbtAnalysis();
    if (!analysis || analysis.networkFeeSat === 0) return false;

    const estVBytes = analysis.estimatedVBytes;
    const rate = analysis.networkFeeSat / estVBytes;
    const totalSats = analysis.amountBtc * 100000000;

    return rate > 100 || (totalSats > 0 && analysis.networkFeeSat / totalSats > 0.05);
  }

  private isProcessingScan = false;

  async startScanner() {
    this.isScanning.set(true);
    this.isProcessingScan = false;
    this.errorMessage.set(null);
    this.urService.resetDecoder();

    setTimeout(async () => {
      this.html5QrCode = new Html5Qrcode('reader', {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        verbose: false,
        experimentalFeatures: {
          useBarCodeDetectorIfSupported: true,
        },
      });

      let frameCount = 0;

      try {
        await this.html5QrCode.start(
          { facingMode: 'environment' },
          {
            fps: 10,
            disableFlip: true,
            qrbox: { width: 350, height: 350 },
            videoConstraints: {
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
          },
          (decodedText) => this.handleScanResult(decodedText),
          (errorMessage) => {
            frameCount++;
            if (frameCount % 60 === 0) {
              console.warn(
                `[Optical Debug] Frame ${frameCount} - Engine failing to lock:`,
                errorMessage.split('\n')[0],
              );
            }
          },
        );
      } catch (err) {
        console.warn('High-res camera start failed. Falling back to standard resolution...', err);

        try {
          await this.html5QrCode.start(
            { facingMode: 'environment' },
            { fps: 10, disableFlip: false },
            (decodedText) => this.handleScanResult(decodedText),
            () => {
              console.error('Fallback camera failed to start.');
            },
          );
        } catch (fallbackErr) {
          console.error('Fallback camera start also failed:', fallbackErr);
          this.stopScanner();
        }
      }
    }, 100);
  }

  async handleScanResult(decodedText: string) {
    if (this.isProcessingScan) return;

    const upper = decodedText.toUpperCase();

    if (upper.startsWith('UR:') || upper.startsWith('B$')) {
      const fullHex = this.urService.processFragment(decodedText);

      if (fullHex) {
        this.isProcessingScan = true;
        await this.safeStopScanner();

        this.rawHex = fullHex;
        this.analyzeRawHex(fullHex);
        this.isProcessingScan = false;
      }
    } else {
      this.isProcessingScan = true;
      await this.safeStopScanner();

      this.rawHex = decodedText;
      this.analyzeRawHex(decodedText);
      this.isProcessingScan = false;
    }
  }

  async safeStopScanner() {
    if (this.html5QrCode) {
      try {
        if (this.html5QrCode.getState() === 2) {
          await this.html5QrCode.stop();
        }
        this.html5QrCode.clear();
      } catch (e) {
        console.error('Camera stop error', e);
      }
    }
    this.isScanning.set(false);
  }

  stopScanner() {
    this.safeStopScanner();
  }
}