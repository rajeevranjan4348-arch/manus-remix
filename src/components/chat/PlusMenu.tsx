import React from 'react';
import { AttachmentMenu, type AttachmentMenuProps } from './AttachmentMenu';

export type PlusMenuProps = AttachmentMenuProps;

/**
 * Dedicated Plus (+) Features menu component.
 *
 * Strictly separated from the Connectors interface (`ConnectorsPopupMenu` / `ConnectorsStorePanel`):
 * - Displays the exact 6 built-in Deku AI features at the top:
 *   Create Image, Sketch, Thinking, Deep Research, Study, Game Studio.
 * - Supports controlled `open` / `onOpenChange` state so PlusMenu and Connectors
 *   maintain independent, mutually-exclusive navigation states with zero overlap.
 */
export function PlusMenu(props: PlusMenuProps) {
  return <AttachmentMenu {...props} />;
}
