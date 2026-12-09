import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

describe('DescriptorRoomViewComponent', () => {
  let component: DescriptorRoomViewComponent;
  let fixture: ComponentFixture<DescriptorRoomViewComponent>;


  beforeEach(async () => {

    await TestBed.configureTestingModule({
      imports: [DescriptorRoomViewComponent],
      providers: [
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DescriptorRoomViewComponent);
    component = fixture.componentInstance;
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('Initialization and Context', () => {
    it('should create the component', () => {
      expect(component).toBeTruthy();
    });
  });
});