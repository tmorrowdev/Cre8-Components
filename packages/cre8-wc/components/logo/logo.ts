import { html,  } from 'lit';
import { property } from 'lit/decorators.js';
import { Cre8Element } from '../cre8-element';
import styles from './logo.styles.js';

/**
 * The brand logo, rendered as a link to `href` (typically the home page); place it in
 * `cre8-header`, `cre8-footer` or `cre8-nav-container`. Note that the current template renders an
 * empty anchor with no slot, so child content is not displayed.
 *
 * @slot - The logo element
 */
export class Cre8Logo extends Cre8Element {
    static styles = [styles];

  /**
   * Logo link
   */
  @property()
      href?: string;

  render() {
      const componentClassName = this.componentClassNames('cre8-c-logo', {});

      return html`
      <a href="${this.href}" class="${componentClassName}">
       
      </a>
    `;
  }
}

if (customElements.get('cre8-logo') === undefined) {
    customElements.define('cre8-logo', Cre8Logo);
}

declare global {
  interface HTMLElementTagNameMap {
    'cre8-logo': Cre8Logo;
  }
}

export default Cre8Logo;
