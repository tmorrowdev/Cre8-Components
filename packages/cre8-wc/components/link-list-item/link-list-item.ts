import { html,  } from 'lit';
import { ifDefined } from 'lit-html/directives/if-defined.js';
import { property } from 'lit/decorators.js';
import { Cre8Element } from '../cre8-element';
import styles from './link-list-item.styles.js';

/**
 * One link in a `cre8-link-list`, rendered as a list item containing an anchor to `href`. Put the
 * link label in the default slot (the `text` prop is not rendered) and optional icons or badges in
 * `itemBefore` and `itemAfter`; `isActive` marks the current page.
 *
 * @slot - The default slot to put badges or other Components
 * @slot itemBefore - Content rendered before the link text, such as an icon
 * @slot itemAfter - Content rendered after the link text, such as an icon
 */
export class Cre8LinkListItem extends Cre8Element {
    static styles = [styles];

  /**
   * The link text
   */
  @property()
      text?: string;

  /**
   * Active link
   */
  @property({ type: Boolean, reflect: true })
      isActive?: boolean;

  /**
   * The link URL
   */
  @property()
      href?: string;

  render() {
      const componentClassName = this.componentClassNames('cre8-c-link-list__item', {
          'cre8-is-active': this.isActive === true,
      });

      return html`
      <li class="${componentClassName}">
        <a class="cre8-c-link-list__link" href="${ifDefined(this.href)}">
          ${this.slotNotEmpty('itemBefore') && html`
          <div class="cre8-c-link-list__item-before">
            <slot name="itemBefore"></slot>
          </div>`}
          <slot></slot>
        </a>
        ${this.slotNotEmpty('itemAfter') && html`
        <div class="cre8-c-link-list__item-after">
          <slot name="itemAfter"></slot>
        </div>`}
      </li>
    `;
  }
}

if (customElements.get('cre8-link-list-item') === undefined) {
    customElements.define('cre8-link-list-item', Cre8LinkListItem);
}

declare global {
  interface HTMLElementTagNameMap {
    'cre8-link-list-item': Cre8LinkListItem;
  }
}

export default Cre8LinkListItem;
