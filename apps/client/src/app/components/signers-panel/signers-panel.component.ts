/*
 * Copyright (C) 2026 Stateless Research Ltd
 * Licensed under the GNU Affero General Public License v3.0
 */

import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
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

  @Output() togglePrivacy = new EventEmitter<void>();
  @Output() editLabel = new EventEmitter<SignerCardItem>();
  @Output() nudge = new EventEmitter<SignerCardItem>();
  @Output() nudgeEmptySlot = new EventEmitter<number>();
}