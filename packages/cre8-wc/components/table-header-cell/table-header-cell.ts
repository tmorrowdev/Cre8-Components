import { html,  } from 'lit';
import { property } from 'lit/decorators.js';
import { ifDefined } from 'lit/directives/if-defined.js';
import { Cre8Element } from '../cre8-element';
import styles from './table-header-cell.styles.js';

/**
 * A column heading cell (`<th>` with the `columnheader` role) in the header row of a `cre8-table`.
 * Put the heading text, optionally with an icon, badge or tooltip, in it as children; `width` sets
 * the width of the whole column. Use `cre8-table-cell` for data cells.
 *
 * @slot - The component content
 */
export class Cre8TableHeaderCell extends Cre8Element {
    static styles = [styles];

  /**
   * Colspan attribute on th
   */
  @property()
    public colspan?: number;

  /**
   * Adds inline width style to th
   * Sets width of entire column
   */
  @property()
  public width?: string;

  render() {
      const componentClassNames = this.componentClassNames('cre8-c-table__header-cell', {});

      return html`
      <th
        role="columnheader"
        colspan=${ifDefined(this.colspan)}
        class="${componentClassNames}"
        style="width: ${ifDefined(this.width)}"
      >
        ${html`<slot></slot>`}
      </th>
    `;
  }
}

if (customElements.get('cre8-table-header-cell') === undefined) {
    customElements.define('cre8-table-header-cell', Cre8TableHeaderCell);
}

declare global {
  interface HTMLElementTagNameMap {
    'cre8-table-header-cell': Cre8TableHeaderCell;
  }
}

export default Cre8TableHeaderCell;
