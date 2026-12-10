import { html,  } from 'lit';
import { property } from 'lit/decorators.js';
import { Cre8Element } from '../cre8-element';
import styles from './layout-container.styles.js';

/**
 * Constrains content to the site's maximum width, centers it and adds side padding. Wrap page
 * content in it inside `cre8-main`, `cre8-band` or a `cre8-layout-section`; it accepts any
 * components as children. `cre8-header`, `cre8-footer` and `cre8-hero` already wrap their content
 * in one.
 *
 * @slot - The contents of the layout container
 */
export class Cre8LayoutContainer extends Cre8Element {
    static styles = [styles];

  /**
   * Full height variant
   * 1) Sets the height to 100%
   */
  @property({ type: Boolean, reflect: true })
      fullHeight?: boolean;

  render() {
      const componentClassName = this.componentClassNames('cre8-l-layout-container', {
          'cre8-l-layout-container--full-height': this.fullHeight === true,
      });

      return html`
      <div class="${componentClassName}">
        <slot></slot>
      </div>
    `;
  }
}

if (customElements.get('cre8-layout-container') === undefined) {
    customElements.define('cre8-layout-container', Cre8LayoutContainer);
}

declare global {
  interface HTMLElementTagNameMap {
    'cre8-layout-container': Cre8LayoutContainer;
  }
}

export default Cre8LayoutContainer;
