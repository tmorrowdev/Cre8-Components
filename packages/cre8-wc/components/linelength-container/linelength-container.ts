import { html,  } from 'lit';
import { Cre8Element } from '../cre8-element';
import styles from './linelength-container.styles.js';

/**
 * Limits its content to a comfortable reading line length (the `--cre8-l-linelength-width` token).
 * Wrap long-form text (headings, text passages, lists, links, inline alerts) in it as children;
 * use `cre8-layout-container` for the overall page width instead.
 *
 * @slot - The component content
 */
export class Cre8LinelengthContainer extends Cre8Element {
    static styles = [styles];

    render() {
        const componentClassNames = this.componentClassNames('cre8-c-linelength-container', {});

        return html`
      <div class="${componentClassNames}">
        <slot></slot>
      </div>
    `;
    }
}

if (customElements.get('cre8-linelength-container') === undefined) {
    customElements.define('cre8-linelength-container', Cre8LinelengthContainer);
}

declare global {
  interface HTMLElementTagNameMap {
    'cre8-linelength-container': Cre8LinelengthContainer;
  }
}

export default Cre8LinelengthContainer;
