import { html,  } from 'lit';
import { Cre8Element } from '../cre8-element';
import styles from './nav-container.styles.js';

/**
 * Holds the header navigation that collapses into the small-screen menu: below the large
 * breakpoint it is a full-width panel under the header, and from that breakpoint up it lays its
 * children out in a row. Place it in `cre8-header` and put `cre8-primary-nav`, `cre8-utility-nav`,
 * `cre8-global-nav`, a search field or buttons in it as children.
 *
 * @slot - The navigation container content
 */
export class Cre8NavContainer extends Cre8Element {
    static styles = [styles];

    render() {
        const componentClassName = this.componentClassNames('cre8-c-nav-container', {});

        return html`
      <div class="${componentClassName}">
        <slot></slot>
      </div>
    `;
    }
}

if (customElements.get('cre8-nav-container') === undefined) {
    customElements.define('cre8-nav-container', Cre8NavContainer);
}

declare global {
  interface HTMLElementTagNameMap {
    'cre8-nav-container': Cre8NavContainer;
  }
}

export default Cre8NavContainer;
