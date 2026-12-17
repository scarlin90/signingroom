import { Injectable } from '@angular/core';
import { SocketService } from '../socket/socket.service';
import {
  ModalViewedPayload,
  PrivacyToggledPayload,
  PrivacySection,
  PrivacyState,
  DataCopiedPayload,
  RoomRenamedPayload,
  ParticipantLabelledPayload,
  DownloadTriggeredPayload,
  RoomStateChangedPayload,
  QrStateChangedPayload,
  FountainFormatChangedPayload,
  PsbtImportedPayload,
  TransactionViewChangedPayload,
  BaseEventContext,
  SecurityAlertPayload,
  AddressLabelledPayload,
  NonceReceivedPayload,
  NoncesAggregatedPayload,
  KeyOriginReceivedPayload,
  DescriptorPublishedPayload,
  DescriptorAttestedPayload,
  DescriptorVerifiedPayload,
} from '../../models/widget-events.model';

@Injectable({
  providedIn: 'root',
})
export class WidgetDispatcherService {
  constructor(private socket: SocketService) {}

  /**
   * Securely checks if the application is running inside an iframe.
   */
  public get isEmbedded(): boolean {
    try {
      return window !== window.top;
    } catch (e) {
      return true;
    }
  }

  private targetOrigin: string = typeof window !== 'undefined' ? window.location.origin : '';

  /**
   * Sets the strict origin for all outgoing window.postMessage events.
   */
  public setTargetOrigin(origin: string): void {
    this.targetOrigin = origin;
  }

  /**
   * Helper to return current state of room
   */
  private getBaseContext(): BaseEventContext {
    const state = this.socket.roomState();
    return {
      roomId: state?.roomId || null,
      sessionId: this.socket.currentSessionId() || null,
      role: this.socket.isCoordinator() ? 'coordinator' : state ? 'guest' : 'unknown',
      network: state?.network || null,
      roomType: state?.roomType || null,
      timestamp: Date.now(),
    };
  }

  /**
   * Core dispatcher that emits events to the parent window (signing room) with a consistent structure. All widget events should funnel through this method.
   */
  private dispatchEvent(action: string, payload: any): void {
    if (!this.isEmbedded) {
      return;
    }

    if (window && window.parent) {
      const enrichedPayload = {
        ...this.getBaseContext(),
        ...payload,
      };

      window.parent.postMessage(
        {
          type: 'SIGNING_ROOM_EVENT',
          action: action,
          payload: enrichedPayload,
        },
        this.targetOrigin,
      );
    }
  }

  // --- PRIVACY TOGGLES ---

  emitModalView(modalName: string, context?: string): void {
    const payload: ModalViewedPayload = { modalName, context };
    this.dispatchEvent('modalViewed', payload);
  }

  emitPrivacyToggle(section: PrivacySection, state: PrivacyState): void {
    const payload: PrivacyToggledPayload = { section, state };
    this.dispatchEvent('privacyToggled', payload);
  }

  // --- ROOM OVERVIEW & ACTIONS ---

  emitRoomRenamed(newName: string): void {
    const payload: RoomRenamedPayload = { newName };
    this.dispatchEvent('roomRenamed', payload);
  }

  emitDataCopied(dataType: DataCopiedPayload['dataType']): void {
    const payload: DataCopiedPayload = { dataType };
    this.dispatchEvent('dataCopied', payload);
  }

  emitDownloadTriggered(fileType: DownloadTriggeredPayload['fileType']): void {
    const payload: DownloadTriggeredPayload = { fileType };
    this.dispatchEvent('downloadTriggered', payload);
  }

  emitRoomStateChanged(state: RoomStateChangedPayload['state']): void {
    const payload: RoomStateChangedPayload = { state };
    this.dispatchEvent('roomStateChanged', payload);
  }

  emitQrStateChanged(includesKey: boolean, isRevealed: boolean): void {
    const payload: QrStateChangedPayload = { includesKey, isRevealed };
    this.dispatchEvent('qrStateChanged', payload);
  }

  // --- SIGNER ACTIONS & TRANSACTION DETAILS ---

  emitFountainFormatChanged(format: FountainFormatChangedPayload['format']): void {
    this.dispatchEvent('fountainFormatChanged', { format });
  }

  emitFountainStateChanged(isRevealed: boolean, format: string): void {
    this.dispatchEvent('fountainStateChanged', { isRevealed, format });
  }

  emitPsbtImported(method: PsbtImportedPayload['method']): void {
    this.dispatchEvent('psbtImported', { method });
  }

  emitTransactionViewChanged(view: TransactionViewChangedPayload['view']): void {
    this.dispatchEvent('transactionViewChanged', { view });
  }

  emitDestinationVerified(
    type: 'inputs' | 'outputs',
    address: string | 'batch',
    isVerified: boolean,
  ): void {
    this.dispatchEvent('destinationVerified', { type, address, isVerified });
  }

  emitAddressCopied(address: string): void {
    this.dispatchEvent('addressCopied', { address });
  }

  emitRoomCreated(
    roomId: string,
    network: string,
    roomType: 'psbt' | 'descriptor' = 'psbt',
  ): void {
    this.dispatchEvent('roomCreated', { roomId, network, roomType });
  }

  // --- TRANSACTION FINALIZATION ---
  emitTransactionFinalized(payload: {
    txId: string;
    txHex: string;
    roomState: any;
    auditLogCsv: string;
    settlementCsv: string | undefined;
    auditPdfUri: string | null;
  }): void {
    this.dispatchEvent('transactionFinalized', payload);
  }

  // --- PARTICIPANT PRESENCE ---
  emitParticipantPresence(
    action: 'joined' | 'left',
    participantId: string,
    participantRole: string,
    displayName?: string,
  ): void {
    this.dispatchEvent('participantPresence', {
      action,
      participantId,
      participantRole,
      displayName,
    });
  }

  // --- SIGNATURES ---
  emitSignatureReceived(
    fingerprint: string,
    signerLabel?: string,
    signerSessionId?: string,
    signerName?: string,
  ): void {
    this.dispatchEvent('signatureReceived', {
      fingerprint,
      signerLabel,
      signerSessionId,
      signerName,
    });
  }

  emitParticipantLabelled(
    target: 'self' | 'participant' | 'signer',
    label: string,
    fingerprint?: string,
    participantId?: string,
  ): void {
    this.dispatchEvent('participantLabelled', { target, label, fingerprint, participantId });
  }

  // --- ADDRESS LABELLING ---
  emitAddressLabelled(address: string, label: string): void {
    this.dispatchEvent('addressLabelled', { address, label });
  }

  emitSecurityAlert(
    alertType: SecurityAlertPayload['alertType'],
    severity: SecurityAlertPayload['severity'],
    message: string,
  ): void {
    this.dispatchEvent('securityAlert', { alertType, severity, message });
  }

  // --- RBAC & SECURITY ---
  emitRoleGenerated(constraints: Record<string, boolean>): void {
    this.dispatchEvent('roleGenerated', { constraints });
  }

  emitPolicyViolation(message: string): void {
    this.dispatchEvent('policyViolation', { message });
  }

  // --- Musig2 Events ---

  emitNonceReceived(
    fingerprint: string,
    noncesReceived: number,
    threshold: number,
    signerLabel?: string,
    signerSessionId?: string,
    signerName?: string,
  ): void {
    const payload: NonceReceivedPayload = {
      fingerprint,
      signerLabel,
      signerSessionId,
      signerName,
      noncesReceived,
      threshold,
    };
    this.dispatchEvent('nonceReceived', payload);
  }

  emitNoncesAggregated(
    phase: NoncesAggregatedPayload['phase'],
    noncesReceived: number,
    threshold: number,
  ): void {
    const payload: NoncesAggregatedPayload = {
      phase,
      noncesReceived,
      threshold,
    };
    this.dispatchEvent('noncesAggregated', payload);
  }

  // --- DESCRIPTOR ROOM EVENTS ---

  emitKeyOriginImported(
    method: 'scan' | 'upload',
    mode: 'key-origin' | 'attestation',
    fingerprint: string,
  ): void {
    this.dispatchEvent('keyOriginImported', { method, mode, fingerprint });
  }

  emitKeyOriginReceived(payload: KeyOriginReceivedPayload): void {
    this.dispatchEvent('keyOriginReceived', payload);
  }

  emitDescriptorPublished(payload: DescriptorPublishedPayload): void {
    this.dispatchEvent('descriptorPublished', payload);
  }

  emitDescriptorAttested(payload: DescriptorAttestedPayload): void {
    this.dispatchEvent('descriptorAttested', payload);
  }

  emitDescriptorVerified(payload: DescriptorVerifiedPayload): void {
    this.dispatchEvent('descriptorVerified', payload);
  }

  emitDescriptorViewChanged(view: 'keys' | 'raw'): void {
    this.dispatchEvent('descriptorViewChanged', { view });
  }
}
