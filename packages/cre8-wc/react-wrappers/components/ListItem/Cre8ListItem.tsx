import { createComponent } from '@lit/react';
import { Cre8ListItem as Cre8ListItemElement } from '@tmorrow/cre8-wc/lib/components/list-item/list-item';
import React from 'react';

export interface Cre8ListItemProps {
  children?: React.ReactNode;
}

/**
 * One item in a `cre8-list`; it takes the `listitem` role itself, so it must be a direct child of
 */
export const Cre8ListItem = createComponent({
  react: React,
  tagName: 'cre8-list-item',
  elementClass: Cre8ListItemElement,

});

export default Cre8ListItem;
