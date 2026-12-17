import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SignersPanelComponent, SignerCardItem } from './signers-panel.component';

describe('SignersPanelComponent', () => {
  let component: SignersPanelComponent;
  let fixture: ComponentFixture<SignersPanelComponent>;

  describe('SignersPanelComponent', () => {
    let component: SignersPanelComponent;
    let fixture: ComponentFixture<SignersPanelComponent>;

    beforeEach(async () => {
      await TestBed.configureTestingModule({
        imports: [SignersPanelComponent],
      }).compileComponents();

      fixture = TestBed.createComponent(SignersPanelComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('should create with default inputs', () => {
      expect(component).toBeTruthy();
      expect(component.cardId).toBe('card-signers-list');
      expect(component.title).toBe('Signers');
      expect(component.signers).toEqual([]);
      expect(component.emptySlots).toEqual([]);
      expect(component.isCoordinator).toBe(false);
      expect(component.isBlurred).toBe(false);
      expect(component.canViewSigners).toBe(true);
    });

    it('should emit togglePrivacy, editLabel, nudge, and nudgeEmptySlot events', () => {
      const privacySpy = vi.fn();
      const editSpy = vi.fn();
      const nudgeSpy = vi.fn();
      const slotSpy = vi.fn();

      component.togglePrivacy.subscribe(privacySpy);
      component.editLabel.subscribe(editSpy);
      component.nudge.subscribe(nudgeSpy);
      component.nudgeEmptySlot.subscribe(slotSpy);

      const signer: SignerCardItem = {
        fingerprint: 'aabbccdd',
        label: 'Coldcard',
        isComplete: true,
        canNudge: true,
      };

      component.togglePrivacy.emit();
      component.editLabel.emit(signer);
      component.nudge.emit(signer);
      component.nudgeEmptySlot.emit(2);

      expect(privacySpy).toHaveBeenCalledTimes(1);
      expect(editSpy).toHaveBeenCalledWith(signer);
      expect(nudgeSpy).toHaveBeenCalledWith(signer);
      expect(slotSpy).toHaveBeenCalledWith(2);
    });
  });
});