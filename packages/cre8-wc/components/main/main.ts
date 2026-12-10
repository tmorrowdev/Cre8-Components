import { html,  } from 'lit';
import { property } from 'lit/decorators.js';
import { Cre8Element } from '../cre8-element';
import styles from './main.styles.js';

/**
 * The page's main content region, rendered as a `<main>` landmark; use one per page, between
 * `cre8-header` and `cre8-footer`. Put page sections in it as children: `cre8-band`, `cre8-layout-
 * container`, `cre8-hero`, `cre8-page-header`, `cre8-section`, cards, forms and so on.
 *
 * @slot - The main content
 */
export class Cre8Main extends Cre8Element {
    static styles = [styles];

  /**
   * Full height variant
   * 1) Sets the height to 100%
   */
  @property({ type: Boolean, reflect: true })
      fullHeight?: boolean;

  render() {
      const componentClassName = this.componentClassNames('cre8-c-main', {
          'cre8-c-main--full-height': this.fullHeight === true,
      });

      return html`<main class=${componentClassName}><slot></slot></main>`;
  }
}

if (customElements.get('cre8-main') === undefined) {
    customElements.define('cre8-main', Cre8Main);
}

declare global {
  interface HTMLElementTagNameMap {
    'cre8-main': Cre8Main;
  }
}

export default Cre8Main;
