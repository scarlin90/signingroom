/*
 * Copyright (C) 2026 Stateless Research Ltd
 * Licensed under the GNU Affero General Public License v3.0
 */

import { Component, EventEmitter, Input, Output, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  LucideCheckCircle,
  LucideCheck,
  LucideCopy,
  LucideDownload,
  LucideDownloadCloud,
  LucideShield,
  LucideShieldCheck,
  LucideShieldAlert,
  LucideUploadCloud,
  LucideLock,
  LucideLoader2,
  LucideAlertTriangle,
  LucideEye,
  LucideEyeOff,
  LucideSearch,
} from '@lucide/angular';
import { DescriptorScriptType, DescriptorUtils, KeyOriginRecord } from '@signing-room/sdk';
import { SocketService } from '../../services/socket/socket.service';
import { ConfigService } from '../../services/config/config.service';
import { SignerCardItem, SignersPanelComponent } from '../signers-panel/signers-panel.component';

@Component({
  selector: 'app-descriptor-room-view',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    SignersPanelComponent,
    LucideCheckCircle,
    LucideCheck,
    LucideCopy,
    LucideDownload,
    LucideDownloadCloud,
    LucideShield,
    LucideShieldCheck,
    LucideShieldAlert,
    LucideUploadCloud,
    LucideLock,
    LucideLoader2,
    LucideAlertTriangle,
    LucideEye,
    LucideEyeOff,
    LucideSearch,
  ],
  templateUrl: './descriptor-room-view.component.html',
})
export class DescriptorRoomViewComponent {
  public readonly configService = inject(ConfigService);

  @Input() isEmbedded = false;
  @Input() isExpired = false;
  @Input() hideProposal = false;
  @Input() hideDetails = false;
  @Input() hideSigners = false;

  @Output() toggleProposalPrivacy = new EventEmitter<void>();
  @Output() toggleDetailsPrivacy = new EventEmitter<void>();
  @Output() toggleSignersPrivacy = new EventEmitter<void>();
  @Output() openLabelModal = new EventEmitter<{ fingerprint: string; currentLabel: string }>();
  @Output() openNudgeModal = new EventEmitter<{ fingerprint: string; label?: string }>();
  @Output() openAlert = new EventEmitter<{ title: string; message: string }>();
  @Output() openConfirm = new EventEmitter<{
    title: string;
    message: string;
    action: () => void;
    isDestructive?: boolean;
  }>();
  @Output() claimCoordinator = new EventEmitter<string>();

  // Key-origin submission state
  public keyOriginInput = signal('');
  public deviceLabelInput = signal('');
  public isSubmittingKey = signal(false);

  // Publish & attestation state
  public isPublishing = signal(false);
  public isAttesting = signal(false);
  public copiedDescriptor = signal(false);
  public copiedXpub = signal<string | null>(null);
  public myFingerprints = signal<string[]>([]);
  public customAttestInput = signal('');

  // Details inspector state (mirrors Transaction Details tabs & search)
  public detailsTab = signal<'keys' | 'raw'>('keys');
  public keySearchQuery = signal('');

  public policy = computed(() => this.socket.descriptorPolicy());
  public isCustomMode = computed(() => this.policy()?.scriptType === 'custom');

  public scriptTypeLabel = computed(() => {
    switch (this.policy()?.scriptType) {
      case 'wsh-sortedmulti':
        return 'Native SegWit · wsh(sortedmulti)';
      case 'sh-wsh-sortedmulti':
        return 'Nested SegWit · sh(wsh(sortedmulti))';
      case 'sh-sortedmulti':
        return 'Legacy · sh(sortedmulti)';
      case 'tr-sortedmulti_a':
        return 'Taproot · tr(sortedmulti_a)';
      case 'tr-musig':
        return 'Taproot MuSig2 · tr(musig)';
      case 'custom':
        return 'Custom Miniscript / Output Descriptor';
      default:
        return 'Multisig Descriptor';
    }
  });

  public scriptTypeBadge = computed(() => {
    switch (this.policy()?.scriptType) {
      case 'wsh-sortedmulti':
        return 'SEGWIT';
      case 'sh-wsh-sortedmulti':
        return 'NESTED-SEGWIT';
      case 'sh-sortedmulti':
        return 'LEGACY';
      case 'tr-sortedmulti_a':
        return 'TAPROOT';
      case 'tr-musig':
        return 'MUSIG2';
      case 'custom':
        return 'CUSTOM';
      default:
        return 'BIP-380';
    }
  });

  public expectedCosigners = computed(
    () => this.policy()?.totalCosigners || this.socket.keyOrigins().length || 2,
  );

  public isRoomFullOfKeys = computed(
    () => this.socket.keyOrigins().length >= this.expectedCosigners(),
  );

  public emptySlots = computed(() => {
    const remaining = Math.max(0, this.expectedCosigners() - this.socket.keyOrigins().length);
    return Array.from({ length: remaining }, (_, i) => this.socket.keyOrigins().length + i + 1);
  });

  public activeDescriptor = computed(
    () => this.socket.roomState()?.canonicalDescriptor || this.socket.roomState()?.descriptor || null,
  );

  public activeChecksum = computed(() => {
    const desc = this.activeDescriptor();
    if (!desc) return null;
    try {
      return DescriptorUtils.getChecksum(desc);
    } catch {
      return null;
    }
  });

  public canUpload = computed(
    () =>
      this.socket.isCoordinator() ||
      this.socket.currentConstraints()?.canUploadSignature !== false,
  );

  public canExport = computed(
    () =>
      this.socket.isCoordinator() || this.socket.currentConstraints()?.canExportPsbt !== false,
  );

  public canViewDetails = computed(
    () =>
      this.socket.isCoordinator() || this.socket.currentConstraints()?.canViewDetails !== false,
  );

  public unpublishedKeys = computed(() => {
    const desc = this.activeDescriptor();
    const keys = this.socket.keyOrigins();
    if (!desc) return keys;
    return keys.filter((k) => !desc.toLowerCase().includes(`[${k.fingerprint.toLowerCase()}/`));
  });

  public myAttestableKeys = computed(() => {
    const desc = this.activeDescriptor();
    if (!desc) return [];
    const attestations = this.socket.attestations();
    const mine = new Set(this.myFingerprints());

    return this.socket
      .keyOrigins()
      .filter(
        (k) =>
          mine.has(k.fingerprint.toLowerCase()) &&
          !attestations[k.fingerprint] &&
          desc.toLowerCase().includes(`[${k.fingerprint.toLowerCase()}/`),
      );
  });

  public readyToPublish = computed(() => {
    if (this.isCustomMode()) return false;
    const collected = this.socket.keyOrigins().length;
    return (
      collected >= this.expectedCosigners() &&
      (!this.activeDescriptor() || this.unpublishedKeys().length > 0)
    );
  });

  public filteredKeyOrigins = computed(() => {
    const query = this.keySearchQuery().toLowerCase().trim();
    const keys = this.socket.keyOrigins();
    if (!query) return keys;

    return keys.filter((k) => {
      const label = this.getSignerLabel(k).toLowerCase();
      return (
        k.fingerprint.toLowerCase().includes(query) ||
        k.derivationPath.toLowerCase().includes(query) ||
        k.xpub.toLowerCase().includes(query) ||
        label.includes(query)
      );
    });
  });

  public descriptorSignerItems = computed<SignerCardItem[]>(() => {
    const attestations = this.socket.attestations();
    return this.socket.keyOrigins().map((k) => {
      const fp = k.fingerprint.toLowerCase();
      const isAttested = Boolean(attestations[k.fingerprint] || attestations[fp]);

      return {
        fingerprint: k.fingerprint,
        label: this.getSignerLabel(k) || undefined,
        isComplete: isAttested,
        statusText: isAttested ? 'Attested' : 'Pending',
        canNudge: !isAttested,
      };
    });
  });

  constructor(public socket: SocketService) {
    const roomId = this.socket.roomState()?.roomId;
    if (roomId && typeof sessionStorage !== 'undefined') {
      try {
        const saved = JSON.parse(sessionStorage.getItem(`my_fps_${roomId}`) || '[]');
        if (Array.isArray(saved)) this.myFingerprints.set(saved);
      } catch {}
    }
  }

  isKeyAttested(fingerprint: string): boolean {
    const attestations = this.socket.attestations();
    return Boolean(attestations[fingerprint] || attestations[fingerprint.toLowerCase()]);
  }

  getSignerLabel(k: KeyOriginRecord): string {
    const fp = k.fingerprint.toLowerCase();
    const labels = this.socket.roomState()?.signerLabels;
    return labels?.[fp] || labels?.[k.fingerprint] || k.label || '';
  }

  splitXpub(xpub: string): { prefix: string; body: string; suffix: string } {
    if (!xpub || xpub.length < 14) return { prefix: '', body: xpub, suffix: '' };
    return {
      prefix: xpub.slice(0, 6),
      body: xpub.slice(6, -6),
      suffix: xpub.slice(-6),
    };
  }

  onEditSignerLabel(item: SignerCardItem) {
    if (!this.socket.isCoordinator()) return;
    this.openLabelModal.emit({
      fingerprint: item.fingerprint.toLowerCase(),
      currentLabel: item.label || '',
    });
  }

  onNudgeSigner(item: SignerCardItem) {
    this.openNudgeModal.emit({
      fingerprint: item.fingerprint.toLowerCase(),
      label: item.label,
    });
  }

  onNudgeEmptySlot(slotNumber: number) {
    this.openNudgeModal.emit({
      fingerprint: '',
      label: `Cosigner #${slotNumber}`,
    });
  }

  async submitKeyOrigin() {
    if (this.isRoomFullOfKeys()) {
      this.openAlert.emit({
        title: 'Key Capacity Reached',
        message: `All ${this.expectedCosigners()} cosigner keys have already been submitted for this wallet quorum.`,
      });
      return;
    }

    const raw = this.keyOriginInput().trim();
    const parsed = DescriptorUtils.parseKeyOrigin(raw);

    if (!parsed) {
      this.openAlert.emit({
        title: 'Invalid Key Origin',
        message: 'Expected format: [fingerprint/path]xpub (e.g. [a1b2c3d4/48h/0h/0h/2h]xpub6D...)',
      });
      return;
    }

    const fp = parsed.fingerprint.toLowerCase();

    if (this.socket.keyOrigins().some((k) => k.fingerprint.toLowerCase() === fp)) {
      this.openAlert.emit({
        title: 'Duplicate Fingerprint',
        message: `A key origin for fingerprint [${fp}] has already been submitted to this room.`,
      });
      return;
    }

    this.isSubmittingKey.set(true);
    try {
      const record: KeyOriginRecord = {
        ...parsed,
        label: this.deviceLabelInput().trim() || undefined,
      };
      await this.socket.uploadKeyOrigin(record);

      const updated = Array.from(new Set([...this.myFingerprints(), fp]));
      this.myFingerprints.set(updated);

      const roomId = this.socket.roomState()?.roomId;
      if (roomId && typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(`my_fps_${roomId}`, JSON.stringify(updated));
      }

      this.keyOriginInput.set('');
      this.deviceLabelInput.set('');
    } catch (e) {
      console.error(e);
      this.openAlert.emit({ title: 'Upload Failed', message: 'Could not upload key origin.' });
    } finally {
      this.isSubmittingKey.set(false);
    }
  }

  async publishFromCollectedKeys() {
    if (this.isCustomMode()) return;

    const records = this.socket.keyOrigins();
    if (records.length === 0) return;

    const activePolicy = this.policy();
    const scriptType: DescriptorScriptType =
      activePolicy?.scriptType && activePolicy.scriptType !== 'custom'
        ? activePolicy.scriptType
        : 'wsh-sortedmulti';

    const threshold =
      scriptType === 'tr-musig'
        ? records.length
        : Math.min(Math.max(1, activePolicy?.threshold || 2), records.length);

    const doPublish = async () => {
      this.isPublishing.set(true);
      try {
        const built = DescriptorUtils.buildCanonicalDescriptor(threshold, records, scriptType);
        await this.socket.publishDescriptor(built.descriptor, built.canonicalDescriptor);
      } catch (e: any) {
        this.openAlert.emit({
          title: 'Publish Failed',
          message: e?.message || 'Could not build canonical descriptor.',
        });
      } finally {
        this.isPublishing.set(false);
      }
    };

    const existingAttestations = Object.keys(this.socket.attestations()).length;
    if (existingAttestations > 0) {
      this.openConfirm.emit({
        title: 'Republish Descriptor?',
        message: `Publishing a new descriptor will reset all ${existingAttestations} existing signer attestation(s). Continue?`,
        action: () => void doPublish(),
        isDestructive: true,
      });
    } else {
      await doPublish();
    }
  }

  async attestKey(fingerprint: string) {
    const fp = fingerprint.trim().toLowerCase();
    const desc = this.activeDescriptor();
    if (!fp || !desc) return;

    const record = this.socket.roomState()?.keyOrigins?.[fp];
    if (record && !DescriptorUtils.verifyKeyInDescriptor(desc, record)) {
      this.openAlert.emit({
        title: 'Verification Failed',
        message: `Key [${fp}] was not found in the published canonical descriptor or checksum is invalid.`,
      });
      return;
    }

    this.isAttesting.set(true);
    try {
      await this.socket.attestDescriptor(fp, this.activeChecksum() || undefined, 'Verified locally');
    } catch (e) {
      console.error(e);
      this.openAlert.emit({ title: 'Attestation Failed', message: 'Could not submit attestation.' });
    } finally {
      this.isAttesting.set(false);
    }
  }

  async attestFromKeyOrigin() {
    const desc = this.activeDescriptor();
    const raw = this.customAttestInput().trim();
    if (!desc || !raw) return;

    const parsed = DescriptorUtils.parseKeyOrigin(raw);
    if (!parsed) {
      this.openAlert.emit({
        title: 'Invalid Key Origin',
        message: 'Expected format: [fingerprint/path]xpub (e.g. [a1b2c3d4/48h/0h/0h/2h]xpub6D...)',
      });
      return;
    }

    const fp = parsed.fingerprint.toLowerCase();
    if (this.socket.attestations()[fp]) {
      this.openAlert.emit({
        title: 'Already Attested',
        message: `Cosigner [${fp}] has already attested to this descriptor.`,
      });
      return;
    }

    if (!DescriptorUtils.verifyKeyInDescriptor(desc, parsed)) {
      this.openAlert.emit({
        title: 'Key Mismatch',
        message: `Key [${fp}] and xpub were not found in this canonical descriptor.`,
      });
      return;
    }

    this.isAttesting.set(true);
    try {
      await this.socket.uploadKeyOrigin(parsed);
      await this.socket.attestDescriptor(
        fp,
        this.activeChecksum() || undefined,
        'Verified own key origin against custom descriptor',
      );
      this.customAttestInput.set('');
    } catch (e) {
      console.error(e);
      this.openAlert.emit({ title: 'Attestation Failed', message: 'Could not submit attestation.' });
    } finally {
      this.isAttesting.set(false);
    }
  }

  copyDescriptor() {
    if (!this.canExport()) return;
    const desc = this.activeDescriptor();
    if (!desc) return;
    navigator.clipboard.writeText(desc);
    this.copiedDescriptor.set(true);
    setTimeout(() => this.copiedDescriptor.set(false), 2000);
  }

  downloadDescriptor() {
    if (!this.canExport()) return;
    const desc = this.activeDescriptor();
    if (!desc) return;
    const checksum = this.activeChecksum() || 'descriptor';
    const blob = new Blob([desc], { type: 'text/plain' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wallet_descriptor_${checksum}.txt`;
    a.click();
    window.URL.revokeObjectURL(url);
  }

  copyXpub(k: KeyOriginRecord) {
    const expr = DescriptorUtils.formatKeyExpression(k, false).replace(/\/0\/\*$/, '');
    navigator.clipboard.writeText(expr);
    this.copiedXpub.set(k.fingerprint);
    setTimeout(() => {
      if (this.copiedXpub() === k.fingerprint) {
        this.copiedXpub.set(null);
      }
    }, 2000);
  }
}