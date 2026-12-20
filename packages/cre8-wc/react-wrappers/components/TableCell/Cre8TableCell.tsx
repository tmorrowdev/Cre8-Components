import { createComponent } from '@lit/react';
import { Cre8TableCell as Cre8TableCellElement } from '@tmorrow/cre8-wc/lib/components/table-cell/table-cell';
import React from 'react';

export interface Cre8TableCellProps {
  /** Colspan attribute on td */
  colspan?: number | undefined;
  /** Style variants <cre8-text-passage size="sm"> <ul> <li>**bare** renders a table cell without a border</li> </ul> </cre8-text-passage> */
  variant?: any;
  /** Column header text for cell to display when table is using responsive variant */
  dataHeader?: string | undefined;
  children?: React.ReactNode;
}

/**
 * A data cell (`<td>`) in a `cre8-table-row`. Put the cell's text or a small inline component
 */
export const Cre8TableCell = createComponent({
  react: React,
  tagName: 'cre8-table-cell',
  elementClass: Cre8TableCellElement,

});

export default Cre8TableCell;
