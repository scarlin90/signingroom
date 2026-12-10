/*
 * Copyright (C) 2026 Stateless Research Ltd
 * Licensed under the GNU Affero General Public License v3.0
 */

import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  LucideUsers,
  LucideUser,
  LucideCheckCircle,
  LucideEdit2,
  LucideTag,
  LucideBell,
  LucideEye,
  LucideEyeOff,
  LucideLock,
} from '@lucide/angular';

export interface SignerCardItem {
  fingerprint: string;
  label?: string;
  subtitle?: string;
  isComplete: boolean;
  statusText?: string;
  canNudge?: boolean;
}

@Component({
  selector: 'app-signers-panel',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    LucideUsers,
    LucideUser,
    LucideCheckCircle,
    LucideEdit2,
    LucideTag,
    LucideBell,
    LucideEye,
    LucideEyeOff,
    LucideLock,
  ],
  templateUrl: './signers-panel.component.html',
})
export class SignersPanelComponent {
  @Input() cardId = 'card-signers-list';
  @Input() title = 'Signers';
  @Input() statusCountText = '';
  @Input() signers: SignerCardItem[] = [];
  @Input() emptySlots: number[] = [];
  @Input() emptyText = 'Loading Signers...';
  @Input() isCoordinator = false;
  @Input() isBlurred = false;
  @Input() canViewSigners = true;
  @Input() canClaimCoordinator = false;

  @Output() togglePrivacy = new EventEmitter<void>();
  @Output() editLabel = new EventEmitter<SignerCardItem>();
  @Output() nudge = new EventEmitter<SignerCardItem>();
  @Output() nudgeEmptySlot = new EventEmitter<number>();
  @Output() claimCoordinator = new EventEmitter<string>();

  public showClaimInput = signal(false);
  public claimPassword = signal('');

  submitClaim() {
    const clean = this.claimPassword().trim();
    if (!clean) return;
    this.claimCoordinator.emit(clean);
    this.claimPassword.set('');
    this.showClaimInput.set(false);
  }
}