import { html,  } from 'lit';
import { Cre8Element } from '../cre8-element';
import styles from './table-header.styles.js';

/**
 * The header row group (`<thead>`) of a `cre8-table`. Place it first inside `cre8-table` and put a
 * `cre8-table-row` of `cre8-table-header-cell` elements in it as children.
 *
 * @slot - The component content
 */
export class Cre8TableHeader extends Cre8Element {
    static styles = [styles];

    render() {
        const componentClassNames = this.componentClassNames('cre8-c-table__header', {});

        return html`
      <thead role="rowgroup" class="${componentClassNames}">
        ${html`<slot></slot>`}
      </thead>
    `;
    }
}

if (customElements.get('cre8-table-header') === undefined) {
    customElements.define('cre8-table-header', Cre8TableHeader);
}

declare global {
  interface HTMLElementTagNameMap {
    'cre8-table-header': Cre8TableHeader;
  }
}

export default Cre8TableHeader;
