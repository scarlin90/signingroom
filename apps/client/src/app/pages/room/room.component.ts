/*
 * Copyright (C) 2026 Stateless Research Ltd
 * Licensed under the GNU Affero General Public License v3.0
 */

import {
  Component,
  OnInit,
  signal,
  computed,
  OnDestroy,
  effect,
  Inject,
  PLATFORM_ID,
  HostListener,
  ViewChild
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { Title } from '@angular/platform-browser';
import {
  LucideShield,
  LucideUsers,
  LucideCheckCircle,
  LucideLoader2,
  LucideCopy,
  LucideClock,
  LucideArrowRight,
  LucideHash,
  LucideCrown,
  LucideUploadCloud,
  LucideDownloadCloud,
  LucideDownload,
  LucideExternalLink,
  LucideCheck,
  LucideZap,
  LucideAlertTriangle,
  LucidePower,
  LucideX,
  LucideLock,
  LucideUnlock,
  LucideKey,
  LucideRefreshCw,
  LucideAlertOctagon,
  LucideFileKey,
  LucideFileCheck,
  LucideEdit2,
  LucideTag,
  LucideQrCode,
  LucideEye,
  LucideEyeOff,
  LucideSearch,
  LucideNetwork,
  LucideShieldAlert,
  LucideShieldCheck,
  LucideShieldOff,
  LucideUser,
  LucideLink,
  LucideShare2,
} from '@lucide/angular';
import { SocketService } from '../../services/socket/socket.service';
import * as QRCode from 'qrcode';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { UrService } from '../../services/ur/ur.service';
import { base64, hex } from '@scure/base';
import { WidgetDispatcherService } from '../../services/widget-dispatcher/widget-dispatcher.service';
import { PrivacySection } from '../../models/widget-events.model';
import { EncryptionEngine, TxDerivationInfo, PsbtUtils } from '@signing-room/sdk';
import { ConfigService } from '../../services/config/config.service';
import { DescriptorRoomViewComponent } from '../../components/descriptor-room-view/descriptor-room-view.component';
import {
  SignerCardItem,
  SignersPanelComponent,
} from '../../components/signers-panel/signers-panel.component';

@Component({
  selector: 'app-room',
  standalone: true,
  imports: [
    CommonModule,
    DescriptorRoomViewComponent,
    SignersPanelComponent,
    FormsModule,
    RouterModule,
    LucideShield,
    LucideUsers,
    LucideCheckCircle,
    LucideLoader2,
    LucideCopy,
    LucideClock,
    LucideArrowRight,
    LucideHash,
    LucideCrown,
    LucideUploadCloud,
    LucideDownloadCloud,
    LucideDownload,
    LucideExternalLink,
    LucideCheck,
    LucideZap,
    LucideAlertTriangle,
    LucidePower,
    LucideX,
    LucideLock,
    LucideUnlock,
    LucideKey,
    LucideRefreshCw,
    LucideAlertOctagon,
    LucideFileKey,
    LucideFileCheck,
    LucideEdit2,
    LucideTag,
    LucideQrCode,
    LucideEye,
    LucideEyeOff,
    LucideSearch,
    LucideNetwork,
    LucideShieldAlert,
    LucideShieldCheck,
    LucideShieldOff,
    LucideUser,
    LucideLink,
    LucideShare2,
  ],
  templateUrl: './room.component.html',
  providers: [EncryptionEngine],
})
export class RoomComponent implements OnInit, OnDestroy {
  @HostListener('window:beforeunload', ['$event'])
  unloadNotification($event: any) {
    if (this.socket.status() === 'connected' && !this.finalHex() && !this.socket.isClosed()) {
      $event.returnValue = true;
    }
  }

  @HostListener('window:beforeunload')
  onBeforeUnload() {
    this.socket.disconnect();
  }

  @ViewChild(DescriptorRoomViewComponent)
  private descriptorRoomView?: DescriptorRoomViewComponent;
  public descriptorQrTarget = signal<'external-json' | 'multipath'>('external-json');
  private lastEmittedVerifiedChecksum: string | null = null;

  readonly Math = Math;

  public roomId = signal<string | null>(null);
  public viewMode = signal<'inputs' | 'outputs'>('outputs');
  public isUploading = signal(false);
  public showRenameModal = signal(false);
  public newRoomName = signal('');

  public showQrModal = signal(false);
  public showSessionsModal = signal(false);
  public showKeyModal = signal(false);
  public showAdminModal = signal(false);
  public showRoomIdModal = signal(false);
  public showAuditModal = signal(false);
  public showCsvModal = signal(false);
  public showPsbtModal = signal(false);
  public personalDisplayName = signal('');
  public copiedSessionId = signal<string | null>(null);
  public isQrRevealed = signal(false);
  public qrDataUrl = signal<string | null>(null);
  public qrIncludesKey = signal(false);

  public hasEverConnected = signal(false);
  public timeRemaining = signal('Loading...');
  public isExpired = signal(false);
  public isLowTime = signal(false);
  private timerInterval: any;

  public inputSearchQuery = signal('');
  public outputSearchQuery = signal('');

  public showPathModal = signal(false);
  public inspectingPathsTitle = signal('');
  public inspectingPathsList = signal<TxDerivationInfo[]>([]);

  public filteredInputs = computed(() => {
    const inputs = this.socket.txDetails()?.inputsList || [];
    const query = this.inputSearchQuery().toLowerCase().trim();
    const addressLabels = this.socket.roomState()?.addressLabels || {};

    if (!query) return inputs;

    return inputs.filter((input) => {
      const addressMatch = input.address.toLowerCase().includes(query);
      const labelMatch = (addressLabels[input.address] || '').toLowerCase().includes(query);
      return addressMatch || labelMatch;
    });
  });

  public filteredOutputs = computed(() => {
    const outputs = this.socket.txDetails()?.outputs || [];
    const query = this.outputSearchQuery().toLowerCase().trim();
    const addressLabels = this.socket.roomState()?.addressLabels || {};

    if (!query) return outputs;

    return outputs.filter((output) => {
      const addressMatch = output.address.toLowerCase().includes(query);
      const labelMatch = (addressLabels[output.address] || '').toLowerCase().includes(query);
      return addressMatch || labelMatch;
    });
  });

  public psbtSignerItems = computed<SignerCardItem[]>(() => {
    const phase = this.socket.ceremonyPhase();
    const isRound1 = phase === 'GATHERING_NONCES' || phase === 'AGGREGATING_NONCES';
    const labels = this.socket.roomState()?.signerLabels || {};

    return this.socket.signers().map((signer) => {
      const showNonceDone = !signer.signed && signer.hasNonce && isRound1;
      const isComplete = signer.signed || showNonceDone;

      return {
        fingerprint: signer.fingerprint,
        label: labels[signer.fingerprint],
        isComplete,
        statusText: signer.signed ? 'Signed' : showNonceDone ? 'Nonce Ready' : undefined,
        canNudge: !isComplete,
      };
    });
  });

  public showLabelModal = signal(false);
  public showClaimModal = signal(false);
  public showClaimSecret = signal(false);

  public showConfirmModal = signal(false);
  public confirmData = signal({
    title: '',
    message: '',
    action: () => {},
    isDestructive: false,
    type: 'confirm' as 'confirm' | 'alert',
  });

  public finalHex = computed(() => this.socket.roomState()?.finalTxHex || null);
  public absoluteTimelock = computed(() => this.socket.txDetails()?.lockTime || 0);
  public hasRelativeTimelock = computed(() => this.socket.txDetails()?.hasRelativeTimelock || false);
  public relativeTimelockValue = computed(
    () => this.socket.txDetails()?.relativeTimelockValue || null,
  );

  public copied = signal(false);
  public showShareModal = signal(false);
  public secureLinkCopied = signal(false);
  public fullLinkCopied = signal(false);
  public keyCopied = signal(false);
  public adminCopied = signal(false);
  public roomIdCopied = signal(false);
  public roomLinkCopied = signal(false);
  private hasEmittedNoncesAggregated = false;
  private previousCeremonyPhase: string | null = null;

  // --- Granular Role Generation Signals ---
  public roleFlags = signal({
    canContribute: true,
    canExportPayload: true,
    canViewDetails: true,
    canExportAudit: false,
    canViewSigners: false,
    canShareSession: false,
  });

  public isGeneratingRole = signal(false);
  public roleLinkCopied = signal(false);
  public activeGenType = signal<'full' | 'key' | null>(null);
  public shareStep = signal<1 | 2>(1);

  // --- Address Label Signals ---
  public showAddressLabelModal = signal(false);
  public editingAddress = signal<string | null>(null);
  public editingAddressLabel = signal('');
  public saveAddressToBook = signal(false);

  public readonly ttlOptions: (0 | 1 | 7 | 30)[] = [0, 1, 7, 30];
  public signerBookTtlDays = signal<0 | 1 | 7 | 30>(0);
  public addressBookTtlDays = signal<0 | 1 | 7 | 30>(0);

  public claimPassword = '';
  public manualKey = '';

  private previousSessions: { id: string; role: string; displayName?: string }[] = [];

  public editingFingerprint = signal<string | null>(null);
  public editingLabel = signal('');
  public saveToBook = signal(false);

  private hasEmittedFinalized = false;
  public expectedHost = '';

  public html5QrCode: Html5Qrcode | null = null;
  isScanningSigned = signal<boolean>(false);
  showFountainModal = signal<boolean>(false);
  isFountainRevealed = signal<boolean>(false);
  showScannerModal = signal<boolean>(false);
  copiedAddress = signal<string | null>(null);
  copiedTxId = signal<boolean>(false);
  exportFormat = signal<'ur' | 'bbqr'>('ur');
  activeFountainFrames: string[] = [];
  currentFrameIndex = signal<number>(0);
  fountainInterval: any;
  fountainSpeed = signal<number>(400);

  formattedAbsoluteTimelock = computed(() => {
    const lockTime = this.absoluteTimelock();
    if (!lockTime) return '';

    if (lockTime >= 500000000) {
      return `Timestamp: ${new Date(lockTime * 1000).toLocaleString()}`;
    }

    return `Block Height: ${lockTime.toLocaleString()}`;
  });

  get shouldHideHeader(): boolean {
    if (typeof window !== 'undefined' && window.self !== window.top) {
      return true;
    }
    const params = this.route.snapshot.queryParamMap;
    return params.get('hideHeader') === 'true' || params.get('embedded') === 'true';
  }

  constructor(
    private route: ActivatedRoute,
    public socket: SocketService,
    private router: Router,
    private titleService: Title,
    public urService: UrService,
    @Inject(PLATFORM_ID) private platformId: Object,
    private dispatcher: WidgetDispatcherService,
    private encryptionEngine: EncryptionEngine,
    public readonly configService: ConfigService,
  ) {
    effect(() => {
      if (this.socket.status() === 'connected') {
        this.hasEverConnected.set(true);
      }
    });

    effect(() => {
      const status = this.socket.status();
      const currentFragment = this.route.snapshot.fragment;

      if (status === 'connected' && currentFragment) {
        this.router.navigate([], {
          relativeTo: this.route,
          fragment: undefined,
          replaceUrl: true,
        });
      }
    });

    effect(() => {
      if (!isPlatformBrowser(this.platformId)) return;
      const state = this.socket.roomState();

      if (
        this.socket.isLockedOut() ||
        this.socket.roomNotFound() ||
        this.socket.decryptionError() ||
        this.socket.isRoomFull()
      ) {
        return;
      }

      if (state) {
        if (state.createdAt) this.startTimer(state.expiresAt);
      }

      if (this.socket.isClosed()) {
        if (!this.isEmbedded && this.socket.currentConstraints()?.canExportAudit !== false) {
          this.generateAuditLog();
        }
      }
    });

    effect(() => {
      const state = this.socket.roomState();
      const config = this.configService.config();
      const brandName = config.brandName + (config.brandSuffix || '');

      if (this.socket.isDescriptorRoom()) {
        const progress = this.socket.descriptorProgress();
        const total =
          this.socket.descriptorPolicy()?.totalCosigners || progress.keyOriginsCount || 0;
        const remaining = Math.max(0, total - progress.attestationsCount);

        if (progress.allAttested) {
          this.titleService.setTitle(`✅ Descriptor Verified | ${brandName}`);
        } else if (state?.isLocked) {
          this.titleService.setTitle(`🔒 Room Locked | ${brandName}`);
        } else {
          this.titleService.setTitle(`🔑 ${remaining} Attestations Needed | ${brandName}`);
        }
        return;
      }

      const signers = this.socket.signers();
      const signedCount = signers.filter((s) => s.signed).length;
      const threshold = this.requiredSignatures;
      const remaining = Math.max(0, threshold - signedCount);

      if (this.finalHex()) {
        this.titleService.setTitle(`✅ Ready to Broadcast | ${brandName}`);
      } else if (signedCount >= threshold) {
        this.titleService.setTitle(`🟠 Ready to Finalize | ${brandName}`);
      } else if (state?.isLocked) {
        this.titleService.setTitle(`🔒 Room Locked | ${brandName}`);
      } else {
        this.titleService.setTitle(`🔴 ${remaining} Needed | ${brandName}`);
      }
    });

    // --- PARTICIPANT PRESENCE TRACKER ---
    effect(() => {
      const currentSessions = this.socket.activeSessions();

      if (this.socket.status() === 'connected') {
        const joined = currentSessions.filter(
          (cs) => !this.previousSessions.some((ps) => ps.id === cs.id),
        );
        const left = this.previousSessions.filter(
          (ps) => !currentSessions.some((cs) => cs.id === ps.id),
        );

        const nameChanged = currentSessions.filter((cs) => {
          const prev = this.previousSessions.find((ps) => ps.id === cs.id);
          return prev && prev.displayName !== cs.displayName;
        });

        joined.forEach((p) =>
          this.dispatcher.emitParticipantPresence('joined', p.id, p.role, p.displayName),
        );
        left.forEach((p) =>
          this.dispatcher.emitParticipantPresence('left', p.id, p.role, p.displayName),
        );

        nameChanged.forEach((p) => {
          if (p.id !== this.socket.currentSessionId()) {
            this.dispatcher.emitParticipantLabelled(
              'participant',
              p.displayName || 'Anonymous',
              undefined,
              p.id,
            );
          }
        });
      }

      this.previousSessions = currentSessions;
    });

    // --- SIGNATURE NETWORK TRACKER ---
    this.socket.networkSignatureReceived$.subscribe((data) => {
      const sessions = this.socket.activeSessions();
      const uploaderSession = sessions.find((s) => s.id === data.sessionId);
      const label = this.socket.roomState()?.signerLabels?.[data.fingerprint];

      this.dispatcher.emitSignatureReceived(
        data.fingerprint,
        label,
        data.sessionId,
        uploaderSession?.displayName,
      );
    });

    this.socket.securityAlert$.subscribe((event) => {
      const severity = event.count >= 5 ? 'high' : 'medium';
      this.dispatcher.emitSecurityAlert(
        event.type,
        severity,
        `Failed decryption attempt ${event.count}/5`,
      );
    });

    this.socket.sdk.onEvent('ERROR_POLICY_VIOLATION').subscribe((event: any) => {
      const message = event.payload?.message || 'Action restricted by assigned role.';

      this.openAlert('Access Denied', message);

      this.dispatcher.emitPolicyViolation(message);
    });

    effect(() => {
      const state = this.socket.roomState();
      const phase = this.socket.ceremonyPhase();

      if (state?.protocol === 'musig2') {
        const wasRound1 =
          this.previousCeremonyPhase === 'GATHERING_NONCES' ||
          this.previousCeremonyPhase === 'AGGREGATING_NONCES';
        const isNowPostRound1 =
          phase === 'GATHERING_SIGNATURES' || phase === 'READY_TO_BROADCAST';

        if (wasRound1 && isNowPostRound1 && !this.hasEmittedNoncesAggregated) {
          this.hasEmittedNoncesAggregated = true;
          this.dispatcher.emitNoncesAggregated(
            phase,
            this.socket.nonceCount(),
            this.socket.signerThreshold(),
          );
        }
      }

      this.previousCeremonyPhase = phase;
    });

    // --- DESCRIPTOR KEY ORIGIN TRACKER ---
    this.socket.networkKeyOriginReceived$.subscribe((data) => {
      const sessions = this.socket.activeSessions();
      const uploaderSession = sessions.find((s) => s.id === data.sessionId);
      const label =
        this.socket.roomState()?.signerLabels?.[data.fingerprint] || data.record?.label;
      const expectedCosigners =
        this.socket.descriptorPolicy()?.totalCosigners || this.socket.keyOrigins().length;

      this.dispatcher.emitKeyOriginReceived({
        fingerprint: data.fingerprint,
        derivationPath: data.record.derivationPath,
        xpub: data.record.xpub,
        signerLabel: label,
        signerSessionId: data.sessionId,
        signerName: uploaderSession?.displayName,
        keyOriginsCount: this.socket.keyOrigins().length,
        expectedCosigners,
      });
    });

    // --- DESCRIPTOR PUBLISHED TRACKER ---
    this.socket.sdk.onEvent('DESCRIPTOR_PUBLISHED_DECRYPTED').subscribe(() => {
      const state = this.socket.roomState();
      const canonical = state?.canonicalDescriptor || state?.descriptor;
      if (!canonical) return;

      const policy = this.socket.descriptorPolicy();
      const checksum = this.socket.getDescriptorChecksum(canonical) || '';

      if (this.lastEmittedVerifiedChecksum !== checksum) {
        this.lastEmittedVerifiedChecksum = null;
      }

      this.dispatcher.emitDescriptorPublished({
        descriptor: state?.descriptor || canonical,
        canonicalDescriptor: canonical,
        checksum,
        scriptType: policy?.scriptType || 'custom',
        threshold: policy?.threshold || 0,
        totalCosigners: policy?.totalCosigners || this.socket.keyOrigins().length,
        keyOriginsCount: this.socket.keyOrigins().length,
      });
    });

    // --- DESCRIPTOR ATTESTATION TRACKER ---
    this.socket.networkDescriptorAttested$.subscribe((data) => {
      const sessions = this.socket.activeSessions();
      const attestorSession = sessions.find((s) => s.id === data.sessionId);
      const label = this.socket.roomState()?.signerLabels?.[data.fingerprint];
      const expectedCosigners =
        this.socket.descriptorPolicy()?.totalCosigners || this.socket.keyOrigins().length;

      this.dispatcher.emitDescriptorAttested({
        fingerprint: data.fingerprint,
        canonicalChecksum: data.canonicalChecksum,
        signerLabel: label,
        signerSessionId: data.sessionId,
        signerName: attestorSession?.displayName,
        attestationsCount: Object.keys(this.socket.attestations()).length,
        expectedCosigners,
      });
    });

    // --- DESCRIPTOR VERIFIED COMPLETION WEBHOOK ---
    effect(() => {
      if (!this.socket.isDescriptorRoom()) return;

      const state = this.socket.roomState();
      const progress = this.socket.descriptorProgress();
      const canonical = state?.canonicalDescriptor || state?.descriptor;

      if (
        !canonical ||
        !progress.allAttested ||
        !this.isEmbedded ||
        !this.socket.isCoordinator()
      ) {
        return;
      }

      const checksum = this.socket.getDescriptorChecksum(canonical) || '';
      if (this.lastEmittedVerifiedChecksum === checksum) return;
      this.lastEmittedVerifiedChecksum = checksum;

      void (async () => {
        try {
          const sanitizedState = { ...state } as any;
          delete sanitizedState.expectedPass;

          const pdfData = await this.getPdfDocument();
          const pdfBase64 = pdfData ? pdfData.doc.output('datauristring') : null;

          this.dispatcher.emitDescriptorVerified({
            descriptor: canonical,
            checksum,
            policy: this.socket.descriptorPolicy(),
            keyOrigins: this.socket.keyOrigins(),
            attestations: this.socket.attestations(),
            roomState: sanitizedState,
            auditLogCsv: this.socket.getAuditLogCsv(),
            descriptorCsv: this.socket.getSettlementCsvData(),
            auditPdfUri: pdfBase64,
          });
        } catch (e) {
          console.error('Failed to emit descriptorVerified webhook', e);
          this.lastEmittedVerifiedChecksum = null;
        }
      })();
    });
  }

  ngOnInit() {
    if (isPlatformBrowser(this.platformId)) {
      this.route.paramMap.subscribe(async (params) => {
        const id = params.get('id');
        const fragmentKey = this.route.snapshot.fragment;
        const hostParam = this.route.snapshot.queryParamMap.get('host');

        if (hostParam) {
          const decodedHost = decodeURIComponent(hostParam);
          if (this.configService.isEmbedOriginAllowed(decodedHost)) {
            this.expectedHost = new URL(decodedHost).origin;
            this.dispatcher.setTargetOrigin(this.expectedHost);
          } else {
            console.warn('[Security] Rejected untrusted embed host parameter:', decodedHost);
            if (typeof window !== 'undefined') {
              this.expectedHost = window.location.origin;
            }
          }
        } else if (typeof window !== 'undefined') {
          this.expectedHost = window.location.origin;
        }

        if (!id) return;
        this.roomId.set(id);

        const isAlreadyConnected = this.socket.status() === 'connected';
        const isCorrectRoom = this.socket.sdk.store.getState()?.roomId === id;

        if (isAlreadyConnected && isCorrectRoom) {
          return;
        }

        if (fragmentKey) {
          this.socket.setRoomKey(fragmentKey);
          await this.socket.connect(id, fragmentKey);
        } else {
          this.socket.decryptionError.set('Missing decryption key');
        }
      });
    }
  }

  ngOnDestroy() {
    if (isPlatformBrowser(this.platformId)) {
      this.socket.disconnect();
      this.socket.reset();
      this.socket.roomState.set(null);
      this.hasEverConnected.set(false);

      if (this.timerInterval) clearInterval(this.timerInterval);
    }
  }

  get requiredSignatures(): number {
    return this.socket.signerThreshold();
  }

  get canFinalize(): boolean {
    const state = this.socket.roomState();
    if (!state) return false;
    const signedCount = state.signatures.length;
    const threshold = this.requiredSignatures;
    return threshold > 0 && signedCount >= threshold;
  }

  get isEmbedded(): boolean {
    return this.dispatcher.isEmbedded;
  }

  isWhitelisted(address: string): boolean {
    return this.socket.roomState()?.whitelist?.includes(address) || false;
  }

  getSignerLabel(fingerprint: string): string {
    const labels = this.socket.roomState()?.signerLabels || {};
    const name = labels[fingerprint];
    return name ? `${name} (${fingerprint})` : fingerprint;
  }

  getLabel(fingerprint: string): string | undefined {
    return this.socket.roomState()?.signerLabels?.[fingerprint];
  }

  isSaved(fingerprint: string): boolean {
    return !!this.socket.getLocalLabel(fingerprint);
  }

  async onFileSelected(event: any, type: 'signature' | 'nonce' = 'signature') {
    const file = event.target.files[0];
    if (!file) return;

    const validExtensions = ['.psbt', '.txt', '.hex', '.base64'];
    const fileName = file.name.toLowerCase();
    if (!validExtensions.some((ext) => fileName.endsWith(ext))) {
      this.openAlert('Invalid File Type', 'Please upload a .psbt, .txt, or .hex file.');
      event.target.value = '';
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      this.openAlert('File Too Large', 'File exceeds 2MB limit. PSBTs are usually much smaller.');
      event.target.value = '';
      return;
    }

    this.isUploading.set(true);

    try {
      const psbtContent = await this.socket.sdk.parsePsbtFile(file);

      if (!this.validateCeremonyPayload(psbtContent)) {
        event.target.value = '';
        return;
      }

      if (type === 'nonce') {
        await this.socket.uploadNonce(psbtContent);
        this.dispatcher.emitPsbtImported('upload-nonce' as any);
      } else {
        await this.socket.uploadSignature(psbtContent);
        this.dispatcher.emitPsbtImported('upload');
      }

      event.target.value = '';
    } catch (e) {
      console.error(e);
      this.openAlert('Read Error', 'Failed to read file.');
    } finally {
      this.isUploading.set(false);
    }
  }

  promptPsbtDownload() {
    this.showPsbtModal.set(true);
  }

  async executePsbtDownload() {
    this.showPsbtModal.set(false);
    await this.socket.logAction('PSBT Downloaded', 'Unsigned file exported');
    this.downloadUnsignedPsbt();
  }

  downloadUnsignedPsbt() {
    this.socket.logAction('PSBT Downloaded', 'Unsigned file exported');
    const state = this.socket.roomState();
    const psbt = state?.psbt || state?.transientPsbt;
    if (!psbt) return;

    const isRound1 = state?.protocol === 'musig2' && !state?.psbt;
    const prefix = isRound1 ? 'musig2_setup' : 'unsigned_tx';

    const blob = new Blob([psbt], { type: 'text/plain' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${prefix}_${this.roomId()?.slice(0, 8)}.psbt`;
    a.click();
    window.URL.revokeObjectURL(url);

    this.dispatcher.emitDownloadTriggered('unsigned-psbt');
  }

  openClaimModal() {
    this.claimPassword = '';
    this.showClaimSecret.set(false);
    this.showClaimModal.set(true);
    this.dispatcher.emitModalView('Claim Coordinator Role');
  }

  closeClaimModal() {
    this.showClaimModal.set(false);
    this.showClaimSecret.set(false);
    this.claimPassword = '';
  }

  async claimRole(token?: string) {
    const raw = (token ?? this.claimPassword).trim();
    if (!raw) return;

    this.socket.claimCoordinator(raw);

    const encryptedToken = await this.encryptionEngine.encrypt(
      raw,
      this.socket.getRoomKey() || '',
    );

    sessionStorage.setItem(`admin_token_${this.roomId()}`, encryptedToken);

    this.closeClaimModal();
  }

  closeRoom() {
    this.dispatcher.emitModalView('Close Room Warning');
    this.openConfirm(
      'Close Room',
      'Are you sure you want to close this room? This action cannot be undone and will delete all data immediately.',
      () => {
        if (!this.isEmbedded) {
          this.generateAuditLog();
        }

        this.dispatcher.emitRoomStateChanged('closed');
        setTimeout(() => {
          this.socket.closeRoom();

          if (!this.isEmbedded) {
            this.router.navigate(['/']);
          }
        }, 300);
      },
      true,
    );
  }

  openRenameModal() {
    const currentRoomName = this.socket.roomState()?.roomName;
    this.newRoomName.set(currentRoomName || '');
    this.showRenameModal.set(true);
    this.dispatcher.emitModalView('Rename Room');
  }

  closeRenameModal() {
    this.showRenameModal.set(false);
  }

  saveRoomName() {
    let name = this.newRoomName().trim();
    const MAX_LENGTH = 64;

    if (name.length > MAX_LENGTH) {
      name = name.slice(0, MAX_LENGTH);
    }

    if (!name) {
      return;
    }

    this.socket.renameRoom(name);
    this.dispatcher.emitRoomRenamed(name);
    this.closeRenameModal();
  }

  toggleLock() {
    const current = this.socket.roomState()?.isLocked;
    const action = current ? 'Unlock' : 'LOCK';
    this.dispatcher.emitModalView(`${action} Room Warning`);
    this.openConfirm(
      `${action} Room`,
      `Are you sure you want to ${action} this room? ${current ? 'New users will be able to join.' : 'No new users will be able to connect.'}`,
      () => {
        this.socket.toggleLock(!current);
        this.dispatcher.emitRoomStateChanged(!current ? 'locked' : 'unlocked');
      },
      !current,
    );
  }

  openLabelModal(fingerprint: string, fallbackLabel?: string) {
    const current = this.socket.roomState()?.signerLabels?.[fingerprint] || '';
    const saved = this.socket.getLocalLabel(fingerprint);

    this.editingFingerprint.set(fingerprint);
    this.editingLabel.set(current || fallbackLabel || saved || '');
    this.saveToBook.set(!!saved);
    this.signerBookTtlDays.set(this.socket.getLocalLabelTtl(fingerprint));
    this.showLabelModal.set(true);
  }

  saveLabel() {
    const fp = this.editingFingerprint();
    const label = this.editingLabel().trim().slice(0, 64);

    if (fp) {
      this.socket.updateSignerLabel(fp, label);

      if (this.saveToBook() && label) {
        this.socket.saveToAddressBook(fp, label, this.signerBookTtlDays());
      } else {
        this.socket.removeFromAddressBook(fp);
      }

      this.dispatcher.emitParticipantLabelled('signer', label, fp);
    }
    this.closeLabelModal();
  }

  closeLabelModal() {
    this.showLabelModal.set(false);
    this.editingFingerprint.set(null);
    this.editingLabel.set('');
  }

  getAddressLabel(address: string): string | undefined {
    return this.socket.roomState()?.addressLabels?.[address];
  }

  openAddressLabelModal(address: string) {
    const current = this.socket.roomState()?.addressLabels?.[address] || '';
    const saved = this.socket.getLocalAddressLabel(address);

    this.editingAddress.set(address);
    this.editingAddressLabel.set(current || saved || '');
    this.saveAddressToBook.set(!!saved);
    this.addressBookTtlDays.set(this.socket.getLocalAddressLabelTtl(address));
    this.showAddressLabelModal.set(true);
    this.dispatcher.emitModalView('Label Address');
  }

  saveAddressLabel() {
    const address = this.editingAddress();
    const label = this.editingAddressLabel().trim().slice(0, 64);

    if (address) {
      this.socket.updateAddressLabel(address, label);

      if (this.saveAddressToBook() && label) {
        this.socket.saveAddressToBook(address, label, this.addressBookTtlDays());
      } else {
        this.socket.removeAddressFromBook(address);
      }

      this.dispatcher.emitAddressLabelled(address, label);
    }

    this.closeAddressLabelModal();
  }

  closeAddressLabelModal() {
    this.showAddressLabelModal.set(false);
    this.editingAddress.set(null);
    this.editingAddressLabel.set('');
  }

  toggleWhitelist(address: string) {
    const isPresent = this.isWhitelisted(address);
    this.openConfirm(
      'Update Whitelist',
      `${isPresent ? 'Remove' : 'Add'} the following address ${isPresent ? 'from' : 'to'} the whitelist?\n\n${address}`,
      () => {
        this.socket.updateWhitelist([address], isPresent);
        this.dispatcher.emitDestinationVerified(this.viewMode(), address, !isPresent);
      },
      false,
    );
  }

  copyAddress(address: string): void {
    if (!address) return;

    navigator.clipboard
      .writeText(address)
      .then(() => {
        this.copiedAddress.set(address);

        const shortAddress = `${address.slice(0, 6)}...${address.slice(-6)}`;

        this.socket.logAction('Address Copied', `${shortAddress}`);

        this.dispatcher.emitAddressCopied(address);

        setTimeout(() => {
          if (this.copiedAddress() === address) {
            this.copiedAddress.set(null);
          }
        }, 2000);
      })
      .catch((err) => {
        console.error('Failed to copy address: ', err);
      });
  }

  copyTxId(txId: string) {
    if (!txId) return;

    navigator.clipboard
      .writeText(txId)
      .then(() => {
        this.copiedTxId.set(true);

        const shortTxId = `${txId.slice(0, 8)}...`;

        this.socket.logAction('TxID Copied', shortTxId);

        this.dispatcher.emitDataCopied('tx-id' as any);

        setTimeout(() => {
          if (this.copiedTxId()) {
            this.copiedTxId.set(false);
          }
        }, 2000);
      })
      .catch((err) => {
        console.error('Failed to copy TxID: ', err);
      });
  }

  openSessionsModal() {
    if (typeof localStorage !== 'undefined') {
      const savedName = localStorage.getItem(`display_name_${this.roomId()}`);
      this.personalDisplayName.set(savedName || '');
    }
    this.showSessionsModal.set(true);
    this.dispatcher.emitModalView('Active Sessions');
  }

  savePersonalName() {
    const name = this.personalDisplayName().trim();
    this.socket.setDisplayName(name);
    this.dispatcher.emitParticipantLabelled('self', name);
    this.showSessionsModal.set(false);
  }

  copySessionId(id: string, displayName?: string) {
    const name = displayName || 'Anonymous Guest';
    const textToCopy = `${name} (Session: ${id})`;

    navigator.clipboard.writeText(textToCopy);
    this.copiedSessionId.set(id);

    this.dispatcher.emitDataCopied('session-id');

    setTimeout(() => this.copiedSessionId.set(null), 2000);
  }

  verifyAllInputs() {
    const inputs = this.socket.txDetails()?.inputsList || [];
    if (inputs.length === 0) return;

    const toAdd = inputs.map((i) => i.address).filter((addr) => !this.isWhitelisted(addr));

    if (toAdd.length > 0) {
      this.socket.updateWhitelist(toAdd, false);
      this.dispatcher.emitDestinationVerified('inputs', 'batch', true);
    }
  }

  verifyAllOutputs() {
    const outputs = this.socket.txDetails()?.outputs || [];
    if (outputs.length === 0) return;

    this.openConfirm(
      'Batch Verify Outputs',
      `Are you sure you want to verify all ${outputs.length} outputs?`,
      () => {
        const toAdd = outputs.map((o) => o.address).filter((addr) => !this.isWhitelisted(addr));

        if (toAdd.length > 0) {
          this.socket.updateWhitelist(toAdd, false);
          this.dispatcher.emitDestinationVerified('outputs', 'batch', true);
        }
      },
      false,
    );
  }

  setViewMode(mode: 'inputs' | 'outputs') {
    this.viewMode.set(mode);
    this.dispatcher.emitTransactionViewChanged(mode);
  }

  updateSearchQuery(view: 'inputs' | 'outputs', query: string) {
    if (view === 'inputs') {
      this.inputSearchQuery.set(query);
    } else {
      this.outputSearchQuery.set(query);
    }
  }

  async finalize() {
    if (this.isExpired()) return;

    const initialState = this.socket.roomState();

    const doFinalize = async () => {
      try {
        const finalized = await this.socket.finalizeTransaction();

        if (finalized) {
          const freshState = this.socket.roomState();

          if (
            freshState &&
            freshState.finalTxId &&
            freshState.finalTxHex &&
            this.isEmbedded &&
            this.socket.isCoordinator() &&
            !this.hasEmittedFinalized
          ) {
            this.hasEmittedFinalized = true;

            const sanitizedState = { ...freshState } as any;
            delete sanitizedState.expectedPass;

            const pdfData = await this.getPdfDocument();
            const pdfBase64 = pdfData ? pdfData.doc.output('datauristring') : null;

            this.dispatcher.emitTransactionFinalized({
              txId: freshState.finalTxId,
              txHex: freshState.finalTxHex,
              roomState: sanitizedState,
              auditLogCsv: this.socket.getAuditLogCsv(),
              settlementCsv: this.socket.getSettlementCsvData(),
              auditPdfUri: pdfBase64,
            });
          }
        }
      } catch (e) {
        console.error('Failed to finalize transaction', e);
      }
    };

    if (initialState?.whitelist && initialState.whitelist.length > 0) {
      const outputs = this.socket.txDetails()?.outputs || [];

      const unverified = outputs.filter((out) => {
        if (out.isChange) return false;
        if (initialState.whitelist.includes(out.address)) return false;
        return true;
      });

      if (unverified.length > 0) {
        this.openConfirm(
          'Security Warning',
          `You are sending funds to ${unverified.length} unverified address(es). Are you sure you want to proceed?`,
          () => doFinalize(),
          true,
        );
        return;
      }
    }

    await doFinalize();
  }

  broadcastAndCopy() {
    if (this.finalHex()) {
      navigator.clipboard.writeText(this.finalHex()!);

      const rawNet = this.socket.roomState()?.network;
      const allowed = ['bitcoin', 'testnet', 'signet'];
      const net = allowed.includes(rawNet || '') ? rawNet : 'bitcoin';

      const explorerOrigin = (
        this.configService.config().explorerBaseUrl || 'https://mempool.space'
      ).replace(/\/$/, '');

      const baseUrl =
        net === 'bitcoin'
          ? explorerOrigin
          : net === 'testnet'
            ? `${explorerOrigin}/testnet`
            : `${explorerOrigin}/signet`;

      window.open(`${baseUrl}/tx/push`, '_blank');
    }
  }

  openConfirm(title: string, message: string, action: () => void, isDestructive = false) {
    this.confirmData.set({ title, message, action, isDestructive, type: 'confirm' });
    this.showConfirmModal.set(true);
  }

  openAlert(title: string, message: string) {
    this.confirmData.set({ title, message, action: () => {}, isDestructive: false, type: 'alert' });
    this.showConfirmModal.set(true);
  }

  executeConfirmAction() {
    this.confirmData().action();
    this.closeConfirmModal();
  }

  closeConfirmModal() {
    this.showConfirmModal.set(false);
    this.confirmData.set({
      title: '',
      message: '',
      action: () => {},
      isDestructive: false,
      type: 'confirm',
    });
  }

  async openQr() {
    this.showQrModal.set(true);
    this.isQrRevealed.set(false);
    this.qrIncludesKey.set(false);

    this.dispatcher.emitModalView('Room QR Code');
    this.dispatcher.emitQrStateChanged(false, false);

    await this.generateQrData();
  }

  async toggleQrKey(includesKey: boolean) {
    this.qrIncludesKey.set(includesKey);
    this.isQrRevealed.set(false);
    this.dispatcher.emitQrStateChanged(includesKey, false);
    await this.generateQrData();
  }

  private async generateQrData() {
    try {
      const link = this.qrIncludesKey()
        ? this.getFullShareLink(true)
        : window.location.href.split('#')[0];

      const dataUrl = await QRCode.toDataURL(link, {
        width: 400,
        margin: 2,
        color: {
          dark: '#000000',
          light: '#ffffff',
        },
        errorCorrectionLevel: 'M',
      });
      this.qrDataUrl.set(dataUrl);
    } catch (err) {
      console.error('QR Generation failed', err);
    }
  }

  closeQr() {
    this.showQrModal.set(false);
    this.qrDataUrl.set(null);
  }

  toggleQrReveal() {
    const isRevealing = !this.isQrRevealed();
    this.isQrRevealed.update((v) => !v);

    this.dispatcher.emitQrStateChanged(this.qrIncludesKey(), isRevealing);

    if (isRevealing) {
      const qrType = this.qrIncludesKey() ? 'Full (Link + Key)' : 'Link Only (No Key)';
      this.socket.logAction('QR Code Revealed', `${qrType} QR Code on screen`);
    }
  }

  downloadQr() {
    const url = this.qrDataUrl();
    if (!url) return;

    const qrType = this.qrIncludesKey() ? 'Full (Link + Key)' : 'Link Only (No Key)';
    this.socket.logAction('QR Code Downloaded', `${qrType} QR Code to their device`);

    this.dispatcher.emitDownloadTriggered('qr-code-image');

    const safeId = this.roomId() ?? 'unknown-room';

    const a = document.createElement('a');
    a.href = url;
    a.download = `signingroom-qr-${safeId.slice(0, 8)}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  submitKey() {
    if (!this.manualKey) return;
    let key = this.manualKey.trim();
    if (key.includes('#')) key = key.split('#')[1];
    this.socket.decryptionError.set('');
    this.socket.connect(this.roomId()!, key);
    this.manualKey = '';
  }

  promptAuditLogDownload() {
    this.showAuditModal.set(true);
    this.dispatcher.emitModalView('Download Audit Log');
  }

  async executeAuditDownload() {
    this.showAuditModal.set(false);

    this.dispatcher.emitDownloadTriggered('audit-log');

    await this.delay(1000);

    this.generateAuditLog();
  }

  promptCsvDownload() {
    this.showCsvModal.set(true);
    this.dispatcher.emitModalView('Download CSV Data');
  }

  async executeCsvDownload() {
    this.showCsvModal.set(false);
    this.dispatcher.emitDownloadTriggered('csv');
    await this.delay(1000);
    this.downloadCsv();
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  downloadCsv() {
    const csvContent = this.socket.getSettlementCsvData();
    if (!csvContent) return;

    const roomId = this.socket.roomState()?.roomId || 'unknown';

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });

    const url = window.URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.setAttribute('href', url);
    const prefix = this.socket.isDescriptorRoom() ? 'descriptor' : 'settlement';
    link.setAttribute(
      'download',
      `${prefix}_${roomId}_${new Date().toISOString().slice(0, 10)}.csv`,
    );

    document.body.appendChild(link);
    link.click();

    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  }

  private hexToRgb(hex: string): [number, number, number] {
    const cleanHex = hex.replace('#', '').trim();
    if (cleanHex.length === 6) {
      return [
        parseInt(cleanHex.substring(0, 2), 16),
        parseInt(cleanHex.substring(2, 4), 16),
        parseInt(cleanHex.substring(4, 6), 16),
      ];
    }
    return [16, 185, 129];
  }

  private getBase64Logo(url: string): Promise<string | null> {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'Anonymous';

      img.onload = () => {
        const canvas = document.createElement('canvas');

        const width = img.width || 550;
        const height = img.height || 160;

        canvas.width = width * 3;
        canvas.height = height * 3;

        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);

        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/png'));
      };

      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  async generateAuditLog() {
    if (this.socket.currentConstraints()?.canExportAudit === false) return;
    const { doc, filename } = await this.getPdfDocument();
    await doc.save(filename);
  }

  async getPdfDocument() {
    const config = this.configService.config();
    const rgbColor = this.hexToRgb(config.brandColorHex || '#10b981');
    const base64Logo = await this.getBase64Logo(config.logoUrl);
    const explorerBaseUrl = (config.explorerBaseUrl || 'https://mempool.space').replace(/\/$/, '');

    return this.socket.getAuditLogPdf({
      brandName: config.brandName,
      brandColor: rgbColor,
      logoDataUrl: base64Logo || undefined,
      isWhitelabel: config.whitelabel,
      explorerBaseUrl,
    });
  }

  private startTimer(expiryTime: number) {
    if (this.timerInterval) clearInterval(this.timerInterval);

    this.timerInterval = setInterval(() => {
      const now = Date.now();
      const diff = expiryTime - now;

      if (diff <= 0) {
        this.timeRemaining.set('00 hrs 00 m 00 s');
        this.isExpired.set(true);
        clearInterval(this.timerInterval);
        this.socket.disconnect();
      } else {
        const hours = Math.floor(diff / (1000 * 60 * 60));
        const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((diff % (1000 * 60)) / 1000);
        const pad = (n: number) => n.toString().padStart(2, '0');

        this.timeRemaining.set(`${pad(hours)} hrs ${pad(minutes)} m ${pad(seconds)} s`);
        this.isLowTime.set(diff < 120000);
      }
    }, 1000);
  }

  copyHex() {
    this.doCopy(this.finalHex() || '', this.copied);
    this.dispatcher.emitDataCopied('final-hex');
  }

  private doCopy(text: string, signalToToggle: any) {
    navigator.clipboard.writeText(text);
    if (signalToToggle) {
      signalToToggle.set(true);
      setTimeout(() => signalToToggle.set(false), 2000);
    }
  }

  public getFullShareLink(includeCurrentToken: boolean = false): string {
    const token =
      includeCurrentToken && this.socket.sdk.currentRoleToken
        ? this.socket.sdk.currentRoleToken
        : undefined;

    return this.socket.getRoomLink(window.location.origin, true, token);
  }

  nudgeSigner(fingerprint: string, fallbackLabel?: string) {
    let targetLabel: string;
    if (fingerprint) {
      const roomLabel = this.socket.roomState()?.signerLabels?.[fingerprint] || fallbackLabel;
      targetLabel = roomLabel ? `${roomLabel} (${fingerprint})` : fingerprint;
    } else {
      targetLabel = fallbackLabel || 'Cosigner';
    }

    let actionNeeded: string;
    if (this.socket.isDescriptorRoom()) {
      const state = this.socket.roomState();
      const hasDescriptor = !!(state?.canonicalDescriptor || state?.descriptor);
      actionNeeded = hasDescriptor
        ? 'Descriptor attestation needed'
        : 'Hardware key origin (xpub) needed';
    } else {
      const isRound1 = this.socket.ceremonyPhase() === 'GATHERING_NONCES';
      actionNeeded = isRound1 ? 'Round 1 Public Nonce needed' : 'Signature needed';
    }

    const msg = `${actionNeeded} from: ${targetLabel}\n${this.getFullShareLink(false)}`;

    navigator.clipboard.writeText(msg).then(() => {
      this.openAlert(
        'Nudge Message Copied',
        `Nudge message for ${targetLabel} copied! Paste it in your chat app.`,
      );
    });
    this.socket.logAction('Nudge Sent', `Reminder sent to ${targetLabel}`);
  }

  openShareModal() {
    this.showShareModal.set(true);
    this.dispatcher.emitModalView('Share Room Securely');
  }

  closeShareModal() {
    this.showShareModal.set(false);
    setTimeout(() => this.shareStep.set(1), 300);
  }

  toggleRoleFlag(flag: keyof ReturnType<typeof this.roleFlags>) {
    this.roleFlags.update((f) => ({ ...f, [flag]: !f[flag] }));
  }

  async generateAndCopy(type: 'full' | 'key') {
    this.activeGenType.set(type);
    this.isGeneratingRole.set(true);
    try {
      const token = await this.socket.generateAndRegisterRole(this.roleFlags());
      this.dispatcher.emitRoleGenerated(this.roleFlags());
      const fbek = this.socket.getRoomKey();
      const fullFragment = `${fbek}:${token}`;
      const baseUrl = window.location.href.split('#')[0];
      const fullLink = `${baseUrl}#${fullFragment}`;

      if (type === 'full') {
        this.doCopy(fullLink, this.fullLinkCopied);
        this.dispatcher.emitDataCopied('share-link-full' as any);
      } else {
        this.doCopy(fullFragment, this.keyCopied);
        this.dispatcher.emitDataCopied('decryption-key' as any);
      }

      setTimeout(() => this.closeShareModal(), 1500);
    } catch (e) {
      console.error('Failed to generate role link', e);
      this.openAlert('Generation Failed', 'An error occurred while generating the role token.');
    } finally {
      this.isGeneratingRole.set(false);
      this.activeGenType.set(null);
    }
  }

  copySecureLink() {
    const baseUrl = window.location.href.split('#')[0];
    this.doCopy(baseUrl, this.secureLinkCopied);
    this.socket.logAction('Link Copied (No Key)', 'User copied base room link');
    this.dispatcher.emitDataCopied('share-link');
  }

  copyFullLink() {
    this.doCopy(this.getFullShareLink(), this.fullLinkCopied);
    this.socket.logAction('Link Copied (With Key)', 'User copied room link');

    this.dispatcher.emitDataCopied('share-link-full');
    this.closeShareModal();
  }

  openKeyModal() {
    this.showKeyModal.set(true);
    this.dispatcher.emitModalView('Room Decryption Key');
  }
  closeKeyModal() {
    this.showKeyModal.set(false);
  }

  openAdminModal() {
    this.showAdminModal.set(true);
    this.dispatcher.emitModalView('Backup Admin Token');
  }

  closeAdminModal() {
    this.showAdminModal.set(false);
  }

  openRoomIdModal() {
    this.showRoomIdModal.set(true);
    this.dispatcher.emitModalView('Room ID');
  }
  closeRoomIdModal() {
    this.showRoomIdModal.set(false);
  }

  copyKey() {
    const fragment = this.socket.getCurrentFragment();
    if (fragment) {
      this.doCopy(fragment, this.keyCopied);
      this.socket.logAction('Key Copied', 'Copied full room access fragment');
      this.dispatcher.emitDataCopied('decryption-key');
      setTimeout(() => this.closeKeyModal(), 1500);
    }
  }

  async copyAdminToken() {
    const encryptedToken = sessionStorage.getItem(`admin_token_${this.roomId()}`);
    const roomKey = this.socket.getRoomKey();

    if (encryptedToken && roomKey) {
      try {
        const plainToken = await this.encryptionEngine.decrypt(encryptedToken, roomKey);

        if (plainToken) {
          this.doCopy(plainToken, this.adminCopied);
          this.socket.logAction('Admin Token Copied', 'Backed up the admin token');
          this.dispatcher.emitDataCopied('admin-token');
        }
      } catch (e) {
        console.error('Failed to decrypt admin token for clipboard', e);
      }
    }
    this.closeAdminModal();
  }

  copyRoomId() {
    if (this.roomId()) {
      this.doCopy(this.roomId()!, this.roomIdCopied);
      this.socket.logAction('Room ID Copied', 'Copied the room identifier');
      this.dispatcher.emitDataCopied('room-id');
      this.closeRoomIdModal();
    }
  }

  copyRoomLinkOnly() {
    const baseUrl = window.location.href.split('#')[0];
    this.doCopy(baseUrl, this.roomLinkCopied);
    this.socket.logAction('Room Link Copied', 'Copied the base room URL');
    this.dispatcher.emitDataCopied('share-link' as any);
    setTimeout(() => this.closeRoomIdModal(), 1500);
  }

  blurStates = signal<Record<PrivacySection, boolean>>({
    'transaction-overview': true,
    'transaction-proposal': true,
    'transaction-details': true,
    signers: true,
  });

  showPrivacyWarning = signal(false);
  pendingUnblurSection = signal<PrivacySection | null>(null);

  togglePrivacyBlur(section: PrivacySection) {
    if (this.blurStates()[section]) {
      this.pendingUnblurSection.set(section);
      this.showPrivacyWarning.set(true);

      this.dispatcher.emitModalView('Toggle Privacy Warning', section);
    } else {
      this.blurStates.update((s) => ({ ...s, [section]: true }));
      this.socket.logAction('Privacy Toggle', `Re-blurred ${section} section`);

      this.dispatcher.emitPrivacyToggle(section, 'hidden');
    }
  }

  confirmUnblur() {
    const section = this.pendingUnblurSection();
    if (section) {
      this.blurStates.update((s) => ({ ...s, [section]: false }));
      this.socket.logAction('Privacy Toggle', `Revealed ${section} section`);

      this.dispatcher.emitPrivacyToggle(section, 'reveal-section');
    }

    this.showPrivacyWarning.set(false);
    this.pendingUnblurSection.set(null);
  }

  confirmUnblurAll() {
    this.blurStates.set({
      'transaction-overview': false,
      'transaction-proposal': false,
      'transaction-details': false,
      signers: false,
    });
    this.socket.logAction('Privacy Toggle', `Revealed all sections`);

    this.dispatcher.emitPrivacyToggle('all' as any, 'reveal-all');

    this.showPrivacyWarning.set(false);
    this.pendingUnblurSection.set(null);
  }

  closePrivacyWarning() {
    const section = this.pendingUnblurSection();
    if (section) {
      this.dispatcher.emitPrivacyToggle(section, 'blurred');
    }

    this.showPrivacyWarning.set(false);
    this.pendingUnblurSection.set(null);
  }

  openFountainModal() {
    if (this.socket.isDescriptorRoom()) {
      this.exportFormat.set('bbqr');
    }
    this.regenerateFrames();
    this.showFountainModal.set(true);
    this.isFountainRevealed.set(false);
    this.dispatcher.emitModalView(
      this.socket.isDescriptorRoom()
        ? 'Export Descriptor (Air-Gapped)'
        : 'Export PSBT (Air-Gapped)',
    );
  }

  setDescriptorQrTarget(target: 'external-json' | 'multipath') {
    this.descriptorQrTarget.set(target);
    if (this.showFountainModal()) {
      this.regenerateFrames();
      if (this.isFountainRevealed()) {
        this.startFountainAnimation();
      }
    }
  }

  setExportFormat(format: 'ur' | 'bbqr') {
    this.exportFormat.set(format);
    this.dispatcher.emitFountainFormatChanged(format);

    if (this.showFountainModal()) {
      this.regenerateFrames();

      if (this.isFountainRevealed()) {
        this.startFountainAnimation();
      }
    }
  }

  regenerateFrames() {
    const state = this.socket.roomState();
    try {
      if (this.socket.isDescriptorRoom()) {
        const desc = state?.canonicalDescriptor || state?.descriptor;
        if (!desc) return;

        const isExternal = this.descriptorQrTarget() === 'external-json';
        const payload = isExternal
          ? this.socket.getExternalDescriptorExport(state?.roomName || 'SigningRoom')
              ?.externalDescriptor || desc
          : desc;

        if (this.exportFormat() === 'bbqr') {
          this.activeFountainFrames = this.urService.generateBBQrTextFrames(payload, 'U');
        } else {
          this.activeFountainFrames = this.urService.generateUrTextFrames(payload);
        }
        this.currentFrameIndex.set(0);
        return;
      }

      const psbtData = state?.psbt || state?.transientPsbt;
      if (!psbtData) return;

      if (this.exportFormat() === 'ur') {
        this.activeFountainFrames = this.urService.generateFrames(psbtData);
      } else {
        this.activeFountainFrames = this.urService.generateBBQrFrames(psbtData);
      }
      this.currentFrameIndex.set(0);
    } catch (e) {
      console.error('Failed to prepare frames', e);
    }
  }

  toggleFountainReveal() {
    const nextState = !this.isFountainRevealed();
    this.isFountainRevealed.set(nextState);

    this.dispatcher.emitFountainStateChanged(nextState, this.exportFormat());

    const artifactLabel = this.socket.isDescriptorRoom() ? 'Descriptor' : 'PSBT';

    if (nextState) {
      this.socket.logAction(
        'Privacy Toggle',
        `Revealed ${this.exportFormat().toUpperCase()} ${artifactLabel} QR`,
      );
      this.startFountainAnimation();
    } else {
      this.socket.logAction(
        'Privacy Toggle',
        `Blurred ${this.exportFormat().toUpperCase()} ${artifactLabel} QR`,
      );
      this.stopFountainAnimation();
    }
  }

  startFountainAnimation() {
    if (this.fountainInterval) clearInterval(this.fountainInterval);

    this.fountainInterval = setInterval(() => {
      this.currentFrameIndex.update((i) => (i + 1) % this.activeFountainFrames.length);
      this.renderFountainFrame();
    }, this.fountainSpeed());

    setTimeout(() => this.renderFountainFrame(), 0);
  }

  stopFountainAnimation() {
    if (this.fountainInterval) clearInterval(this.fountainInterval);
  }

  closeFountainModal() {
    this.showFountainModal.set(false);
    this.isFountainRevealed.set(false);
    this.stopFountainAnimation();
  }

  async renderFountainFrame() {
    if (!this.isFountainRevealed()) return;
    const canvas = document.getElementById('fountain-psbt-canvas') as HTMLCanvasElement;
    if (canvas && this.activeFountainFrames.length > 0) {
      const frame = this.activeFountainFrames[this.currentFrameIndex()];

      await QRCode.toCanvas(canvas, frame, {
        width: 320,
        margin: 2,
        color: { dark: '#000000', light: '#ffffff' },
      });
    }
  }

  startScanner() {
    this.showScannerModal.set(true);
    this.isScanningSigned.set(true);
    this.urService.resetDecoder();

    this.dispatcher.emitModalView(
      this.socket.isDescriptorRoom() ? 'Import Key Origin (Scanner)' : 'Import PSBT (Scanner)',
    );

    setTimeout(async () => {
      this.html5QrCode = new Html5Qrcode('signer-reader', {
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

  handleScanResult(decodedText: string) {
    if (this.socket.isDescriptorRoom()) {
      const text = this.urService.processTextFragment(decodedText);
      if (text) {
        this.stopScanner();
        void this.descriptorRoomView?.handleImportedKeyData(text, 'scan');
      }
      return;
    }

    const fullHex = this.urService.processFragment(decodedText);
    if (fullHex) {
      this.stopScanner();
      this.processScannedData(fullHex);
    }
  }

  stopScanner() {
    if (this.html5QrCode) {
      try {
        if (this.html5QrCode.getState() === 2) {
          this.html5QrCode
            .stop()
            .then(() => {
              this.html5QrCode?.clear();
              this.isScanningSigned.set(false);
              this.showScannerModal.set(false);
            })
            .catch(() => {
              this.html5QrCode?.clear();
              this.isScanningSigned.set(false);
              this.showScannerModal.set(false);
            });
        } else {
          this.html5QrCode.clear();
          this.isScanningSigned.set(false);
          this.showScannerModal.set(false);
        }
      } catch (e) {
        this.html5QrCode.clear();
        this.isScanningSigned.set(false);
        this.showScannerModal.set(false);
      }
    } else {
      this.isScanningSigned.set(false);
      this.showScannerModal.set(false);
    }
  }

  async processScannedData(data: string) {
    try {
      const clean = data.replace(/\s+/g, '');
      const psbtBytes = /^[0-9a-fA-F]+$/.test(clean) ? hex.decode(clean) : base64.decode(clean);
      const normalizedBase64 = base64.encode(psbtBytes);

      if (!this.validateCeremonyPayload(normalizedBase64)) {
        return;
      }

      const phase = this.socket.ceremonyPhase();

      if (phase === 'GATHERING_NONCES') {
        await this.socket.uploadNonce(normalizedBase64);
        this.dispatcher.emitPsbtImported('scan-nonce' as any);
      } else {
        await this.socket.uploadSignature(normalizedBase64);
        this.dispatcher.emitPsbtImported('scan');
      }
    } catch (e) {
      console.error('Failed to parse scanned PSBT data', e);
      this.openAlert('Scan Error', 'Failed to decode scanned QR payload.');
    }
  }

  updateFountainSpeed(newSpeed: number) {
    this.fountainSpeed.set(Number(newSpeed));

    if (this.isFountainRevealed() && this.showFountainModal()) {
      this.startFountainAnimation();
    }
  }

  private validateCeremonyPayload(psbtBase64: string): boolean {
    const state = this.socket.roomState();
    const phase = this.socket.ceremonyPhase();
    const isMuSig2 = state?.protocol === 'musig2';
    const currentSigners = this.socket.signers();

    const inspection = PsbtUtils.inspectCeremonyPayload(psbtBase64);

    if (!inspection.isValidPsbt) {
      this.openAlert(
        'Invalid PSBT Data',
        'The uploaded payload could not be parsed as a valid Bitcoin PSBT.',
      );
      return false;
    }

    const expectedTxId = this.socket.txDetails()?.txId;
    if (expectedTxId && inspection.txId && expectedTxId !== inspection.txId) {
      this.openAlert(
        'Transaction Mismatch',
        `This PSBT belongs to a different transaction (${inspection.txId.slice(0, 8)}...) and does not match this room (${expectedTxId.slice(0, 8)}...).`,
      );
      return false;
    }

    if (phase === 'AGGREGATING_NONCES') {
      this.openAlert(
        'Aggregation in Progress',
        'Please wait a moment while the Coordinator finishes aggregating Round 1 nonces.',
      );
      return false;
    }

    if (isMuSig2 && phase === 'GATHERING_NONCES') {
      if (inspection.hasMuSig2PartialSig || inspection.hasStandardSig) {
        this.openAlert(
          'Wrong Ceremony Step (Step 1 of 2)',
          'The room is currently in Step 1 (Collect Nonces), but this file contains a signature.\n\nPlease upload your Round 1 Public Nonce first.',
        );
        return false;
      }

      if (!inspection.hasMuSig2Nonce || inspection.nonceFingerprints.length === 0) {
        this.openAlert(
          'No Public Nonce Found',
          'This PSBT does not contain any MuSig2 public nonces (0x1b). Please generate a public nonce on your signing device before uploading.',
        );
        return false;
      }

      const newNonceSigners = inspection.nonceFingerprints.filter((fp: string) => {
        const existing = currentSigners.find((s) => s.fingerprint === fp);
        return existing && !existing.hasNonce;
      });

      if (newNonceSigners.length === 0) {
        const fpLabels = inspection.nonceFingerprints
          .map((fp: string) => this.getSignerLabel(fp))
          .join(', ');
        this.openAlert(
          'Duplicate Nonce',
          `Public nonce for ${fpLabels} has already been uploaded in Step 1.`,
        );
        return false;
      }

      return true;
    }

    if (isMuSig2) {
      if (!inspection.hasMuSig2PartialSig) {
        if (inspection.hasMuSig2Nonce) {
          this.openAlert(
            'Wrong Ceremony Step (Step 2 of 2)',
            'This file only contains Round 1 public nonces and no partial signatures.\n\nThe room is now in Step 2 (Collect Signatures). Please export the aggregated transaction, sign it, and upload your partial signature.',
          );
        } else {
          this.openAlert(
            'No Partial Signature Found',
            'This PSBT does not contain a MuSig2 partial signature (0x1c). Please sign the transaction on your device first.',
          );
        }
        return false;
      }
    } else {
      if (!inspection.hasStandardSig && !inspection.hasMuSig2PartialSig) {
        this.openAlert(
          'No Signature Found',
          'This PSBT is unsigned. Please sign the transaction on your hardware wallet before uploading.',
        );
        return false;
      }
    }

    if (inspection.signedFingerprints.length > 0) {
      const newSignedSigners = inspection.signedFingerprints.filter((fp: string) => {
        const existing = currentSigners.find((s) => s.fingerprint === fp);
        return existing && !existing.signed;
      });

      if (newSignedSigners.length === 0) {
        const fpLabels = inspection.signedFingerprints
          .map((fp: string) => this.getSignerLabel(fp))
          .join(', ');
        this.openAlert(
          'Duplicate Signature',
          `Signature for ${fpLabels} has already been uploaded.`,
        );
        return false;
      }
    }

    return true;
  }

  getScriptTypeInfo(scriptType: string): { label: string; tooltip: string } {
    switch (scriptType) {
      case 'P2TR':
        return { label: 'Taproot', tooltip: 'Pay-to-Taproot (P2TR)' };
      case 'P2WSH':
      case 'P2WPKH':
        return { label: 'SegWit', tooltip: `Native SegWit (${scriptType})` };
      case 'P2SH':
        return { label: 'Nested-Segwit', tooltip: 'Pay-to-Script-Hash / Nested SegWit (P2SH)' };
      case 'P2PKH':
        return { label: 'Legacy', tooltip: 'Pay-to-Public-Key-Hash (Legacy)' };
      default:
        return { label: 'Unknown', tooltip: `Standard Script (${scriptType})` };
    }
  }

  splitAddress(address: string): { prefix: string; body: string; checksum: string } {
    if (!address || address.length < 14) return { prefix: '', body: address, checksum: '' };
    return {
      prefix: address.slice(0, 4),
      body: address.slice(4, -6),
      checksum: address.slice(-6),
    };
  }

  openPathModal(title: string, paths: TxDerivationInfo[]) {
    this.inspectingPathsTitle.set(title);
    this.inspectingPathsList.set(paths || []);
    this.showPathModal.set(true);
    this.dispatcher.emitModalView('Inspect Derivation Paths');
  }

  closePathModal() {
    this.showPathModal.set(false);
    this.inspectingPathsTitle.set('');
    this.inspectingPathsList.set([]);
  }
}