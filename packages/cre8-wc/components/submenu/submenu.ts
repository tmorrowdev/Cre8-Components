import { html,  } from 'lit';
import { Cre8Element } from '../cre8-element';
import styles from './submenu.styles.js';

/**
 * A vertical list of secondary navigation links or actions, typically shown in a `cre8-primary-
 * nav-item` mega-menu panel or a `cre8-nav-container`. Put `cre8-submenu-item` elements in it as
 * children. For a menu of actions opened from a button, use `cre8-dropdown` instead.
 *
 * @slot - The component content
 */
export class Cre8Submenu extends Cre8Element {
    static styles = [styles];

    render() {
        const componentClassNames = this.componentClassNames('cre8-c-submenu', {});

        return html`
      <ul role="list" class="${componentClassNames}">
        <slot></slot>
      </ul>
    `;
    }
}

if (customElements.get('cre8-submenu') === undefined) {
    customElements.define('cre8-submenu', Cre8Submenu);
}

declare global {
  interface HTMLElementTagNameMap {
    'cre8-submenu': Cre8Submenu;
  }
}

export default Cre8Submenu;
