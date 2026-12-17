import { test, expect } from '@playwright/test';
import { getFixturePath, getFixtureContent } from '../support/room-helper';

async function clickInFrame(locator: any) {
    await expect(locator).toBeVisible({ timeout: 10000 });
    await locator.evaluate((el: HTMLElement) => {
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      el.click();
    });
  }

test.describe('Embedded Descriptor Widget Integration', () => {
  async function trapWidgetEvents(page: any) {
    const messages: any[] = [];
    await page.exposeFunction('capturePostMessage', (data: any) => messages.push(data));
    await page.evaluate(() => {
      window.addEventListener('message', (event) => {
        if (event.data && event.data.type === 'SIGNING_ROOM_EVENT') {
          (window as any)['capturePostMessage'](event.data);
        }
      });
    });
    return messages;
  }

  test('Should emit DESCRIPTOR_INVALID when LOAD_DESCRIPTOR receives invalid string', async ({
    page,
  }) => {
    await page.goto('/webcomponent-demo.html');
    const messages = await trapWidgetEvents(page);

    await page.evaluate(() => {
      // @ts-ignore
      const widget = window.mountWidget(null, null, 'inject', 'descriptor');
      setTimeout(() => widget.loadDescriptor('not-a-valid-descriptor'), 150);
    });

    await expect(async () => {
      const errorEvent = messages.find((m) => m.action === 'signingError');
      expect(errorEvent).toBeDefined();
      expect(errorEvent.payload.code).toBe('DESCRIPTOR_INVALID');
    }).toPass({ timeout: 10000 });
  });

  test('Should run full 2-of-2 descriptor ceremony and emit descriptorVerified webhook', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/webcomponent-demo.html');
    const messages = await trapWidgetEvents(page);

    // Mount widget and inject structured descriptor policy
    await page.evaluate(() => {
      // @ts-ignore
      const widget = window.mountWidget(null, null, 'inject', 'descriptor');
      setTimeout(() => {
        widget.loadDescriptor({
          network: 'signet',
          scriptType: 'wsh-sortedmulti',
          totalCosigners: 2,
          threshold: 2,
        });
      }, 150);
    });

    const frame = page.frameLocator('iframe');

    // Launch Descriptor Room from the pre-filled modal
    const launchBtn = frame.locator('#btn-launch-descriptor-room');
    await expect(launchBtn).toBeEnabled({ timeout: 10000 });
    await launchBtn.evaluate((btn: HTMLElement) => {
      btn.scrollIntoView({ block: 'center', inline: 'nearest' });
      btn.click();
    });

    await expect(frame.locator('span[title="Room Active"]')).toBeVisible({ timeout: 15000 });

    // Verify roomCreated with roomType: 'descriptor'
    const hiddenBadge = frame.getByRole('button', { name: 'Hidden for Privacy' }).first();
    await clickInFrame(hiddenBadge);
    await clickInFrame(frame.locator('#btn-privacy-reveal-all'));
    await expect(hiddenBadge).toBeHidden({ timeout: 10000 });

    // Upload Alice & Bob key origins
    const fileInput = frame.locator('app-descriptor-room-view input[type="file"]').first();
    await fileInput.setInputFiles(getFixturePath('descriptors/signet_key_alice.txt'));
    await fileInput.setInputFiles(getFixturePath('descriptors/signet_key_bob.txt'));

    await expect(async () => {
      const imported = messages.filter((m) => m.action === 'keyOriginImported');
      expect(imported.length).toBe(2);
    }).toPass({ timeout: 10000 });

    // Publish canonical descriptor
    await clickInFrame(frame.locator('#btn-publish-descriptor'));

    await expect(async () => {
      const published = messages.find((m) => m.action === 'descriptorPublished');
      expect(published).toBeDefined();
      expect(published.payload.checksum).toHaveLength(8);
    }).toPass({ timeout: 10000 });

    // Attest both keys
    await clickInFrame(frame.locator('#btn-attest-e9787f86'));
    await clickInFrame(frame.locator('#btn-attest-2cb5e3b5'));

    // Wait for the UI to reflect full attestation (also captures the final snapshot)
    await expect(frame.getByText('Descriptor Verified')).toBeVisible({ timeout: 10000 });

    // Verify completion webhook (descriptorVerified)
    await expect(async () => {
      const verified = messages.find((m) => m.action === 'descriptorVerified');
      expect(verified).toBeDefined();
      expect(verified.payload.descriptor).toContain('#');
      expect(verified.payload.auditLogCsv).toBeDefined();
      expect(verified.payload.descriptorCsv).toBeDefined();
      expect(verified.payload.auditPdfUri).toMatch(/^data:application\/pdf;.*base64,/);
      expect(verified.payload.roomState.expectedPass).toBeUndefined();
    }).toPass({ timeout: 15000 });
  });
});