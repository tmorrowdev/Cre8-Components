import { html,  } from 'lit';
import { property } from 'lit/decorators.js';
import { Cre8Element } from '../cre8-element';
import styles from './page-header.styles.js';

/**
 * The title block at the top of a page: renders `heading` as the page's `<h1>`, with a description
 * area below it. Put supporting content (text passage, breadcrumbs, badges, tags, buttons) in the
 * default slot, and small items such as a badge or tooltip after the title in the `titleAfter`
 * slot. Use one per page; for headings within the page use `cre8-heading`.
 *
 * @slot - The page header content
 * @slot titleAfter - Content rendered after the heading text, inside the title element
 */
export class Cre8PageHeader extends Cre8Element {
    static styles = [styles];

  /**
   * Page header title
   */
  @property({ type: String })
      heading: string = 'Page header title';

  render() {
      const componentClassName = this.componentClassNames('cre8-c-page-header', {});

      return html`
      <div class="${componentClassName}">
        <h1 class="cre8-c-page-header__title">
          ${this.heading}
          ${this.slotNotEmpty('titleAfter') && html`
          <div class="cre8-c-page-header__title-after">
            <slot name="titleAfter"></slot>
          </div>`}
        </h1>
        <div class="cre8-c-page-header__description">
          <slot></slot>
        </div>
      </div>
    `;
  }
}

if (customElements.get('cre8-page-header') === undefined) {
    customElements.define('cre8-page-header', Cre8PageHeader);
}

declare global {
  interface HTMLElementTagNameMap {
    'cre8-page-header': Cre8PageHeader;
  }
}

export default Cre8PageHeader;
