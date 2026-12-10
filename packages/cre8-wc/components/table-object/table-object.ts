import { html,  } from 'lit';
import { Cre8Element } from '../cre8-element';
import styles from './table-object.styles.js';

/**
 * A frame around a `cre8-table` that adds a toolbar above it and a footer below it. Put the
 * `cre8-table` in the default slot, controls such as a heading, filters or buttons in the `header`
 * slot, and `cre8-pagination` or related links in the `footer` slot; the header and footer regions
 * render only when their slots have content.
 *
 * @slot - The component content
 * @slot header - Content rendered in the table object header
 * @slot footer - Content rendered in the table object footer
 */
export class Cre8TableObject extends Cre8Element {
    static styles = [styles];

    render() {
        const componentClassNames = this.componentClassNames('cre8-c-table-object', {});

        return html`
      <div class="${componentClassNames}">
        ${this.slotNotEmpty('header') && html`
          <div class="cre8-c-table-object__header" part="header">
            <slot name="header"></slot>
          </div>
        `}
        <div class="cre8-c-table-object__body">
          <slot></slot>
        </div>
        ${this.slotNotEmpty('footer') && html`
          <div class="cre8-c-table-object__footer">
            <slot name="footer"></slot>
          </div>
        `}
      </div>
    `;
    }
}

if (customElements.get('cre8-table-object') === undefined) {
    customElements.define('cre8-table-object', Cre8TableObject);
}

declare global {
  interface HTMLElementTagNameMap {
    'cre8-table-object': Cre8TableObject;
  }
}

export default Cre8TableObject;
