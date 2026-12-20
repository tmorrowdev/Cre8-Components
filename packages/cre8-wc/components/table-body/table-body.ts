import { html,  } from 'lit';
import { Cre8Element } from '../cre8-element';
import styles from './table-body.styles.js';

/**
 * The body row group (`<tbody>`) of a `cre8-table`. Place it inside `cre8-table`, after any
 * `cre8-table-header`, and put `cre8-table-row` elements in it as children.
 *
 * @slot - The component content
 */
export class Cre8TableBody extends Cre8Element {
    static styles = [styles];

    render() {
        const componentClassNames = this.componentClassNames('cre8-c-table__body', {});

        return html`
      <tbody role="rowgroup" class="${componentClassNames}">
        ${html`<slot></slot>`}
      </tbody>
    `;
    }
}

if (customElements.get('cre8-table-body') === undefined) {
    customElements.define('cre8-table-body', Cre8TableBody);
}

declare global {
  interface HTMLElementTagNameMap {
    'cre8-table-body': Cre8TableBody;
  }
}

export default Cre8TableBody;
