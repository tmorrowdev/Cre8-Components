import { createComponent } from '@lit/react';
import { Cre8TableBody as Cre8TableBodyElement } from '@tmorrow/cre8-wc/lib/components/table-body/table-body';
import React from 'react';

export interface Cre8TableBodyProps {
  children?: React.ReactNode;
}

/**
 * The body row group (`<tbody>`) of a `cre8-table`. Place it inside `cre8-table`, after any
 */
export const Cre8TableBody = createComponent({
  react: React,
  tagName: 'cre8-table-body',
  elementClass: Cre8TableBodyElement,

});

export default Cre8TableBody;
