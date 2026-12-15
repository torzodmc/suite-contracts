export const CAPABILITIES_CONTRACT = 'suite.capabilities/1' as const;

export interface CapabilityProfile {
  v: typeof CAPABILITIES_CONTRACT;
  minecraftVersion: string;
  protocolVersion: number;
  window: {
    stateId: boolean;
    changedSlots: boolean;
    cursorItem: boolean;
    legacyActionId: boolean;
    menuRegistry: 'none' | 'numeric' | 'registry';
  };
  items: {
    shape: 'nbt' | 'components';
    hashedClickSlots: boolean;
    componentHash: 'none' | 'crc32c';
  };
  /**
   * True only when this implementation can build byte-correct click slots for
   * this version. Version breadth is not version fidelity.
   */
  exactClickPrediction: boolean;
  packets: {
    openWindow: string;
    closeWindow: string;
    content: string;
    setSlot: string;
    click: string;
    creativeSlot: string | null;
    transaction: string | null;
  };
  limitations: string[];
}

/** 1.21.5 is protocol 770: click slots become HashedSlot values. */
export const HASHED_CLICK_MIN_PROTOCOL = 770;

export const EXACT_PREDICTION_MAX_VERSION = '1.21.4' as const;
