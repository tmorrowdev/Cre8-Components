import { createComponent } from '@lit/react';
import { Cre8ButtonGroup as Cre8ButtonGroupElement } from '@tmorrow/cre8-wc/lib/components/button-group/button-group';
import React from 'react';

export interface Cre8ButtonGroupProps {
  /** Responsive Button Group (for modals) */
  orientation?: any;
  /** Stretch button group to fill its container width */
  fullWidth?: boolean | undefined;
  /** Gap between buttons - **sm** reduces gap to 8px (useful in compact contexts) */
  gap?: any;
  children?: React.ReactNode;
}

/**
 * Lays out a set of related actions side by side with consistent spacing. Use it whenever two or
 */
export const Cre8ButtonGroup = createComponent({
  react: React,
  tagName: 'cre8-button-group',
  elementClass: Cre8ButtonGroupElement,

});

export default Cre8ButtonGroup;
