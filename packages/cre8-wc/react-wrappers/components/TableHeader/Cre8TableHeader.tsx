import { createComponent } from '@lit/react';
import { Cre8TableHeader as Cre8TableHeaderElement } from '@tmorrow/cre8-wc/lib/components/table-header/table-header';
import React from 'react';

export interface Cre8TableHeaderProps {
  children?: React.ReactNode;
}

/**
 * The header row group (`<thead>`) of a `cre8-table`. Place it first inside `cre8-table` and put a
 */
export const Cre8TableHeader = createComponent({
  react: React,
  tagName: 'cre8-table-header',
  elementClass: Cre8TableHeaderElement,

});

export default Cre8TableHeader;
