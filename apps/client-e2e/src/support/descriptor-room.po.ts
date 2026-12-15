import { Page, Locator, expect } from '@playwright/test';
import { getFixturePath } from './room-helper';

export class DescriptorRoomPage {
  readonly page: Page;
  readonly keyFileInput: Locator;
  readonly publishButton: Locator;
  readonly copyDescriptorButton: Locator;
  readonly downloadDescriptorButton: Locator;
  readonly keysTabButton: Locator;
  readonly rawTabButton: Locator;
  readonly keySearchInput: Locator;
  readonly firstReceiveAddressBox: Locator;
  readonly downloadBsmsButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.keyFileInput = page.locator('app-descriptor-room-view input[type="file"]').first();
    this.publishButton = page.locator('#btn-publish-descriptor');
    this.copyDescriptorButton = page.getByRole('button', { name: /Copy Descriptor/i });
    this.downloadDescriptorButton = page.locator('#btn-download-descriptor');
    this.keysTabButton = page.locator('#btn-tab-key-origins');
    this.rawTabButton = page.locator('#btn-tab-raw-descriptor');
    this.keySearchInput = page.getByPlaceholder(/Search key origins/i);
    this.firstReceiveAddressBox = page.locator('#box-first-receive-address');
    this.downloadBsmsButton = page.locator('#btn-download-bsms');
  }

  async uploadKeyOrigin(relativeFixturePath: string) {
    await this.keyFileInput.setInputFiles(getFixturePath(relativeFixturePath));
  }

  getAttestButton(fingerprint: string): Locator {
    return this.page.locator(`#btn-attest-${fingerprint.toLowerCase()}`);
  }

  getCosignerRow(fingerprint: string): Locator {
    return this.page
      .locator('#card-descriptor-signers')
      .locator('div.p-4.rounded-xl')
      .filter({ hasText: new RegExp(fingerprint, 'i') });
  }

  async expectCosignerStatus(fingerprint: string, status: 'Attested' | 'Pending') {
    const row = this.getCosignerRow(fingerprint);
    await expect(row.getByText(status, { exact: true })).toBeVisible();
  }
}