import { createComponent } from '@lit/react';
import { Cre8NavContainer as Cre8NavContainerElement } from '@tmorrow/cre8-wc/lib/components/nav-container/nav-container';
import React from 'react';

export interface Cre8NavContainerProps {
  children?: React.ReactNode;
}

/**
 * Holds the header navigation that collapses into the small-screen menu: below the large
 */
export const Cre8NavContainer = createComponent({
  react: React,
  tagName: 'cre8-nav-container',
  elementClass: Cre8NavContainerElement,

});

export default Cre8NavContainer;
