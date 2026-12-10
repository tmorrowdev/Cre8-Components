import { html,  } from 'lit';
import { property } from 'lit/decorators.js';
import { Cre8Element } from '../cre8-element';
import styles from './layout.styles.js';

/**
 * A page layout grid that arranges `cre8-layout-section` columns: stacked on small screens, and a
 * main column with a right-hand sidebar on large screens (`variant="left-sidebar"` puts the
 * sidebar on the left). Put one `cre8-layout-section` per column in it as children.
 *
 * @slot - The layout content
 */
export class Cre8Layout extends Cre8Element {
    static styles = [styles];

  /**
   *  Style variants
   * <cre8-text-passage size="sm">
   * <ul>
   * <li>Default is a right sidebar</li>
   * <li>**left-sidebar** formats the first `layout-section` component as a left sidebar</li>
   * </ul>
   * </cre8-text-passage>
   */
  @property()
      variant?: 'left-sidebar';

  render() {
      const componentClassName = this.componentClassNames('cre8-c-layout', {
          'cre8-c-layout--left-sidebar': this.variant === 'left-sidebar',
      });

      return html`
      <div class="${componentClassName}">
        <slot></slot>
      </div>
    `;
  }
}

if (customElements.get('cre8-layout') === undefined) {
    customElements.define('cre8-layout', Cre8Layout);
}

declare global {
  interface HTMLElementTagNameMap {
    'cre8-layout': Cre8Layout;
  }
}

export default Cre8Layout;
