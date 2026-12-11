/*
 * Copyright (C) 2026 Stateless Research Ltd
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as published
 * by the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU Affero General Public License for more details.
 * Commercial licenses: https://statelessresearch.com/
 */
export interface DescriptorRoomConfig {
  scriptType?:
    | 'sh-sortedmulti'
    | 'sh-wsh-sortedmulti'
    | 'wsh-sortedmulti'
    | 'tr-sortedmulti_a'
    | 'tr-musig'
    | 'custom';
  threshold?: number;
  totalCosigners?: number;
  descriptor?: string;
  network?: 'bitcoin' | 'testnet' | 'signet';
}

export class SigningRoomElement extends HTMLElement {
  private iframe: HTMLIFrameElement;
  private targetOrigin = '';
  private messageListener?: (event: MessageEvent) => void;

  private _isReady = false;
  private _commandQueue: Array<{ action: string; payload: any }> = [];

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });

    this.iframe = document.createElement('iframe');
    this.iframe.style.width = '100%';
    this.iframe.style.height = '100%';
    this.iframe.style.minHeight = '600px';
    this.iframe.style.border = 'none';
    this.iframe.style.borderRadius = '12px';
    this.iframe.allow = 'clipboard-write; camera';
  }

  connectedCallback() {
    const rawOrigin = this.getAttribute('relay-endpoint')?.trim();
    if (!rawOrigin) {
      const message = '[SigningRoomElement] Missing required "relay-endpoint" attribute.';
      console.error(message);
      this.dispatchEvent(
        new CustomEvent('signingError', {
          detail: { code: 'MISSING_RELAY_ENDPOINT', message },
          bubbles: true,
          composed: true,
        }),
      );
      return;
    }

    this.targetOrigin = rawOrigin.replace(/\/$/, '');

    const network = this.getAttribute('network') || 'bitcoin';
    const roomType = this.getAttribute('room-type'); // 'psbt' | 'descriptor'
    const roomId = this.getAttribute('room-id');
    const key = this.getAttribute('decryption-key');
    const view = this.getAttribute('view');
    const licenseToken = this.getAttribute('license-token');

    const hostOrigin = encodeURIComponent(window.location.origin);

    let src = `${this.targetOrigin}/create?embedded=true&network=${network}&host=${hostOrigin}`;

    if (roomType) src += `&roomType=${encodeURIComponent(roomType)}`;
    if (view) src += `&view=${encodeURIComponent(view)}`;
    if (licenseToken) src += `&licenseToken=${encodeURIComponent(licenseToken)}`;

    if (roomId) {
      src = `${this.targetOrigin}/room/${roomId}?embedded=true&host=${hostOrigin}`;
      if (licenseToken) src += `&licenseToken=${encodeURIComponent(licenseToken)}`;
      if (key) src += `#${key}`;
    }

    this.iframe.src = src;
    this.shadowRoot?.appendChild(this.iframe);

    this.messageListener = this.handleMessage.bind(this);
    window.addEventListener('message', this.messageListener);
  }

  private sendCommand(action: string, payload: any) {
    if (this._isReady && this.iframe.contentWindow) {
      this.iframe.contentWindow.postMessage(
        {
          type: 'SIGNING_ROOM_COMMAND',
          action,
          payload,
        },
        this.targetOrigin,
      );
    } else {
      this._commandQueue.push({ action, payload });
    }
  }

  loadPsbt(psbtBase64: string) {
    this.sendCommand('LOAD_PSBT', psbtBase64);
  }

  loadDescriptor(config: string | DescriptorRoomConfig) {
    this.sendCommand('LOAD_DESCRIPTOR', config);
  }

  disconnectedCallback() {
    if (this.messageListener) {
      window.removeEventListener('message', this.messageListener);
    }
  }

  handleMessage(event: MessageEvent) {
    if (event.origin !== this.targetOrigin) return;

    const { type, action, payload } = event.data || {};

    if (type === 'SIGNING_ROOM_EVENT' && action) {
      if (action === 'WIDGET_READY') {
        this._isReady = true;
        while (this._commandQueue.length > 0) {
          const cmd = this._commandQueue.shift()!;
          this.sendCommand(cmd.action, cmd.payload);
        }
      }

      this.dispatchEvent(
        new CustomEvent(action, {
          detail: payload,
          bubbles: true,
          composed: true,
        }),
      );
    }
  }
}

if (
  typeof window !== 'undefined' &&
  typeof customElements !== 'undefined' &&
  !customElements.get('signing-room')
) {
  customElements.define('signing-room', SigningRoomElement);
}